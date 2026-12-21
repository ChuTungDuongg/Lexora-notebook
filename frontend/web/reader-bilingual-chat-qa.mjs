#!/usr/bin/env node
/**
 * LEXORA Reader Bilingual Translation + In-Reader Chat AI Browser QA (Chrome/Edge CDP)
 *
 * Modes:
 * - Default: connects to the running local preview (WEB_ORIGIN default http://127.0.0.1:3126
 *   or LEXORA_CHAT_QA_PORT=3127, API_ORIGIN http://127.0.0.1:8126 / 8127), signs into the
 *   local dev account, opens the saved offline Market Days document with a persisted
 *   non-mock-tagged Vietnamese translation, and verifies:
 *     1. Persisted non-mock-tagged translation + English PDF render in both languages
 *     2. 1280x800 3-pane layout, single-line header title & badges (no syllable wrapping),
 *        readable chat viewport height, and compact scope/options controls
 *     3. Scoped Chat AI question + citation click jumps PDF & aligns translation without
 *        resetting document/page or chat thread
 *     4. Switching PDF layout <-> Text translation preserves loaded translation & chat state
 *     5. Closing & reopening the Chat AI sidebar preserves active document, page, translation & chat
 *     6. Mobile 390x844 tab navigation (Original / Translation / Chat) preserves state with no overflow
 * - Offline proxy mode (`--offline-proxy` or `LEXORA_READER_QA_FIXTURE=<json>`):
 *   runs a self-contained local Node HTTP reverse proxy in front of Next.js serving an
 *   isolated offline 2-page Market Days PDF, persisted non-mock-tagged translation, rendered
 *   PNG layout pages, and scoped Chat AI + citation endpoints (zero backend required).
 */

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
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
const FIXTURE_PATH = (process.env.LEXORA_READER_QA_FIXTURE || "").trim();
const USE_OFFLINE_PROXY =
  process.argv.includes("--offline-proxy") || Boolean(FIXTURE_PATH);
const DOC_QUERY = (process.env.LEXORA_READER_QA_DOC_QUERY || "market").trim().toLowerCase();
const QA_ACCOUNT = (process.env.LEXORA_QA_ACCOUNT || "minh.nguyen@lexora.local").trim();
const QA_PROMPT = (process.env.LEXORA_READER_QA_PROMPT || "April sales").trim();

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
          // ignore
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

async function waitFor(cdp, predicateBody, timeoutMs = 20000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await evalJs(cdp, predicateBody);
    if (val) return val;
    await sleep(180);
  }
  throw new Error(`Timeout waiting for ${label}`);
}

async function navigate(cdp, url) {
  await cdp.send("Page.navigate", { url });
  await sleep(450);
  await waitFor(
    cdp,
    `return document.readyState === "complete" || document.readyState === "interactive";`,
    15000,
    `page ready (${url})`,
  );
}

/** Build a 100% valid 2-page PDF 1.4 buffer (zero dependencies) for offline proxy mode. */
function buildSampleTwoPagePdf(page1Text, page2Text) {
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const stream1 = `BT /F1 16 Tf 56 760 Td (${esc(page1Text)}) Tj ET\n`;
  const stream2 = `BT /F1 16 Tf 56 760 Td (${esc(page2Text)}) Tj ET\n`;
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    "4 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>\nendobj\n",
    `5 0 obj\n<< /Length ${Buffer.byteLength(stream1, "latin1")} >>\nstream\n${stream1}endstream\nendobj\n`,
    `6 0 obj\n<< /Length ${Buffer.byteLength(stream2, "latin1")} >>\nstream\n${stream2}endstream\nendobj\n`,
    "7 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
  ];
  const chunks = [Buffer.from("%PDF-1.4\n", "latin1")];
  const offsets = [0];
  let cursor = chunks[0].length;
  for (const obj of objects) {
    offsets.push(cursor);
    const buf = Buffer.from(obj, "latin1");
    chunks.push(buf);
    cursor += buf.length;
  }
  const xrefStart = cursor;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(xref, "latin1"));
  return Buffer.concat(chunks);
}

