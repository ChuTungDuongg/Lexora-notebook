#!/usr/bin/env node
/**
 * LEXORA-CHAT-v1 Live SSE Activity Headless Browser QA (Chrome/Edge CDP)
 * - Deterministic, wire-level chunked HTTP SSE proxy in front of Next.js (0 real backend/provider calls)
 * - Verifies:
 *   1. Split SSE frames update live UI BEFORE stream closes (heartbeats ignored, wrong run_id/unknown/usage/thoughts blocked)
 *   2. Mid-stream network drop -> authoritative GET /runs/{id} + GET-only reconnect (after=N, live=true, Last-Event-ID: N) + event dedup + final validated reply + collapsed summary + 0 extra POST /turns
 *   3. Switching conversations aborts the active live SSE stream and stops further polling/SSE for the old run
 *   4. Zero uncaught page errors and zero external requests
 * - Supports LEXORA_CHAT_QA_PORT=3126 (default) or 3127
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const RAW_WEB_PORT = (process.env.LEXORA_CHAT_QA_PORT || "").trim();
if (RAW_WEB_PORT && RAW_WEB_PORT !== "3126" && RAW_WEB_PORT !== "3127") {
  throw new Error(
    `Unsupported LEXORA_CHAT_QA_PORT=${RAW_WEB_PORT}; only 3126 or 3127 is allowed`,
  );
}
const WEB_PORT = RAW_WEB_PORT ? Number(RAW_WEB_PORT) : 3126;
const EXPECTED_LOCAL_API_ORIGIN =
  WEB_PORT === 3127 ? "http://127.0.0.1:8127" : "http://127.0.0.1:8126";
const API_ORIGIN = process.env.LEXORA_API_ORIGIN || EXPECTED_LOCAL_API_ORIGIN;
if (WEB_PORT === 3127 && API_ORIGIN !== "http://127.0.0.1:8127") {
  throw new Error(
    `LEXORA_CHAT_QA_PORT=3127 is only allowed with LEXORA_API_ORIGIN=http://127.0.0.1:8127 (got ${API_ORIGIN})`,
  );
}
const WEB_ORIGIN = `http://127.0.0.1:${WEB_PORT}`;

const results = [];
function record(name, status, detail = "") {
  results.push({ name, status, detail });
  const icon = status === "PASS" ? "[PASS]" : status === "SKIP" ? "[SKIP]" : "[FAIL]";
  console.log(`${icon} ${name}${detail ? ` — ${detail}` : ""}`);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(process.env.LOCALAPPDATA || "", "Google\\Chrome\\Application\\chrome.exe"),
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  ].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 9222;
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitForHttp(url, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      // keep waiting
    }
    await sleep(350);
  }
  return false;
}

function killTree(proc) {
  if (!proc || proc.killed) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], {
        stdio: "ignore",
      });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // ignore
  }
}

/** Minimal RFC6455 WebSocket client for CDP (zero external dependencies) */
class MiniCdpClient {
  constructor(wsUrl) {
    this.wsUrl = new URL(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.buffer = Buffer.alloc(0);
    this.socket = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      const key = crypto.randomBytes(16).toString("base64");
      const req = http.request({
        host: this.wsUrl.hostname,
        port: Number(this.wsUrl.port),
        path: this.wsUrl.pathname + this.wsUrl.search,
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13",
        },
      });
      req.on("upgrade", (_res, socket, head) => {
        this.socket = socket;
        if (head && head.length) this.onData(head);
        socket.on("data", (chunk) => this.onData(chunk));
        socket.on("close", () => {
          for (const [, p] of this.pending) {
            p.reject(new Error("CDP WebSocket closed"));
          }
          this.pending.clear();
        });
        resolve();
      });
      req.on("error", reject);
      req.end();
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.buffer.length < 4) return;
        len = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.buffer.length < 10) return;
        len = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      if (masked) offset += 4;
      if (this.buffer.length < offset + len) return;

      let payload = this.buffer.subarray(offset, offset + len);
      if (masked) {
        const mask = this.buffer.subarray(offset - 4, offset);
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) {
          payload[i] ^= mask[i & 3];
        }
      }
      this.buffer = this.buffer.subarray(offset + len);

      if (opcode === 0x8) {
        this.socket?.end();
        return;
      }
      if (opcode === 0x9) {
        this.sendFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x1) {
        try {
          const msg = JSON.parse(payload.toString("utf8"));
          if (msg.id && this.pending.has(msg.id)) {
            const { resolve, reject } = this.pending.get(msg.id);
            this.pending.delete(msg.id);
            if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
            else resolve(msg.result);
          } else if (msg.method) {
            const set = this.listeners.get(msg.method);
            if (set) {
              for (const fn of set) fn(msg.params);
            }
          }
        } catch {
          // ignore parse error
        }
      }
    }
  }

  sendFrame(opcode, payloadBuf) {
    const mask = crypto.randomBytes(4);
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(6);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
      mask.copy(header, 2);
    } else if (len < 65536) {
      header = Buffer.alloc(8);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
      mask.copy(header, 4);
    } else {
      header = Buffer.alloc(14);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
      mask.copy(header, 10);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i += 1) {
      masked[i] = payloadBuf[i] ^ mask[i & 3];
    }
    this.socket.write(Buffer.concat([header, masked]));
  }

  send(method, params = {}) {
    const id = this.nextId++;
    const payload = Buffer.from(JSON.stringify({ id, method, params }), "utf8");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout on ${method}`));
        }
      }, 25000);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.sendFrame(0x1, payload);
    });
  }

  on(event, fn) {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event).add(fn);
  }

  close() {
    try {
      this.socket?.destroy();
    } catch {
      // ignore
    }
  }
}

async function evalJs(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(
      res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "Runtime evaluation exception",
    );
  }
  return res.result?.value;
}

async function waitFor(cdp, predicateBody, timeoutMs = 15000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await evalJs(cdp, predicateBody);
    if (val) return val;
    await sleep(150);
  }
  throw new Error(`Timeout waiting for ${label}`);
}

async function waitUntil(fn, timeoutMs = 15000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = fn();
    if (val) return val;
    await sleep(100);
  }
  throw new Error(`Timeout waiting for ${label}`);
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", () => resolve(""));
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
  });
  res.end(body);
}

/**
 * Local Node HTTP reverse proxy + deterministic wire-level SSE controller.
 * - Forwards all non-/api/* routes transparently to Next.js on WEB_ORIGIN.
 * - Serves mock /api/* responses and real chunked HTTP SSE streams for /api/chat/runs/:id/events.
 */
function createLiveQaProxy() {
  const nowSec = () => Math.floor(Date.now() / 1000);
  let convSeq = 0;
  let runSeq = 0;
  let msgSeq = 0;

  const conversations = new Map();
  const messagesByConv = new Map();
  const runs = new Map();
  const turnPostsByConv = new Map();
  const decisionPosts = [];
  const runStatusGets = [];
  const sseConnections = [];
  let totalTurnPosts = 0;

  const state = {
    conversations,
    messagesByConv,
    runs,
    turnPostsByConv,
    decisionPosts,
    runStatusGets,
    sseConnections,
    getTotalTurnPosts: () => totalTurnPosts,
    addAssistantMessage(convId, runId, text) {
      const msg = {
        id: `msg_live_${++msgSeq}`,
        role: "assistant",
        parent_message_id: null,
        run_id: runId,
        revision: 1,
        text,
        blocks: [
          {
            block_id: "b1",
            kind: "text",
            schema_version: 1,
            text,
            fallback: text,
            citation_ids: [],
          },
        ],
        citations: [],
        attachment_ids: [],
        scope: { type: "none" },
        created_at: nowSec(),
        proposal: null,
      };
      const list = messagesByConv.get(convId) || [];
      list.push(msg);
      messagesByConv.set(convId, list);
      const conv = conversations.get(convId);
      if (conv) {
        conv.last_message_id = msg.id;
        conv.active_run_id = null;
        conv.updated_at = nowSec();
      }
      return msg;
    },
    setRunStatus(runId, status) {
      const r = runs.get(runId);
      if (!r) throw new Error(`Unknown run ${runId}`);
      r.status = status;
      r.version += 1;
      if (status !== "awaiting_approval") {
        r.approval = null;
      }
      if (status === "completed") {
        const conv = conversations.get(r.conversation_id);
        if (conv) conv.active_run_id = null;
      }
    },
    setRunApproval(runId, approval) {
      const r = runs.get(runId);
      if (!r) throw new Error(`Unknown run ${runId}`);
      r.status = "awaiting_approval";
      r.approval = approval;
      r.version += 1;
    },
  };

  let proxyOrigin = "";

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;
    const method = (req.method || "GET").toUpperCase();

    // Handle /api/* directly inside local proxy (zero external/real backend calls)
    if (pathname.startsWith("/api/")) {
      if (pathname === "/api/auth/me" && method === "GET") {
        const ts = nowSec();
        return sendJson(res, 200, {
          authenticated: true,
          auth_mode: "dev_idp",
          service_mode: "demo",
          user: {
            id: "usr_live_qa",
            email: "live-qa@lexora.local",
            display_name: "Live QA User",
            role: "user",
            status: "active",
            plan_code: "pro",
          },
          workspace_home: "/app",
          active_scopes: [],
          csrf_token: "csrf_live_qa_token",
          session: { created_at: ts - 60, expires_at: ts + 3600 },
        });
      }

      if (pathname === "/api/user/workspace" && method === "GET") {
        return sendJson(res, 200, { documents: [], notebooks: [] });
      }

      if (pathname === "/api/user/quota" && method === "GET") {
        return sendJson(res, 200, {
          plan_code: "pro",
          billing_period: "2026-12",
          included_tokens: 500000,
          used_tokens: 1000,
          reserved_tokens: 0,
          available_tokens: 499000,
        });
      }

      if (pathname === "/api/notebooks" && method === "GET") {
        return sendJson(res, 200, {
          notebooks: [],
          total: 0,
          limit: 100,
          offset: 0,
        });
      }

      if (pathname === "/api/chat/capabilities" && method === "GET") {
        return sendJson(res, 200, {
          enabled: true,
          is_simulated: true,
          models: [
            {
              id: "lexora-fast",
              label: "Lexora Fast",
              reasoning: ["low", "medium"],
              images: true,
            },
          ],
          features: {
            memory: true,
            attachments: true,
            external_search: true,
            feedback: true,
            interactive: true,
            evidence: true,
            analysis: true,
            temporary: true,
            multi_agent: true,
            read_link: true,
            regenerate: true,
            branching: true,
          },
          limits: {
            text: 12000,
            images: 4,
            image_bytes: 5 * 1024 * 1024,
            total_bytes: 12 * 1024 * 1024,
            pixels: 16_000_000,
          },
          disabled_reasons: {},
        });
      }

      if (pathname === "/api/chat/conversations" && method === "GET") {
        const items = Array.from(conversations.values()).sort(
          (a, b) => b.updated_at - a.updated_at,
        );
        return sendJson(res, 200, { items, next_cursor: null });
      }

      if (pathname === "/api/chat/conversations" && method === "POST") {
        const raw = await readBody(req);
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        const id = `conv_live_${++convSeq}`;
        const conv = {
          id,
          title: `Live QA Thread ${convSeq}`,
          title_source: "auto",
          title_version: 1,
          revision: 1,
          pinned: false,
          archived: false,
          temporary: Boolean(body.temporary),
          updated_at: nowSec(),
          last_message_id: null,
          active_run_id: null,
        };
        conversations.set(id, conv);
        messagesByConv.set(id, []);
        return sendJson(res, 201, conv);
      }

      const convMatch = pathname.match(/^\/api\/chat\/conversations\/([^/]+)$/);
      if (convMatch && method === "GET") {
        const conv = conversations.get(decodeURIComponent(convMatch[1]));
        if (!conv) return sendJson(res, 404, { code: "NOT_FOUND", message: "Not found" });
        return sendJson(res, 200, conv);
      }

      const msgsMatch = pathname.match(
        /^\/api\/chat\/conversations\/([^/]+)\/messages$/,
      );
      if (msgsMatch && method === "GET") {
        const convId = decodeURIComponent(msgsMatch[1]);
        const conv = conversations.get(convId);
        if (!conv) return sendJson(res, 404, { code: "NOT_FOUND", message: "Not found" });
        return sendJson(res, 200, {
          items: messagesByConv.get(convId) || [],
          next_cursor: null,
          conversation: conv,
        });
      }

      const turnsMatch = pathname.match(
        /^\/api\/chat\/conversations\/([^/]+)\/turns$/,
      );
      if (turnsMatch && method === "POST") {
        const convId = decodeURIComponent(turnsMatch[1]);
        const conv = conversations.get(convId);
        if (!conv) return sendJson(res, 404, { code: "NOT_FOUND", message: "Not found" });
        const raw = await readBody(req);
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }

        totalTurnPosts += 1;
        turnPostsByConv.set(convId, (turnPostsByConv.get(convId) || 0) + 1);

        const userText = typeof body.text === "string" ? body.text : "";
        const userMsg = {
          id: `msg_live_${++msgSeq}`,
          role: "user",
          parent_message_id: body.parent_message_id ?? null,
          run_id: null,
          revision: 1,
          text: userText,
          blocks: [],
          citations: [],
          attachment_ids: [],
          scope: body.scope || { type: "none" },
          created_at: nowSec(),
        };
        const list = messagesByConv.get(convId) || [];
        list.push(userMsg);
        messagesByConv.set(convId, list);

        const runId = `run_live_${++runSeq}`;
        const run = {
          run_id: runId,
          conversation_id: convId,
          message_id: null,
          version: 1,
          status: "running",
          billing_status: "no_charge",
          operation_id: null,
          is_simulated: true,
          reason: null,
          usage: null,
          approval: null,
          ticket_id: null,
        };
        runs.set(runId, run);
        conv.active_run_id = runId;
        conv.last_message_id = userMsg.id;
        conv.updated_at = nowSec();
        if (userText.trim()) {
          conv.title = userText.trim().slice(0, 48);
        }
        return sendJson(res, 200, run);
      }

      const runEventsMatch = pathname.match(
        /^\/api\/chat\/runs\/([^/]+)\/events$/,
      );
      if (runEventsMatch && method === "GET") {
        const runId = decodeURIComponent(runEventsMatch[1]);
        const after = reqUrl.searchParams.get("after");
        const live = reqUrl.searchParams.get("live");
        const lastEventIdHeader =
          typeof req.headers["last-event-id"] === "string"
            ? req.headers["last-event-id"]
            : null;

        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-store, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        res.flushHeaders();

        let resolveClosed;
        const closedPromise = new Promise((r) => {
          resolveClosed = r;
        });

        const conn = {
          runId,
          method,
          path: pathname + reqUrl.search,
          after,
          live,
          lastEventIdHeader,
          openedAt: Date.now(),
          endedByServer: false,
          destroyedByServer: false,
          closed: false,
          abortedByClient: false,
          closedPromise,
          write(chunk) {
            if (!conn.closed && !res.writableEnded) {
              res.write(chunk);
            }
          },
          sendEvent(id, dataObj) {
            conn.write(`id: ${id}\ndata: ${JSON.stringify(dataObj)}\n\n`);
          },
          end() {
            conn.endedByServer = true;
            if (!res.writableEnded) res.end();
          },
          destroy() {
            conn.destroyedByServer = true;
            res.destroy();
          },
        };

        const markClosed = () => {
          if (conn.closed) return;
          conn.closed = true;
          if (!conn.endedByServer && !conn.destroyedByServer) {
            conn.abortedByClient = true;
          }
          resolveClosed();
        };
        req.on("close", markClosed);
        res.on("close", markClosed);

        sseConnections.push(conn);
        return;
      }

      const runDecisionsMatch = pathname.match(
        /^\/api\/chat\/runs\/([^/]+)\/decisions$/,
      );
      if (runDecisionsMatch && method === "POST") {
        const runId = decodeURIComponent(runDecisionsMatch[1]);
        const run = runs.get(runId);
        if (!run) return sendJson(res, 404, { code: "NOT_FOUND", message: "Not found" });
        const raw = await readBody(req);
        let body = {};
        try {
          body = raw ? JSON.parse(raw) : {};
        } catch {
          body = {};
        }
        const background = reqUrl.searchParams.get("background");
        decisionPosts.push({
          runId,
          path: pathname + reqUrl.search,
          background,
          body,
        });
        run.approval = null;
        run.version += 1;
        if (body.decision === "approve") {
          run.status = "running";
          return sendJson(res, 202, run);
        }
        run.status = "cancelled";
        const conv = conversations.get(run.conversation_id);
        if (conv) conv.active_run_id = null;
        return sendJson(res, 200, run);
      }

      const runStatusMatch = pathname.match(/^\/api\/chat\/runs\/([^/]+)$/);
      if (runStatusMatch && method === "GET") {
        const runId = decodeURIComponent(runStatusMatch[1]);
        runStatusGets.push({ runId, at: Date.now() });
        const run = runs.get(runId);
        if (!run) return sendJson(res, 404, { code: "NOT_FOUND", message: "Not found" });
        return sendJson(res, 200, run);
      }

      if (pathname === "/api/chat/memory" || pathname === "/api/chat/evidence") {
        return sendJson(res, 200, { items: [], next_cursor: null });
      }

      return sendJson(res, 404, {
        code: "QA_UNHANDLED_API",
        message: `Unhandled mock API route ${method} ${pathname}`,
      });
    }

    // Transparently forward non-/api/* requests to Next.js on WEB_ORIGIN
    const fwdHeaders = { ...req.headers, host: `127.0.0.1:${WEB_PORT}` };
    delete fwdHeaders["accept-encoding"];

    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: WEB_PORT,
        path: req.url,
        method,
        headers: fwdHeaders,
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        if (
          typeof headers.location === "string" &&
          headers.location.startsWith(WEB_ORIGIN)
        ) {
          headers.location = proxyOrigin + headers.location.slice(WEB_ORIGIN.length);
        }
        res.writeHead(proxyRes.statusCode || 502, headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", (err) => {
      if (!res.headersSent) {
        res.writeHead(502, { "Content-Type": "text/plain" });
      }
      res.end(`Proxy error: ${err.message}`);
    });
    req.pipe(proxyReq);
  });

  return {
    state,
    start() {
      return new Promise((resolve, reject) => {
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address();
          const port = typeof addr === "object" && addr ? addr.port : 0;
          proxyOrigin = `http://127.0.0.1:${port}`;
          resolve({ port, origin: proxyOrigin });
        });
        server.on("error", reject);
      });
    },
    close() {
      for (const c of sseConnections) {
        try {
          c.end();
        } catch {
          // ignore
        }
      }
      return new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

async function main() {
  let nextProc = null;
  let chromeProc = null;
  let cdp = null;
  let proxy = null;
  const tempProfileDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "lexora-chat-live-qa-"),
  );

  try {
    // 1. Ensure Next.js Web is up on WEB_ORIGIN
    const alreadyUp = await waitForHttp(`${WEB_ORIGIN}/login`, 1200);
    if (!alreadyUp) {
      nextProc = spawn(
        process.execPath,
        [
          path.join(__dirname, "node_modules", "next", "dist", "bin", "next"),
          "start",
          "--hostname",
          "127.0.0.1",
          "--port",
          String(WEB_PORT),
        ],
        {
          cwd: __dirname,
          env: { ...process.env, LEXORA_API_ORIGIN: API_ORIGIN },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const webReady = await waitForHttp(`${WEB_ORIGIN}/login`, 30000);
      if (!webReady) {
        record("web_server_start", "FAIL", `Next.js did not start on :${WEB_PORT}`);
        process.exitCode = 1;
        return;
      }
      record("web_server_start", "PASS", `Started Next.js on ${WEB_ORIGIN}`);
    } else {
      record("web_server_start", "PASS", `Reused running Next.js on ${WEB_ORIGIN}`);
    }

    // 2. Start local wire-level SSE proxy
    proxy = createLiveQaProxy();
    const { origin: PROXY_ORIGIN } = await proxy.start();
    record("live_sse_proxy_start", "PASS", `Listening on ${PROXY_ORIGIN}`);

    // 3. Launch Headless Chrome with fresh temp profile
    const chromeBin = findChromeBinary();
    if (!chromeBin) {
      record("chrome_launch", "FAIL", "No local Chrome/Edge binary found");
      process.exitCode = 1;
      return;
    }
    const cdpPort = await getFreePort();
    chromeProc = spawn(
      chromeBin,
      [
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        `--user-data-dir=${tempProfileDir}`,
        `--remote-debugging-port=${cdpPort}`,
        "--window-size=1440,900",
        "about:blank",
      ],
      { stdio: "ignore" },
    );

    const cdpReady = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 12000);
    if (!cdpReady) {
      record("chrome_launch", "FAIL", "Chrome CDP endpoint did not open");
      process.exitCode = 1;
      return;
    }
    const targets = await (
      await fetch(`http://127.0.0.1:${cdpPort}/json/list`)
    ).json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    cdp = new MiniCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    record("chrome_launch", "PASS", `${path.basename(chromeBin)} headless temp profile`);

    const pageErrors = [];
    const externalUrls = [];
    cdp.on("Runtime.exceptionThrown", (ev) => {
      pageErrors.push(
        ev.exceptionDetails?.exception?.description ||
          ev.exceptionDetails?.text ||
          "Uncaught exception",
      );
    });
    cdp.on("Network.requestWillBeSent", (ev) => {
      try {
        const u = new URL(ev.request.url);
        if (
          u.protocol.startsWith("http") &&
          u.hostname !== "127.0.0.1" &&
          u.hostname !== "localhost"
        ) {
          externalUrls.push(ev.request.url);
        }
      } catch {
        // ignore data:/blob:/about:
      }
    });

    const fillInput = async (testId, value) => {
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="${testId}"]'));`,
        15000,
        testId,
      );
      await evalJs(
        cdp,
        `const el = document.querySelector('[data-testid="${testId}"]');
         Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, ${JSON.stringify(value)});
         el.dispatchEvent(new Event("input", { bubbles: true }));`,
      );
      await waitFor(
        cdp,
        `return document.querySelector('[data-testid="${testId}"]')?.value === ${JSON.stringify(value)};`,
        8000,
        `${testId} value`,
      );
    };

    const clickSelector = async (selector, label = selector) => {
      await waitFor(
        cdp,
        `const el = document.querySelector(${JSON.stringify(selector)});
         return Boolean(el && !el.disabled);`,
        15000,
        label,
      );
      await evalJs(
        cdp,
        `const el = document.querySelector(${JSON.stringify(selector)});
         el.scrollIntoView({ block: "center", behavior: "instant" });
         el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, view: window }));`,
      );
    };

    // Navigate to /app/chat through our local proxy
    await cdp.send("Page.navigate", { url: `${PROXY_ORIGIN}/app/chat` });
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="chat-composer-input"]'));`,
      20000,
      "chat composer ready",
    );

    // =========================================================================
    // TEST 1: Split SSE frames update UI BEFORE stream closes + allowlist/guard
    // =========================================================================
    await fillInput("chat-composer-input", "Kiểm tra tiến độ SSE trực tiếp theo từng khung.");
    await clickSelector('[data-testid="chat-send-btn"]', "send turn 1");

    const conn1 = await waitUntil(
      () => proxy.state.sseConnections.find((c) => c.runId === "run_live_1"),
      12000,
      "SSE connection #1 for run_live_1",
    );
    assert.equal(conn1.method, "GET", "SSE #1 must be GET");
    assert.equal(conn1.after, "0", "SSE #1 must start at after=0");
    assert.equal(conn1.live, "true", "SSE #1 must request live=true");
    assert.equal(conn1.lastEventIdHeader, null, "SSE #1 must not send Last-Event-ID");

    // Emit heartbeat comment + first real frame while HOLDING stream #1 open
    conn1.write(": heartbeat\n\n");
    conn1.sendEvent(1, {
      event_id: 1,
      run_id: "run_live_1",
      type: "sources.ready",
    });

    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đã chọn ngữ cảnh tài liệu") || t.includes("Document context selected");`,
      10000,
      "sources.ready step before stream close",
    );
    assert.equal(conn1.closed, false, "Stream #1 MUST still be open when UI updates for frame 1");

    // Verify elapsed counter exists and is isolated from aria-live="polite"
    const elapsedCheck = await evalJs(
      cdp,
      `const el = document.querySelector('[data-testid="chat-run-elapsed"]');
       const liveEl = document.querySelector('[data-testid="chat-run-current-step"]');
       return {
         hasElapsed: Boolean(el),
         elapsedAriaHidden: el?.getAttribute("aria-hidden"),
         elapsedAriaLive: el?.getAttribute("aria-live"),
         elapsedInsidePolite: Boolean(el?.closest('[aria-live="polite"]')),
         stepInsidePolite: Boolean(liveEl?.closest('[aria-live="polite"]')),
       };`,
    );
    assert.equal(elapsedCheck.hasElapsed, true, "Elapsed seconds indicator must render");
    assert.equal(elapsedCheck.elapsedAriaHidden, "true", "Elapsed indicator must be aria-hidden");
    assert.equal(elapsedCheck.elapsedAriaLive, "off", "Elapsed indicator must set aria-live=off");
    assert.equal(elapsedCheck.stepInsidePolite, true, "Current step must be inside aria-live=polite");

    // Emit wrong run_id, ignored usage.updated, unknown event with forbidden thought/delta,
    // and valid review.step.1 while STILL holding stream #1 open!
    conn1.sendEvent(2, {
      event_id: 2,
      run_id: "run_other_999",
      type: "run.failed",
    });
    conn1.sendEvent(2, {
      event_id: 2,
      run_id: "run_live_1",
      type: "usage.updated",
      tokens: 999,
    });
    conn1.sendEvent(3, {
      event_id: 3,
      run_id: "run_live_1",
      type: "secret.thought",
      delta: "FORBIDDEN_DELTA_THOUGHT",
      text: "FORBIDDEN_RAW_THOUGHT",
    });
    conn1.sendEvent(4, {
      event_id: 4,
      run_id: "run_live_1",
      type: "review.step.1",
    });

    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đang tìm dẫn chứng") || t.includes("Finding evidence");`,
      10000,
      "review.step.1 before stream close",
    );
    assert.equal(conn1.closed, false, "Stream #1 MUST still be open when UI updates for frame 4");

    // Expand live steps and verify allowlist filtering + zero forbidden strings
    await clickSelector('[data-testid="chat-run-activity-toggle"]', "expand live steps");
    const liveStepCheck = await evalJs(
      cdp,
      `const stepNodes = Array.from(document.querySelectorAll('[data-testid="chat-run-activity-step"]'));
       const types = stepNodes.map((n) => n.getAttribute("data-event-type"));
       const toggleText = document.querySelector('[data-testid="chat-run-activity-toggle"]')?.textContent || "";
       const reviewStepText = stepNodes.find((n) => n.getAttribute("data-event-type") === "review.step.1")?.textContent || "";
       const bodyText = document.body.innerText || "";
       return {
         types,
         toggleText,
         reviewHasToolBadge: reviewStepText.includes("Công cụ") || reviewStepText.includes("Tool"),
         leakedThought: bodyText.includes("FORBIDDEN_DELTA_THOUGHT") || bodyText.includes("FORBIDDEN_RAW_THOUGHT"),
         leakedRawEvent: bodyText.includes("secret.thought") || bodyText.includes("usage.updated"),
       };`,
    );
    assert.deepEqual(
      liveStepCheck.types,
      ["sources.ready", "review.step.1"],
      "Only allowlisted steps for the active run may appear",
    );
    assert.equal(
      liveStepCheck.toggleText.includes("công cụ") || liveStepCheck.toggleText.includes("tool"),
      false,
      "Step counter must show only step count, never a tool count",
    );
    assert.equal(
      liveStepCheck.reviewHasToolBadge,
      false,
      "review.step.* must be treated as review stages, not tool calls",
    );
    assert.equal(liveStepCheck.leakedThought, false, "Must never display unvalidated delta/thoughts");
    assert.equal(liveStepCheck.leakedRawEvent, false, "Must never display raw/ignored event names");

    record(
      "live_split_frames_before_eof",
      "PASS",
      "UI updated per frame before EOF; wrong run, usage.updated, and forbidden deltas blocked",
    );

    // =========================================================================
    // TEST 2: Mid-stream drop -> GET status recovery + GET reconnect + dedup + final reply
    // =========================================================================
    const statusGetsBeforeDrop = proxy.state.runStatusGets.filter(
      (g) => g.runId === "run_live_1",
    ).length;

    // Simulate an abrupt network drop mid-stream while run_live_1 is still running
    conn1.destroy();

    const conn2 = await waitUntil(
      () => {
        const list = proxy.state.sseConnections.filter((c) => c.runId === "run_live_1");
        return list.length >= 2 ? list[1] : null;
      },
      12000,
      "SSE reconnect #2 for run_live_1",
    );

    const statusGetsAfterDrop = proxy.state.runStatusGets.filter(
      (g) => g.runId === "run_live_1",
    ).length;
    assert.ok(
      statusGetsAfterDrop > statusGetsBeforeDrop,
      "Must call authoritative GET /runs/run_live_1 after stream drop",
    );
    assert.equal(conn2.method, "GET", "Reconnect must be GET only");
    assert.equal(conn2.after, "4", "Reconnect must resume from after=4");
    assert.equal(conn2.live, "true", "Reconnect must include live=true");
    assert.equal(conn2.lastEventIdHeader, "4", "Reconnect must send Last-Event-ID: 4");
    assert.equal(
      proxy.state.turnPostsByConv.get("conv_live_1"),
      1,
      "Reconnect must NOT send a second POST /turns",
    );

    // Replay duplicate event_id=4, then emit event_id=5, then complete run & add validated reply
    conn2.sendEvent(4, {
      event_id: 4,
      run_id: "run_live_1",
      type: "review.step.1",
    });
    conn2.sendEvent(5, {
      event_id: 5,
      run_id: "run_live_1",
      type: "review.step.2",
    });

    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đang kiểm tra đối chiếu") || t.includes("Checking evidence");`,
      10000,
      "review.step.2 after reconnect",
    );

    const finalReplyText =
      "Câu trả lời đã xác minh sau khi nối lại luồng SSE trực tiếp.";
    proxy.state.addAssistantMessage("conv_live_1", "run_live_1", finalReplyText);
    proxy.state.setRunStatus("run_live_1", "completed");

    conn2.sendEvent(6, {
      event_id: 6,
      run_id: "run_live_1",
      type: "run.completed",
    });
    conn2.end();

    await waitFor(
      cdp,
      `const live = document.querySelector('[data-testid="chat-run-progress"]');
       const msgs = document.querySelectorAll('[data-testid="chat-message-assistant"]');
       return !live && msgs.length === 1 && (msgs[0].innerText || "").includes(${JSON.stringify(finalReplyText)});`,
      12000,
      "final validated reply rendered and live indicator collapsed",
    );

    // Verify completed summary is collapsed by default, then expand and verify deduplicated steps
    const summaryBeforeExpand = await evalJs(
      cdp,
      `const toggle = document.querySelector('[data-testid="chat-run-activity-summary-toggle"]');
       return {
         exists: Boolean(toggle),
         expanded: toggle?.getAttribute("aria-expanded"),
       };`,
    );
    assert.equal(summaryBeforeExpand.exists, true, "Completed activity summary must render");
    assert.equal(
      summaryBeforeExpand.expanded,
      "false",
      "Completed activity summary must be collapsed by default",
    );

    await clickSelector(
      '[data-testid="chat-run-activity-summary-toggle"]',
      "expand completed summary",
    );
    const completedStepTypes = await evalJs(
      cdp,
      `return Array.from(document.querySelectorAll('[data-testid="chat-run-activity-summary"] [data-testid="chat-run-activity-step"]'))
         .map((n) => n.getAttribute("data-event-type"));`,
    );
    assert.deepEqual(
      completedStepTypes,
      ["sources.ready", "review.step.1", "review.step.2", "run.completed"],
      "Replayed event_id=4 must be deduplicated cleanly",
    );
    assert.equal(
      proxy.state.turnPostsByConv.get("conv_live_1"),
      1,
      "Total POST /turns for conv_live_1 must remain strictly 1",
    );

    record(
      "live_reconnect_dedup_and_final_reply",
      "PASS",
      "Drop -> GET status -> GET ?after=4&live=true + Last-Event-ID:4 -> deduped -> validated reply (1 POST)",
    );

    // =========================================================================
    // TEST 3: Abort live SSE immediately on switching conversations
    // =========================================================================
    await clickSelector('[data-testid="chat-new-btn"]', "new chat button");
    await waitFor(
      cdp,
      `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length === 0;`,
      10000,
      "cleared messages on new chat",
    );

    await fillInput("chat-composer-input", "Kiểm tra hủy luồng SSE khi chuyển hội thoại.");
    await clickSelector('[data-testid="chat-send-btn"]', "send turn 2");

    const conn3 = await waitUntil(
      () => proxy.state.sseConnections.find((c) => c.runId === "run_live_2"),
      12000,
      "SSE connection for run_live_2",
    );
    conn3.sendEvent(1, {
      event_id: 1,
      run_id: "run_live_2",
      type: "run.started",
    });

    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đã tiếp nhận yêu cầu") || t.includes("Request started");`,
      10000,
      "run.started live for run_live_2",
    );
    assert.equal(conn3.closed, false, "Stream #3 must be open before switching");

    // Switch back to conv_live_1 via sidebar while run_live_2 is still streaming
    await clickSelector(
      '[data-testid="chat-history-item"][data-conversation-id="conv_live_1"] button',
      "switch to conv_live_1",
    );

    await Promise.race([
      conn3.closedPromise,
      sleep(8000).then(() => {
        throw new Error("Timed out waiting for browser to abort run_live_2 SSE stream");
      }),
    ]);
    assert.equal(
      conn3.abortedByClient,
      true,
      "Browser must abort active SSE stream on conversation switch",
    );

    await waitFor(
      cdp,
      `const live = document.querySelector('[data-testid="chat-run-progress"]');
       const msgs = document.querySelectorAll('[data-testid="chat-message-assistant"]');
       return !live && msgs.length === 1 && (msgs[0].innerText || "").includes(${JSON.stringify(finalReplyText)});`,
      10000,
      "conv_live_1 loaded with live indicator cleared",
    );

    const run2SseCountAtSwitch = proxy.state.sseConnections.filter(
      (c) => c.runId === "run_live_2",
    ).length;
    const run2StatusCountAtSwitch = proxy.state.runStatusGets.filter(
      (g) => g.runId === "run_live_2",
    ).length;

    await sleep(1500);

    assert.equal(
      proxy.state.sseConnections.filter((c) => c.runId === "run_live_2").length,
      run2SseCountAtSwitch,
      "No new SSE requests for run_live_2 after switching conversations",
    );
    assert.equal(
      proxy.state.runStatusGets.filter((g) => g.runId === "run_live_2").length,
      run2StatusCountAtSwitch,
      "No new GET /runs/run_live_2 status polls after switching conversations",
    );
    assert.equal(
      proxy.state.getTotalTurnPosts(),
      2,
      "Total POST /turns across entire QA must remain strictly 2",
    );

    record(
      "live_abort_on_conversation_switch",
      "PASS",
      "SSE aborted cleanly on switch; 0 post-switch polls/reconnects for run_live_2",
    );

    // =========================================================================
    // TEST 4: Approved research (POST /decisions?background=true -> 202 running)
    //         watches live research.started -> research.completed & analysis.queued/started
    // =========================================================================
    await clickSelector('[data-testid="chat-new-btn"]', "new chat for approval test");
    await waitFor(
      cdp,
      `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length === 0;`,
      10000,
      "cleared messages before approval test",
    );

    await fillInput("chat-composer-input", "Thực hiện nghiên cứu cần duyệt về sinh thái ven biển.");
    await clickSelector('[data-testid="chat-send-btn"]', "send turn 3");

    const conn4 = await waitUntil(
      () => proxy.state.sseConnections.find((c) => c.runId === "run_live_3"),
      12000,
      "SSE connection #1 for run_live_3",
    );
    conn4.sendEvent(1, {
      event_id: 1,
      run_id: "run_live_3",
      type: "run.started",
    });
    proxy.state.setRunApproval("run_live_3", {
      action_id: "act_research_1",
      revision: 1,
      kind: "external_search",
      query: "coastal ecology",
      title: "Xác nhận tra cứu nguồn ngoài",
    });
    conn4.sendEvent(2, {
      event_id: 2,
      run_id: "run_live_3",
      type: "approval.required",
    });
    conn4.end();

    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="chat-approval-card"]')) &&
              Boolean(document.querySelector('[data-testid="chat-approve-btn"]')) &&
              !document.querySelector('[data-testid="chat-run-progress"]');`,
      12000,
      "approval card rendered for run_live_3",
    );

    await clickSelector('[data-testid="chat-approve-btn"]', "approve background research");

    const decisionPost = await waitUntil(
      () => proxy.state.decisionPosts.find((d) => d.runId === "run_live_3"),
      10000,
      "POST /decisions?background=true for run_live_3",
    );
    assert.equal(
      decisionPost.background,
      "true",
      "Approve must opt into POST /runs/{id}/decisions?background=true",
    );
    assert.equal(decisionPost.body?.decision, "approve", "Decision body must be approve");

    const conn5 = await waitUntil(
      () => {
        const list = proxy.state.sseConnections.filter((c) => c.runId === "run_live_3");
        return list.length >= 2 ? list[1] : null;
      },
      12000,
      "live SSE resume after 202 approve for run_live_3",
    );
    assert.equal(conn5.method, "GET", "Post-approval SSE must be GET");
    assert.equal(conn5.after, "2", "Post-approval SSE must resume from after=2");
    assert.equal(conn5.live, "true", "Post-approval SSE must request live=true");
    assert.equal(conn5.lastEventIdHeader, "2", "Post-approval SSE must send Last-Event-ID: 2");

    // Emit live research.started -> research.completed -> analysis.queued -> analysis.started BEFORE EOF
    conn5.sendEvent(3, {
      event_id: 3,
      run_id: "run_live_3",
      type: "research.started",
    });
    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đang tra cứu thư mục nguồn ngoài") || t.includes("Searching external bibliography");`,
      10000,
      "research.started live before stream close",
    );
    assert.equal(conn5.closed, false, "Stream must remain open during research.started");

    conn5.sendEvent(4, {
      event_id: 4,
      run_id: "run_live_3",
      type: "research.completed",
    });
    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đã xong tra cứu nguồn ngoài") || t.includes("External bibliography complete");`,
      10000,
      "research.completed live before stream close",
    );

    conn5.sendEvent(5, {
      event_id: 5,
      run_id: "run_live_3",
      type: "analysis.queued",
    });
    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đang chờ sandbox nhận việc") || t.includes("Waiting for sandbox worker");`,
      10000,
      "analysis.queued live copy",
    );

    conn5.sendEvent(6, {
      event_id: 6,
      run_id: "run_live_3",
      type: "analysis.started",
    });
    await waitFor(
      cdp,
      `const t = document.querySelector('[data-testid="chat-run-current-step"]')?.textContent || "";
       return t.includes("Đang chạy tính toán cục bộ") || t.includes("Running sandbox calculation");`,
      10000,
      "analysis.started live copy",
    );
    assert.equal(conn5.closed, false, "Stream must remain open during analysis.started");

    // Verify live toggle displays step count only (no misleading tool count) while tool rows keep tool icons
    await clickSelector('[data-testid="chat-run-activity-toggle"]', "expand approved run steps");
    const approvedLiveUi = await evalJs(
      cdp,
      `const toggleText = document.querySelector('[data-testid="chat-run-activity-toggle"]')?.textContent || "";
       const researchRow = document.querySelector('[data-testid="chat-run-activity-step"][data-event-type="research.started"]');
       const analysisRow = document.querySelector('[data-testid="chat-run-activity-step"][data-event-type="analysis.started"]');
       return {
         toggleText,
         researchHasToolIcon: Boolean(researchRow?.querySelector("svg")) && ((researchRow?.textContent || "").includes("Công cụ") || (researchRow?.textContent || "").includes("Tool")),
         analysisHasToolIcon: Boolean(analysisRow?.querySelector("svg")) && ((analysisRow?.textContent || "").includes("Công cụ") || (analysisRow?.textContent || "").includes("Tool")),
       };`,
    );
    assert.equal(
      approvedLiveUi.toggleText.includes("công cụ") || approvedLiveUi.toggleText.includes("tool"),
      false,
      "Live toggle must show step count only, never start+end double-counted tools",
    );
    assert.equal(approvedLiveUi.researchHasToolIcon, true, "research.started row keeps tool icon");
    assert.equal(approvedLiveUi.analysisHasToolIcon, true, "analysis.started row keeps tool icon");

    const approvedReplyText =
      "Kết quả tra cứu nguồn ngoài đã duyệt và xác minh hoàn tất.";
    proxy.state.addAssistantMessage("conv_live_3", "run_live_3", approvedReplyText);
    proxy.state.setRunStatus("run_live_3", "completed");
    conn5.sendEvent(7, {
      event_id: 7,
      run_id: "run_live_3",
      type: "run.completed",
    });
    conn5.end();

    await waitFor(
      cdp,
      `const live = document.querySelector('[data-testid="chat-run-progress"]');
       const msgs = document.querySelectorAll('[data-testid="chat-message-assistant"]');
       return !live && msgs.length === 1 && (msgs[0].innerText || "").includes(${JSON.stringify(approvedReplyText)});`,
      12000,
      "approved research final validated reply rendered",
    );

    const approvedSummaryText = await evalJs(
      cdp,
      `return document.querySelector('[data-testid="chat-run-activity-summary-toggle"]')?.textContent || "";`,
    );
    assert.equal(
      approvedSummaryText.includes("công cụ") || approvedSummaryText.includes("tool"),
      false,
      "Completed summary must show step count only",
    );
    assert.equal(
      proxy.state.turnPostsByConv.get("conv_live_3"),
      1,
      "Approved research must NOT send an extra POST /turns",
    );
    assert.equal(
      proxy.state.getTotalTurnPosts(),
      3,
      "Total POST /turns across entire QA must remain strictly 3",
    );

    record(
      "live_approved_research_background_decision",
      "PASS",
      "POST /decisions?background=true (202) -> live research.started/completed & analysis.queued/started -> final reply",
    );

    // =========================================================================
    // TEST 5: Zero uncaught page errors and zero external requests
    // =========================================================================
    assert.equal(
      pageErrors.length,
      0,
      `Unexpected page errors: ${pageErrors.join(" | ")}`,
    );
    assert.equal(
      externalUrls.length,
      0,
      `Unexpected external requests: ${externalUrls.join(", ")}`,
    );
    record("zero_page_errors_and_external_requests", "PASS");
  } catch (err) {
    record("live_qa_error", "FAIL", err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  } finally {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    killTree(chromeProc);
    killTree(nextProc);
    if (proxy) {
      await proxy.close().catch(() => {});
    }
    await sleep(300);
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    const failed = results.filter((r) => r.status === "FAIL").length;
    console.log(
      `\nSummary: ${results.filter((r) => r.status === "PASS").length} passed, ${failed} failed`,
    );
    if (failed > 0) process.exitCode = 1;
  }
}

void main();
