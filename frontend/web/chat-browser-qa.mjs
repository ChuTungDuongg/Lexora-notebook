#!/usr/bin/env node
/**
 * LEXORA-CHAT-v1 Live Integration & Headless Browser QA (Chrome/Edge CDP)
 * - Default mode: runs full live integration QA against LEXORA_API_ORIGIN (default http://127.0.0.1:8126)
 * - Render-only mode (`--render-only`): replays public synthetic ChatBlock fixtures from
 *   LEXORA_CHAT_RENDER_FIXTURE via CDP Fetch interception on GET /messages (0 POST /turns, 0 paid inference)
 * - --lesson-only exercises the CI/CD lesson against the simulated server.
 * - --proposals-only requires python -m scripts.chat_ui_qa (isolated local fixtures).
 * - Uses a NEW temporary Chrome profile (cleaned up on exit)
 * - Never prints cookies, CSRF tokens, or secrets
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import zlib from "node:zlib";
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
    await sleep(400);
  }
  return false;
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
    await sleep(250);
  }
  throw new Error(`Timeout waiting for ${label}`);
}

async function navigate(cdp, url) {
  await cdp.send("Page.navigate", { url });
  await sleep(600);
  await waitFor(
    cdp,
    `return document.readyState === "complete" || document.readyState === "interactive";`,
    15000,
    `page ready (${url})`,
  );
}

// Generate a 100% CRC-valid 8x8 RGBA PNG using Node built-in zlib
function createTinyPngFile(dir) {
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1) {
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const typeBuf = Buffer.from(type, "ascii");
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  };

  const w = 8;
  const h = 8;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rawRows = [];
  for (let y = 0; y < h; y += 1) {
    const row = Buffer.alloc(1 + w * 4);
    row[0] = 0;
    for (let x = 0; x < w; x += 1) {
      const off = 1 + x * 4;
      row[off] = 53;
      row[off + 1] = 79;
      row[off + 2] = 196;
      row[off + 3] = 255;
    }
    rawRows.push(row);
  }
  const idat = zlib.deflateSync(Buffer.concat(rawRows));
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const png = Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  const filePath = path.join(dir, "qa-sample.png");
  fs.writeFileSync(filePath, png);
  return filePath;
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

async function main() {
  let nextProc = null;
  let chromeProc = null;
  let cdp = null;
  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexora-chat-qa-"));

  try {
    // 0. Check API health
    const apiOk = await waitForHttp(`${API_ORIGIN}/api/auth/providers`, 5000);
    if (!apiOk) {
      record("api_health", "FAIL", `Backend not reachable at ${API_ORIGIN}`);
      process.exitCode = 1;
      return;
    }
    record("api_health", "PASS", `Backend reachable at ${API_ORIGIN}`);

    // 1. Ensure Next.js Web on 127.0.0.1:3126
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
      record("web_server_start", "PASS", `Started Next.js clean build on ${WEB_ORIGIN}`);
    } else {
      record("web_server_start", "PASS", `Reused running Next.js on ${WEB_ORIGIN}`);
    }

    // 2. Launch Headless Chrome with fresh temp profile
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
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    cdp = new MiniCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");
    await cdp.send("DOM.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    record("chrome_launch", "PASS", `${path.basename(chromeBin)} headless temp profile`);

    // Track network calls (strictly sanitized: URL path + method + parsed body keys/fields, NEVER headers/cookies/tokens)
    const networkEvents = [];
    const externalUrls = [];
    const pageErrors = [];
    cdp.on("Network.requestWillBeSent", (ev) => {
      try {
        const u = new URL(ev.request.url);
        if (u.hostname !== "127.0.0.1" && u.hostname !== "localhost") {
          externalUrls.push(ev.request.url);
        }
        if (u.pathname.startsWith("/api/")) {
          let parsedBody = null;
          if (ev.request.postData && ev.request.postData.startsWith("{")) {
            try {
              parsedBody = JSON.parse(ev.request.postData);
            } catch {
              // non-json
            }
          }
          networkEvents.push({
            requestId: ev.requestId,
            method: ev.request.method,
            path: u.pathname + u.search,
            hasIdempotencyKey: Boolean(
              ev.request.headers?.["Idempotency-Key"] ||
                ev.request.headers?.["idempotency-key"],
            ),
            body: parsedBody,
            status: null,
          });
        }
      } catch {
        // ignore
      }
    });
    cdp.on("Network.responseReceived", (ev) => {
      const item = networkEvents.find((x) => x.requestId === ev.requestId);
      if (item) item.status = ev.response.status;
    });
    cdp.on("Runtime.exceptionThrown", (ev) => {
      pageErrors.push(
        ev.exceptionDetails?.exception?.description ||
          ev.exceptionDetails?.text ||
          "Unhandled exception",
      );
    });

    const countTurnPosts = () =>
      networkEvents.filter(
        (e) => e.method === "POST" && /\/api\/chat\/conversations\/[^/]+\/turns$/.test(e.path),
      ).length;
    const countLegacyQaPosts = () =>
      networkEvents.filter(
        (e) => e.method === "POST" && e.path === "/api/qa/answers",
      ).length;

    // 3. Login via Dev IdP as minh.nguyen@lexora.local
    await navigate(
      cdp,
      `${WEB_ORIGIN}/api/auth/login?account=minh.nguyen%40lexora.local&next=%2Fapp%2Fchat`,
    );
    await waitFor(
      cdp,
      `return window.location.pathname.startsWith("/app/chat") && Boolean(document.querySelector('[data-testid="chat-surface-full"], [data-testid="chat-capabilities-unavailable"]'));`,
      20000,
      "authenticated /app/chat render",
    );

    // Fetch capabilities inside browser session to inspect actual server flags
    const caps = await evalJs(
      cdp,
      `const r = await fetch("/api/chat/capabilities", { credentials: "include", cache: "no-store" });
       return { status: r.status, data: r.ok ? await r.json() : null };`,
    );
    if (caps.status !== 200 || !caps.data?.enabled) {
      record(
        "capabilities_live",
        "FAIL",
        `GET /api/chat/capabilities returned status=${caps.status}, enabled=${caps.data?.enabled}`,
      );
      process.exitCode = 1;
      return;
    }
    const features = caps.data.features || {};
    record(
      "capabilities_live",
      "PASS",
      `enabled=${caps.data.enabled} simulated=${caps.data.is_simulated} models=${caps.data.models.map((m) => m.id).join(",")} features=${Object.entries(features).filter(([, v]) => v).map(([k]) => k).join(",")}`,
    );

    // Verify regenerate & branching buttons are NOT exposed if unsupported
    const unsupportedCheck = await evalJs(
      cdp,
      `return {
        hasTopNavChat: Boolean(document.querySelector('[data-testid="top-nav-chat-link"]')),
        hasComposer: Boolean(document.querySelector('[data-testid="chat-composer-input"]')),
        hasExtSearchToggle: Boolean(document.querySelector('[data-testid="chat-external-search-toggle"]')),
      };`,
    );
    record(
      "capability_gating_initial",
      unsupportedCheck.hasTopNavChat &&
        unsupportedCheck.hasComposer &&
        unsupportedCheck.hasExtSearchToggle === Boolean(features.external_search)
        ? "PASS"
        : "FAIL",
      JSON.stringify(unsupportedCheck),
    );

    if (process.argv.includes("--lesson-only") || process.argv.includes("--proposals-only")) {
      if (caps.data.is_simulated !== true || API_ORIGIN !== EXPECTED_LOCAL_API_ORIGIN) {
        throw new Error("Interaction QA requires local simulated services");
      }
      const { testInteractions } = await import("./chat-interactions-qa.mjs");
      await testInteractions({
        cdp, evalJs, waitFor, networkEvents, countTurnPosts, countLegacyQaPosts, record,
        mode: process.argv.includes("--lesson-only") ? "lesson" : "proposals",
      });
      record("zero_uncaught_page_errors", pageErrors.length === 0 ? "PASS" : "FAIL");
      if (results.some(r => r.status === "FAIL")) process.exitCode = 1;
      return;
    }

    if (caps.data.is_simulated !== true) {
      record(
        "simulated_api_guard",
        "FAIL",
        `Full QA requires a simulated API (refused to send turns to ${API_ORIGIN} with is_simulated=${caps.data.is_simulated})`,
      );
      process.exitCode = 1;
      return;
    }

    // 4. Send a normal Vietnamese text turn -> verify 1 POST /turns, idempotency key, completion, reload persistence
    const turnsBefore = countTurnPosts();
    await evalJs(
      cdp,
      `const ta = document.querySelector('[data-testid="chat-composer-input"]');
       const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
       setter.call(ta, "Xin chào, hãy tóm tắt ngắn gọn cách đọc biểu đồ.");
       ta.dispatchEvent(new Event("input", { bubbles: true }));`,
    );
    await sleep(150);
    await evalJs(
      cdp,
      `document.querySelector('[data-testid="chat-send-btn"]').click();`,
    );

    await waitFor(
      cdp,
      `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length >= 1 && !document.querySelector('[data-testid="chat-run-progress"]');`,
      20000,
      "first assistant message completion",
    );
    const turnsAfterFirst = countTurnPosts();
    const firstTurnReq = networkEvents.find(
      (e) => e.method === "POST" && /\/api\/chat\/conversations\/[^/]+\/turns$/.test(e.path),
    );
    const convUrl = await evalJs(cdp, `return window.location.pathname;`);
    const convIdMatch = convUrl.match(/\/app\/chat\/([^/?#]+)/);
    const convIdA = convIdMatch ? decodeURIComponent(convIdMatch[1]) : null;
    const regAndBranchCheck = await evalJs(
      cdp,
      `return {
        regenBtns: document.querySelectorAll('[data-testid="chat-regenerate-btn"]').length,
        branchBtns: document.querySelectorAll('[data-testid="chat-edit-branch-btn"]').length,
      };`,
    );
    record(
      "text_turn_single_charge",
      turnsAfterFirst - turnsBefore === 1 &&
        Boolean(firstTurnReq?.hasIdempotencyKey) &&
        Boolean(convIdA) &&
        (Boolean(features.regenerate) || regAndBranchCheck.regenBtns === 0) &&
        (Boolean(features.branching) || regAndBranchCheck.branchBtns === 0)
        ? "PASS"
        : "FAIL",
      `turnPosts=${turnsAfterFirst - turnsBefore}, idempotency=${firstTurnReq?.hasIdempotencyKey}, conv=${convIdA}, regenBtns=${regAndBranchCheck.regenBtns}, branchBtns=${regAndBranchCheck.branchBtns}`,
    );

    // Reload /app/chat/[id] -> verify 0 extra POST /turns and persisted messages
    const turnsBeforeReload = countTurnPosts();
    await navigate(cdp, `${WEB_ORIGIN}${convUrl}`);
    await waitFor(
      cdp,
      `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length >= 1;`,
      15000,
      "reloaded conversation messages",
    );
    const turnsAfterReload = countTurnPosts();
    record(
      "reload_zero_extra_charge",
      turnsAfterReload === turnsBeforeReload ? "PASS" : "FAIL",
      `extraTurnPosts=${turnsAfterReload - turnsBeforeReload}`,
    );

    // 5. Test Image-only send & attachment reload persistence
    if (features.attachments) {
      try {
        const pngPath = createTinyPngFile(tempProfileDir);
        const docNode = await cdp.send("DOM.getDocument", { depth: -1 });
        const fileInput = await cdp.send("DOM.querySelector", {
          nodeId: docNode.root.nodeId,
          selector: 'input[type="file"][accept="image/*"]',
        });
        if (!fileInput?.nodeId) {
          throw new Error("Image file input not found");
        }
        await cdp.send("DOM.setFileInputFiles", {
          nodeId: fileInput.nodeId,
          files: [pngPath],
        });
        const chipStatus = await waitFor(
          cdp,
          `const chip = document.querySelector('[data-testid="chat-attachment-chip"]');
           if (!chip) return false;
           const st = chip.getAttribute("data-status");
           if (st === "ready" || st === "error") return { status: st, text: chip.textContent };
           return false;`,
          15000,
          "attachment upload settled",
        );
        if (chipStatus.status !== "ready") {
          const attReq = [...networkEvents]
            .reverse()
            .find((e) => e.path.startsWith("/api/chat/attachments"));
          throw new Error(
            `Attachment chip status=${chipStatus.status} (${chipStatus.text}), apiStatus=${attReq?.status}`,
          );
        }
        const sendEnabledImageOnly = await evalJs(
          cdp,
          `const btn = document.querySelector('[data-testid="chat-send-btn"]');
           return Boolean(btn && !btn.disabled);`,
        );
        const turnsBeforeImg = countTurnPosts();
        const prevAssistCount = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevAssistCount} && !document.querySelector('[data-testid="chat-run-progress"]');`,
          20000,
          "image-only assistant reply",
        );
        // Reload and verify attachment image renders with naturalWidth > 0
        await navigate(cdp, `${WEB_ORIGIN}${convUrl}`);
        const imgLoaded = await waitFor(
          cdp,
          `const imgs = [...document.querySelectorAll('[data-testid="chat-message-user"] img')];
           return imgs.some((img) => img.complete && img.naturalWidth > 0);`,
          15000,
          "reloaded attachment image",
        );
        const imgTurnReq = [...networkEvents]
          .reverse()
          .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
        record(
          "image_only_and_reload",
          sendEnabledImageOnly &&
            countTurnPosts() - turnsBeforeImg === 1 &&
            imgLoaded &&
            imgTurnReq?.body?.confirm_images === undefined
            ? "PASS"
            : "FAIL",
          `sendEnabled=${sendEnabledImageOnly}, turnPosts=${countTurnPosts() - turnsBeforeImg}, reloadedImg=${imgLoaded}, mockNoConfirmFlag=${imgTurnReq?.body?.confirm_images === undefined}`,
        );
      } catch (err) {
        record("image_only_and_reload", "FAIL", err.message);
      }

      // 5b. Synthetic clipboard: image + text paste, duplicate image dedup, and non-fetch URL paste
      try {
        const pngB64 = fs
          .readFileSync(createTinyPngFile(tempProfileDir))
          .toString("base64");
        const countAttUploads = () =>
          networkEvents.filter(
            (e) => e.method === "POST" && e.path === "/api/chat/attachments",
          ).length;

        // 5b-1: Image + Text clipboard paste
        const attBeforeImgText = countAttUploads();
        await evalJs(
          cdp,
          `const b64 = ${JSON.stringify(pngB64)};
           const bin = atob(b64);
           const bytes = new Uint8Array(bin.length);
           for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
           const file = new File([bytes], "clip-one.png", { type: "image/png" });
           const dt = new DataTransfer();
           dt.items.add(file);
           dt.items.add("Chú thích dán kèm ảnh", "text/plain");
           const ta = document.querySelector('[data-testid="chat-composer-input"]');
           ta.focus();
           const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
           ta.dispatchEvent(ev);`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-attachment-chip"][data-status="ready"]').length === 1;`,
          12000,
          "clipboard image+text upload ready",
        );
        const imgTextDraft = await evalJs(
          cdp,
          `return document.querySelector('[data-testid="chat-composer-input"]')?.value || "";`,
        );
        const attDeltaImgText = countAttUploads() - attBeforeImgText;
        record(
          "clipboard_image_plus_text_paste",
          imgTextDraft.includes("Chú thích dán kèm ảnh") && attDeltaImgText === 1
            ? "PASS"
            : "FAIL",
          `draft="${imgTextDraft}", uploads=${attDeltaImgText}`,
        );

        // Clear attachment and draft before duplicate clipboard check
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-attachment-chip"] button')?.click();
           const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, "");
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(300);

        // 5b-2: Duplicate clipboard image items (2 identical PNGs in one paste -> strictly 1 upload)
        const attBeforeDup = countAttUploads();
        await evalJs(
          cdp,
          `const b64 = ${JSON.stringify(pngB64)};
           const bin = atob(b64);
           const bytes = new Uint8Array(bin.length);
           for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
           const f1 = new File([bytes], "dup.png", { type: "image/png" });
           const f2 = new File([bytes], "dup.png", { type: "image/png" });
           const dt = new DataTransfer();
           dt.items.add(f1);
           dt.items.add(f2);
           const ta = document.querySelector('[data-testid="chat-composer-input"]');
           ta.focus();
           ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-attachment-chip"][data-status="ready"]').length >= 1;`,
          12000,
          "duplicate clipboard upload ready",
        );
        await sleep(450);
        const dupChipCount = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-attachment-chip"]').length;`,
        );
        const dupUploads = countAttUploads() - attBeforeDup;
        record(
          "clipboard_duplicate_images_dedup",
          dupChipCount === 1 && dupUploads === 1 ? "PASS" : "FAIL",
          `chips=${dupChipCount}, uploads=${dupUploads}`,
        );

        // Clean up chip
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-attachment-chip"] button')?.click();`,
        );
        await sleep(250);

        // 5b-3: Non-fetch URL paste (must NOT fetch pasted image URL or upload attachment)
        const attBeforeUrl = countAttUploads();
        const extBeforeUrl = externalUrls.length;
        await evalJs(
          cdp,
          `const urlText = "https://example.invalid/never-fetch-qa.png";
           const dt = new DataTransfer();
           dt.items.add(urlText, "text/plain");
           const ta = document.querySelector('[data-testid="chat-composer-input"]');
           ta.focus();
           ta.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, urlText);
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(500);
        const urlNet = externalUrls
          .slice(extBeforeUrl)
          .filter((u) => u.includes("example.invalid"));
        const urlAttDelta = countAttUploads() - attBeforeUrl;
        const urlInComposer = await evalJs(
          cdp,
          `const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const v = ta?.value || "";
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, "");
           ta.dispatchEvent(new Event("input", { bubbles: true }));
           return v;`,
        );
        record(
          "clipboard_non_fetch_url_paste",
          urlInComposer.includes("example.invalid") &&
            urlNet.length === 0 &&
            urlAttDelta === 0
            ? "PASS"
            : "FAIL",
          `externalFetches=${urlNet.length}, attachmentUploads=${urlAttDelta}`,
        );
      } catch (err) {
        record("clipboard_paste_checks", "FAIL", err.message);
      }

      // 5c. Gated paid image confirmation (!caps.is_simulated -> dialog with count + 64000 cap, cancel=0 POSTs, confirm sends confirm_images:true)
      try {
        const paidCapsBody = JSON.stringify({
          ...caps.data,
          is_simulated: false,
          limits: {
            ...(caps.data.limits || {}),
            image_turn_tokens: 64000,
          },
        });
        const onFetchPaused = async (ev) => {
          try {
            if (ev.request.url.includes("/api/chat/capabilities")) {
              await cdp.send("Fetch.fulfillRequest", {
                requestId: ev.requestId,
                responseCode: 200,
                responseHeaders: [
                  { name: "Content-Type", value: "application/json" },
                  { name: "Cache-Control", value: "no-store" },
                ],
                body: Buffer.from(paidCapsBody, "utf8").toString("base64"),
              });
            } else {
              await cdp.send("Fetch.continueRequest", {
                requestId: ev.requestId,
              });
            }
          } catch {
            // ignore if fetch disabled mid-flight
          }
        };
        cdp.on("Fetch.requestPaused", onFetchPaused);
        await cdp.send("Fetch.enable", {
          patterns: [{ urlPattern: `*127.0.0.1:${WEB_PORT}/api/chat/capabilities*` }],
        });

        // Reload conversation so store loads !is_simulated capabilities
        await navigate(cdp, `${WEB_ORIGIN}${convUrl}`);
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-composer-input"]'));`,
          12000,
          "reloaded for paid image confirm test",
        );

        const pngPathPaid = createTinyPngFile(tempProfileDir);
        const docNodePaid = await cdp.send("DOM.getDocument", { depth: -1 });
        const fileInputPaid = await cdp.send("DOM.querySelector", {
          nodeId: docNodePaid.root.nodeId,
          selector: 'input[type="file"][accept="image/*"]',
        });
        await cdp.send("DOM.setFileInputFiles", {
          nodeId: fileInputPaid.nodeId,
          files: [pngPathPaid],
        });
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-attachment-chip"][data-status="ready"]'));`,
          12000,
          "paid image test attachment ready",
        );

        // Click Send -> must open confirmation dialog with count=1 and cap=64000, NOT send immediately
        const turnsBeforePaidCancel = countTurnPosts();
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-paid-image-confirm-dialog"]'));`,
          6000,
          "paid image confirmation dialog",
        );
        const dialogText = await evalJs(
          cdp,
          `return document.querySelector('[data-testid="chat-paid-image-confirm-dialog"]')?.innerText || "";`,
        );
        const hasCountAndCap =
          dialogText.includes("1") &&
          (dialogText.includes("64.000") ||
            dialogText.includes("64,000") ||
            dialogText.includes("64000"));

        // Click Cancel -> 0 POST /turns sent
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-paid-image-cancel-btn"]').click();`,
        );
        await sleep(300);
        const cancelZeroPosts = countTurnPosts() === turnsBeforePaidCancel;

        // Click Send again -> click Confirm -> verify confirm_images: true on POST /turns
        const beforePaidConfirmIdx = networkEvents.length;
        const prevPaidAssist = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-paid-image-confirm-btn"]'));`,
          6000,
          "paid confirm button visible",
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-paid-image-confirm-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevPaidAssist} && !document.querySelector('[data-testid="chat-run-progress"]');`,
          20000,
          "paid confirmed image turn reply",
        );

        const paidTurnReq = networkEvents
          .slice(beforePaidConfirmIdx)
          .find((e) => e.method === "POST" && /\/turns$/.test(e.path));

        await cdp.send("Fetch.disable");
        cdp.listeners.get("Fetch.requestPaused")?.delete(onFetchPaused);

        // Reload cleanly with real mock capabilities restored
        await navigate(cdp, `${WEB_ORIGIN}${convUrl}`);
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-composer-input"]'));`,
          12000,
          "restored real capabilities",
        );

        record(
          "paid_image_confirmation_gated",
          hasCountAndCap &&
            cancelZeroPosts &&
            paidTurnReq?.body?.confirm_images === true &&
            paidTurnReq?.body?.attachment_ids?.length === 1 &&
            paidTurnReq?.status >= 200 &&
            paidTurnReq?.status < 300
            ? "PASS"
            : "FAIL",
          `hasCountAndCap=${hasCountAndCap}, cancelZeroPosts=${cancelZeroPosts}, confirm_images=${paidTurnReq?.body?.confirm_images}, status=${paidTurnReq?.status}`,
        );
      } catch (err) {
        try {
          await cdp.send("Fetch.disable");
        } catch {
          // ignore
        }
        record("paid_image_confirmation_gated", "FAIL", err.message);
      }
    } else {
      record("image_only_and_reload", "SKIP", "attachments feature disabled by server");
    }

    // 6. Test Interactive Parameter Chart (Appendix F.2) + integer annotation.value + separate annotation.note
    if (features.interactive) {
      try {
        await evalJs(
          cdp,
          `const sel = document.querySelector('[data-testid="chat-visual-select"]');
           sel.value = "parameter_chart";
           sel.dispatchEvent(new Event("change", { bubbles: true }));
           const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, "Vẽ biểu đồ song song cho công việc xử lý.");
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(150);
        const prevCount = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevCount} && !document.querySelector('[data-testid="chat-run-progress"]');`,
          20000,
          "parameter_chart turn response",
        );
        const chartCheck = await evalJs(
          cdp,
          `const box = document.querySelector('[data-testid="chat-visual-parameter_chart"]');
           if (!box) return { found: false };
           const slider = box.querySelector('[data-testid="chat-chart-slider"]');
           const initialVal = box.querySelector('[data-testid="chat-chart-computed-value"]')?.textContent || "";
           const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
           setter.call(slider, "4");
           slider.dispatchEvent(new Event("input", { bubbles: true }));
           slider.dispatchEvent(new Event("change", { bubbles: true }));
           await new Promise((r) => setTimeout(r, 120));
           const updatedVal = box.querySelector('[data-testid="chat-chart-computed-value"]')?.textContent || "";
           box.querySelector('[data-testid="chat-chart-ask-selected-btn"]')?.click();
           await new Promise((r) => setTimeout(r, 100));
           document.querySelector('[data-testid="chat-quote-chip"] button')?.click();
           await new Promise((r) => setTimeout(r, 100));
           const noteInput = document.querySelector('[data-testid="chat-quote-note-input"]');
           if (noteInput) {
             const nSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
             nSetter.call(noteInput, "Kiểm tra mốc 4 luồng");
             noteInput.dispatchEvent(new Event("input", { bubbles: true }));
           }
           return { found: true, min: slider.min, max: slider.max, initialVal, updatedVal };`,
        );
        if (chartCheck.found) {
          await evalJs(
            cdp,
            `const ta = document.querySelector('[data-testid="chat-composer-input"]');
             const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
             setter.call(ta, "Giải thích mốc này.");
             ta.dispatchEvent(new Event("input", { bubbles: true }));`,
          );
          await sleep(100);
          const beforeIdx = networkEvents.length;
          const prevMsgs = await evalJs(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
          );
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-send-btn"]').click();`,
          );
          await waitFor(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevMsgs} && !document.querySelector('[data-testid="chat-run-progress"]');`,
            20000,
            "chart annotation follow-up reply",
          );
          const followReq = networkEvents
            .slice(beforeIdx)
            .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
          const ann = followReq?.body?.annotations?.[0];
          const validAnn =
            ann &&
            typeof ann.value === "number" &&
            ann.value === 4 &&
            ann.note === "Kiểm tra mốc 4 luồng";
          record(
            "parameter_chart_f2_and_annotation",
            chartCheck.min === "1" &&
              chartCheck.max === "8" &&
              chartCheck.initialVal !== chartCheck.updatedVal &&
              validAnn &&
              followReq?.status >= 200 &&
              followReq?.status < 300
              ? "PASS"
              : "FAIL",
            `slider=${chartCheck.min}..${chartCheck.max}, "${chartCheck.initialVal}" -> "${chartCheck.updatedVal}", status=${followReq?.status}, ann=${JSON.stringify(ann)}`,
          );

          // Regression check: local jobs count change, fallback table recalculation,
          // draft anchor "jobs_<N>_workers_4" without sending, and reset to original.
          const turnsBeforeJobs = countTurnPosts();
          const jobsCheck = await evalJs(
            cdp,
            `const box = document.querySelector('[data-testid="chat-visual-parameter_chart"]');
             if (!box) return { ok: false, reason: "no chart" };
             const valEl = box.querySelector('[data-testid="chat-chart-computed-value"]');
             const readoutEl = box.querySelector('[data-testid="chat-chart-readout-summary"]');
             const askBtn = box.querySelector('[data-testid="chat-chart-ask-selected-btn"]');
             const toggleDetails = box.querySelector('[data-testid="chat-chart-details-toggle"]');
             if (!valEl || !readoutEl || !askBtn || !toggleDetails) {
               return { ok: false, reason: "missing controls" };
             }
             const origVal = (valEl.textContent || "").trim();
             const origAnchor = askBtn.getAttribute("data-annotation-value");
             toggleDetails.click();
             await new Promise((r) => setTimeout(r, 80));
             const jobsInput = box.querySelector('[data-testid="chat-chart-jobs-input"]');
             const resetBtn = box.querySelector('[data-testid="chat-chart-jobs-reset"]');
             if (!jobsInput || !resetBtn) return { ok: false, reason: "details panel did not open" };
             const origJobs = Number(jobsInput.value);
             const customJobs = origJobs === 123 ? 125 : 123;
             const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
             setter.call(jobsInput, String(customJobs));
             jobsInput.dispatchEvent(new Event("input", { bubbles: true }));
             jobsInput.dispatchEvent(new Event("change", { bubbles: true }));
             await new Promise((r) => setTimeout(r, 100));
             const customVal = (valEl.textContent || "").trim();
             const customReadout = (readoutEl.textContent || "").trim();
             const customAnchor = askBtn.getAttribute("data-annotation-value");
             const expectedAnchor = "jobs_" + customJobs + "_workers_4";

             // Verify fallback table recalculates for custom jobs
             const fbToggle = box.querySelector('[data-testid="chat-visual-fallback-toggle"]');
             let tableRecalcOk = false;
             if (fbToggle) {
               fbToggle.click();
               await new Promise((r) => setTimeout(r, 80));
               const tableText = (box.querySelector("table")?.innerText || "") + " " + (box.innerText || "");
               tableRecalcOk = tableText.includes(String(customJobs)) && tableText.includes(customVal);
               fbToggle.click();
               await new Promise((r) => setTimeout(r, 80));
             }

             // Manually click Ask -> verify draft quote chip anchor WITHOUT sending
             box.querySelector('[data-testid="chat-chart-ask-selected-btn"]')?.click();
             await new Promise((r) => setTimeout(r, 100));
             const chips = [...document.querySelectorAll('[data-testid="chat-quote-chip"]')];
             const lastChip = chips[chips.length - 1];
             const draftAnchor = lastChip?.dataset?.annotationValue || null;
             // Remove the draft chip cleanly
             lastChip?.querySelector('button[aria-label*="Bỏ"], button[aria-label*="Remove"]')?.click();
             await new Promise((r) => setTimeout(r, 60));

             // Reset back to original jobs count
             box.querySelector('[data-testid="chat-chart-jobs-reset"]')?.click();
             await new Promise((r) => setTimeout(r, 100));
             const resetJobsVal = Number(box.querySelector('[data-testid="chat-chart-jobs-input"]')?.value);
             const resetComputedVal = (box.querySelector('[data-testid="chat-chart-computed-value"]')?.textContent || "").trim();
             const resetAnchor = box.querySelector('[data-testid="chat-chart-ask-selected-btn"]')?.getAttribute("data-annotation-value");
             return {
               ok:
                 origAnchor === "4" &&
                 customVal !== origVal &&
                 customReadout.length > 0 &&
                 customAnchor === expectedAnchor &&
                 draftAnchor === expectedAnchor &&
                 tableRecalcOk &&
                 resetJobsVal === origJobs &&
                 resetComputedVal === origVal &&
                 resetAnchor === "4",
               origJobs,
               customJobs,
               origVal,
               customVal,
               draftAnchor,
               expectedAnchor,
               tableRecalcOk,
               resetJobsVal,
               resetAnchor,
             };`,
          );
          record(
            "parameter_chart_jobs_override_reset_and_draft_anchor",
            jobsCheck.ok && countTurnPosts() === turnsBeforeJobs ? "PASS" : "FAIL",
            `${JSON.stringify(jobsCheck)}, extraPosts=${countTurnPosts() - turnsBeforeJobs}`,
          );
        } else {
          record(
            "parameter_chart_f2_and_annotation",
            "FAIL",
            "parameter_chart visual block not rendered",
          );
        }

        // Also verify process visual sends item.id string as annotation.value (not prose)
        await evalJs(
          cdp,
          `const sel = document.querySelector('[data-testid="chat-visual-select"]');
           sel.value = "process";
           sel.dispatchEvent(new Event("change", { bubbles: true }));
           const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, "Tạo sơ đồ quy trình 3 bước.");
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(100);
        const prevProcCount = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevProcCount} && !document.querySelector('[data-testid="chat-run-progress"]');`,
          20000,
          "process visual reply",
        );
        const procItemId = await evalJs(
          cdp,
          `const btn = document.querySelector('[data-testid="chat-visual-process"] [data-testid="chat-visual-element-btn"]');
           if (!btn) return null;
           const id = btn.getAttribute("data-visual-item-id");
           btn.click();
           return id;`,
        );
        if (procItemId) {
          const beforeProcAnn = networkEvents.length;
          await evalJs(
            cdp,
            `const ta = document.querySelector('[data-testid="chat-composer-input"]');
             const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
             setter.call(ta, "Hỏi về bước này.");
             ta.dispatchEvent(new Event("input", { bubbles: true }));`,
          );
          await sleep(100);
          const prevProc2 = await evalJs(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
          );
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-send-btn"]').click();`,
          );
          await waitFor(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevProc2} && !document.querySelector('[data-testid="chat-run-progress"]');`,
            20000,
            "process annotation follow-up",
          );
          const procFollow = networkEvents
            .slice(beforeProcAnn)
            .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
          const procAnn = procFollow?.body?.annotations?.[0];
          record(
            "process_item_id_annotation",
            procAnn?.value === procItemId &&
              procFollow?.status >= 200 &&
              procFollow?.status < 300
              ? "PASS"
              : "FAIL",
            `expected="${procItemId}", status=${procFollow?.status}, actual=${JSON.stringify(procAnn)}`,
          );
        } else {
          record("process_item_id_annotation", "SKIP", "process visual block not returned");
        }
      } catch (err) {
        record("interactive_visuals", "FAIL", err.message);
      }
    } else {
      record("parameter_chart_f2_and_annotation", "SKIP", "interactive feature disabled");
    }

    // 6b. Test text-quote ("Hỏi tiếp") Unicode code-point offsets & NO prose in annotation.value
    try {
      const beforeQuote = networkEvents.length;
      await evalJs(
        cdp,
        `const btns = [...document.querySelectorAll('[data-testid="chat-quote-msg-btn"]')];
         btns[btns.length - 1]?.click();`,
      );
      await sleep(120);
      await evalJs(
        cdp,
        `const ta = document.querySelector('[data-testid="chat-composer-input"]');
         const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
         setter.call(ta, "Giải thích thêm đoạn trích này.");
         ta.dispatchEvent(new Event("input", { bubbles: true }));`,
      );
      await sleep(100);
      const prevQCount = await evalJs(
        cdp,
        `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
      );
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="chat-send-btn"]').click();`,
      );
      await waitFor(
        cdp,
        `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevQCount} && !document.querySelector('[data-testid="chat-run-progress"]');`,
        20000,
        "text quote follow-up reply",
      );
      const qReq = networkEvents
        .slice(beforeQuote)
        .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
      const qAnn = qReq?.body?.annotations?.[0];
      const okQuote =
        qAnn &&
        typeof qAnn.start === "number" &&
        typeof qAnn.end === "number" &&
        qAnn.end > qAnn.start &&
        qAnn.value === undefined &&
        qReq?.status >= 200 &&
        qReq?.status < 300;
      record(
        "text_quote_unicode_offsets",
        okQuote ? "PASS" : "FAIL",
        `status=${qReq?.status}, ann=${JSON.stringify(qAnn)}`,
      );
    } catch (err) {
      record("text_quote_unicode_offsets", "FAIL", err.message);
    }

    // 7. Test Memory CRUD (if enabled)
    if (features.memory) {
      try {
        const memPre = await evalJs(
          cdp,
          `const r = await fetch("/api/chat/memory", { credentials: "include", cache: "no-store" });
           return { status: r.status, data: r.ok ? await r.json() : await r.text() };`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-open-memory-btn"]')?.click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-memory-panel"] [data-testid="chat-memory-input"]'));`,
          10000,
          "memory drawer open",
        );
        // If memory is disabled on the account, toggle it on first
        if (memPre?.data && memPre.data.enabled === false) {
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-memory-toggle"]')?.click();`,
          );
          await sleep(500);
        }
        const addCounterText = await evalJs(
          cdp,
          `return document.querySelector('[data-testid="chat-memory-add-counter"]')?.textContent || "";`,
        );
        const expectedLimitStr = `/${memPre.data?.item_limit ?? 500}`;
        // Test per-entry item_limit overflow disables Add button
        const overLimitDisabled = await evalJs(
          cdp,
          `const inp = document.querySelector('[data-testid="chat-memory-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(inp, "a".repeat(${(memPre.data?.item_limit ?? 500) + 10}));
           inp.dispatchEvent(new Event("input", { bubbles: true }));
           await new Promise((r) => setTimeout(r, 60));
           const dis = Boolean(document.querySelector('[data-testid="chat-memory-add-btn"]')?.disabled);
           setter.call(inp, "");
           inp.dispatchEvent(new Event("input", { bubbles: true }));
           return dis;`,
        );
        const beforeMemIdx = networkEvents.length;
        const memText = `Ưu tiên tiếng Việt ngắn gọn ${Date.now().toString(36).slice(-4)}`;
        await evalJs(
          cdp,
          `const inp = document.querySelector('[data-testid="chat-memory-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(inp, ${JSON.stringify(memText)});
           inp.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(120);
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-memory-add-btn"]').click();`,
        );
        const added = await waitFor(
          cdp,
          `const errEl = document.querySelector('[data-testid="chat-memory-error"]');
           if (errEl) return { error: errEl.textContent };
           const ok = [...document.querySelectorAll('[data-testid="chat-memory-item"]')].some((el) => el.textContent.includes(${JSON.stringify(memText)}));
           return ok ? { ok: true } : false;`,
          10000,
          "memory item added",
        );
        const memPost = networkEvents
          .slice(beforeMemIdx)
          .find((e) => e.method === "POST" && e.path === "/api/chat/memory");
        if (added.error) {
          throw new Error(
            `Memory error: ${added.error} (pre=${JSON.stringify({ status: memPre.status, enabled: memPre.data?.enabled, rev: memPre.data?.revision, used: memPre.data?.used_chars, limit: memPre.data?.limit_chars, itemLimit: memPre.data?.item_limit, items: memPre.data?.items?.length })}, postStatus=${memPost?.status})`,
          );
        }
        // Test edit with per-entry counter
        const editedText = `${memText} (đã sửa)`;
        await evalJs(
          cdp,
          `const item = [...document.querySelectorAll('[data-testid="chat-memory-item"]')].find((el) => el.textContent.includes(${JSON.stringify(memText)}));
           item?.querySelector('button[aria-label*="Sửa"], button[aria-label*="Edit"]')?.click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-memory-edit-input"]'));`,
          5000,
          "memory edit input",
        );
        const editCounterText = await evalJs(
          cdp,
          `const inp = document.querySelector('[data-testid="chat-memory-edit-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(inp, ${JSON.stringify(editedText)});
           inp.dispatchEvent(new Event("input", { bubbles: true }));
           await new Promise((r) => setTimeout(r, 60));
           const counter = document.querySelector('[data-testid="chat-memory-edit-counter"]')?.textContent || "";
           document.querySelector('[data-testid="chat-memory-edit-save-btn"]')?.click();
           return counter;`,
        );
        const editedOk = await waitFor(
          cdp,
          `return [...document.querySelectorAll('[data-testid="chat-memory-item"]')].some((el) => el.textContent.includes(${JSON.stringify(editedText)}));`,
          8000,
          "memory item edited",
        );
        // Clean up the test memory item
        await evalJs(
          cdp,
          `const item = [...document.querySelectorAll('[data-testid="chat-memory-item"]')].find((el) => el.textContent.includes(${JSON.stringify(editedText)}));
           item?.querySelector('button[aria-label*="Xóa"], button[aria-label*="Delete"]')?.click();`,
        );
        await sleep(400);
        // Close right drawer cleanly
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-right-drawer"] button[aria-label*="Đóng"], [data-testid="chat-right-drawer"] button[aria-label*="Close"]')?.click();`,
        );
        record(
          "memory_crud",
          added.ok &&
            editedOk &&
            overLimitDisabled &&
            addCounterText.includes(expectedLimitStr) &&
            editCounterText.includes(expectedLimitStr)
            ? "PASS"
            : "FAIL",
          `itemLimit=${memPre.data?.item_limit}, overLimitDisabled=${overLimitDisabled}, addCounter="${addCounterText.trim()}", editCounter="${editCounterText.trim()}", postStatus=${memPost?.status}`,
        );
      } catch (err) {
        record("memory_crud", "FAIL", err.message);
      }
    } else {
      record("memory_crud", "SKIP", "memory feature disabled");
    }

    // 8. Test Feedback draft sends NO document scope and NO attachments + approval flow
    if (features.feedback) {
      try {
        const beforeFb = networkEvents.length;
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-feedback-btn"]')?.click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-feedback-confirm-btn"]'));`,
          8000,
          "feedback dialog open",
        );
        await evalJs(
          cdp,
          `const ta = document.querySelector('dialog[open] textarea');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, "QA test feedback payload check");
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(100);
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-feedback-confirm-btn"]').click();`,
        );
        await sleep(1500);
        const fbReq = networkEvents
          .slice(beforeFb)
          .find((e) => e.method === "POST" && /\/turns$/.test(e.path) && e.body?.feedback);
        const fbClean =
          fbReq &&
          fbReq.status >= 200 &&
          fbReq.status < 300 &&
          fbReq.body?.scope?.type === "none" &&
          Array.isArray(fbReq.body?.attachment_ids) &&
          fbReq.body.attachment_ids.length === 0;
        // Reject approval if awaiting_approval appeared so we don't pollute tickets
        const hadApproval = await evalJs(
          cdp,
          `const btn = document.querySelector('[data-testid="chat-reject-btn"]');
           if (btn) { btn.click(); return true; }
           return false;`,
        );
        await sleep(600);
        record(
          "feedback_no_scope_no_attachments",
          fbClean ? "PASS" : "FAIL",
          `status=${fbReq?.status}, scope=${JSON.stringify(fbReq?.body?.scope)}, attachments=${JSON.stringify(fbReq?.body?.attachment_ids)}, approvalRejected=${hadApproval}`,
        );
      } catch (err) {
        record("feedback_no_scope_no_attachments", "FAIL", err.message);
      }
    } else {
      record("feedback_no_scope_no_attachments", "SKIP", "feedback feature disabled");
    }

    // 9. Test External Search (local MCP fixture only, no real external requests) requires user-authored research_query
    if (features.external_search) {
      try {
        const defaultOff = await evalJs(
          cdp,
          `return document.querySelector('[data-testid="chat-external-search-toggle"]')?.getAttribute("aria-checked") === "false";`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-external-search-toggle"]')?.click();`,
        );
        await sleep(120);
        const extState = await evalJs(
          cdp,
          `const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, "Tìm thông tin về bước sóng ánh sáng.");
           ta.dispatchEvent(new Event("input", { bubbles: true }));
           await new Promise((r) => setTimeout(r, 80));
           const disabledWithoutKw = Boolean(document.querySelector('[data-testid="chat-send-btn"]')?.disabled);
           const kw = document.querySelector('[data-testid="chat-research-query-input"]');
           const kSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
           kSetter.call(kw, "light wavelength");
           kw.dispatchEvent(new Event("input", { bubbles: true }));
           await new Promise((r) => setTimeout(r, 80));
           const enabledWithKw = !document.querySelector('[data-testid="chat-send-btn"]')?.disabled;
           return { disabledWithoutKw, enabledWithKw };`,
        );
        const beforeExtIdx = networkEvents.length;
        const prevExtAssist = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-approval-card"]')) || (document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevExtAssist} && !document.querySelector('[data-testid="chat-run-progress"]'));`,
          20000,
          "external_search local MCP fixture response",
        );
        const extReq = networkEvents
          .slice(beforeExtIdx)
          .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
        // If approval appeared, approve local fixture run so thread settles cleanly
        const hadApproval = await evalJs(
          cdp,
          `const btn = document.querySelector('[data-testid="chat-approve-btn"]');
           if (btn) { btn.click(); return true; }
           return false;`,
        );
        if (hadApproval) {
          await waitFor(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevExtAssist} && !document.querySelector('[data-testid="chat-run-progress"]');`,
            20000,
            "external_search approved completion",
          );
        }
        // Turn off toggle cleanly for subsequent tests
        await evalJs(
          cdp,
          `const tgl = document.querySelector('[data-testid="chat-external-search-toggle"]');
           if (tgl?.getAttribute("aria-checked") === "true") tgl.click();`,
        );
        const payloadOk =
          extReq &&
          extReq.status >= 200 &&
          extReq.status < 300 &&
          extReq.body?.external_search === true &&
          extReq.body?.research_query === "light wavelength";
        record(
          "external_search_requires_keywords",
          defaultOff && extState.disabledWithoutKw && extState.enabledWithKw && payloadOk
            ? "PASS"
            : "FAIL",
          `defaultOff=${defaultOff}, disabledWithoutKw=${extState.disabledWithoutKw}, enabledWithKw=${extState.enabledWithKw}, status=${extReq?.status}, research_query=${JSON.stringify(extReq?.body?.research_query)}, approval=${hadApproval}`,
        );
      } catch (err) {
        record("external_search_requires_keywords", "FAIL", err.message);
      }
    } else {
      record("external_search_requires_keywords", "SKIP", "external_search disabled");
    }

    // 9b. Test Offline Data Analysis Calculator (compare_metrics 120 -> 150 giỏ = 25% & 30 giỏ, no repost on reload)
    if (features.analysis) {
      try {
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-analysis-toggle"]')?.click();`,
        );
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-analysis-form"]'));`,
          8000,
          "analysis form visible",
        );
        const incompatDisabled = await evalJs(
          cdp,
          `return {
            scopeDisabled: Boolean(document.querySelector('[data-testid="chat-scope-trigger"]')?.disabled),
            hasNoPdfNotice: Boolean(document.querySelector('[data-testid="chat-analysis-no-pdf-notice"]')),
          };`,
        );
        await evalJs(
          cdp,
          `const setVal = (sel, val) => {
             const el = document.querySelector(sel);
             const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
             setter.call(el, val);
             el.dispatchEvent(new Event("input", { bubbles: true }));
           };
           setVal('[data-testid="analysis-compare-start"]', "120");
           setVal('[data-testid="analysis-compare-end"]', "150");
           setVal('[data-testid="analysis-compare-unit"]', "giỏ");`,
        );
        await sleep(120);
        const beforeAnIdx = networkEvents.length;
        const prevAnAssist = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="analysis-submit-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevAnAssist} && !document.querySelector('[data-testid="chat-run-progress"]');`,
          20000,
          "analysis compare_metrics reply",
        );
        const anReq = networkEvents
          .slice(beforeAnIdx)
          .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
        const latestReply = await evalJs(
          cdp,
          `const items = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
           return items[items.length - 1]?.innerText || "";`,
        );
        const has25Pct = latestReply.includes("25%");
        const has30Gio =
          latestReply.includes("30 giỏ") ||
          (latestReply.includes("30") && latestReply.includes("giỏ"));
        const payloadOk =
          anReq &&
          anReq.status >= 200 &&
          anReq.status < 300 &&
          anReq.body?.mode === "analysis" &&
          anReq.body?.scope?.type === "none" &&
          Array.isArray(anReq.body?.attachment_ids) &&
          anReq.body.attachment_ids.length === 0 &&
          Array.isArray(anReq.body?.annotations) &&
          anReq.body.annotations.length === 0 &&
          anReq.body?.external_search === false &&
          anReq.body?.analysis?.task === "compare_metrics" &&
          anReq.body?.analysis?.parameters?.start === 120 &&
          anReq.body?.analysis?.parameters?.end === 150 &&
          anReq.body?.analysis?.parameters?.unit === "giỏ" &&
          anReq.body?.analysis?.parameters?.other_unit === "giỏ";

        // Reload conversation and confirm 0 extra POST /turns
        const turnsBeforeAnReload = countTurnPosts();
        const currentPath = await evalJs(cdp, `return window.location.pathname;`);
        await navigate(cdp, `${WEB_ORIGIN}${currentPath}`);
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length >= 1;`,
          15000,
          "analysis reloaded messages",
        );
        const noRepostAfterReload = countTurnPosts() === turnsBeforeAnReload;

        // Close analysis mode cleanly if still open
        await evalJs(
          cdp,
          `const tgl = document.querySelector('[data-testid="chat-analysis-toggle"]');
           if (tgl?.getAttribute("aria-pressed") === "true") tgl.click();`,
        );

        record(
          "analysis_compare_metrics_and_no_repost",
          incompatDisabled.scopeDisabled &&
            incompatDisabled.hasNoPdfNotice &&
            payloadOk &&
            has25Pct &&
            has30Gio &&
            noRepostAfterReload
            ? "PASS"
            : "FAIL",
          `scopeDisabled=${incompatDisabled.scopeDisabled}, payloadOk=${payloadOk}, has25Pct=${has25Pct}, has30Gio=${has30Gio}, noRepost=${noRepostAfterReload}`,
        );
      } catch (err) {
        record("analysis_compare_metrics_and_no_repost", "FAIL", err.message);
      }
    } else {
      record("analysis_compare_metrics_and_no_repost", "SKIP", "analysis feature disabled");
    }

    // 10. Test Temporary Chat (invisible in history)
    if (features.temporary) {
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="chat-new-temp-btn"]')?.click();`,
      );
      await sleep(250);
      await evalJs(
        cdp,
        `const ta = document.querySelector('[data-testid="chat-composer-input"]');
         const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
         setter.call(ta, "Tin nhắn chat tạm QA");
         ta.dispatchEvent(new Event("input", { bubbles: true }));`,
      );
      await sleep(100);
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="chat-send-btn"]').click();`,
      );
      await waitFor(
        cdp,
        `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length >= 1 && !document.querySelector('[data-testid="chat-run-progress"]');`,
        20000,
        "temporary chat reply",
      );
      const tempHidden = await evalJs(
        cdp,
        `return ![...document.querySelectorAll('[data-testid="chat-history-item"]')].some((el) => el.textContent.includes("Tin nhắn chat tạm QA"));`,
      );
      record("temporary_chat_hidden_from_history", tempHidden ? "PASS" : "FAIL");
    } else {
      record("temporary_chat_hidden_from_history", "SKIP", "temporary feature disabled");
    }

    // 11. Reader Integration (Desktop 1366x768) + Shared State + Expand & Return + Citation Jump
    // Deterministically select synthetic Light ("light wavelength") or Market Days ("April sales") document.
    const ws = await evalJs(
      cdp,
      `const r = await fetch("/api/user/workspace", { credentials: "include", cache: "no-store" });
       return r.ok ? await r.json() : null;`,
    );
    const docs = ws?.documents || [];
    const lightDoc = docs.find(
      (d) =>
        d.status === "ready" &&
        `${d.title} ${d.original_filename}`.toLowerCase().includes("light"),
    );
    const marketDoc = docs.find(
      (d) =>
        d.status === "ready" &&
        `${d.title} ${d.original_filename}`.toLowerCase().includes("market"),
    );
    const readyDoc =
      lightDoc ||
      marketDoc ||
      docs.find((d) => d.status === "ready") ||
      docs[0];
    const repeatableDocPrompt = lightDoc
      ? "light wavelength"
      : marketDoc
        ? "April sales"
        : "light wavelength";
    if (readyDoc) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1366,
        height: 768,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await navigate(
        cdp,
        `${WEB_ORIGIN}/app/notebooks/${encodeURIComponent(readyDoc.notebook_id)}/documents/${encodeURIComponent(readyDoc.id)}`,
      );
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="reader-ai-toggle"]'));`,
        15000,
        "Reader toolbar ready",
      );
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="reader-ai-toggle"]').click();`,
      );
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
        12000,
        "compact ChatSurface in Reader",
      );

      // Type a draft in Reader, verify Analysis calculator opens & preserves Reader draft + PDF scope, then Expand & Return!
      await evalJs(
        cdp,
        `const ta = document.querySelector('[data-testid="chat-composer-input"]');
         const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
         setter.call(ta, "Bản nháp dùng chung Reader-Chat");
         ta.dispatchEvent(new Event("input", { bubbles: true }));`,
      );
      await sleep(120);

      if (features.analysis) {
        try {
          const scopeBeforeAn = await evalJs(
            cdp,
            `return document.querySelector('[data-testid="chat-scope-trigger"]')?.textContent || "";`,
          );
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-analysis-toggle"]')?.click();`,
          );
          await waitFor(
            cdp,
            `return Boolean(document.querySelector('[data-testid="chat-surface-compact"] [data-testid="chat-analysis-form"]'));`,
            8000,
            "Reader compact analysis form",
          );
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-analysis-toggle"]')?.click();`,
          );
          await sleep(120);
          const afterAn = await evalJs(
            cdp,
            `return {
              scopeText: document.querySelector('[data-testid="chat-scope-trigger"]')?.textContent || "",
              draft: document.querySelector('[data-testid="chat-composer-input"]')?.value || "",
            };`,
          );
          record(
            "reader_analysis_calculator_preserves_scope",
            afterAn.scopeText === scopeBeforeAn &&
              afterAn.draft === "Bản nháp dùng chung Reader-Chat"
              ? "PASS"
              : "FAIL",
            `scopePreserved=${afterAn.scopeText === scopeBeforeAn} ("${afterAn.scopeText}"), draftPreserved=${afterAn.draft === "Bản nháp dùng chung Reader-Chat"}`,
          );
        } catch (err) {
          record("reader_analysis_calculator_preserves_scope", "FAIL", err.message);
        }
      } else {
        record("reader_analysis_calculator_preserves_scope", "SKIP", "analysis feature disabled");
      }

      await evalJs(
        cdp,
        `document.querySelector('[data-testid="reader-chat-expand-btn"]').click();`,
      );
      await waitFor(
        cdp,
        `return window.location.pathname.startsWith("/app/chat") && Boolean(document.querySelector('[data-testid="chat-surface-full"]'));`,
        12000,
        "expanded to /app/chat",
      );
      const sharedState = await evalJs(
        cdp,
        `return {
          draft: document.querySelector('[data-testid="chat-composer-input"]')?.value || "",
          hasReturnBtn: Boolean(document.querySelector('[data-testid="chat-return-to-reader-btn"]')),
        };`,
      );
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="chat-return-to-reader-btn"]')?.click();`,
      );
      await waitFor(
        cdp,
        `return window.location.pathname.includes("/documents/");`,
        12000,
        "returned to Reader",
      );
      record(
        "reader_chat_shared_expand_return",
        sharedState.draft === "Bản nháp dùng chung Reader-Chat" &&
          sharedState.hasReturnBtn &&
          countLegacyQaPosts() === 0
          ? "PASS"
          : "FAIL",
        `draftPreserved=${sharedState.draft === "Bản nháp dùng chung Reader-Chat"}, returnBtn=${sharedState.hasReturnBtn}, legacyQaPosts=${countLegacyQaPosts()}`,
      );

      // Reader document-scoped turn + citation click re-authorization + Evidence & Study
      try {
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="reader-ai-toggle"]'));`,
          12000,
          "Reader ready for doc-scoped chat",
        );
        const panelAlreadyOpen = await evalJs(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
        );
        if (!panelAlreadyOpen) {
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="reader-ai-toggle"]').click();`,
          );
          await waitFor(
            cdp,
            `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
            10000,
            "compact chat open",
          );
        }
        // Start fresh non-temporary conversation scoped to this PDF
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-surface-compact"] button[aria-label*="Hội thoại mới"], [data-testid="chat-surface-compact"] button[aria-label*="New chat"]')?.click();`,
        );
        await sleep(150);
        await evalJs(
          cdp,
          `const scopeBtn = [...document.querySelectorAll('[data-testid="chat-surface-compact"] button')].find((b) => b.textContent?.includes("Toàn bộ PDF") || b.textContent?.includes("Full PDF"));
           scopeBtn?.click();`,
        );
        await sleep(100);
        await evalJs(
          cdp,
          `const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, ${JSON.stringify(repeatableDocPrompt)});
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(100);
        const prevReaderAssist = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `document.querySelector('[data-testid="chat-send-btn"]').click();`,
        );
        await waitFor(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevReaderAssist} && !document.querySelector('[data-testid="chat-run-progress"]');`,
          20000,
          "reader doc-scoped assistant reply",
        );
        const citationBtnInfo = await evalJs(
          cdp,
          `const selector = '[data-testid="chat-block-citation-btn"], [data-testid="chat-inline-citation-btn"], [data-testid="chat-citation-pill"]';
           const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
           const scopeEl = msgs[msgs.length - 1] || document;
           const visibleBtns = [...scopeEl.querySelectorAll(selector)].filter((btn) => {
             const r = btn.getBoundingClientRect();
             return r.width > 0 && r.height > 0 && !btn.disabled;
           });
           const inlineIds = new Set(
             visibleBtns
               .filter((b) => b.getAttribute("data-testid") !== "chat-citation-pill")
               .map((b) => b.getAttribute("data-citation-id"))
               .filter(Boolean),
           );
           const redundantFooterPills = visibleBtns.filter(
             (b) =>
               b.getAttribute("data-testid") === "chat-citation-pill" &&
               inlineIds.has(b.getAttribute("data-citation-id")),
           ).length;
           return {
             count: visibleBtns.length,
             redundantFooterPills,
             firstTestId: visibleBtns[0]?.getAttribute("data-testid") || null,
           };`,
        );
        if (citationBtnInfo.count > 0) {
          const turnsBeforeCit = countTurnPosts();
          const beforeCitIdx = networkEvents.length;
          const clickedCitation = await evalJs(
            cdp,
            `const selector = '[data-testid="chat-block-citation-btn"], [data-testid="chat-inline-citation-btn"], [data-testid="chat-citation-pill"]';
             const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
             const scopeEl = msgs[msgs.length - 1] || document;
             const btn = [...scopeEl.querySelectorAll(selector)].find((el) => {
               const r = el.getBoundingClientRect();
               return r.width > 0 && r.height > 0 && !el.disabled;
             });
             if (!btn) return false;
             btn.scrollIntoView({ block: "center", behavior: "instant" });
             btn.click();
             return true;`,
          );
          await sleep(1200);
          const citReq = networkEvents
            .slice(beforeCitIdx)
            .find((e) => e.method === "GET" && /\/api\/chat\/messages\/[^/]+\/citations\//.test(e.path));
          record(
            "reader_citation_reauth_and_zero_extra_charge",
            clickedCitation &&
              citationBtnInfo.redundantFooterPills === 0 &&
              citReq &&
              citReq.status === 200 &&
              countTurnPosts() === turnsBeforeCit
              ? "PASS"
              : "FAIL",
            `btn=${citationBtnInfo.firstTestId}, visible=${citationBtnInfo.count}, redundantFooter=${citationBtnInfo.redundantFooterPills}, citStatus=${citReq?.status}, extraTurnPosts=${countTurnPosts() - turnsBeforeCit}`,
          );

          // Save evidence & generate study if enabled
          if (features.evidence) {
            const beforeEv = networkEvents.length;
            await evalJs(
              cdp,
              `document.querySelector('[data-testid="chat-save-evidence-btn"]')?.click();`,
            );
            await sleep(800);
            const evPost = networkEvents
              .slice(beforeEv)
              .find((e) => e.method === "POST" && e.path === "/api/chat/evidence");
            // Open full chat & trigger study generation
            await evalJs(
              cdp,
              `document.querySelector('[data-testid="reader-chat-expand-btn"]')?.click();`,
            );
            await waitFor(
              cdp,
              `return window.location.pathname.startsWith("/app/chat") && Boolean(document.querySelector('[data-testid="chat-open-evidence-btn"]'));`,
              12000,
              "full chat for evidence/study",
            );
            await evalJs(
              cdp,
              `document.querySelector('[data-testid="chat-open-evidence-btn"]')?.click();`,
            );
            await waitFor(
              cdp,
              `return Boolean(document.querySelector('[data-testid="chat-generate-study-btn"]'));`,
              10000,
              "evidence drawer loaded",
            );
            await evalJs(
              cdp,
              `document.querySelector('[data-testid="chat-generate-study-btn"]')?.click();`,
            );
            const hasStudy = await waitFor(
              cdp,
              `return Boolean(document.querySelector('[data-testid="chat-study-result"]'));`,
              12000,
              "study pack rendered",
            );
            record(
              "evidence_save_and_study",
              evPost?.status >= 200 && evPost?.status < 300 && hasStudy
                ? "PASS"
                : "FAIL",
              `evPostStatus=${evPost?.status}, studyRendered=${hasStudy}`,
            );
            // Return back to Reader for the mobile test
            await navigate(
              cdp,
              `${WEB_ORIGIN}/app/notebooks/${encodeURIComponent(readyDoc.notebook_id)}/documents/${encodeURIComponent(readyDoc.id)}`,
            );
            await sleep(500);
          }
        } else {
          record("reader_citation_reauth_and_zero_extra_charge", "SKIP", "Demo reply returned 0 citations for doc");
        }
      } catch (err) {
        record("reader_citation_and_evidence", "FAIL", err.message);
      }

      // Gated Revision 1.3: Multi-agent research UX on Light document ("light wavelength")
      if (features.multi_agent) {
        try {
          const targetDoc = lightDoc || readyDoc;
          const curReaderPath = await evalJs(
            cdp,
            `return window.location.pathname;`,
          );
          if (!curReaderPath.includes(encodeURIComponent(targetDoc.id))) {
            await navigate(
              cdp,
              `${WEB_ORIGIN}/app/notebooks/${encodeURIComponent(targetDoc.notebook_id)}/documents/${encodeURIComponent(targetDoc.id)}`,
            );
          }
          await waitFor(
            cdp,
            `return Boolean(document.querySelector('[data-testid="reader-ai-toggle"]'));`,
            12000,
            "Reader ready for multi-agent research",
          );
          const compactOpen = await evalJs(
            cdp,
            `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
          );
          if (!compactOpen) {
            await evalJs(
              cdp,
              `document.querySelector('[data-testid="reader-ai-toggle"]').click();`,
            );
            await waitFor(
              cdp,
              `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
              10000,
              "compact chat open for research",
            );
          }
          // Fresh conversation scoped to Light PDF
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-surface-compact"] button[aria-label*="Hội thoại mới"], [data-testid="chat-surface-compact"] button[aria-label*="New chat"]')?.click();`,
          );
          await sleep(150);
          await evalJs(
            cdp,
            `const scopeBtn = [...document.querySelectorAll('[data-testid="chat-surface-compact"] button')].find((b) => b.textContent?.includes("Toàn bộ PDF") || b.textContent?.includes("Full PDF"));
             scopeBtn?.click();`,
          );
          await sleep(100);
          // Toggle multi_agent on (1-turn explicit opt-in)
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-multi-agent-toggle"]')?.click();`,
          );
          await waitFor(
            cdp,
            `return Boolean(document.querySelector('[data-testid="chat-research-banner"]'));`,
            6000,
            "multi-agent research banner",
          );
          const preCheck = await evalJs(
            cdp,
            `const bannerText = document.querySelector('[data-testid="chat-research-banner"]')?.innerText || "";
             const extDisabled = document.querySelector('[data-testid="chat-external-search-toggle"]')?.disabled ?? true;
             const imgDisabled = document.querySelector('[data-testid="chat-attach-image-btn"]')?.disabled ?? true;
             const visDisabled = document.querySelector('[data-testid="chat-visual-select"]')?.disabled ?? true;
             return { bannerText, extDisabled, imgDisabled, visDisabled };`,
          );
          const ceilingNum = caps.data?.limits?.research_tokens ?? 72000;
          const bannerHasCeiling =
            preCheck.bannerText.includes("3") &&
            (preCheck.bannerText.includes(ceilingNum.toLocaleString("vi-VN")) ||
              preCheck.bannerText.includes(ceilingNum.toLocaleString("en-US")) ||
              preCheck.bannerText.includes(String(ceilingNum)));

          await evalJs(
            cdp,
            `const ta = document.querySelector('[data-testid="chat-composer-input"]');
             const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
             setter.call(ta, "light wavelength");
             ta.dispatchEvent(new Event("input", { bubbles: true }));`,
          );
          await sleep(100);

          const turnsBeforeResearch = countTurnPosts();
          const beforeResIdx = networkEvents.length;
          const prevResAssist = await evalJs(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
          );
          await evalJs(
            cdp,
            `document.querySelector('[data-testid="chat-send-btn"]').click();`,
          );
          await waitFor(
            cdp,
            `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length > ${prevResAssist} && !document.querySelector('[data-testid="chat-run-progress"]');`,
            25000,
            "multi-agent research completion",
          );
          await sleep(300);

          const resReq = networkEvents
            .slice(beforeResIdx)
            .find((e) => e.method === "POST" && /\/turns$/.test(e.path));
          const postCheck = await evalJs(
            cdp,
            `const resetOff = document.querySelector('[data-testid="chat-multi-agent-toggle"]')?.getAttribute("aria-pressed") === "false";
             const callItems = document.querySelectorAll('[data-testid="chat-research-call-item"]').length;
             const visibleCitations = [...document.querySelectorAll('[data-testid="chat-block-citation-btn"], [data-testid="chat-inline-citation-btn"], [data-testid="chat-citation-pill"]')].filter((btn) => {
               const r = btn.getBoundingClientRect();
               return r.width > 0 && r.height > 0 && !btn.disabled;
             });
             return { resetOff, callItems, citations: visibleCitations.length };`,
          );

          const reqOk =
            resReq &&
            resReq.status >= 200 &&
            resReq.status < 300 &&
            resReq.body?.mode === "multi_agent" &&
            resReq.body?.scope?.type !== "none" &&
            Array.isArray(resReq.body?.attachment_ids) &&
            resReq.body.attachment_ids.length === 0 &&
            Array.isArray(resReq.body?.annotations) &&
            resReq.body.annotations.length === 0 &&
            resReq.body?.external_search === false &&
            !resReq.body?.visual &&
            !resReq.body?.analysis;

          record(
            "multi_agent_research_light_doc",
            bannerHasCeiling &&
              preCheck.extDisabled &&
              preCheck.imgDisabled &&
              preCheck.visDisabled &&
              reqOk &&
              postCheck.resetOff &&
              postCheck.callItems === 3 &&
              postCheck.citations > 0 &&
              countTurnPosts() - turnsBeforeResearch === 1
              ? "PASS"
              : "FAIL",
            `bannerCeiling=${bannerHasCeiling}, reqOk=${reqOk}, resetOff=${postCheck.resetOff}, calls=${postCheck.callItems}, citations=${postCheck.citations}, turnPosts=${countTurnPosts() - turnsBeforeResearch}`,
          );
        } catch (err) {
          record("multi_agent_research_light_doc", "FAIL", err.message);
        }
      } else {
        record("multi_agent_research_light_doc", "SKIP", "multi_agent feature disabled");
      }

      // Narrow mobile viewport (390x844) on Reader & /app/chat — zero horizontal overflow, 0 extra POSTs
      const turnsBeforeResize = countTurnPosts();
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await sleep(400);
      const readerOverflow = await evalJs(
        cdp,
        `return document.documentElement.scrollWidth - document.documentElement.clientWidth;`,
      );
      await navigate(cdp, `${WEB_ORIGIN}/app/chat`);
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="chat-composer-input"]'));`,
        12000,
        "mobile /app/chat ready",
      );
      const chatOverflow390 = await evalJs(
        cdp,
        `return document.documentElement.scrollWidth - document.documentElement.clientWidth;`,
      );
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 320,
        height: 640,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await sleep(300);
      const chatOverflow320 = await evalJs(
        cdp,
        `return document.documentElement.scrollWidth - document.documentElement.clientWidth;`,
      );
      record(
        "narrow_viewports_no_overflow_no_extra_post",
        readerOverflow <= 2 &&
          chatOverflow390 <= 2 &&
          chatOverflow320 <= 2 &&
          countTurnPosts() === turnsBeforeResize
          ? "PASS"
          : "FAIL",
        `overflow(reader390=${readerOverflow}, chat390=${chatOverflow390}, chat320=${chatOverflow320}), extraPosts=${countTurnPosts() - turnsBeforeResize}`,
      );
    } else {
      record("reader_chat_shared_expand_return", "SKIP", "No seeded document for account A");
    }

    // 12. Account A/B Isolation: switch to lan.vo@lexora.local and verify Account A's conversation is isolated (403/404)
    if (convIdA) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 900,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await navigate(
        cdp,
        `${WEB_ORIGIN}/api/auth/login?account=lan.vo%40lexora.local&next=%2Fapp%2Fchat%2F${encodeURIComponent(convIdA)}`,
      );
      await sleep(1500);
      const isolation = await evalJs(
        cdp,
        `const text = document.body.innerText || "";
         const hasError = Boolean(document.querySelector('[data-testid="chat-error-alert"]'));
         const leaked = text.includes("Xin chào, hãy tóm tắt ngắn gọn cách đọc biểu đồ.");
         const historyHasA = [...document.querySelectorAll('[data-testid="chat-history-item"]')].some(
           (el) => el.getAttribute("data-conversation-id") === ${JSON.stringify(convIdA)}
         );
         return { hasError, leaked, historyHasA };`,
      );
      record(
        "account_ab_isolation",
        isolation.hasError && !isolation.leaked && !isolation.historyHasA
          ? "PASS"
          : "FAIL",
        JSON.stringify(isolation),
      );
    }

    // 13. Zero uncaught runtime errors
    record(
      "zero_uncaught_page_errors",
      pageErrors.length === 0 ? "PASS" : "FAIL",
      pageErrors.length ? pageErrors.slice(0, 3).join(" | ") : "0 uncaught exceptions",
    );

    const failed = results.filter((r) => r.status === "FAIL");
    console.log(
      `\nSUMMARY: ${results.filter((r) => r.status === "PASS").length} PASS, ${results.filter((r) => r.status === "SKIP").length} SKIP, ${failed.length} FAIL`,
    );
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    cdp?.close();
    killTree(chromeProc);
    killTree(nextProc);
    await sleep(500);
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup lock
    }
  }
}

async function runRenderOnlyMode() {
  const fixturePath = process.env.LEXORA_CHAT_RENDER_FIXTURE;
  if (!fixturePath) {
    console.error("RENDER_ERROR missing LEXORA_CHAT_RENDER_FIXTURE env var");
    process.exitCode = 1;
    return;
  }
  if (!fs.existsSync(fixturePath)) {
    console.error("RENDER_ERROR fixture file not found");
    process.exitCode = 1;
    return;
  }
  let cases;
  try {
    cases = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  } catch {
    console.error("RENDER_ERROR invalid JSON in fixture");
    process.exitCode = 1;
    return;
  }
  if (!Array.isArray(cases)) {
    console.error("RENDER_ERROR fixture must be a JSON array");
    process.exitCode = 1;
    return;
  }

  let nextProc = null;
  let chromeProc = null;
  let cdp = null;
  const tempProfileDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "lexora-chat-render-qa-"),
  );

  try {
    const apiOk = await waitForHttp(`${API_ORIGIN}/api/auth/providers`, 5000);
    if (!apiOk) {
      console.error(`RENDER_ERROR backend auth not reachable at ${API_ORIGIN}`);
      process.exitCode = 1;
      return;
    }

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
        console.error(`RENDER_ERROR Next.js did not start on :${WEB_PORT}`);
        process.exitCode = 1;
        return;
      }
    }

    const chromeBin = findChromeBinary();
    if (!chromeBin) {
      console.error("RENDER_ERROR no local Chrome/Edge binary found");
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

    const cdpReady = await waitForHttp(
      `http://127.0.0.1:${cdpPort}/json/list`,
      12000,
    );
    if (!cdpReady) {
      console.error("RENDER_ERROR Chrome CDP did not open");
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

    // Authenticate using synthetic dev account (no secrets logged)
    await navigate(
      cdp,
      `${WEB_ORIGIN}/api/auth/login?account=minh.nguyen%40lexora.local&next=%2Fapp%2Fchat`,
    );
    await waitFor(
      cdp,
      `return window.location.pathname.startsWith("/app/chat");`,
      20000,
      "authenticated /app/chat for render-only replay",
    );

    const caseMap = new Map();
    cases.forEach((entry, idx) => {
      caseMap.set(`render_case_${idx}`, { entry, idx });
    });

    const syntheticCaps = JSON.stringify({
      enabled: true,
      is_simulated: true,
      models: [
        {
          id: "lexora_ai",
          label: "Lexora AI",
          reasoning: [],
          images: false,
        },
      ],
      features: {
        memory: false,
        attachments: false,
        external_search: false,
        feedback: false,
        interactive: true,
        evidence: false,
        analysis: false,
        temporary: false,
        multi_agent: false,
        read_link: false,
      },
      limits: {
        text: 8000,
        images: 0,
        image_bytes: 0,
        total_bytes: 0,
        pixels: 0,
      },
      disabled_reasons: {},
    });

    let caseExceptions = [];
    let caseForbiddenTurns = 0;
    let caseAnyPosts = 0;
    let totalForbiddenTurns = 0;

    cdp.on("Runtime.exceptionThrown", (ev) => {
      caseExceptions.push(
        ev.exceptionDetails?.exception?.description ||
          ev.exceptionDetails?.text ||
          "Unhandled exception",
      );
    });

    const fulfillJson = async (requestId, obj) => {
      await cdp.send("Fetch.fulfillRequest", {
        requestId,
        responseCode: 200,
        responseHeaders: [
          { name: "Content-Type", value: "application/json" },
          { name: "Cache-Control", value: "no-store" },
        ],
        body: Buffer.from(
          typeof obj === "string" ? obj : JSON.stringify(obj),
          "utf8",
        ).toString("base64"),
      });
    };

    cdp.on("Fetch.requestPaused", async (ev) => {
      try {
        const u = new URL(ev.request.url);
        const method = ev.request.method;
        // Strictly block any POST /turns or legacy QA POST during render-only replay
        if (
          method === "POST" &&
          (/\/api\/chat\/conversations\/[^/]+\/turns$/.test(u.pathname) ||
            u.pathname === "/api/qa/answers")
        ) {
          caseForbiddenTurns += 1;
          caseAnyPosts += 1;
          totalForbiddenTurns += 1;
          await cdp.send("Fetch.failRequest", {
            requestId: ev.requestId,
            errorReason: "BlockedByClient",
          });
          return;
        }
        if (method === "POST") {
          caseAnyPosts += 1;
          await cdp.send("Fetch.failRequest", {
            requestId: ev.requestId,
            errorReason: "BlockedByClient",
          });
          return;
        }
        if (method === "GET" && u.pathname === "/api/chat/capabilities") {
          await fulfillJson(ev.requestId, syntheticCaps);
          return;
        }
        if (method === "GET" && u.pathname === "/api/chat/conversations") {
          await fulfillJson(ev.requestId, { items: [], next_cursor: null });
          return;
        }
        const msgMatch = u.pathname.match(
          /^\/api\/chat\/conversations\/(render_case_\d+)\/messages$/,
        );
        if (method === "GET" && msgMatch && caseMap.has(msgMatch[1])) {
          const cid = msgMatch[1];
          const { entry, idx } = caseMap.get(cid);
          const conv = {
            id: cid,
            title: `Render Replay ${String(entry.id ?? idx)}`,
            title_source: "fallback",
            title_version: 1,
            revision: 1,
            pinned: false,
            archived: false,
            temporary: false,
            updated_at: 1797000000,
            last_message_id: `m_${cid}`,
            active_run_id: null,
          };
          const blocks = Array.isArray(entry.blocks) ? entry.blocks : [];
          await fulfillJson(ev.requestId, {
            conversation: conv,
            items: [
              {
                id: `m_${cid}`,
                role: "assistant",
                parent_message_id: null,
                run_id: null,
                revision: 1,
                text: "",
                blocks,
                citations: [],
                attachment_ids: [],
                scope: { type: "none" },
                created_at: 1797000000,
              },
            ],
            next_cursor: null,
          });
          return;
        }
        const convMatch = u.pathname.match(
          /^\/api\/chat\/conversations\/(render_case_\d+)$/,
        );
        if (method === "GET" && convMatch && caseMap.has(convMatch[1])) {
          const cid = convMatch[1];
          const { entry, idx } = caseMap.get(cid);
          await fulfillJson(ev.requestId, {
            id: cid,
            title: `Render Replay ${String(entry.id ?? idx)}`,
            title_source: "fallback",
            title_version: 1,
            revision: 1,
            pinned: false,
            archived: false,
            temporary: false,
            updated_at: 1797000000,
            last_message_id: `m_${cid}`,
            active_run_id: null,
          });
          return;
        }
        await cdp.send("Fetch.continueRequest", { requestId: ev.requestId });
      } catch {
        // ignore if fetch disabled mid-flight
      }
    });

    await cdp.send("Fetch.enable", {
      patterns: [
        { urlPattern: `*127.0.0.1:${WEB_PORT}/api/chat/*` },
        { urlPattern: `*127.0.0.1:${WEB_PORT}/api/qa/*` },
      ],
    });

    const validateQuickCheckFixtureBlock = (entry) => {
      const blocks = Array.isArray(entry?.blocks) ? entry.blocks : [];
      const qc = blocks.find(
        (b) =>
          b &&
          typeof b === "object" &&
          !Array.isArray(b) &&
          b.kind === "quick_check",
      );
      if (!qc) return null;
      if (qc.schema_version !== 1) return null;
      if (typeof qc.block_id !== "string" || !qc.block_id.trim()) return null;
      const d = qc.data;
      if (!d || typeof d !== "object" || Array.isArray(d)) return null;
      const question = typeof d.question === "string" ? d.question.trim() : "";
      const hint = typeof d.hint === "string" ? d.hint.trim() : "";
      if (!question || !hint) return null;
      if (
        !Array.isArray(d.answers) ||
        d.answers.length < 2 ||
        d.answers.length > 6
      ) {
        return null;
      }
      const answers = [];
      const seenLabels = new Set();
      for (const raw of d.answers) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
        const label = typeof raw.label === "string" ? raw.label.trim() : "";
        const explanation =
          typeof raw.explanation === "string" ? raw.explanation.trim() : "";
        if (!label || !explanation) return null;
        const norm = label.toLowerCase();
        if (seenLabels.has(norm)) return null;
        seenLabels.add(norm);
        answers.push({ label, explanation });
      }
      if (
        typeof d.correct !== "number" ||
        !Number.isInteger(d.correct) ||
        d.correct < 0 ||
        d.correct >= answers.length
      ) {
        return null;
      }
      return {
        blockId: qc.block_id,
        question,
        hint,
        answers,
        correct: d.correct,
      };
    };

    let anyFailed = false;
    for (let idx = 0; idx < cases.length; idx += 1) {
      const entry = cases[idx] || {};
      const id = String(entry.id ?? `case_${idx}`);
      const kind = String(entry.expected_kind ?? "");
      const cid = `render_case_${idx}`;

      caseExceptions = [];
      caseForbiddenTurns = 0;
      caseAnyPosts = 0;
      let visible = false;
      let interactive = false;

      if (kind === "quick_check") {
        const expected = validateQuickCheckFixtureBlock(entry);
        if (expected) {
          try {
            await navigate(cdp, `${WEB_ORIGIN}/app/chat/${cid}`);
            await waitFor(
              cdp,
              `return Boolean(document.querySelector('[data-testid="quick-check"]')) || Boolean(document.querySelector('[data-testid="quick-check-fallback"]')) || Boolean(document.querySelector('[data-testid="chat-message-assistant"]'));`,
              8000,
              `render case ${id}`,
            );
            await sleep(150);

            const check = await evalJs(
              cdp,
              `const expected = ${JSON.stringify(expected)};
               const expectedMsgId = ${JSON.stringify(`m_${cid}`)};
               const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim();
               const isShown = (node) => {
                 if (!node) return false;
                 const r = node.getBoundingClientRect();
                 return r.width > 0 && r.height > 0;
               };

               const el = document.querySelector('[data-testid="quick-check"]');
               if (!el || !isShown(el)) return { visible: false, interactive: false };
               if (el.dataset.blockId !== expected.blockId) {
                 return { visible: false, interactive: false };
               }

               const qEl = el.querySelector("h4");
               const questionOk = isShown(qEl) && norm(qEl.textContent) === norm(expected.question);
               const choiceBtns = [...el.querySelectorAll('[data-testid^="quick-check-choice-"]')];
               let labelsOk = choiceBtns.length === expected.answers.length;
               for (let i = 0; i < expected.answers.length && labelsOk; i += 1) {
                 const btn = el.querySelector('[data-testid="quick-check-choice-' + i + '"]');
                 if (
                   !isShown(btn) ||
                   btn.getAttribute("aria-pressed") !== "false" ||
                   !norm(btn.textContent).includes(norm(expected.answers[i].label))
                 ) {
                   labelsOk = false;
                 }
               }

               const askBtn = el.querySelector('[data-testid="quick-check-ask"]');
               const initialStateOk =
                 !el.querySelector('[data-testid="quick-check-feedback"]') &&
                 !el.querySelector('[data-testid="quick-check-retry"]') &&
                 Boolean(askBtn) &&
                 askBtn.getAttribute("data-annotation-value") === "check_open" &&
                 document.querySelectorAll('[data-testid="chat-quote-chip"]').length === 0;

               const visible = questionOk && labelsOk && initialStateOk;
               if (!visible) return { visible: false, interactive: false };

               // Hint click
               const hintToggle = el.querySelector('[data-testid="quick-check-hint-toggle"]');
               if (
                 !isShown(hintToggle) ||
                 hintToggle.getAttribute("aria-expanded") !== "false" ||
                 Boolean(el.querySelector('[data-testid="quick-check-hint"]'))
               ) {
                 return { visible: true, interactive: false };
               }
               hintToggle.click();
               await new Promise((r) => setTimeout(r, 60));
               const hintEl = el.querySelector('[data-testid="quick-check-hint"]');
               if (
                 hintToggle.getAttribute("aria-expanded") !== "true" ||
                 !isShown(hintEl) ||
                 norm(hintEl.textContent) !== norm(expected.hint)
               ) {
                 return { visible: true, interactive: false };
               }

               // Check every choice: explanation, correct/wrong state, anchor value, retry
               for (let i = 0; i < expected.answers.length; i += 1) {
                 const btn = el.querySelector('[data-testid="quick-check-choice-' + i + '"]');
                 if (!btn) return { visible: true, interactive: false };
                 btn.click();
                 await new Promise((r) => setTimeout(r, 60));

                 const pressedOk = expected.answers.every((_, j) => {
                   const b = el.querySelector('[data-testid="quick-check-choice-' + j + '"]');
                   return b && b.getAttribute("aria-pressed") === (j === i ? "true" : "false");
                 });
                 const fb = el.querySelector('[data-testid="quick-check-feedback"]');
                 const expectedResult = i === expected.correct ? "correct" : "wrong";
                 const fbOk =
                   isShown(fb) &&
                   fb.dataset.result === expectedResult &&
                   norm(fb.textContent).includes(norm(expected.answers[i].explanation));
                 const anchorOk = askBtn.getAttribute("data-annotation-value") === "check_" + i;
                 const noAutoQuote =
                   document.querySelectorAll('[data-testid="chat-quote-chip"]').length === 0;
                 if (!pressedOk || !fbOk || !anchorOk || !noAutoQuote) {
                   return { visible: true, interactive: false };
                 }

                 const retryBtn = el.querySelector('[data-testid="quick-check-retry"]');
                 if (!isShown(retryBtn)) return { visible: true, interactive: false };
                 retryBtn.click();
                 await new Promise((r) => setTimeout(r, 60));

                 const retryOk =
                   !el.querySelector('[data-testid="quick-check-feedback"]') &&
                   btn.getAttribute("aria-pressed") === "false" &&
                   askBtn.getAttribute("data-annotation-value") === "check_open";
                 if (!retryOk) return { visible: true, interactive: false };
               }

               // Select correct answer and manually click "Hỏi về phần này" to verify exact draft anchor
               const correctBtn = el.querySelector(
                 '[data-testid="quick-check-choice-' + expected.correct + '"]',
               );
               if (!correctBtn) return { visible: true, interactive: false };
               correctBtn.click();
               await new Promise((r) => setTimeout(r, 60));
               const expectedAnchor = "check_" + expected.correct;
               if (askBtn.getAttribute("data-annotation-value") !== expectedAnchor) {
                 return { visible: true, interactive: false };
               }
               askBtn.click();
               await new Promise((r) => setTimeout(r, 80));

               const chips = [...document.querySelectorAll('[data-testid="chat-quote-chip"]')];
               const chip = chips[0];
               const draftAnchorOk =
                 chips.length === 1 &&
                 Boolean(chip) &&
                 chip.dataset.annotationValue === expectedAnchor &&
                 chip.dataset.annotationBlockId === expected.blockId &&
                 chip.dataset.annotationMessageId === expectedMsgId &&
                 chip.dataset.annotationRevision === "1" &&
                 norm(chip.textContent).includes(norm(expected.answers[expected.correct].label));

               return { visible: true, interactive: draftAnchorOk };`,
            );
            visible = Boolean(check?.visible);
            interactive = Boolean(check?.interactive);
          } catch {
            visible = false;
            interactive = false;
          }
        }

        const passed =
          visible &&
          interactive &&
          caseExceptions.length === 0 &&
          caseForbiddenTurns === 0 &&
          caseAnyPosts === 0;
        if (!passed) anyFailed = true;
        console.log(
          `RENDER_RESULT ${JSON.stringify({ id, kind, visible, interactive, passed })}`,
        );
        continue;
      }

      const processBlock =
        kind === "process" && Array.isArray(entry.blocks)
          ? entry.blocks.find(
              (b) => b && typeof b === "object" && b.kind === "process",
            )
          : null;
      const isBranchedProcess = Boolean(
        processBlock &&
          Array.isArray(processBlock.transitions) &&
          processBlock.transitions.length > 0,
      );

      const expectedBranched = (() => {
        if (!isBranchedProcess) return null;
        if (processBlock.schema_version !== 1) return { invalid: true };
        const items = Array.isArray(processBlock.items)
          ? processBlock.items
          : [];
        if (items.length < 2 || items.length > 12) return { invalid: true };
        if (
          processBlock.transitions.length < 1 ||
          processBlock.transitions.length > 18
        ) {
          return { invalid: true };
        }
        const indexById = new Map();
        const labelById = {};
        for (let i = 0; i < items.length; i += 1) {
          const it = items[i];
          if (
            !it ||
            typeof it.id !== "string" ||
            !it.id.trim() ||
            typeof it.label !== "string" ||
            !it.label.trim() ||
            indexById.has(it.id)
          ) {
            return { invalid: true };
          }
          indexById.set(it.id, i);
          labelById[it.id] = it.label.trim();
        }
        const transitions = [];
        const outById = new Map();
        const seenPairs = new Set();
        const seenSourceLabels = new Set();
        for (const it of items) outById.set(it.id, []);
        for (const tr of processBlock.transitions) {
          if (!tr || typeof tr !== "object" || Array.isArray(tr)) {
            return { invalid: true };
          }
          const from_id = typeof tr.from_id === "string" ? tr.from_id : "";
          const to_id = typeof tr.to_id === "string" ? tr.to_id : "";
          const label = typeof tr.label === "string" ? tr.label.trim() : "";
          const fi = indexById.get(from_id);
          const ti = indexById.get(to_id);
          if (
            fi === undefined ||
            ti === undefined ||
            from_id === to_id ||
            !label
          ) {
            return { invalid: true };
          }
          const pairKey = `${from_id}\0${to_id}`;
          const srcLabelKey = `${from_id}\0${label.toLowerCase()}`;
          if (seenPairs.has(pairKey) || seenSourceLabels.has(srcLabelKey)) {
            return { invalid: true };
          }
          seenPairs.add(pairKey);
          seenSourceLabels.add(srcLabelKey);
          const isBack = ti < fi;
          const edge = { from_id, to_id, label, isBack };
          transitions.push(edge);
          outById.get(from_id).push(edge);
        }
        const decisionFromIds = [...outById.entries()]
          .filter(([, edges]) => edges.length >= 2)
          .map(([fromId]) => fromId);
        const backEdges = transitions.filter((t) => t.isBack);
        if (decisionFromIds.length === 0 && backEdges.length === 0) {
          return { invalid: true };
        }
        // Bounded iterative BFS reachability check from items[0]
        const visited = new Set([items[0].id]);
        const queue = [items[0].id];
        for (let head = 0; head < queue.length; head += 1) {
          for (const edge of outById.get(queue[head]) || []) {
            if (!visited.has(edge.to_id)) {
              visited.add(edge.to_id);
              queue.push(edge.to_id);
            }
          }
        }
        if (visited.size !== items.length) return { invalid: true };
        return {
          invalid: false,
          labelById,
          transitions,
          decisionFromIds,
          backEdges,
        };
      })();

      const chartBlock =
        kind === "parameter_chart" && Array.isArray(entry.blocks)
          ? entry.blocks.find(
              (b) =>
                b && typeof b === "object" && b.kind === "parameter_chart",
            )
          : null;
      const expectedTimeControls = (() => {
        if (!chartBlock || chartBlock.time_controls === undefined) return null;
        const p = chartBlock.parameters;
        const tc = chartBlock.time_controls;
        if (
          !p ||
          typeof p !== "object" ||
          !tc ||
          typeof tc !== "object" ||
          Array.isArray(tc)
        ) {
          return { enabled: false };
        }
        const mpj = tc.minutes_per_job;
        const sm = tc.startup_minutes;
        const validRange = (raw, floor, ceil, paramVal) =>
          Boolean(
            raw &&
              typeof raw === "object" &&
              !Array.isArray(raw) &&
              typeof raw.min === "number" &&
              Number.isInteger(raw.min) &&
              typeof raw.max === "number" &&
              Number.isInteger(raw.max) &&
              typeof raw.step === "number" &&
              Number.isInteger(raw.step) &&
              typeof raw.default === "number" &&
              Number.isInteger(raw.default) &&
              raw.min >= floor &&
              raw.max <= ceil &&
              raw.min <= raw.max &&
              raw.step === 1 &&
              raw.default >= raw.min &&
              raw.default <= raw.max &&
              raw.default === paramVal,
          );
        if (
          !validRange(mpj, 1, 1440, p.minutes_per_job) ||
          !validRange(sm, 0, 1440, p.startup_minutes)
        ) {
          return { enabled: false };
        }
        return {
          enabled: true,
          jobs: p.jobs,
          minutesPerJob: p.minutes_per_job,
          startupMinutes: p.startup_minutes,
          minMinutes: mpj.min,
          maxMinutes: mpj.max,
          minStartup: sm.min,
          maxStartup: sm.max,
        };
      })();

      if (isBranchedProcess && expectedBranched?.invalid) {
        anyFailed = true;
        console.log(
          `RENDER_RESULT ${JSON.stringify({ id, kind, visible: false, interactive: false, passed: false, diag: { fixtureInvalid: true } })}`,
        );
        continue;
      }

      let evalException = false;
      let diag = null;

      try {
        await navigate(cdp, `${WEB_ORIGIN}/app/chat/${cid}`);
        // Wait for assistant message to mount
        await waitFor(
          cdp,
          `return Boolean(document.querySelector('[data-testid="chat-visual-' + ${JSON.stringify(kind)} + '"]')) || Boolean(document.querySelector('[data-testid="chat-message-assistant"]'));`,
          8000,
          `render case ${id}`,
        );
        await sleep(150);

        const check = await evalJs(
          cdp,
          `const kind = ${JSON.stringify(kind)};
           const expectedBranched = ${JSON.stringify(expectedBranched)};
           const expectedTimeControls = ${JSON.stringify(expectedTimeControls)};
           const el = document.querySelector('[data-testid="chat-visual-' + kind + '"]');
           if (!el) return { visible: false, interactive: false };
           const rect = el.getBoundingClientRect();
           const hasContent =
             (el.innerText || "").trim().length > 0 ||
             el.querySelectorAll("svg rect, svg path, svg text, button").length > 0;
           const visible = rect.width > 0 && rect.height > 0 && hasContent;
           if (!visible) return { visible: false, interactive: false };

           let interactive = false;
           let diag = null;
           if (kind === "parameter_chart") {
             const nonDialog = (sel) =>
               [...el.querySelectorAll(sel)].filter((n) => !n.closest("dialog"));
             const slider = nonDialog('[data-testid="chat-chart-slider"]')[0];
             const valEl = nonDialog('[data-testid="chat-chart-computed-value"]')[0];
             if (slider && valEl) {
               const minV = Number(slider.min || 1);
               const maxV = Number(slider.max || 8);
               const curV = Number(slider.value || minV);
               const nextV = curV === maxV ? minV : maxV;
               const beforeReadout = (valEl.textContent || "").trim();
               const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
               setter.call(slider, String(nextV));
               slider.dispatchEvent(new Event("input", { bubbles: true }));
               slider.dispatchEvent(new Event("change", { bubbles: true }));
               await new Promise((r) => setTimeout(r, 120));
               const afterVal = Number(slider.value);
               const afterReadout = (valEl.textContent || "").trim();
               const askBtn =
                 nonDialog('[data-testid="chat-chart-ask-selected-btn"]')[0] ||
                 nonDialog('[data-testid="chat-chart-bar"]')[0];
               if (askBtn) {
                 askBtn.dispatchEvent(new MouseEvent("click", { bubbles: true }));
                 await new Promise((r) => setTimeout(r, 100));
               }
               const unchangedChipOk = [
                 ...document.querySelectorAll('[data-testid="chat-quote-chip"]'),
               ].some((c) => c.dataset.annotationValue === String(nextV));

               // Local jobs count override, dynamic readout, draft anchor, and reset (0 POSTs)
               let jobsOverrideOk = false;
               let timeControlsOk = true;
               let timeDiag = null;
               const readoutText = (
                 nonDialog('[data-testid="chat-chart-readout-summary"]')[0]?.textContent || ""
               ).trim();
               const detailsToggle = nonDialog('[data-testid="chat-chart-details-toggle"]')[0];
               if (detailsToggle && readoutText.length > 0) {
                 detailsToggle.click();
                 await new Promise((r) => setTimeout(r, 80));
                 const jobsInput = nonDialog('[data-testid="chat-chart-jobs-input"]')[0];
                 const resetBtn = nonDialog('[data-testid="chat-chart-jobs-reset"]')[0];
                 if (jobsInput && resetBtn) {
                   const origJobs = Number(jobsInput.value);
                   const customJobs = origJobs === 123 ? 125 : 123;
                   setter.call(jobsInput, String(customJobs));
                   jobsInput.dispatchEvent(new Event("input", { bubbles: true }));
                   jobsInput.dispatchEvent(new Event("change", { bubbles: true }));
                   await new Promise((r) => setTimeout(r, 100));
                   const customReadout = (valEl.textContent || "").trim();
                   nonDialog('[data-testid="chat-chart-ask-selected-btn"]')[0]?.click();
                   await new Promise((r) => setTimeout(r, 100));
                   const expectedJobsAnchor = "jobs_" + customJobs + "_workers_" + nextV;
                   const customChipOk = [
                     ...document.querySelectorAll('[data-testid="chat-quote-chip"]'),
                   ].some((c) => c.dataset.annotationValue === expectedJobsAnchor);
                   resetBtn.click();
                   await new Promise((r) => setTimeout(r, 80));
                   const resetReadout = (valEl.textContent || "").trim();
                   jobsOverrideOk =
                     customReadout !== afterReadout &&
                     customChipOk &&
                     Number(jobsInput.value) === origJobs &&
                     resetReadout === afterReadout;

                   // Verify time_controls behavior (valid enabled vs absent/invalid hidden)
                   if (expectedTimeControls && expectedTimeControls.enabled) {
                     timeDiag = {
                       noClosedDialogDupes: false,
                       inputsPresent: false,
                       queueInfoOk: false,
                       recomputeOk: false,
                       askAnchorOk: false,
                       barAnchorOk: false,
                       fallbackTableOk: false,
                       expandedDialogOk: false,
                       resetOk: false,
                     };
                     const closedDialogDupes = el.querySelectorAll(
                       'dialog [data-testid="chat-chart-minutes-input"], dialog [data-testid="chat-chart-startup-input"]',
                     ).length;
                     const allMinInputs = el.querySelectorAll('[data-testid="chat-chart-minutes-input"]');
                     const allStartupInputs = el.querySelectorAll('[data-testid="chat-chart-startup-input"]');
                     timeDiag.noClosedDialogDupes =
                       closedDialogDupes === 0 &&
                       allMinInputs.length === 1 &&
                       allStartupInputs.length === 1;

                     const minInput = nonDialog('[data-testid="chat-chart-minutes-input"]')[0];
                     const startupInput = nonDialog('[data-testid="chat-chart-startup-input"]')[0];
                     timeDiag.inputsPresent = Boolean(
                       minInput &&
                         startupInput &&
                         Number(minInput.value) === expectedTimeControls.minutesPerJob &&
                         Number(startupInput.value) === expectedTimeControls.startupMinutes,
                     );

                     if (timeDiag.noClosedDialogDupes && timeDiag.inputsPresent) {
                       const customMinutes =
                         expectedTimeControls.minutesPerJob === 5 ? 6 : 5;
                       const customStartup = 0;
                       setter.call(minInput, String(customMinutes));
                       minInput.dispatchEvent(new Event("input", { bubbles: true }));
                       minInput.dispatchEvent(new Event("change", { bubbles: true }));
                       setter.call(startupInput, String(customStartup));
                       startupInput.dispatchEvent(new Event("input", { bubbles: true }));
                       startupInput.dispatchEvent(new Event("change", { bubbles: true }));
                       await new Promise((r) => setTimeout(r, 100));

                       const expectedRounds = Math.ceil(origJobs / nextV);
                       const expectedQueue = Math.max(0, origJobs - nextV);
                       const expectedTotal =
                         customStartup + expectedRounds * customMinutes;
                       const computedNum = Number.parseFloat(
                         (valEl.textContent || "").trim(),
                       );
                       const summaryNow = (
                         nonDialog('[data-testid="chat-chart-readout-summary"]')[0]?.textContent || ""
                       ).trim();
                       const queueEl = nonDialog('[data-testid="chat-chart-queue-info"]')[0];
                       timeDiag.queueInfoOk = Boolean(
                         queueEl &&
                           Number(queueEl.dataset.queueAfterFirst) === expectedQueue &&
                           Number(queueEl.dataset.rounds) === expectedRounds,
                       );
                       timeDiag.recomputeOk =
                         computedNum === expectedTotal &&
                         summaryNow.includes(String(expectedTotal)) &&
                         summaryNow.includes(String(customStartup));

                       const expectedAskAnchor =
                         "jobs_" +
                         origJobs +
                         "_workers_" +
                         nextV +
                         "_minutes_" +
                         customMinutes +
                         "_startup_" +
                         customStartup;
                       const askAfterTime = nonDialog('[data-testid="chat-chart-ask-selected-btn"]')[0];
                       if (askAfterTime) {
                         askAfterTime.click();
                         await new Promise((r) => setTimeout(r, 100));
                       }
                       timeDiag.askAnchorOk =
                         askAfterTime?.getAttribute("data-annotation-value") === expectedAskAnchor &&
                         [...document.querySelectorAll('[data-testid="chat-quote-chip"]')].some(
                           (c) => c.dataset.annotationValue === expectedAskAnchor,
                         );

                       // Click a different bar/point and verify exact anchor encoding on point click
                       const altBar = nonDialog('[data-testid="chat-chart-bar"]').find(
                         (b) => Number(b.dataset.chartValue) !== nextV,
                       );
                       const barN = altBar ? Number(altBar.dataset.chartValue) : nextV;
                       const expectedBarAnchor =
                         "jobs_" +
                         origJobs +
                         "_workers_" +
                         barN +
                         "_minutes_" +
                         customMinutes +
                         "_startup_" +
                         customStartup;
                       if (altBar) {
                         altBar.dispatchEvent(new MouseEvent("click", { bubbles: true }));
                         await new Promise((r) => setTimeout(r, 100));
                       }
                       const barTotalExpected =
                         customStartup + Math.ceil(origJobs / barN) * customMinutes;
                       timeDiag.barAnchorOk =
                         Boolean(altBar) &&
                         altBar.getAttribute("data-annotation-value") === expectedBarAnchor &&
                         [...document.querySelectorAll('[data-testid="chat-quote-chip"]')].some(
                           (c) => c.dataset.annotationValue === expectedBarAnchor,
                         );

                       // Fallback table reflects modified timings
                       const fbToggle = nonDialog('[data-testid="chat-visual-fallback-toggle"]')[0];
                       if (fbToggle) {
                         fbToggle.click();
                         await new Promise((r) => setTimeout(r, 80));
                         const tbl = nonDialog("table")[0];
                         const tblTxt = (tbl?.innerText || "").trim();
                         timeDiag.fallbackTableOk =
                           Boolean(tbl) && tblTxt.includes(String(barTotalExpected));
                         fbToggle.click();
                         await new Promise((r) => setTimeout(r, 80));
                       }

                       // Expanded dialog check: mount controls inside open dialog without leaving duplicates after close
                       const expandBtn = nonDialog('[data-testid="chat-visual-expand-btn"]')[0];
                       if (expandBtn) {
                         expandBtn.click();
                         await new Promise((r) => setTimeout(r, 100));
                         const openDlg = el.querySelector("dialog[open]");
                         const dlgMinInputs = openDlg
                           ? openDlg.querySelectorAll('[data-testid="chat-chart-minutes-input"]')
                           : [];
                         const dlgStartupInputs = openDlg
                           ? openDlg.querySelectorAll('[data-testid="chat-chart-startup-input"]')
                           : [];
                         const openOk =
                           Boolean(openDlg) &&
                           dlgMinInputs.length === 1 &&
                           dlgStartupInputs.length === 1 &&
                           Number(dlgMinInputs[0].value) === customMinutes &&
                           Number(dlgStartupInputs[0].value) === customStartup &&
                           nonDialog('[data-testid="chat-chart-minutes-input"]').length === 1;
                         const closeBtn = openDlg?.querySelector('button[aria-label="Đóng"], button[aria-label="Close"]');
                         closeBtn?.click();
                         await new Promise((r) => setTimeout(r, 80));
                         const afterCloseDlgDupes = el.querySelectorAll(
                           'dialog [data-testid="chat-chart-minutes-input"], dialog [data-testid="chat-chart-startup-input"]',
                         ).length;
                         timeDiag.expandedDialogOk =
                           openOk && !el.querySelector("dialog[open]") && afterCloseDlgDupes === 0;
                       }

                       // Reset restores original values & integer annotation value
                       const resetNow = nonDialog('[data-testid="chat-chart-jobs-reset"]')[0];
                       resetNow?.click();
                       await new Promise((r) => setTimeout(r, 80));
                       const restoredTotal =
                         expectedTimeControls.startupMinutes +
                         Math.ceil(origJobs / barN) * expectedTimeControls.minutesPerJob;
                       const valAfterReset = nonDialog('[data-testid="chat-chart-computed-value"]')[0];
                       const askAfterReset = nonDialog('[data-testid="chat-chart-ask-selected-btn"]')[0];
                       timeDiag.resetOk =
                         Number(nonDialog('[data-testid="chat-chart-jobs-input"]')[0]?.value) === origJobs &&
                         Number(nonDialog('[data-testid="chat-chart-minutes-input"]')[0]?.value) ===
                           expectedTimeControls.minutesPerJob &&
                         Number(nonDialog('[data-testid="chat-chart-startup-input"]')[0]?.value) ===
                           expectedTimeControls.startupMinutes &&
                         Number.parseFloat((valAfterReset?.textContent || "").trim()) === restoredTotal &&
                         askAfterReset?.getAttribute("data-annotation-value") === String(barN);
                     }

                     timeControlsOk = Object.values(timeDiag).every(Boolean);
                     diag = timeDiag;
                   } else {
                     // Absent or invalid time_controls must NOT render time inputs
                     timeControlsOk =
                       el.querySelectorAll('[data-testid="chat-chart-minutes-input"]').length === 0 &&
                       el.querySelectorAll('[data-testid="chat-chart-startup-input"]').length === 0;
                   }
                 }
               }

               const toggleBtn = nonDialog('[data-testid="chat-visual-fallback-toggle"]')[0];
               let tableOk = true;
               if (toggleBtn) {
                 toggleBtn.click();
                 await new Promise((r) => setTimeout(r, 80));
                 tableOk = Boolean(nonDialog("table")[0]);
                 toggleBtn.click();
               }
               interactive =
                 afterVal === nextV &&
                 beforeReadout.length > 0 &&
                 afterReadout.length > 0 &&
                 unchangedChipOk &&
                 jobsOverrideOk &&
                 timeControlsOk &&
                 tableOk;
             }
           } else if (kind === "process" && expectedBranched) {
             const norm = (s) => String(s || "").replace(/\\s+/g, " ").trim();
             const isShown = (node) => {
               if (!node) return false;
               const r = node.getBoundingClientRect();
               return r.width > 0 && r.height > 0;
             };
             const stageDiag = {
               hasBranchedRoot: false,
               hasBackEdgeAttrOk: false,
               routesMatched: false,
               routesShown: false,
               backAttrOk: false,
               ariaOk: false,
               routeTextOk: false,
               routesOk: false,
               decisionControlsOk: false,
               backControlsOk: false,
               hasRequiredControls: false,
               navOk: false,
               navFocusedOk: false,
               navActiveOk: false,
               navNoQuotesOk: false,
               noteOk: false,
               quoteOk: false,
               fallbackOk: false,
             };
             const branchedRoot = [...el.querySelectorAll('[data-testid="chat-process-branched"]')].find(
               (node) => !node.closest("dialog") && isShown(node),
             );
             stageDiag.hasBranchedRoot = Boolean(branchedRoot);
             if (!branchedRoot) return { visible: false, interactive: false, diag: stageDiag };
             stageDiag.hasBackEdgeAttrOk =
               (branchedRoot.dataset.hasBackEdge === "true") ===
               (expectedBranched.backEdges.length > 0);
             if (!stageDiag.hasBackEdgeAttrOk) {
               return { visible: false, interactive: false, diag: stageDiag };
             }

             const routeBtns = [...branchedRoot.querySelectorAll('[data-testid="chat-process-branch-btn"]')];
             let routesMatched = true;
             let routesShown = true;
             let backAttrOk = true;
             let ariaOk = true;
             let routeTextOk = true;
             for (const tr of expectedBranched.transitions) {
               const btn = routeBtns.find(
                 (b) =>
                   b.dataset.fromId === tr.from_id &&
                   b.dataset.toId === tr.to_id &&
                   norm(b.dataset.branchLabel) === norm(tr.label),
               );
               if (!btn) {
                 routesMatched = false;
                 routesShown = false;
                 backAttrOk = false;
                 ariaOk = false;
                 routeTextOk = false;
                 continue;
               }
               if (!isShown(btn)) routesShown = false;
               if ((btn.dataset.backEdge === "true") !== Boolean(tr.isBack)) {
                 backAttrOk = false;
               }
               if (tr.isBack) {
                 const aria = norm(btn.getAttribute("aria-label")).toLowerCase();
                 if (!aria.includes("quay lại") && !aria.includes("return")) {
                   ariaOk = false;
                 }
               }
               const txt = norm(btn.textContent);
               const destLabel = expectedBranched.labelById[tr.to_id] || "";
               if (!txt.includes(norm(tr.label)) || !txt.includes(norm(destLabel))) {
                 routeTextOk = false;
               }
             }
             const routesOk =
               routesMatched && routesShown && backAttrOk && ariaOk && routeTextOk;
             const decisionBtns = routeBtns.filter((b) => b.dataset.decision === "true");
             const backBtns = routeBtns.filter((b) => b.dataset.backEdge === "true");
             const decisionControlsOk =
               expectedBranched.decisionFromIds.length === 0 || decisionBtns.length >= 2;
             const backControlsOk =
               expectedBranched.backEdges.length === 0 ||
               backBtns.length === expectedBranched.backEdges.length;
             const hasRequiredControls = decisionControlsOk && backControlsOk;
             stageDiag.routesMatched = routesMatched;
             stageDiag.routesShown = routesShown;
             stageDiag.backAttrOk = backAttrOk;
             stageDiag.ariaOk = ariaOk;
             stageDiag.routeTextOk = routeTextOk;
             stageDiag.routesOk = routesOk;
             stageDiag.decisionControlsOk = decisionControlsOk;
             stageDiag.backControlsOk = backControlsOk;
             stageDiag.hasRequiredControls = hasRequiredControls;
             if (!routesOk || !hasRequiredControls) {
               return { visible: true, interactive: false, diag: stageDiag };
             }

             // Test clicking decision branch buttons (if acyclic/cyclic with decisions)
             // and back-link buttons (if cyclic, including pure cycles with no decision)
             const sampleRoutes = [];
             if (expectedBranched.decisionFromIds.length > 0) {
               const firstDecisionId = expectedBranched.decisionFromIds[0];
               sampleRoutes.push(
                 ...decisionBtns
                   .filter((b) => b.dataset.fromId === firstDecisionId)
                   .slice(0, 2),
               );
             }
             if (backBtns.length > 0 && !sampleRoutes.includes(backBtns[0])) {
               sampleRoutes.push(backBtns[0]);
             }
             let navOk = sampleRoutes.length > 0;
             let navFocusedOk = navOk;
             let navActiveOk = navOk;
             let navNoQuotesOk = navOk;
             let lastTargetId = "";
             for (const routeBtn of sampleRoutes) {
               const targetId = routeBtn.dataset.toId || "";
               routeBtn.click();
               await new Promise((r) => setTimeout(r, 80));
               const targetStep = [...branchedRoot.querySelectorAll('[data-testid="chat-process-step"]')].find(
                 (s) => s.dataset.stepId === targetId,
               );
               const focusedTarget = Boolean(
                 targetStep &&
                   (document.activeElement === targetStep ||
                     targetStep.contains(document.activeElement)),
               );
               const activeOk =
                 targetStep?.dataset.activeStep === "true" &&
                 targetStep?.getAttribute("aria-current") === "step";
               const noQuotesYet =
                 document.querySelectorAll('[data-testid="chat-quote-chip"]').length === 0;
               if (!focusedTarget) navFocusedOk = false;
               if (!activeOk) navActiveOk = false;
               if (!noQuotesYet) navNoQuotesOk = false;
               if (!focusedTarget || !activeOk || !noQuotesYet) {
                 navOk = false;
                 break;
               }
               lastTargetId = targetId;
             }
             stageDiag.navOk = navOk;
             stageDiag.navFocusedOk = navFocusedOk;
             stageDiag.navActiveOk = navActiveOk;
             stageDiag.navNoQuotesOk = navNoQuotesOk;

             // Test optional local ephemeral per-step note editor (not stored, not in quotes)
             let noteOk = false;
             const sampleNote = "Ghi chu tam QA branched";
             if (navOk && lastTargetId) {
               const noteToggle = [...branchedRoot.querySelectorAll('[data-testid="chat-process-note-toggle"]')].find(
                 (b) => b.dataset.stepId === lastTargetId,
               );
               if (isShown(noteToggle)) {
                 noteToggle.click();
                 await new Promise((r) => setTimeout(r, 60));
                 const noteInput = [...branchedRoot.querySelectorAll('[data-testid="chat-process-note-input"]')].find(
                   (t) => t.dataset.stepId === lastTargetId,
                 );
                 if (isShown(noteInput)) {
                   const taSetter = Object.getOwnPropertyDescriptor(
                     HTMLTextAreaElement.prototype,
                     "value",
                   ).set;
                   taSetter.call(noteInput, sampleNote);
                   noteInput.dispatchEvent(new Event("input", { bubbles: true }));
                   await new Promise((r) => setTimeout(r, 60));
                   const inLocal = Object.keys(window.localStorage || {}).some((k) =>
                     String(window.localStorage.getItem(k) || "").includes(sampleNote),
                   );
                   const inSession = Object.keys(window.sessionStorage || {}).some((k) =>
                     String(window.sessionStorage.getItem(k) || "").includes(sampleNote),
                   );
                   noteOk = noteInput.value === sampleNote && !inLocal && !inSession;
                 }
               }
             }
             stageDiag.noteOk = noteOk;

             // Existing annotation interaction: click Ask on target step -> exact item.id, no step note in quote
             let quoteOk = false;
             if (noteOk && lastTargetId) {
               const askStepBtn = [...branchedRoot.querySelectorAll('[data-testid="chat-visual-element-btn"]')].find(
                 (b) => b.dataset.visualItemId === lastTargetId,
               );
               if (isShown(askStepBtn)) {
                 askStepBtn.click();
                 await new Promise((r) => setTimeout(r, 100));
                 const chips = [...document.querySelectorAll('[data-testid="chat-quote-chip"]')];
                 const chip = chips[0];
                 if (chip && chip.dataset.annotationValue === lastTargetId) {
                   chip.querySelector("button")?.click();
                   await new Promise((r) => setTimeout(r, 60));
                   const quoteBarText = document.querySelector('[data-testid="chat-quotes-bar"]')?.innerText || "";
                   const quoteNoteVal = document.querySelector('[data-testid="chat-quote-note-input"]')?.value || "";
                   quoteOk =
                     !quoteBarText.includes(sampleNote) &&
                     !quoteNoteVal.includes(sampleNote);
                 }
               }
             }
             stageDiag.quoteOk = quoteOk;

             // Fallback table preserves branch/back paths
             const toggleBtn = el.querySelector('[data-testid="chat-visual-fallback-toggle"]');
             let tableOk = true;
             if (toggleBtn) {
               toggleBtn.click();
               await new Promise((r) => setTimeout(r, 80));
               const tbl = [...el.querySelectorAll("table")].find(
                 (t) => !t.closest("dialog"),
               );
               const tblText = norm(tbl?.innerText || "");
               const sampleTr =
                 expectedBranched.backEdges[0] ||
                 expectedBranched.transitions[0];
               tableOk =
                 Boolean(tbl) &&
                 Boolean(sampleTr) &&
                 tblText.includes(norm(sampleTr.label)) &&
                 tblText.includes(norm(expectedBranched.labelById[sampleTr.to_id] || ""));
               toggleBtn.click();
             }
             stageDiag.fallbackOk = tableOk;

             interactive = navOk && noteOk && quoteOk && tableOk;
             diag = stageDiag;
           } else if (kind === "process" || kind === "pyramid") {
             const btns = [...el.querySelectorAll('[data-testid="chat-visual-element-btn"]')];
             if (btns.length > 0) {
               btns[0].click();
               await new Promise((r) => setTimeout(r, 100));
               const chipAppeared =
                 document.querySelectorAll('[data-testid="chat-quote-chip"]').length > 0;
               const toggleBtn = el.querySelector('[data-testid="chat-visual-fallback-toggle"]');
               let tableOk = true;
               if (toggleBtn) {
                 toggleBtn.click();
                 await new Promise((r) => setTimeout(r, 80));
                 tableOk = Boolean(el.querySelector("table"));
                 toggleBtn.click();
               }
               interactive = chipAppeared && tableOk;
             }
           }
           return { visible, interactive, diag };`,
        );
        visible = Boolean(check?.visible);
        interactive = Boolean(check?.interactive);
        diag = check?.diag ?? null;
      } catch {
        visible = false;
        interactive = false;
        evalException = true;
      }

      const enforceZeroPosts =
        isBranchedProcess || Boolean(expectedTimeControls?.enabled);
      const passed =
        visible &&
        interactive &&
        caseExceptions.length === 0 &&
        caseForbiddenTurns === 0 &&
        (!enforceZeroPosts || caseAnyPosts === 0);
      if (!passed) anyFailed = true;
      const resultPayload = { id, kind, visible, interactive, passed };
      if (!passed && (enforceZeroPosts || evalException)) {
        resultPayload.diag = {
          ...(diag || {}),
          evalException,
          pageException: caseExceptions.length > 0,
          forbiddenPosts:
            caseForbiddenTurns > 0 || (enforceZeroPosts && caseAnyPosts > 0),
        };
      }
      console.log(`RENDER_RESULT ${JSON.stringify(resultPayload)}`);
    }

    try {
      await cdp.send("Fetch.disable");
    } catch {
      // ignore
    }

    if (anyFailed || totalForbiddenTurns > 0) {
      process.exitCode = 1;
    }
  } finally {
    cdp?.close();
    killTree(chromeProc);
    killTree(nextProc);
    await sleep(500);
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup lock
    }
  }
}

async function runNavigationOnlyMode() {
  let chromeProc = null;
  let cdp = null;
  const tempProfileDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "lexora-chat-nav-qa-"),
  );

  try {
    const apiOk = await waitForHttp(`${API_ORIGIN}/api/auth/providers`, 5000);
    record(
      "nav_backend_reachable",
      apiOk ? "PASS" : "FAIL",
      apiOk ? `Reachable at ${API_ORIGIN}` : `Unreachable at ${API_ORIGIN}`,
    );
    if (!apiOk) {
      process.exitCode = 1;
      return;
    }

    const webOk = await waitForHttp(`${WEB_ORIGIN}/login`, 5000);
    record(
      "nav_web_already_running",
      webOk ? "PASS" : "FAIL",
      webOk ? `Using existing server at ${WEB_ORIGIN}` : `No server at ${WEB_ORIGIN}`,
    );
    if (!webOk) {
      process.exitCode = 1;
      return;
    }

    const chromeBin = findChromeBinary();
    if (!chromeBin) {
      record("nav_chrome_binary", "FAIL", "No local Chrome/Edge binary found");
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
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    const targetsUrl = `http://127.0.0.1:${cdpPort}/json/list`;
    let pageWsUrl = null;
    for (let i = 0; i < 40; i += 1) {
      try {
        const res = await fetch(targetsUrl);
        const list = await res.json();
        const page = list.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
        if (page) {
          pageWsUrl = page.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // wait for CDP
      }
      await sleep(250);
    }
    if (!pageWsUrl) {
      throw new Error("Could not connect to Chrome CDP");
    }

    cdp = new MiniCdpClient(pageWsUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Network.enable");

    const pageErrors = [];
    let chatPostCount = 0;
    cdp.on("Runtime.exceptionThrown", (params) => {
      const desc =
        params?.exceptionDetails?.exception?.description ||
        params?.exceptionDetails?.text ||
        "Runtime exception";
      pageErrors.push(desc);
    });
    cdp.on("Network.requestWillBeSent", (params) => {
      const url = params?.request?.url || "";
      const method = params?.request?.method || "GET";
      if (method === "POST" && url.includes("/api/chat/")) {
        chatPostCount += 1;
      }
    });

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const getNavState = async () =>
      evalJs(
        cdp,
        `const href = window.location.pathname + window.location.search;
         const h1 = (document.querySelector("main h1")?.textContent || document.querySelector("h1")?.textContent || "").trim();
         const nav = document.querySelector('[data-testid="user-top-navigation"]');
         const navItems = nav ? [...nav.querySelectorAll("nav a, nav button")].map((el) => ({
           testId: el.getAttribute("data-testid") || "",
           text: (el.textContent || "").trim(),
           ariaCurrent: el.getAttribute("aria-current") || "",
           activeClass: el.className.includes("bg-primary-soft"),
         })) : [];
         const mainText = (document.querySelector("main")?.innerText || "").trim();
         const docLinks = document.querySelectorAll('main a[href*="/app/notebooks/"]').length;
         return { href, h1, navItems, mainTextLen: mainText.length, mainSnippet: mainText.slice(0, 200), docLinks };`,
      );

    const clickTopNav = async (testId, fallbackTexts) => {
      const clicked = await evalJs(
        cdp,
        `const nav = document.querySelector('[data-testid="user-top-navigation"]');
         let el = nav?.querySelector('[data-testid="${testId}"]');
         if (!el && nav) {
           const labels = ${JSON.stringify(fallbackTexts)};
           el = [...nav.querySelectorAll("nav a, nav button")].find((b) =>
             labels.some((lbl) => (b.textContent || "").includes(lbl))
           );
         }
         if (!el) return false;
         el.click();
         return true;`,
      );
      return Boolean(clicked);
    };

    const isRecentState = (st) => {
      const headingOk =
        st.h1.includes("Tài liệu đã đọc gần đây") ||
        st.h1.includes("Recently opened documents");
      const contentOrEmpty =
        st.docLinks > 0 ||
        st.mainSnippet.includes("Chưa có tài liệu nào gần đây") ||
        st.mainSnippet.includes("No recent documents yet");
      const activeRecent = st.navItems.some(
        (n) =>
          (n.testId === "top-nav-recent" ||
            n.text.includes("Đọc gần đây") ||
            n.text.includes("Recent")) &&
          (n.ariaCurrent === "page" || n.activeClass),
      );
      const libraryInactive = !st.navItems.some(
        (n) =>
          (n.testId === "top-nav-library" ||
            n.text === "Thư viện" ||
            n.text === "Library") &&
          (n.ariaCurrent === "page" || n.activeClass),
      );
      return {
        ok:
          st.href === "/app?section=recent" &&
          headingOk &&
          contentOrEmpty &&
          activeRecent &&
          libraryInactive,
        headingOk,
        contentOrEmpty,
        activeRecent,
        libraryInactive,
      };
    };

    const isStatsState = (st) => {
      const headingOk =
        st.h1.includes("Tổng quan nghiên cứu của bạn") ||
        st.h1.includes("Your reading & AI overview");
      const activeStats = st.navItems.some(
        (n) =>
          (n.testId === "top-nav-stats" ||
            n.text.includes("Thống kê") ||
            n.text.includes("Stats")) &&
          (n.ariaCurrent === "page" || n.activeClass),
      );
      return {
        ok: st.href === "/app?section=stats" && headingOk && activeStats,
        headingOk,
        activeStats,
      };
    };

    const isAiSettingsState = (st) => {
      const headingOk =
        st.h1.includes("Cài đặt hành vi dịch") ||
        st.h1.includes("AI Behaviour Settings");
      const activeAi = st.navItems.some(
        (n) =>
          (n.testId === "top-nav-ai-settings" ||
            n.text.includes("Cài đặt AI") ||
            n.text.includes("AI Behaviour")) &&
          (n.ariaCurrent === "page" || n.activeClass),
      );
      return {
        ok: st.href === "/app?section=ai-settings" && headingOk && activeAi,
        headingOk,
        activeAi,
      };
    };

    const isLibraryState = (st) => {
      const headingOk =
        st.h1.includes("Thư viện cá nhân") ||
        st.h1.includes("Personal library");
      const activeLib = st.navItems.some(
        (n) =>
          (n.testId === "top-nav-library" ||
            n.text === "Thư viện" ||
            n.text === "Library") &&
          (n.ariaCurrent === "page" || n.activeClass),
      );
      return {
        ok:
          (st.href === "/app" || st.href === "/app?section=library") &&
          headingOk &&
          activeLib,
        headingOk,
        activeLib,
      };
    };

    // 1. Login as synthetic dev account directly to /app/chat
    await navigate(
      cdp,
      `${WEB_ORIGIN}/api/auth/login?account=minh.nguyen%40lexora.local&next=%2Fapp%2Fchat`,
    );
    await waitFor(
      cdp,
      `return window.location.pathname === "/app/chat" && Boolean(document.querySelector('[data-testid="user-top-navigation"]')) && Boolean(document.querySelector('[data-testid="chat-composer-input"], [data-testid="chat-capabilities-unavailable"]'));`,
      20000,
      "chat workspace ready",
    );
    await sleep(300);

    // 2. Real click from /app/chat -> Đọc gần đây
    const clickedRecent = await clickTopNav("top-nav-recent", ["Đọc gần đây", "Recent"]);
    if (!clickedRecent) {
      record("chat_to_recent_click", "FAIL", "Recent nav button not found on /app/chat");
    } else {
      await waitFor(
        cdp,
        `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
         return window.location.pathname === "/app" && h1.length > 0;`,
        15000,
        "navigate to /app from chat",
      );
      await sleep(350);
      const st = await getNavState();
      const check = isRecentState(st);
      record(
        "chat_to_recent_click",
        check.ok ? "PASS" : "FAIL",
        `href=${st.href}, h1=${JSON.stringify(st.h1)}, docLinks=${st.docLinks}, activeRecent=${check.activeRecent}, libraryInactive=${check.libraryInactive}`,
      );
    }

    // 3. Reload /app?section=recent and confirm it stays on Recent (does not reset to Library)
    await cdp.send("Page.reload", { ignoreCache: false });
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return window.location.pathname === "/app" && h1.length > 0;`,
      15000,
      "reload /app?section=recent",
    );
    await sleep(350);
    {
      const st = await getNavState();
      const check = isRecentState(st);
      record(
        "recent_reload_persists",
        check.ok ? "PASS" : "FAIL",
        `href=${st.href}, h1=${JSON.stringify(st.h1)}, docLinks=${st.docLinks}, activeRecent=${check.activeRecent}`,
      );
    }

    // 4. Switch tabs inside /app: Stats -> AI Settings -> Library -> Chat AI
    await clickTopNav("top-nav-stats", ["Thống kê cá nhân", "Personal Stats"]);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return h1.includes("Tổng quan nghiên cứu") || h1.includes("Your reading & AI overview");`,
      10000,
      "stats tab rendered",
    );
    await sleep(200);
    const statsSt = await getNavState();
    const statsCheck = isStatsState(statsSt);

    await clickTopNav("top-nav-ai-settings", ["Cài đặt AI", "AI Behaviour"]);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return h1.includes("Cài đặt hành vi dịch") || h1.includes("AI Behaviour Settings");`,
      10000,
      "ai-settings tab rendered",
    );
    await sleep(200);
    const aiSt = await getNavState();
    const aiCheck = isAiSettingsState(aiSt);

    await clickTopNav("top-nav-library", ["Thư viện", "Library"]);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return h1.includes("Thư viện cá nhân") || h1.includes("Personal library");`,
      10000,
      "library tab rendered",
    );
    await sleep(200);
    const libSt = await getNavState();
    const libCheck = isLibraryState(libSt);

    record(
      "top_nav_tab_switching",
      statsCheck.ok && aiCheck.ok && libCheck.ok ? "PASS" : "FAIL",
      `stats=${statsCheck.ok}(${statsSt.href}), ai=${aiCheck.ok}(${aiSt.href}), library=${libCheck.ok}(${libSt.href})`,
    );

    // 5. Switch from /app/chat -> Stats -> Recent, then Back -> Stats, Back -> /app/chat, Forward -> Stats, Forward -> Recent
    await clickTopNav("top-nav-chat-link", ["Chat AI", "AI Chat"]);
    await waitFor(
      cdp,
      `return window.location.pathname === "/app/chat";`,
      10000,
      "back to /app/chat",
    );
    await sleep(250);
    await clickTopNav("top-nav-stats", ["Thống kê cá nhân", "Personal Stats"]);
    await waitFor(
      cdp,
      `return window.location.search.includes("section=stats") && ((document.querySelector("main h1")?.textContent || "").includes("Tổng quan nghiên cứu") || (document.querySelector("main h1")?.textContent || "").includes("Your reading"));`,
      12000,
      "chat -> stats",
    );
    await sleep(200);
    const chatToStats = isStatsState(await getNavState()).ok;

    await clickTopNav("top-nav-recent", ["Đọc gần đây", "Recent"]);
    await waitFor(
      cdp,
      `return window.location.search.includes("section=recent") && ((document.querySelector("main h1")?.textContent || "").includes("Tài liệu đã đọc gần đây") || (document.querySelector("main h1")?.textContent || "").includes("Recently opened"));`,
      10000,
      "stats -> recent",
    );
    await sleep(200);

    await evalJs(cdp, `window.history.back();`);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return window.location.search.includes("section=stats") && h1.length > 0;`,
      10000,
      "history.back -> stats",
    );
    await sleep(200);
    const backToStats = isStatsState(await getNavState()).ok;

    await evalJs(cdp, `window.history.back();`);
    await waitFor(
      cdp,
      `return window.location.pathname === "/app/chat" && Boolean(document.querySelector('[data-testid="user-top-navigation"]'));`,
      10000,
      "history.back -> /app/chat",
    );
    await sleep(200);
    const backToChat = (await getNavState()).href === "/app/chat";

    await evalJs(cdp, `window.history.forward();`);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return window.location.search.includes("section=stats") && h1.length > 0;`,
      12000,
      "history.forward -> stats",
    );
    await sleep(200);
    const fwdToStats = isStatsState(await getNavState()).ok;

    await evalJs(cdp, `window.history.forward();`);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return window.location.search.includes("section=recent") && h1.length > 0;`,
      10000,
      "history.forward -> recent",
    );
    await sleep(200);
    const fwdToRecent = isRecentState(await getNavState()).ok;

    record(
      "history_back_forward_navigation",
      chatToStats && backToStats && backToChat && fwdToStats && fwdToRecent
        ? "PASS"
        : "FAIL",
      `chatToStats=${chatToStats}, backToStats=${backToStats}, backToChat=${backToChat}, fwdToStats=${fwdToStats}, fwdToRecent=${fwdToRecent}`,
    );

    // 6. Direct deep link to /app?section=ai-settings and /app?section=recent
    await navigate(cdp, `${WEB_ORIGIN}/app?section=ai-settings`);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return h1.length > 0;`,
      15000,
      "deep link ai-settings",
    );
    await sleep(250);
    const deepAiSt = await getNavState();
    const deepAiOk = isAiSettingsState(deepAiSt).ok;

    await navigate(cdp, `${WEB_ORIGIN}/app?section=recent`);
    await waitFor(
      cdp,
      `const h1 = (document.querySelector("main h1")?.textContent || "").trim();
       return h1.length > 0;`,
      15000,
      "deep link recent",
    );
    await sleep(250);
    const deepRecentSt = await getNavState();
    const deepRecentOk = isRecentState(deepRecentSt).ok;

    record(
      "deep_link_sections",
      deepAiOk && deepRecentOk ? "PASS" : "FAIL",
      `deepAi=${deepAiOk}(${deepAiSt.h1}), deepRecent=${deepRecentOk}(${deepRecentSt.h1})`,
    );

    // 7. Brand left edge vs chat-new-btn at 1800x900 CSS px on /app/chat
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1800,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await navigate(cdp, `${WEB_ORIGIN}/app/chat`);
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-brand="lexora"]')) && Boolean(document.querySelector('[data-testid="chat-new-btn"]'));`,
      15000,
      "1800px /app/chat ready",
    );
    await sleep(300);
    const alignMetrics = await evalJs(
      cdp,
      `const brand = document.querySelector('[data-brand="lexora"]')?.getBoundingClientRect();
       const newBtn = document.querySelector('[data-testid="chat-new-btn"]')?.getBoundingClientRect();
       const sidebar = document.querySelector('[data-testid="chat-history-sidebar"]')?.getBoundingClientRect();
       const header = document.querySelector('[data-testid="user-top-navigation"]')?.getBoundingClientRect();
       return {
         brandLeft: brand ? Math.round(brand.left * 10) / 10 : null,
         newBtnLeft: newBtn ? Math.round(newBtn.left * 10) / 10 : null,
         sidebarLeft: sidebar ? Math.round(sidebar.left * 10) / 10 : null,
         sidebarRight: sidebar ? Math.round(sidebar.right * 10) / 10 : null,
         headerWidth: header ? Math.round(header.width * 10) / 10 : null,
         deltaPx: brand && newBtn ? Math.round(Math.abs(brand.left - newBtn.left) * 10) / 10 : null,
       };`,
    );
    record(
      "chat_brand_alignment_1800px",
      alignMetrics.deltaPx !== null &&
        alignMetrics.deltaPx <= 2 &&
        alignMetrics.brandLeft < alignMetrics.sidebarRight
        ? "PASS"
        : "FAIL",
      JSON.stringify(alignMetrics),
    );

    // 8. Narrow viewport header overflow check at 390px and 320px on /app/chat & /app?section=recent
    const checkViewportOverflow = async (width, height, pathToVisit) => {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await navigate(cdp, `${WEB_ORIGIN}${pathToVisit}`);
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="user-top-navigation"]'));`,
        15000,
        `header at ${width}px on ${pathToVisit}`,
      );
      await sleep(300);
      return evalJs(
        cdp,
        `const header = document.querySelector('[data-testid="user-top-navigation"]');
         const hRect = header.getBoundingClientRect();
         const rightControls = [...header.querySelectorAll("button, a")].map((el) => el.getBoundingClientRect().right);
         const maxControlRight = rightControls.length ? Math.max(...rightControls) : 0;
         return {
           width: window.innerWidth,
           docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
           headerOverflow: header.scrollWidth - header.clientWidth,
           maxControlRight: Math.round(maxControlRight * 10) / 10,
           headerRight: Math.round(hRect.right * 10) / 10,
         };`,
      );
    };

    const ovChat390 = await checkViewportOverflow(390, 844, "/app/chat");
    const ovChat320 = await checkViewportOverflow(320, 640, "/app/chat");
    const ovRecent390 = await checkViewportOverflow(390, 844, "/app?section=recent");
    const ovRecent320 = await checkViewportOverflow(320, 640, "/app?section=recent");
    const allOverflowOk = [ovChat390, ovChat320, ovRecent390, ovRecent320].every(
      (m) =>
        m.docOverflow <= 1 &&
        m.headerOverflow <= 1 &&
        m.maxControlRight <= m.width + 1,
    );
    record(
      "narrow_header_overflow_390_320",
      allOverflowOk ? "PASS" : "FAIL",
      JSON.stringify({ chat390: ovChat390, chat320: ovChat320, recent390: ovRecent390, recent320: ovRecent320 }),
    );

    // 9. Favicon links + /favicon.ico check on /app/chat and /login
    const chatFavicons = await evalJs(
      cdp,
      `return [...document.querySelectorAll('link[rel*="icon"]')].map((l) => ({
         rel: l.getAttribute("rel"),
         href: l.getAttribute("href"),
         type: l.getAttribute("type"),
       }));`,
    );
    const icoRes = await fetch(`${WEB_ORIGIN}/favicon.ico`);
    const icoBuf = await icoRes.arrayBuffer();
    const svgRes = await fetch(`${WEB_ORIGIN}/lexora-icon.svg?v=lexora-1`);
    const svgText = await svgRes.text();
    const hasLexoraSvgLink = chatFavicons.some((l) =>
      (l.href || "").includes("/lexora-icon.svg"),
    );
    record(
      "lexora_favicon_served",
      hasLexoraSvgLink && icoRes.status === 200 && icoBuf.byteLength > 100 && svgRes.status === 200 && svgText.includes("lx-logo-bg")
        ? "PASS"
        : "FAIL",
      `links=${chatFavicons.length}, icoStatus=${icoRes.status}(${icoBuf.byteLength}B), svgStatus=${svgRes.status}`,
    );

    // 10. Zero chat POSTs and zero uncaught page errors
    record(
      "nav_zero_chat_posts_and_errors",
      chatPostCount === 0 && pageErrors.length === 0 ? "PASS" : "FAIL",
      `chatPostCount=${chatPostCount}, pageErrors=${pageErrors.length}${pageErrors.length ? ` (${pageErrors[0]})` : ""}`,
    );

    const failed = results.filter((r) => r.status === "FAIL");
    console.log(
      `\nNAV_SUMMARY: ${results.filter((r) => r.status === "PASS").length} PASS, ${results.filter((r) => r.status === "SKIP").length} SKIP, ${failed.length} FAIL`,
    );
    if (failed.length > 0) process.exitCode = 1;
  } finally {
    cdp?.close();
    killTree(chromeProc);
    await sleep(400);
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {
      // ignore temp cleanup lock
    }
  }
}

const entryPoint = process.argv.includes("--render-only")
  ? runRenderOnlyMode
  : process.argv.includes("--navigation-only")
    ? runNavigationOnlyMode
    : main;

entryPoint().catch((err) => {
  console.error("QA runner fatal error:", err?.message || err);
  process.exitCode = 1;
});