/** Build a valid solid-color RGBA PNG buffer (zero dependencies) for layout page images. */
function buildSampleLayoutPng(width = 595, height = 842) {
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

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowStride = 1 + width * 4;
  const raw = Buffer.alloc(rowStride * height);
  for (let y = 0; y < height; y += 1) {
    const base = y * rowStride;
    raw[base] = 0;
    const isBand = y >= 72 && y <= 108;
    for (let x = 0; x < width; x += 1) {
      const off = base + 1 + x * 4;
      raw[off] = isBand ? 236 : 252;
      raw[off + 1] = isBand ? 242 : 253;
      raw[off + 2] = isBand ? 255 : 255;
      raw[off + 3] = 255;
    }
  }
  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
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

/** Optional self-contained offline proxy for isolated Market Days fixture testing. */
function createOfflineReaderProxy(customFixture = null) {
  const nowSec = () => Math.floor(Date.now() / 1000);
  const notebookId = customFixture?.notebook?.id || "nb_market_days";
  const docId = customFixture?.document?.id || "doc_market_days";
  const versionId = customFixture?.version?.id || "ver_market_days_1";
  const docTitle = customFixture?.document?.title || "Market Days";
  const pdfBytes = customFixture?.pdf_base64
    ? Buffer.from(customFixture.pdf_base64, "base64")
    : buildSampleTwoPagePdf(
        "Market Days - Overview of weekly stalls and spring produce.",
        "April sales reached 142 baskets across riverside stalls.",
      );
  const layoutPng = customFixture?.layout_png_base64
    ? Buffer.from(customFixture.layout_png_base64, "base64")
    : buildSampleLayoutPng(595, 842);

  const translationPayload = customFixture?.translation || {
    document_version_id: versionId,
    job: {
      id: "tr_job_market_real_1",
      document_version_id: versionId,
      model: "lexora",
      source_language: "en",
      target_language: "vi",
      context: "general",
      requested_context: "general",
      effective_context: "general",
      fallback_reason: null,
      glossary_version: null,
      scope: "full_document",
      status: "completed",
      is_simulated: false,
      total_batches: 2,
      completed_batches: 2,
      error_message: null,
      created_at: nowSec() - 300,
      updated_at: nowSec() - 120,
    },
    blocks: [
      {
        block_id: "blk_p1_1",
        page_number: 1,
        source_text: "Market Days - Overview of weekly stalls and spring produce.",
        target_text: "Những ngày họp chợ — Tổng quan các gian hàng hằng tuần và nông sản mùa xuân.",
        bbox: [0.09, 0.08, 0.88, 0.16],
        edited_at: null,
        sentences: [
          {
            document_version_id: versionId,
            block_id: "blk_p1_1",
            source_sentence_id: "sent_p1_1",
            page_number: 1,
            sentence_index: 0,
            source_text: "Market Days - Overview of weekly stalls and spring produce.",
            target_text: "Những ngày họp chợ — Tổng quan các gian hàng hằng tuần và nông sản mùa xuân.",
            precision: "sentence",
            rects: [[0.09, 0.08, 0.88, 0.16]],
            warnings: [],
          },
        ],
      },
      {
        block_id: "blk_p2_1",
        page_number: 2,
        source_text: "April sales reached 142 baskets across riverside stalls.",
        target_text: "Doanh số tháng Tư đạt 142 giỏ hàng tại các gian hàng ven sông.",
        bbox: [0.09, 0.08, 0.88, 0.16],
        edited_at: null,
        sentences: [
          {
            document_version_id: versionId,
            block_id: "blk_p2_1",
            source_sentence_id: "sent_p2_1",
            page_number: 2,
            sentence_index: 0,
            source_text: "April sales reached 142 baskets across riverside stalls.",
            target_text: "Doanh số tháng Tư đạt 142 giỏ hàng tại các gian hàng ven sông.",
            precision: "sentence",
            rects: [[0.09, 0.08, 0.88, 0.16]],
            warnings: [],
          },
        ],
      },
    ],
    needs_ocr_pages: [],
  };

  let convSeq = 0;
  let runSeq = 0;
  let msgSeq = 0;
  const conversations = new Map();
  const messagesByConv = new Map();
  const runs = new Map();
  let proxyOrigin = "";

  const server = http.createServer(async (req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;
    const method = (req.method || "GET").toUpperCase();

    if (pathname.startsWith("/api/")) {
      if (pathname === "/api/auth/me" && method === "GET") {
        const ts = nowSec();
        return sendJson(res, 200, {
          authenticated: true,
          auth_mode: "dev_idp",
          service_mode: "demo",
          user: {
            id: "usr_reader_qa",
            email: QA_ACCOUNT,
            display_name: "Reader QA User",
            role: "user",
            status: "active",
            plan_code: "pro",
          },
          workspace_home: "/app",
          active_scopes: [],
          csrf_token: "csrf_reader_qa_token",
          session: { created_at: ts - 60, expires_at: ts + 3600 },
        });
      }

      if (pathname === "/api/user/quota" && method === "GET") {
        return sendJson(res, 200, {
          plan_code: "pro",
          billing_period: "2026-12",
          included_tokens: 500000,
          used_tokens: 1200,
          reserved_tokens: 0,
          available_tokens: 498800,
        });
      }

      if (pathname === "/api/notebooks" && method === "GET") {
        return sendJson(res, 200, {
          notebooks: [
            {
              id: notebookId,
              title: "Market Archive",
              description: "Offline sample notebook",
              status: "active",
              document_count: 1,
              total_file_size: pdfBytes.length,
              created_at: nowSec() - 1000,
              updated_at: nowSec() - 100,
              access_role: "owner",
            },
          ],
          total: 1,
          limit: 100,
          offset: 0,
        });
      }

      if (pathname === "/api/user/workspace" && method === "GET") {
        return sendJson(res, 200, {
          documents: [
            {
              id: docId,
              notebook_id: notebookId,
              title: docTitle,
              original_filename: "market-days.pdf",
              category: "report",
              status: "ready",
              page_count: 2,
              latest_version_id: versionId,
            },
          ],
          models: [{ name: "Lexora AI", enabled: true }],
        });
      }

      if (pathname === `/api/documents/${docId}` && method === "GET") {
        const ver = {
          id: versionId,
          document_id: docId,
          version_number: 1,
          status: "ready",
          page_count: 2,
          file_size: pdfBytes.length,
          created_at: nowSec() - 900,
        };
        return sendJson(res, 200, {
          document: {
            id: docId,
            notebook_id: notebookId,
            title: docTitle,
            original_filename: "market-days.pdf",
            category: "report",
            status: "ready",
            page_count: 2,
            latest_version_id: versionId,
          },
          notebook: {
            id: notebookId,
            title: "Market Archive",
          },
          versions: [ver],
          latest_version: ver,
          latest_ready_version: ver,
          latest_progress: {
            document_version_id: versionId,
            status: "ready",
            total_pages: 2,
            processed_pages: 2,
            progress_pct: 100,
          },
          citations: [],
        });
      }

      if (pathname === `/api/document-versions/${versionId}/content` && method === "GET") {
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "Cache-Control": "no-store",
          "Content-Length": pdfBytes.length,
        });
        res.end(pdfBytes);
        return;
      }

      if (pathname === `/api/document-versions/${versionId}/pages` && method === "GET") {
        return sendJson(res, 200, {
          document_version_id: versionId,
          page_count: 2,
          pages: [
            {
              page_number: 1,
              width: 595,
              height: 842,
              blocks: [
                {
                  id: "blk_p1_1",
                  text: "Market Days - Overview of weekly stalls and spring produce.",
                  normalized_bbox: [0.09, 0.08, 0.88, 0.16],
                },
              ],
            },
            {
              page_number: 2,
              width: 595,
              height: 842,
              blocks: [
                {
                  id: "blk_p2_1",
                  text: "April sales reached 142 baskets across riverside stalls.",
                  normalized_bbox: [0.09, 0.08, 0.88, 0.16],
                },
              ],
            },
          ],
        });
      }

      if (pathname === `/api/document-versions/${versionId}/progress` && method === "GET") {
        return sendJson(res, 200, {
          document_version_id: versionId,
          status: "ready",
          total_pages: 2,
          processed_pages: 2,
          progress_pct: 100,
        });
      }

      if (pathname === `/api/document-versions/${versionId}/translation` && method === "GET") {
        return sendJson(res, 200, translationPayload);
      }

      if (
        pathname.startsWith(`/api/document-versions/${versionId}/translation/pages/`) &&
        pathname.endsWith("/image") &&
        method === "GET"
      ) {
        res.writeHead(200, {
          "Content-Type": "image/png",
          "Cache-Control": "no-store",
          "Content-Length": layoutPng.length,
        });
        res.end(layoutPng);
        return;
      }

      if (pathname === `/api/document-versions/${versionId}/vision` && method === "GET") {
        return sendJson(res, 200, {
          document_version_id: versionId,
          regions: [],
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
        return sendJson(res, 200, {
          items: Array.from(conversations.values()),
          next_cursor: null,
        });
      }

      if (pathname === "/api/chat/conversations" && method === "POST") {
        const id = `conv_reader_${++convSeq}`;
        const conv = {
          id,
          title: "Doanh số tháng Tư và tổng quan Market Days",
          title_source: "auto",
          title_version: 1,
          revision: 1,
          pinned: false,
          archived: false,
          temporary: false,
          updated_at: nowSec(),
          last_message_id: null,
          active_run_id: null,
        };
        conversations.set(id, conv);
        messagesByConv.set(id, []);
        return sendJson(res, 201, conv);
      }

      const msgsMatch = pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/messages$/);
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

      const turnsMatch = pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/turns$/);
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
        const userMsg = {
          id: `msg_r_${++msgSeq}`,
          role: "user",
          parent_message_id: null,
          run_id: null,
          revision: 1,
          text: String(body.text || ""),
          blocks: [],
          citations: [],
          attachment_ids: [],
          scope: body.scope || { type: "document", document_version_id: versionId },
          created_at: nowSec(),
        };
        const runId = `run_r_${++runSeq}`;
        const replyText =
          "Theo tài liệu Market Days, doanh số tháng Tư đạt 142 giỏ hàng tại các gian hàng ven sông [1].";
        const assistantMsg = {
          id: `msg_r_${++msgSeq}`,
          role: "assistant",
          parent_message_id: userMsg.id,
          run_id: runId,
          revision: 1,
          text: replyText,
          blocks: [
            {
              block_id: "b1",
              kind: "text",
              schema_version: 1,
              text: replyText,
              fallback: replyText,
              citation_ids: ["cit_market_p2"],
            },
          ],
          citations: [
            {
              id: "cit_market_p2",
              document_version_id: versionId,
              page_number: 2,
              label: docTitle,
            },
          ],
          attachment_ids: [],
          scope: userMsg.scope,
          created_at: nowSec(),
          proposal: null,
        };
        const list = messagesByConv.get(convId) || [];
        list.push(userMsg, assistantMsg);
        messagesByConv.set(convId, list);
        conv.last_message_id = assistantMsg.id;
        conv.updated_at = nowSec();
        const run = {
          run_id: runId,
          conversation_id: convId,
          message_id: assistantMsg.id,
          version: 1,
          status: "completed",
          billing_status: "no_charge",
          operation_id: null,
          is_simulated: true,
          reason: null,
          usage: null,
          approval: null,
        };
        runs.set(runId, run);
        return sendJson(res, 200, run);
      }

      const citMatch = pathname.match(/^\/api\/chat\/messages\/([^/]+)\/citations\/([^/]+)$/);
      if (citMatch && method === "GET") {
        return sendJson(res, 200, {
          citation_id: decodeURIComponent(citMatch[2]),
          document_id: docId,
          notebook_id: notebookId,
          document_version_id: versionId,
          document_title: docTitle,
          page_number: 2,
          block_id: "blk_p2_1",
          source_sentence_id: "sent_p2_1",
          precision: "sentence",
          excerpt: "April sales reached 142 baskets across riverside stalls.",
          spans: [
            {
              page_number: 2,
              rects: [[0.09, 0.08, 0.88, 0.16]],
            },
          ],
        });
      }

      const runMatch = pathname.match(/^\/api\/chat\/runs\/([^/]+)$/);
      if (runMatch && method === "GET") {
        const r = runs.get(decodeURIComponent(runMatch[1]));
        if (!r) return sendJson(res, 404, { code: "NOT_FOUND", message: "Not found" });
        return sendJson(res, 200, r);
      }

      return sendJson(res, 200, { items: [], next_cursor: null });
    }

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
        if (typeof headers.location === "string" && headers.location.startsWith(WEB_ORIGIN)) {
          headers.location = proxyOrigin + headers.location.slice(WEB_ORIGIN.length);
        }
        res.writeHead(proxyRes.statusCode || 502, headers);
        proxyRes.pipe(res);
      },
    );
    proxyReq.on("error", (err) => {
      if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
      res.end(`Proxy error: ${err.message}`);
    });
    req.pipe(proxyReq);
  });

  return {
    meta: { notebookId, docId, versionId, docTitle },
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
    path.join(os.tmpdir(), "lexora-reader-bilingual-qa-"),
  );

  try {
    // 1. Ensure Next.js Web is reachable on WEB_ORIGIN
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

    let targetOrigin = WEB_ORIGIN;
    let offlineMeta = null;

    if (USE_OFFLINE_PROXY) {
      let customFixture = null;
      if (FIXTURE_PATH) {
        customFixture = JSON.parse(fs.readFileSync(FIXTURE_PATH, "utf8"));
      }
      proxy = createOfflineReaderProxy(customFixture);
      const started = await proxy.start();
      targetOrigin = started.origin;
      offlineMeta = proxy.meta;
      record("offline_proxy_start", "PASS", `${targetOrigin} (${offlineMeta.docTitle})`);
    } else {
      const apiOk = await waitForHttp(`${API_ORIGIN}/api/auth/providers`, 5000);
      if (!apiOk) {
        record("api_health", "FAIL", `Backend not reachable at ${API_ORIGIN}`);
        process.exitCode = 1;
        return;
      }
      record("api_health", "PASS", `Backend reachable at ${API_ORIGIN}`);
    }

    // 2. Launch Headless Chrome at 1280x800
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
        "--window-size=1280,800",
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
      width: 1280,
      height: 800,
      deviceScaleFactor: 1,
      mobile: false,
    });
    record("chrome_launch", "PASS", `${path.basename(chromeBin)} at 1280x800`);

    const networkEvents = [];
    const pageErrors = [];
    const externalUrls = [];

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
        if (u.pathname.startsWith("/api/")) {
          let parsedBody = null;
          if (ev.request.postData && ev.request.postData.startsWith("{")) {
            try {
              parsedBody = JSON.parse(ev.request.postData);
            } catch {
              // ignore
            }
          }
          networkEvents.push({
            requestId: ev.requestId,
            method: ev.request.method,
            path: u.pathname + u.search,
            pathname: u.pathname,
            body: parsedBody,
            status: null,
          });
        }
      } catch {
        // ignore data/blob URLs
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
          "Uncaught exception",
      );
    });

    const countTurnPosts = () =>
      networkEvents.filter(
        (e) =>
          e.method === "POST" &&
          /^\/api\/chat\/conversations\/[^/]+\/turns$/.test(e.pathname),
      ).length;
    const countTranslationPosts = () =>
      networkEvents.filter(
        (e) =>
          e.method === "POST" &&
          /^\/api\/document-versions\/[^/]+\/translation$/.test(e.pathname),
      ).length;
    const countLegacyQaPosts = () =>
      networkEvents.filter(
        (e) => e.method === "POST" && e.pathname === "/api/qa/answers",
      ).length;

    // 3. Authenticate & locate target Reader document
    let readerUrl = "";
    let activeVersionId = "";
    let activeDocTitle = "";

    if (USE_OFFLINE_PROXY && offlineMeta) {
      readerUrl = `${targetOrigin}/app/notebooks/${encodeURIComponent(offlineMeta.notebookId)}/documents/${encodeURIComponent(offlineMeta.docId)}`;
      activeVersionId = offlineMeta.versionId;
      activeDocTitle = offlineMeta.docTitle;
      await navigate(cdp, readerUrl);
    } else {
      await navigate(
        cdp,
        `${targetOrigin}/api/auth/login?account=${encodeURIComponent(QA_ACCOUNT)}&next=%2Fapp`,
      );
      await waitFor(
        cdp,
        `return window.location.pathname.startsWith("/app");`,
        20000,
        "dev login redirect to /app",
      );

      // Guard: refuse to dispatch chat turns if chat API is non-simulated
      const caps = await evalJs(
        cdp,
        `const r = await fetch("/api/chat/capabilities", { credentials: "include", cache: "no-store" });
         return r.ok ? await r.json() : null;`,
      );
      assert.ok(caps?.enabled, "Chat capabilities must be enabled");
      if (caps.is_simulated !== true) {
        throw new Error(
          `Refused to run live preview QA against non-simulated Chat API (is_simulated=${caps.is_simulated})`,
        );
      }

      const targetDoc = await evalJs(
        cdp,
        `const ws = await (await fetch("/api/user/workspace", { credentials: "include", cache: "no-store" })).json();
         const docs = (ws?.documents || []).filter((d) => d.status === "ready");
         const query = ${JSON.stringify(DOC_QUERY)};
         const matched =
           docs.find((d) => (d.title + " " + d.original_filename).toLowerCase().includes(query)) ||
           docs[0] || null;
         return matched;`,
      );
      assert.ok(targetDoc, `No ready document found matching "${DOC_QUERY}"`);
      activeVersionId = targetDoc.latest_version_id || "";
      activeDocTitle = targetDoc.title || "";
      readerUrl = `${targetOrigin}/app/notebooks/${encodeURIComponent(targetDoc.notebook_id)}/documents/${encodeURIComponent(targetDoc.id)}`;
      await navigate(cdp, readerUrl);
    }

    // =========================================================================
    // CHECK 1: Saved non-mock-tagged translation + English PDF render in both languages
    // =========================================================================
    await waitFor(
      cdp,
      `const pdfCanvas = document.querySelector('#reader-original-pane canvas');
       const trPanel = document.querySelector('[data-testid="persistent-translation-panel"]');
       return Boolean(pdfCanvas && pdfCanvas.width > 0 && trPanel);`,
      25000,
      "English PDF canvas and persistent translation panel",
    );

    const translationMeta = await evalJs(
      cdp,
      `const verId = ${JSON.stringify(activeVersionId)};
       const r = await fetch("/api/document-versions/" + encodeURIComponent(verId) + "/translation", { credentials: "include", cache: "no-store" });
       const data = r.ok ? await r.json() : null;
       const panelText = document.querySelector('[data-testid="persistent-translation-panel"]')?.innerText || "";
       const hasMockBadge = Array.from(
         document.querySelectorAll('[data-testid="persistent-translation-panel"] .lx-badge')
       ).some((el) => /mô phỏng|mock/i.test(el.textContent || ""));
       return {
         ok: r.ok,
         status: data?.job?.status || null,
         isSimulated: data?.job?.is_simulated,
         blockCount: data?.blocks?.length || 0,
         hasMockBadge,
         hasModeSwitch: Boolean(document.querySelector('[data-testid="translation-view-mode-switch"]')),
         viewMode: document.querySelector('[data-testid="translation-scroll-container"]')?.getAttribute("data-view-mode"),
         panelTextLen: panelText.trim().length,
       };`,
    );
    assert.equal(translationMeta.ok, true, "GET /translation must succeed");
    assert.equal(
      translationMeta.isSimulated,
      false,
      "Saved translation must be non-mock-tagged (is_simulated === false)",
    );
    assert.ok(
      translationMeta.status === "completed" || translationMeta.status === "partial",
      `Expected saved completed/partial translation, got ${translationMeta.status}`,
    );
    assert.ok(translationMeta.blockCount > 0, "Saved translation must have blocks");
    assert.equal(
      translationMeta.hasMockBadge,
      false,
      "Saved real translation must NOT show a Mock / Mô phỏng badge",
    );
    assert.equal(translationMeta.hasModeSwitch, true, "PDF layout / Text mode switch must render");

    // Verify PDF layout image renders in Vietnamese pane
    await waitFor(
      cdp,
      `const img = document.querySelector('[data-testid="translation-layout-page-1"] img');
       return Boolean(img && img.complete && img.naturalWidth > 0);`,
      20000,
      "rendered Vietnamese layout page 1 image",
    );

    // Read text mode too, then switch back to layout
    await evalJs(cdp, `document.querySelector('[data-testid="translation-mode-text"]')?.click();`);
    const viTextCheck = await waitFor(
      cdp,
      `const scroller = document.querySelector('[data-testid="translation-scroll-container"]');
       const items = document.querySelectorAll('[data-testid="translated-sentence-btn"], [data-testid="translated-block-btn"]');
       return scroller?.getAttribute("data-view-mode") === "text" && items.length > 0
         ? { count: items.length, sample: (items[0].textContent || "").trim().slice(0, 60) }
         : false;`,
      10000,
      "Vietnamese text blocks readable",
    );
    await evalJs(cdp, `document.querySelector('[data-testid="translation-mode-layout"]')?.click();`);
    await waitFor(
      cdp,
      `const scroller = document.querySelector('[data-testid="translation-scroll-container"]');
       const img = document.querySelector('[data-testid="translation-layout-page-1"] img');
       return scroller?.getAttribute("data-view-mode") === "layout" && Boolean(img && img.complete && img.naturalWidth > 0);`,
      10000,
      "switched back to rendered layout mode",
    );
    assert.equal(countTranslationPosts(), 0, "Reading saved translation must trigger 0 POST /translation");

    record(
      "saved_non_mock_translation_and_both_languages",
      "PASS",
      `doc="${activeDocTitle}", blocks=${translationMeta.blockCount}, viTextItems=${viTextCheck.count}, layoutLoaded=true`,
    );

    // =========================================================================
    // CHECK 2: 1280x800 3-pane layout + compact header fit (no syllable wrap) + readable content
    // =========================================================================
    await evalJs(cdp, `document.querySelector('[data-testid="reader-ai-toggle"]')?.click();`);
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
      12000,
      "compact Reader Chat AI sidebar open",
    );

    const layout1280 = await evalJs(
      cdp,
      `const orig = document.querySelector('#reader-original-pane')?.getBoundingClientRect();
       const trans = document.querySelector('#reader-translation-pane')?.getBoundingClientRect();
       const chat = document.querySelector('[data-testid="chat-surface-compact"]')?.getBoundingClientRect();
       const titleEl = document.querySelector('[data-testid="chat-header-title"]');
       const titleRect = titleEl?.getBoundingClientRect();
       const badgeEl = document.querySelector('[data-testid="chat-surface-compact"] [data-testid="chat-simulated-badge"]');
       const badgeRect = badgeEl?.getBoundingClientRect();
       let badgeLines = 0;
       if (badgeEl) {
         const range = document.createRange();
         range.selectNodeContents(badgeEl);
         badgeLines = range.getClientRects().length;
       }
       const expandRect = document.querySelector('[data-testid="reader-chat-expand-btn"]')?.getBoundingClientRect();
       const scopeStripRect = document.querySelector('[data-testid="reader-chat-scope-strip"]')?.getBoundingClientRect();
       const scrollRect = document.querySelector('[data-testid="chat-message-scroll"]')?.getBoundingClientRect();
       const optionsToggle = document.querySelector('[data-testid="chat-compact-options-toggle"]');
       return {
         innerWidth: window.innerWidth,
         scrollWidth: document.documentElement.scrollWidth,
         origWidth: orig?.width || 0,
         transWidth: trans?.width || 0,
         chatWidth: chat?.width || 0,
         chatHeight: chat?.height || 0,
         threePanesOrdered: Boolean(orig && trans && chat && orig.left < trans.left && trans.left < chat.left),
         titleText: (titleEl?.textContent || "").trim(),
         titleAttr: titleEl?.getAttribute("title") || "",
         titleHeight: titleRect?.height || 0,
         titleWidth: titleRect?.width || 0,
         hasBadge: Boolean(badgeEl),
         badgeHeight: badgeRect?.height || 0,
         badgeWidth: badgeRect?.width || 0,
         badgeLines,
         expandHeight: expandRect?.height || 0,
         scopeStripHeight: scopeStripRect?.height || 0,
         messageAreaHeight: scrollRect?.height || 0,
         messageRatio: chat?.height ? (scrollRect?.height || 0) / chat.height : 0,
         hasCompactOptionsToggle: Boolean(optionsToggle),
       };`,
    );

    assert.ok(
      layout1280.scrollWidth <= layout1280.innerWidth,
      `Horizontal overflow at 1280px: scrollWidth=${layout1280.scrollWidth} > innerWidth=${layout1280.innerWidth}`,
    );
    assert.equal(layout1280.threePanesOrdered, true, "Desktop 1280px must render 3 panes side-by-side");
    assert.ok(layout1280.origWidth >= 320 && layout1280.transWidth >= 320 && layout1280.chatWidth >= 320,
      `Narrow pane width at 1280px: orig=${layout1280.origWidth}, trans=${layout1280.transWidth}, chat=${layout1280.chatWidth}`);
    assert.ok(
      layout1280.titleAttr.length > 0 && layout1280.titleHeight > 0 && layout1280.titleHeight <= 24,
      `Compact header title must be single-line with accessible title attr (h=${layout1280.titleHeight}, title="${layout1280.titleAttr}")`,
    );
    if (layout1280.hasBadge) {
      assert.ok(
        layout1280.badgeHeight <= 26 && layout1280.badgeLines <= 1,
        `Mô phỏng/Mock badge wrapped at 1280px: height=${layout1280.badgeHeight}, lines=${layout1280.badgeLines}`,
      );
    }
    assert.ok(
      layout1280.expandHeight > 0 && layout1280.expandHeight <= 32,
      `Expand button wrapped at 1280px: height=${layout1280.expandHeight}`,
    );
    assert.ok(
      layout1280.scopeStripHeight > 0 && layout1280.scopeStripHeight <= 36,
      `Compact scope strip wrapped at 1280px: height=${layout1280.scopeStripHeight}`,
    );
    assert.ok(
      layout1280.messageAreaHeight >= 240 && layout1280.messageRatio >= 0.42,
      `Compact chat controls crowded content: messageAreaHeight=${Math.round(layout1280.messageAreaHeight)}px (${Math.round(layout1280.messageRatio * 100)}%)`,
    );

    record(
      "desktop_1280_three_pane_and_compact_header_fit",
      "PASS",
      `panes=${Math.round(layout1280.origWidth)}/${Math.round(layout1280.transWidth)}/${Math.round(layout1280.chatWidth)}px, badgeH=${Math.round(layout1280.badgeHeight)}px (lines=${layout1280.badgeLines}), msgArea=${Math.round(layout1280.messageAreaHeight)}px (${Math.round(layout1280.messageRatio * 100)}%)`,
    );

    // =========================================================================
    // CHECK 3: Scoped question + citation open + alignment without losing state
    // =========================================================================
    await evalJs(
      cdp,
      `document.querySelector('[data-testid="chat-surface-compact"] button[aria-label*="Hội thoại mới"], [data-testid="chat-surface-compact"] button[aria-label*="New chat"]')?.click();`,
    );
    await sleep(150);
    await evalJs(cdp, `document.querySelector('[data-testid="reader-scope-document"]')?.click();`);
    await waitFor(
      cdp,
      `return document.querySelector('[data-testid="reader-scope-document"]')?.getAttribute("aria-pressed") === "true";`,
      5000,
      "document scope active",
    );

    const beforeTurnIdx = networkEvents.length;
    const turnsBefore = countTurnPosts();
    await evalJs(
      cdp,
      `const ta = document.querySelector('[data-testid="chat-composer-input"]');
       const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
       setter.call(ta, ${JSON.stringify(QA_PROMPT)});
       ta.dispatchEvent(new Event("input", { bubbles: true }));`,
    );
    await sleep(100);
    await evalJs(cdp, `document.querySelector('[data-testid="chat-send-btn"]')?.click();`);

    await waitFor(
      cdp,
      `const msgs = document.querySelectorAll('[data-testid="chat-message-assistant"]');
       return msgs.length >= 1 && !document.querySelector('[data-testid="chat-run-progress"]');`,
      25000,
      "scoped Reader chat assistant reply",
    );
    assert.equal(countTurnPosts(), turnsBefore + 1, "Exactly one POST /turns for scoped question");

    const turnReq = networkEvents
      .slice(beforeTurnIdx)
      .find((e) => e.method === "POST" && /\/turns$/.test(e.pathname));
    assert.equal(
      turnReq?.body?.scope?.type,
      "document",
      `Expected document scope on turn, got ${JSON.stringify(turnReq?.body?.scope)}`,
    );
    assert.equal(
      turnReq?.body?.scope?.document_version_id,
      activeVersionId,
      "Turn scope must target the active document_version_id",
    );

    // Re-check header title & Mô phỏng badge AFTER conversation title updates to a real long title!
    const afterTitleFit = await evalJs(
      cdp,
      `const titleEl = document.querySelector('[data-testid="chat-header-title"]');
       const badgeEl = document.querySelector('[data-testid="chat-surface-compact"] [data-testid="chat-simulated-badge"]');
       let badgeLines = 0;
       if (badgeEl) {
         const range = document.createRange();
         range.selectNodeContents(badgeEl);
         badgeLines = range.getClientRects().length;
       }
       return {
         titleHeight: titleEl?.getBoundingClientRect().height || 0,
         titleAttr: titleEl?.getAttribute("title") || "",
         hasBadge: Boolean(badgeEl),
         badgeHeight: badgeEl?.getBoundingClientRect().height || 0,
         badgeLines,
       };`,
    );
    assert.ok(afterTitleFit.titleHeight <= 24 && afterTitleFit.titleAttr.length > 0, "Conversation title stays single-line with tooltip");
    if (afterTitleFit.hasBadge) {
      assert.ok(
        afterTitleFit.badgeHeight <= 26 && afterTitleFit.badgeLines <= 1,
        `Badge wrapped after conversation title set: h=${afterTitleFit.badgeHeight}, lines=${afterTitleFit.badgeLines}`,
      );
    }

    // Open citation from the latest assistant reply
    const beforeCitIdx = networkEvents.length;
    const citClicked = await evalJs(
      cdp,
      `const sel = '[data-testid="chat-inline-citation-btn"], [data-testid="chat-block-citation-btn"], [data-testid="chat-citation-pill"]';
       const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
       const scopeEl = msgs[msgs.length - 1] || document;
       const btn = [...scopeEl.querySelectorAll(sel)].find((el) => {
         const r = el.getBoundingClientRect();
         return r.width > 0 && r.height > 0 && !el.disabled;
       });
       if (!btn) return false;
       btn.scrollIntoView({ block: "center", behavior: "instant" });
       btn.click();
       return true;`,
    );
    assert.equal(citClicked, true, "Assistant reply must expose a visible clickable citation button");

    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="pdf-return-prev-location"]'));`,
      12000,
      "citation navigation return-to-previous-location indicator",
    );
    const citReq = networkEvents
      .slice(beforeCitIdx)
      .find((e) => e.method === "GET" && /\/api\/chat\/messages\/[^/]+\/citations\/[^/]+$/.test(e.pathname));
    assert.ok(citReq && citReq.status === 200, `Citation resolve GET must return 200 (got ${citReq?.status})`);

    const afterCitState = await evalJs(
      cdp,
      `const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
       return {
         chatStillOpen: Boolean(document.querySelector('[data-testid="chat-surface-compact"]')),
         assistantCount: msgs.length,
         assistantSample: (msgs[msgs.length - 1]?.innerText || "").trim().slice(0, 80),
         pageIndicator: (document.querySelector('#reader-original-pane')?.innerText || "").match(/(Trang|Page)\\s+\\d+\\/\\d+/)?.[0] || "",
       };`,
    );
    assert.equal(afterCitState.chatStillOpen, true, "Chat sidebar stays open at 1280px after citation jump");
    assert.ok(afterCitState.assistantCount >= 1, "Chat messages preserved after citation jump");

    record(
      "scoped_question_and_citation_jump",
      "PASS",
      `scope=${activeVersionId}, citationStatus=${citReq.status}, page="${afterCitState.pageIndicator}"`,
    );

    // =========================================================================
    // CHECK 4: Switch layout <-> text translation; verify translation & chat preserved
    // =========================================================================
    await evalJs(cdp, `document.querySelector('[data-testid="translation-mode-text"]')?.click();`);
    await waitFor(
      cdp,
      `const scroller = document.querySelector('[data-testid="translation-scroll-container"]');
       const items = document.querySelectorAll('[data-testid="translated-sentence-btn"], [data-testid="translated-block-btn"]');
       return scroller?.getAttribute("data-view-mode") === "text" && items.length > 0;`,
      10000,
      "switched to text translation after citation",
    );
    await evalJs(cdp, `document.querySelector('[data-testid="translation-mode-layout"]')?.click();`);
    await waitFor(
      cdp,
      `const scroller = document.querySelector('[data-testid="translation-scroll-container"]');
       const imgs = [...document.querySelectorAll('[data-testid^="translation-layout-page-"] img')];
       return scroller?.getAttribute("data-view-mode") === "layout" && imgs.some((img) => img.complete && img.naturalWidth > 0);`,
      10000,
      "switched back to layout translation with loaded image",
    );

    const afterSwitchState = await evalJs(
      cdp,
      `const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
       return {
         assistantCount: msgs.length,
         assistantSample: (msgs[msgs.length - 1]?.innerText || "").trim().slice(0, 80),
         pageIndicator: (document.querySelector('#reader-original-pane')?.innerText || "").match(/(Trang|Page)\\s+\\d+\\/\\d+/)?.[0] || "",
       };`,
    );
    assert.equal(afterSwitchState.assistantCount, afterCitState.assistantCount, "Switching layout/text must not lose chat messages");
    assert.equal(afterSwitchState.assistantSample, afterCitState.assistantSample, "Switching layout/text must preserve active chat content");
    assert.equal(afterSwitchState.pageIndicator, afterCitState.pageIndicator, "Switching layout/text must preserve active PDF page");
    assert.equal(countTranslationPosts(), 0, "Switching layout/text must trigger 0 POST /translation");

    record(
      "layout_text_switch_preserves_translation_and_chat",
      "PASS",
      `page="${afterSwitchState.pageIndicator}", assistantCount=${afterSwitchState.assistantCount}`,
    );

    // =========================================================================
    // CHECK 5: Close and reopen Chat AI sidebar without losing chat or translation
    // =========================================================================
    await evalJs(cdp, `document.querySelector('[data-testid="reader-ai-toggle"]')?.click();`);
    await waitFor(
      cdp,
      `return !document.querySelector('[data-testid="chat-surface-compact"]');`,
      8000,
      "chat sidebar closed",
    );
    await evalJs(cdp, `document.querySelector('[data-testid="reader-ai-toggle"]')?.click();`);
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="chat-surface-compact"]'));`,
      8000,
      "chat sidebar reopened",
    );

    const afterReopen = await evalJs(
      cdp,
      `const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
       const imgs = [...document.querySelectorAll('[data-testid^="translation-layout-page-"] img')];
       return {
         assistantCount: msgs.length,
         assistantSample: (msgs[msgs.length - 1]?.innerText || "").trim().slice(0, 80),
         pageIndicator: (document.querySelector('#reader-original-pane')?.innerText || "").match(/(Trang|Page)\\s+\\d+\\/\\d+/)?.[0] || "",
         layoutLoaded: imgs.some((img) => img.complete && img.naturalWidth > 0),
       };`,
    );
    assert.equal(afterReopen.assistantCount, afterCitState.assistantCount, "Reopening sidebar must keep all chat messages");
    assert.equal(afterReopen.assistantSample, afterCitState.assistantSample, "Reopening sidebar must keep exact reply");
    assert.equal(afterReopen.pageIndicator, afterCitState.pageIndicator, "Reopening sidebar must keep active page");
    assert.equal(afterReopen.layoutLoaded, true, "Reopening sidebar must keep saved translation loaded");

    record(
      "reopen_sidebar_preserves_chat_and_translation",
      "PASS",
      `page="${afterReopen.pageIndicator}", assistantCount=${afterReopen.assistantCount}, layoutLoaded=${afterReopen.layoutLoaded}`,
    );

    // =========================================================================
    // CHECK 6: Mobile 390x844 navigation preserves translation & chat with 0 overflow
    // =========================================================================
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="mobile-tab-translation"]'));`,
      8000,
      "mobile tabs visible at 390px",
    );

    await evalJs(cdp, `document.querySelector('[data-testid="mobile-tab-translation"]')?.click();`);
    await waitFor(
      cdp,
      `const pane = document.querySelector('#reader-translation-pane');
       return Boolean(pane && pane.getBoundingClientRect().width > 0);`,
      8000,
      "mobile translation tab visible",
    );
    const mobileTransOverflow = await evalJs(
      cdp,
      `return document.documentElement.scrollWidth <= window.innerWidth;`,
    );
    assert.equal(mobileTransOverflow, true, "Mobile translation view must not overflow horizontally");

    await evalJs(cdp, `document.querySelector('[data-testid="mobile-tab-chat"]')?.click();`);
    await waitFor(
      cdp,
      `const pane = document.querySelector('#reader-assistant-pane');
       return Boolean(pane && pane.getBoundingClientRect().width > 0 && pane.querySelectorAll('[data-testid="chat-message-assistant"]').length >= 1);`,
      8000,
      "mobile chat tab preserves messages",
    );
    const mobileChatCheck = await evalJs(
      cdp,
      `const badge = document.querySelector('#reader-assistant-pane [data-testid="chat-simulated-badge"]');
       return {
         noOverflow: document.documentElement.scrollWidth <= window.innerWidth,
         badgeHeight: badge?.getBoundingClientRect().height || 0,
       };`,
    );
    assert.equal(mobileChatCheck.noOverflow, true, "Mobile chat view must not overflow horizontally");
    if (mobileChatCheck.badgeHeight > 0) {
      assert.ok(mobileChatCheck.badgeHeight <= 26, `Mobile badge wrapped: h=${mobileChatCheck.badgeHeight}`);
    }

    await evalJs(cdp, `document.querySelector('[data-testid="mobile-tab-original"]')?.click();`);
    record("mobile_390_navigation_preserves_state", "PASS", "Original / Translation / Chat tabs intact, 0 overflow");

    // =========================================================================
    // CHECK 7: Zero page errors, zero external calls, zero unwanted POSTs
    // =========================================================================
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(" | ")}`);
    assert.equal(externalUrls.length, 0, `External URLs: ${externalUrls.join(", ")}`);
    assert.equal(countTranslationPosts(), 0, "Expected 0 POST /translation requests");
    assert.equal(countLegacyQaPosts(), 0, "Expected 0 legacy POST /api/qa/answers requests");
    record("zero_errors_external_and_unwanted_posts", "PASS");
  } catch (err) {
    record("reader_bilingual_qa_error", "FAIL", err instanceof Error ? err.message : String(err));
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
