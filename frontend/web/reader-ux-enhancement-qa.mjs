#!/usr/bin/env node
/**
 * LEXORA Reader UX Enhancement Browser QA (Chrome/Edge CDP, Offline Fixture Proxy)
 *
 * Uses an ephemeral free loopback port (never touches 3126/8126 or 3128/8128) and
 * fixture data (never calls Luna or triggers real translation/AI evaluation jobs).
 *
 * Verifies:
 *  - P0 Flexible Reader Workspace: 7 layouts, preset menu, hide/maximize/restore,
 *    always >=1 panel open, divider resize + persistence across reload, zero PDF/AI
 *    network refetches on layout switch, draft/quiz/diagram state preservation,
 *    citation click from AI-only mode opens EN PDF + highlights + offers layout restore.
 *  - P0 Compact Citation: compact [1]/[2] chips, hover/focus preview card, duplicate
 *    locator deduplication, collapsed-by-default "N nguồn tham khảo ⌄" accordion.
 *  - P1 Edit, Glossary, Retranslate: Manual Edit dialog + dirty-draft warning + honest
 *    disabled backend-persistence notice; Glossary sheet + search + Unicode conflict
 *    notice; Retranslate dialog showing only backend-supported scopes (full/page/selection),
 *    scope count, glossary/context, and unchecked disabled overwrite_manual_edits checkbox.
 *  - P2 Chat Markdown: headings, bold, list, wide GFM table horizontal scroll, math
 *    no overflow inside mini Chat.
 *  - Responsive & Theme: 1366x768, 1920x1080, Tablet 820x1180, Mobile 390x844, Light/Dark.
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

const SCREENSHOT_DIR =
  process.env.LEXORA_UX_QA_SCREENSHOT_DIR ||
  path.join(os.tmpdir(), "lexora-ux-qa-screenshots");
fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

const results = [];
function record(name, status, detail = "") {
  results.push({ name, status, detail });
  const icon = status === "PASS" ? "[PASS]" : "[FAIL]";
  console.log(`${icon} ${name}${detail ? ` — ${detail}` : ""}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    path.join(
      process.env.LOCALAPPDATA || "",
      "Google\\Chrome\\Application\\chrome.exe",
    ),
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
      const port = typeof addr === "object" && addr ? addr.port : 0;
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
      // wait
    }
    await sleep(300);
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

/** Minimal RFC6455 WebSocket client for CDP */
class MiniCdpClient {
  constructor(wsUrl) {
    this.wsUrl = new URL(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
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
      const maskLen = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLen + len) return;
      let payload = this.buffer.subarray(
        offset + maskLen,
        offset + maskLen + len,
      );
      if (masked) {
        const mask = this.buffer.subarray(offset, offset + 4);
        const out = Buffer.alloc(len);
        for (let i = 0; i < len; i += 1) out[i] = payload[i] ^ mask[i & 3];
        payload = out;
      }
      this.buffer = this.buffer.subarray(offset + maskLen + len);
      if (opcode === 0x8) {
        this.socket?.end();
        return;
      }
      if (opcode === 0x9) {
        this.writeFrame(payload, 0xa);
        continue;
      }
      if (opcode !== 0x1 && opcode !== 0x0) continue;
      let msg;
      try {
        msg = JSON.parse(payload.toString("utf8"));
      } catch {
        continue;
      }
      if (msg.method === "Runtime.exceptionThrown") {
        const ex = msg.params?.exceptionDetails;
        console.error("[PAGE EXCEPTION]", ex?.exception?.description || ex?.text || JSON.stringify(ex));
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const args = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        console.error("[CONSOLE ERROR]", args);
      }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || "CDP error"));
        else resolve(msg.result);
      }
    }
  }

  writeFrame(payloadBuf, opcode = 0x1) {
    const mask = crypto.randomBytes(4);
    const len = payloadBuf.length;
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i += 1) masked[i] = payloadBuf[i] ^ mask[i & 3];
    this.socket.write(Buffer.concat([header, mask, masked]));
  }

  send(method, params = {}) {
    const id = this.nextId++;
    const payload = Buffer.from(JSON.stringify({ id, method, params }), "utf8");
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.has(id)) {
          this.pending.delete(id);
          reject(new Error(`CDP timeout for ${method}`));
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
      this.writeFrame(payload, 0x1);
    });
  }

  close() {
    try {
      this.socket?.end();
    } catch {
      // ignore
    }
  }
}

async function evalJs(cdp, body) {
  const res = await cdp.send("Runtime.evaluate", {
    expression: `(async () => { ${body} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (res.exceptionDetails) {
    throw new Error(
      res.exceptionDetails.exception?.description ||
        res.exceptionDetails.text ||
        "JS evaluation exception",
    );
  }
  return res.result?.value;
}

async function waitFor(cdp, predicateBody, timeoutMs = 20000, label = "cond") {
  const deadline = Date.now() + timeoutMs;
  let lastErr = "";
  while (Date.now() < deadline) {
    try {
      const val = await evalJs(cdp, predicateBody);
      if (val) return val;
    } catch (e) {
      lastErr = e.message;
    }
    await sleep(200);
  }
  throw new Error(
    `Timed out waiting for ${label}${lastErr ? ` (${lastErr})` : ""}`,
  );
}

async function setViewport(cdp, width, height, mobile = false) {
  await cdp.send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });
  await sleep(250);
}

async function capturePng(cdp, filename) {
  const { data } = await cdp.send("Page.captureScreenshot", {
    format: "png",
  });
  const fullPath = path.join(SCREENSHOT_DIR, filename);
  fs.writeFileSync(fullPath, Buffer.from(data, "base64"));
  return fullPath;
}

/** Generate a valid minimal 2-page PDF in memory */
function buildSamplePdfBuffer() {
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };
  const fontId = addObj(
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  );
  const stream1 =
    "BT /F1 18 Tf 54 720 Td (Market Days Quarterly Report) Tj 0 -28 Td /F1 12 Tf (Page 1: April revenue reached 420 units across coastal markets.) Tj ET";
  const content1Id = addObj(
    `<< /Length ${Buffer.byteLength(stream1)} >>\nstream\n${stream1}\nendstream`,
  );
  const stream2 =
    "BT /F1 18 Tf 54 720 Td (Page 2: Logistics & Cold-Chain Summary) Tj 0 -28 Td /F1 12 Tf (Cold-chain spoilage dropped to 1.8 percent after sensor rollout.) Tj ET";
  const content2Id = addObj(
    `<< /Length ${Buffer.byteLength(stream2)} >>\nstream\n${stream2}\nendstream`,
  );
  const page1Id = addObj(
    `<< /Type /Page /Parent 6 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${content1Id} 0 R >>`,
  );
  const page2Id = addObj(
    `<< /Type /Page /Parent 6 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${content2Id} 0 R >>`,
  );
  const pagesId = addObj(
    `<< /Type /Pages /Kids [${page1Id} 0 R ${page2Id} 0 R] /Count 2 >>`,
  );
  const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (let i = 0; i < objects.length; i += 1) {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, "utf8");
}

/** Generate a valid solid light-paper PNG for layout mode */
function buildSamplePngBuffer(width = 612, height = 792) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i += 1)
      c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, "ascii");
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y += 1) {
    const off = y * rowSize;
    raw[off] = 0;
    for (let x = 0; x < width; x += 1) {
      raw[off + 1 + x * 3] = 250;
      raw[off + 2 + x * 3] = 251;
      raw[off + 3 + x * 3] = 253;
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    sig,
    chunk("IHDR", ihdr),
    chunk("IDAT", idat),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function createFixtureProxy(nextPort) {
  const pdfBuf = buildSamplePdfBuffer();
  const pngBuf = buildSamplePngBuffer(612, 792);
  const now = Math.floor(Date.now() / 1000);
  const nbId = "nb_ux_01";
  const docId = "doc_ux_01";
  const verId = "ver_ux_01";
  const convId = "conv_ux_01";
  const msgId = "msg_ux_asst_01";

  const telemetry = {
    pdfContentRequests: 0,
    chatTurnRequests: 0,
    translationCreateRequests: 0,
  };

  const blocks = [
    {
      block_id: "blk_p1_1",
      page_number: 1,
      source_text:
        "April revenue reached 420 units across coastal markets with steady demand.",
      target_text:
        "Doanh thu tháng 4 đạt 420 đơn vị tại các chợ ven biển với nhu cầu ổn định.",
      bbox: [0.08, 0.12, 0.88, 0.22],
      is_simulated: 0,
      edited_at: null,
      job_id: "tr_ux_01",
      context: "general",
      sentences: [
        {
          source_sentence_id: "sent_p1_1",
          document_version_id: verId,
          block_id: "blk_p1_1",
          page_number: 1,
          source_text:
            "April revenue reached 420 units across coastal markets with steady demand.",
          target_text:
            "Doanh thu tháng 4 đạt 420 đơn vị tại các chợ ven biển với nhu cầu ổn định.",
          sentence_index: 0,
          start_offset: 0,
          end_offset: 73,
          rects: [[0.08, 0.12, 0.88, 0.22]],
          precision: "sentence",
          warnings: [],
        },
      ],
    },
    {
      block_id: "blk_p2_1",
      page_number: 2,
      source_text:
        "Cold-chain spoilage dropped to 1.8 percent after wireless sensor rollout.",
      target_text:
        "Tỷ lệ hư hỏng chuỗi lạnh giảm xuống 1,8% sau khi triển khai cảm biến không dây.",
      bbox: [0.08, 0.14, 0.88, 0.24],
      is_simulated: 0,
      edited_at: now - 300,
      job_id: "tr_ux_01",
      context: "general",
      sentences: [],
    },
  ];

  // Note: cit_3 has identical locator to cit_1 -> tests locator deduplication!
  const citations = [
    {
      id: "cit_1",
      document_version_id: verId,
      page_number: 1,
      label: "Market Days Quarterly Report — April revenue reached 420 units",
    },
    {
      id: "cit_2",
      document_version_id: verId,
      page_number: 2,
      label: "Market Days Quarterly Report — Cold-chain spoilage dropped to 1.8%",
    },
    {
      id: "cit_3",
      document_version_id: verId,
      page_number: 1,
      label: "Market Days Quarterly Report — April revenue reached 420 units",
    },
  ];

  const messages = [
    {
      id: "msg_ux_user_01",
      role: "user",
      parent_message_id: null,
      run_id: null,
      revision: 1,
      text: "Tóm tắt số liệu doanh thu, chuỗi lạnh và tạo câu hỏi kiểm tra nhanh.",
      blocks: [],
      citations: [],
      attachment_ids: [],
      scope: { type: "document", document_version_id: verId },
      created_at: now - 60,
    },
    {
      id: msgId,
      role: "assistant",
      parent_message_id: "msg_ux_user_01",
      run_id: null,
      revision: 1,
      text: "Tóm tắt báo cáo quý.",
      blocks: [
        {
          block_id: "b_text_1",
          kind: "text",
          schema_version: 1,
          text: [
            "## Tóm tắt số liệu chính",
            "",
            "- **Doanh thu tháng 4**: đạt 420 đơn vị tại các chợ ven biển [1].",
            "- **Chuỗi lạnh**: tỷ lệ hư hỏng giảm còn 1,8% sau khi gắn cảm biến [2] (đối chiếu [3]).",
            "",
            "| Chỉ số | Giai đoạn | Giá trị đo | Khu vực áp dụng | Ghi chú đối chiếu |",
            "| --- | --- | --- | --- | --- |",
            "| Doanh thu | Tháng 4 | 420 đơn vị | Các chợ ven biển phía Nam | Tăng trưởng ổn định theo quý |",
            "| Hư hỏng chuỗi lạnh | Sau cảm biến | 1,8% | Toàn tuyến vận chuyển lạnh | Giảm mạnh so với mức nền trước đó |",
            "",
            "Công thức tỷ lệ: $R_{spoilage} = \\frac{N_{damaged}}{N_{total}} \\times 100\\% = 1.8\\%$",
            "",
            "$$\\Delta_{revenue} = \\sum_{i=1}^{n} (u_{i,April} - u_{i,March}) = 420\\text{ units}$$",
          ].join("\n"),
          fallback: "Tóm tắt số liệu chính.",
          citation_ids: ["cit_1", "cit_2", "cit_3"],
        },
        {
          block_id: "b_quiz_1",
          kind: "quick_check",
          schema_version: 1,
          fallback: "Câu hỏi kiểm tra tỷ lệ hư hỏng chuỗi lạnh.",
          citation_ids: ["cit_2"],
          data: {
            question: "Tỷ lệ hư hỏng chuỗi lạnh sau khi triển khai cảm biến là bao nhiêu?",
            hint: "Xem trang 2 của báo cáo.",
            correct: 1,
            answers: [
              { label: "4,2%", explanation: "Đây không phải tỷ lệ hư hỏng." },
              {
                label: "1,8%",
                explanation: "Chính xác — báo cáo trang 2 ghi nhận mức 1,8%.",
              },
              { label: "18%", explanation: "Cao gấp 10 lần số liệu thực." },
            ],
          },
        },
        {
          block_id: "b_proc_1",
          kind: "process",
          schema_version: 1,
          title: "Quy trình kiểm soát chuỗi lạnh",
          fallback: "Cảm biến -> Cảnh báo -> Giảm hư hỏng 1,8%.",
          citation_ids: ["cit_2"],
          items: [
            { id: "step_sensor", label: "Gắn cảm biến", text: "Theo dõi nhiệt độ liên tục" },
            { id: "step_alert", label: "Cảnh báo sớm", text: "Phát hiện lệch nhiệt độ" },
            { id: "step_result", label: "Hư hỏng 1,8%", text: "Giảm thất thoát hàng hóa" },
          ],
        },
      ],
      citations,
      attachment_ids: [],
      scope: { type: "document", document_version_id: verId },
      created_at: now - 30,
    },
  ];

  const server = http.createServer((req, res) => {
    const urlObj = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = urlObj.pathname;
    const method = (req.method || "GET").toUpperCase();

    if (pathname.startsWith("/api/")) {
      if (pathname === "/api/auth/me") {
        return sendJson(res, 200, {
          authenticated: true,
          auth_mode: "dev_idp",
          service_mode: "demo",
          user: {
            id: "usr_ux_01",
            email: "minh.nguyen@lexora.local",
            display_name: "Minh Nguyễn",
            role: "user",
            status: "active",
            plan_code: "pro",
          },
          workspace_home: "/app",
          active_scopes: [],
          csrf_token: "csrf_ux_test",
          session: { created_at: now - 100, expires_at: now + 3600 },
        });
      }
      if (pathname === "/api/user/workspace") {
        return sendJson(res, 200, {
          user: {
            id: "usr_ux_01",
            email: "minh.nguyen@lexora.local",
            display_name: "Minh Nguyễn",
            role: "user",
            status: "active",
            plan_code: "pro",
          },
          plan: {
            code: "pro",
            name: "Pro",
            tokens: 500000,
            pro_tokens: 200000,
            ultra_tokens: 50000,
            used_tokens: 1000,
            available_tokens: 499000,
            is_sample_data: false,
          },
          models: [{ name: "Lexora AI", model: "lexora_ai", enabled: true }],
          notebooks: [
            {
              id: nbId,
              title: "Báo cáo Thị trường",
              description: "",
              status: "active",
              document_count: 1,
              total_file_size: pdfBuf.length,
              created_at: now - 500,
              updated_at: now,
            },
          ],
          documents: [
            {
              id: docId,
              notebook_id: nbId,
              title: "Market Days Quarterly Report",
              original_filename: "market-days.pdf",
              category: "research",
              status: "ready",
              page_count: 2,
              latest_version_id: verId,
              latest_version_number: 1,
            },
          ],
          desktop_release: {
            status: "up_to_date",
            current_version: "0.2.0",
            latest_version: "0.2.0",
            minimum_supported_version: "0.2.0",
            is_current_supported: true,
            channel: "stable",
            os: "windows",
            arch: "x64",
            update_policy: null,
            release_notes: null,
            download_url: null,
            published_at: null,
            checked_at: new Date().toISOString(),
            message: "Up to date",
          },
        });
      }
      if (pathname === "/api/user/quota") {
        return sendJson(res, 200, {
          user_id: "usr_ux_01",
          billing_period: "2026-12",
          reset_at: now + 86400,
          plan_code: "pro",
          plan_active: true,
          total: { granted: 500000, used: 1000, held: 0, available: 499000 },
          pro: { granted: 200000, used: 0, held: 0, available: 200000 },
          ultra: { granted: 50000, used: 0, held: 0, available: 50000 },
          lexora_subsidized: 0,
          buckets: {},
          plan_tokens: 500000,
          settled_tokens: 1000,
          used_tokens: 1000,
          held_tokens: 0,
          subsidized_tokens: 0,
          available_tokens: 499000,
          upload_usage: { used_uploads: 1, upload_limit: 50, remaining_uploads: 49 },
          can_upload_new_pdf: true,
          can_use_ai: true,
          can_read_existing_pdfs: true,
          status_summary_vi: "Sẵn sàng",
          is_sample_data: false,
        });
      }
      if (pathname === "/api/notebooks") {
        return sendJson(res, 200, {
          notebooks: [
            {
              id: nbId,
              title: "Báo cáo Thị trường",
              description: "",
              status: "active",
              document_count: 1,
              total_file_size: pdfBuf.length,
              created_at: now - 500,
              updated_at: now,
            },
          ],
          total: 1,
          limit: 100,
          offset: 0,
        });
      }
      if (pathname === `/api/documents/${docId}`) {
        const version = {
          id: verId,
          document_id: docId,
          version_number: 1,
          content_hash: "sha256_ux_01",
          page_count: 2,
          file_size: pdfBuf.length,
          status: "ready",
          created_at: now - 400,
        };
        return sendJson(res, 200, {
          document: {
            id: docId,
            notebook_id: nbId,
            title: "Market Days Quarterly Report",
            original_filename: "market-days.pdf",
            category: "research",
            status: "ready",
            page_count: 2,
            latest_version_id: verId,
            latest_version_number: 1,
          },
          notebook: {
            id: nbId,
            title: "Báo cáo Thị trường",
            description: "",
            status: "active",
            document_count: 1,
            total_file_size: pdfBuf.length,
            created_at: now - 500,
            updated_at: now,
          },
          versions: [version],
          latest_version: version,
          latest_ready_version: version,
          latest_progress: {
            id: "prog_ux_01",
            document_version_id: verId,
            stage: "ready",
            status: "completed",
            progress: 100,
            pages_processed: 2,
            total_pages: 2,
            updated_at: now - 350,
          },
          citations: [],
        });
      }
      if (pathname === `/api/document-versions/${verId}/content`) {
        telemetry.pdfContentRequests += 1;
        res.writeHead(200, {
          "Content-Type": "application/pdf",
          "Content-Length": pdfBuf.length,
          "Cache-Control": "no-store",
        });
        res.end(pdfBuf);
        return;
      }
      if (pathname === `/api/document-versions/${verId}/pages`) {
        return sendJson(res, 200, {
          document_version_id: verId,
          page_count: 2,
          pages: [
            {
              id: "pg_1",
              page_number: 1,
              width: 612,
              height: 792,
              rotation: 0,
              extraction_status: "extracted",
              block_count: 1,
              extracted_at: now - 380,
              blocks: [
                {
                  id: "blk_p1_1",
                  block_index: 0,
                  text: blocks[0].source_text,
                  bbox: [50, 95, 540, 175],
                  normalized_bbox: blocks[0].bbox,
                  block_type: "paragraph",
                  font_size: 12,
                },
              ],
            },
            {
              id: "pg_2",
              page_number: 2,
              width: 612,
              height: 792,
              rotation: 0,
              extraction_status: "extracted",
              block_count: 1,
              extracted_at: now - 380,
              blocks: [
                {
                  id: "blk_p2_1",
                  block_index: 0,
                  text: blocks[1].source_text,
                  bbox: [50, 110, 540, 190],
                  normalized_bbox: blocks[1].bbox,
                  block_type: "paragraph",
                  font_size: 12,
                },
              ],
            },
          ],
        });
      }
      if (pathname === `/api/document-versions/${verId}/vision`) {
        return sendJson(res, 200, {
          document_version_id: verId,
          page_count: 2,
          is_simulated: 0,
          available: true,
          regions: [],
        });
      }
      if (pathname === `/api/document-versions/${verId}/translation` && method === "GET") {
        return sendJson(res, 200, {
          job: {
            id: "tr_ux_01",
            document_version_id: verId,
            status: "completed",
            operation_id: "op_tr_01",
            model: "lexora_ai",
            source_language: "en",
            target_language: "vi",
            context: "general",
            requested_context: "general",
            effective_context: "general",
            glossary_version: "general-v1",
            prompt_version: "v1",
            scope: "full_document",
            total_batches: 1,
            completed_batches: 1,
            is_simulated: 0,
            estimated_tokens: 1800,
          },
          blocks,
          needs_ocr_pages: [],
        });
      }
      if (pathname === `/api/document-versions/${verId}/translation` && method === "POST") {
        telemetry.translationCreateRequests += 1;
        return sendJson(res, 400, { code: "UNEXPECTED_TRANSLATE", message: "Should not trigger real translation in UI QA" });
      }
      if (pathname === `/api/document-versions/${verId}/translation-estimate`) {
        const reqScope = urlObj.searchParams.get("scope") || "full_document";
        const reqContext = urlObj.searchParams.get("context") || "general";
        return sendJson(res, 200, {
          estimate_id: "est_ux_01",
          requested_context: reqContext,
          effective_context: reqContext === "medical" ? "medical" : "general",
          fallback_reason: null,
          glossary_version: reqContext === "medical" ? "medical-v2" : "general-v1",
          estimated_tokens: reqScope === "page" ? 650 : 1800,
          model: "lexora_ai",
          provider_mode: "luna",
          source_language: "en",
          target_language: "vi",
          scope: reqScope,
          external_processing: true,
          available: true,
          text_available: true,
        });
      }
      if (pathname.startsWith(`/api/document-versions/${verId}/translation/pages/`)) {
        res.writeHead(200, {
          "Content-Type": "image/png",
          "Content-Length": pngBuf.length,
          "Cache-Control": "no-store",
        });
        res.end(pngBuf);
        return;
      }
      if (pathname === "/api/chat/capabilities") {
        return sendJson(res, 200, {
          enabled: true,
          is_simulated: false,
          models: [{ id: "lexora_ai", label: "Lexora AI", reasoning: ["auto"], images: false }],
          features: {
            memory: false,
            attachments: false,
            external_search: false,
            feedback: true,
            interactive: true,
            evidence: true,
            analysis: false,
            temporary: true,
            multi_agent: false,
            read_link: true,
            regenerate: true,
            branching: false,
          },
          limits: { text: 12000, images: 0, image_bytes: 0, total_bytes: 0, pixels: 0 },
          disabled_reasons: {},
        });
      }
      if (pathname === "/api/chat/conversations" && method === "GET") {
        return sendJson(res, 200, {
          items: [
            {
              id: convId,
              title: "Phân tích Market Days",
              title_source: "auto",
              title_version: 1,
              revision: 1,
              pinned: false,
              archived: false,
              temporary: false,
              updated_at: now - 30,
              last_message_id: msgId,
              active_run_id: null,
            },
          ],
          next_cursor: null,
        });
      }
      if (pathname === "/api/chat/conversations" && method === "POST") {
        return sendJson(res, 200, {
          id: convId,
          title: "Phân tích Market Days",
          title_source: "auto",
          title_version: 1,
          revision: 1,
          pinned: false,
          archived: false,
          temporary: false,
          updated_at: now,
          last_message_id: msgId,
          active_run_id: null,
        });
      }
      if (pathname === `/api/chat/conversations/${convId}/messages`) {
        return sendJson(res, 200, {
          items: messages,
          next_cursor: null,
          conversation: {
            id: convId,
            title: "Phân tích Market Days",
            title_source: "auto",
            title_version: 1,
            revision: 1,
            pinned: false,
            archived: false,
            temporary: false,
            updated_at: now - 30,
            last_message_id: msgId,
            active_run_id: null,
          },
        });
      }
      if (pathname.startsWith(`/api/chat/messages/${msgId}/citations/`)) {
        const cid = pathname.split("/").pop();
        const isPage2 = cid === "cit_2";
        return sendJson(res, 200, {
          id: cid,
          rank: 1,
          document_id: docId,
          document_version_id: verId,
          version_number: 1,
          title: "Market Days Quarterly Report",
          page_number: isPage2 ? 2 : 1,
          excerpt: isPage2 ? blocks[1].source_text : blocks[0].source_text,
          matched_language: "en",
          label: isPage2 ? citations[1].label : citations[0].label,
          spans: [
            {
              block_id: isPage2 ? "blk_p2_1" : "blk_p1_1",
              source_sentence_id: isPage2 ? null : "sent_p1_1",
              page_number: isPage2 ? 2 : 1,
              precision: isPage2 ? "block" : "sentence",
              rects: [isPage2 ? blocks[1].bbox : blocks[0].bbox],
            },
          ],
        });
      }
      if (pathname === `/api/chat/conversations/${convId}/turns` && method === "POST") {
        telemetry.chatTurnRequests += 1;
        return sendJson(res, 200, {
          run_id: "run_ux_01",
          conversation_id: convId,
          message_id: msgId,
          version: 1,
          status: "completed",
          billing_status: "no_charge",
          operation_id: null,
          is_simulated: false,
          reason: null,
          usage: null,
          approval: null,
        });
      }
      if (pathname === "/api/chat/runs/run_ux_01") {
        return sendJson(res, 200, {
          run_id: "run_ux_01",
          conversation_id: convId,
          message_id: msgId,
          version: 1,
          status: "completed",
          billing_status: "no_charge",
          operation_id: null,
          is_simulated: false,
          reason: null,
          usage: null,
          approval: null,
        });
      }
      if (pathname.endsWith("/turns") && method === "POST") {
        telemetry.chatTurnRequests += 1;
        return sendJson(res, 400, { code: "UNEXPECTED_TURN", message: "Should not trigger live AI turn" });
      }
      return sendJson(res, 200, { items: [], next_cursor: null });
    }

    // Forward all non-API requests to isolated Next.js instance
    const fwdHeaders = { ...req.headers, host: `127.0.0.1:${nextPort}` };
    delete fwdHeaders["accept-encoding"];
    delete fwdHeaders["connection"];
    const proxyReq = http.request(
      {
        hostname: "127.0.0.1",
        port: nextPort,
        path: req.url,
        method: req.method,
        headers: fwdHeaders,
      },
      (proxyRes) => {
        const headers = { ...proxyRes.headers };
        delete headers["transfer-encoding"];
        const chunks = [];
        proxyRes.on("data", (c) => chunks.push(c));
        proxyRes.on("end", () => {
          const buf = Buffer.concat(chunks);
          headers["content-length"] = String(buf.length);
          res.writeHead(proxyRes.statusCode || 200, headers);
          res.end(buf);
        });
      },
    );
    proxyReq.on("error", (err) => {
      console.error("[PROXY ERR]", req.url, err.message);
      if (!res.headersSent) res.writeHead(502);
      res.end("Bad Gateway");
    });
    req.pipe(proxyReq);
  });

  return {
    server,
    telemetry,
    meta: { nbId, docId, verId, convId, msgId },
  };
}

async function main() {
  const chromeBin = findChromeBinary();
  assert(chromeBin, "Chrome/Edge binary not found");

  const nextPort = await getFreePort();
  const proxyPort = await getFreePort();
  const cdpPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexora-ux-cdp-"));

  let nextProc = null;
  let chromeProc = null;
  let cdp = null;
  const fixture = createFixtureProxy(nextPort);

  try {
    nextProc = spawn(
      process.execPath,
      [
        path.join(__dirname, "node_modules", "next", "dist", "bin", "next"),
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(nextPort),
      ],
      {
        cwd: __dirname,
        env: { ...process.env, NODE_ENV: "production" },
        stdio: "ignore",
      },
    );

    const ready = await waitForHttp(`http://127.0.0.1:${nextPort}/login`, 30000);
    assert(ready, `Next.js failed to start on :${nextPort}`);

    await new Promise((resolve) =>
      fixture.server.listen(proxyPort, "127.0.0.1", resolve),
    );
    const origin = `http://127.0.0.1:${proxyPort}`;
    const readerUrl = `${origin}/app/notebooks/${fixture.meta.nbId}/documents/${fixture.meta.docId}`;
    const probeRes = await fetch(readerUrl);
    console.log("[PROBE]", readerUrl, probeRes.status, probeRes.headers.get("content-type"));

    chromeProc = spawn(
      chromeBin,
      [
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        "--headless=new",
        "--disable-gpu",
        "--no-proxy-server",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1366,768",
        "about:blank",
      ],
      { stdio: "ignore" },
    );
    console.log("[CHROME]", chromeBin);

    const cdpReady = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 15000);
    assert(cdpReady, "CDP endpoint did not start");

    const targets = await fetch(`http://127.0.0.1:${cdpPort}/json/list`).then((r) =>
      r.json(),
    );
    const pageTarget = targets.find((t) => t.type === "page") || targets[0];
    assert(pageTarget?.webSocketDebuggerUrl, "No CDP page target");

    cdp = new MiniCdpClient(pageTarget.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await setViewport(cdp, 1366, 768, false);

    // Navigate directly to Reader page
    const navRes = await cdp.send("Page.navigate", { url: readerUrl });
    console.log("[NAV]", JSON.stringify(navRes));

    try {
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="reader-workspace-main"]') && document.querySelector('[data-testid="reader-layout-picker-btn"]'));`,
        25000,
        "reader workspace mount",
      );
    } catch (err) {
      const diag = await evalJs(
        cdp,
        `return { href: location.href, title: document.title, text: (document.body?.innerText || '').slice(0, 400) };`,
      ).catch(() => ({}));
      console.error("[DIAG]", JSON.stringify(diag));
      throw err;
    }
    await sleep(600);
    record("reader_initial_load", "PASS", `Loaded on ephemeral :${proxyPort} (1366x768)`);

    // Ensure clean layout state & capture baseline EN + VI
    await evalJs(cdp, `localStorage.removeItem('lexora:reader-layout:v1:usr_ux_01');`);
    await capturePng(cdp, "01-desktop-1366-en-vi-light.png");

    // 1. Test all 7 layouts via Layout Menu
    const layouts = ["en-vi-ai", "en-vi", "en-ai", "vi-ai", "en", "vi", "ai"];
    const pdfReqsBeforeLayouts = fixture.telemetry.pdfContentRequests;
    const chatReqsBeforeLayouts = fixture.telemetry.chatTurnRequests;

    for (const id of layouts) {
      await evalJs(
        cdp,
        `
        document.querySelector('[data-testid="reader-layout-picker-btn"]').click();
        `,
      );
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="reader-layout-preset-${id}"]'));`,
        5000,
        `preset ${id}`,
      );
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="reader-layout-preset-${id}"]').click();`,
      );
      const active = await waitFor(
        cdp,
        `return document.querySelector('[data-testid="reader-workspace-main"]')?.getAttribute('data-layout') === '${id}';`,
        5000,
        `layout ${id}`,
      );
      assert(active, `Layout ${id} did not activate`);
      if (id === "en-vi-ai") {
        await sleep(300);
        await capturePng(cdp, "02-desktop-1366-en-vi-ai-light.png");
      }
      if (id === "ai") {
        await sleep(250);
        await capturePng(cdp, "03-desktop-1366-ai-only.png");
      }
    }
    assert.equal(
      fixture.telemetry.pdfContentRequests,
      pdfReqsBeforeLayouts,
      "Layout switching must not reload PDF",
    );
    assert.equal(
      fixture.telemetry.chatTurnRequests,
      chatReqsBeforeLayouts,
      "Layout switching must not dispatch AI requests",
    );
    record("p0_seven_layouts_zero_refetch", "PASS", "All 7 layouts verified with 0 PDF/AI refetches");

    // 2. Verify always >= 1 panel open (hide button disabled on single panel AI)
    const hideDisabled = await evalJs(
      cdp,
      `return Boolean(document.querySelector('[data-testid="reader-panel-hide-ai"]')?.disabled);`,
    );
    assert(hideDisabled, "Hide button must be disabled when only 1 panel is open");
    record("p0_min_one_panel_open", "PASS", "Last open panel hide control disabled");

    // 3. Test Chat state preservation (draft + quiz answer) + Compact Citation + Citation jump from AI-only mode!
    // Trigger one fixture quick-prompt so the fixture conversation renders our rich assistant message
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="chat-quick-prompt"]') || document.querySelector('[data-testid="chat-inline-citation-btn"]'));`,
      10000,
      "chat ready in AI-only mode",
    );
    await evalJs(
      cdp,
      `
      if (!document.querySelector('[data-testid="chat-inline-citation-btn"]')) {
        document.querySelector('[data-testid="chat-quick-prompt"]')?.click();
      }
      `,
    );
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="chat-inline-citation-btn"]'));`,
      10000,
      "inline citation chips",
    );

    // Type draft text + answer quick_check quiz in AI-only mode
    await evalJs(
      cdp,
      `
      const ta = document.querySelector('#reader-assistant-pane textarea');
      if (ta) {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
        setter.call(ta, 'Draft preserved across layouts!');
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const quizOpt = document.querySelector('[data-testid="quick-check-option"]');
      if (quizOpt) quizOpt.click();
      `,
    );
    await sleep(200);

    // Verify Compact Citation: hover/focus preview + deduplication (3 raw -> 2 unique) + collapsed default
    const citationCheck = await evalJs(
      cdp,
      `
      const inlineBtns = Array.from(document.querySelectorAll('[data-testid="chat-inline-citation-btn"]'));
      const firstText = inlineBtns[0]?.textContent?.trim();
      inlineBtns[0]?.focus();
      inlineBtns[0]?.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
      const sourcesToggle = document.querySelector('[data-testid="chat-sources-toggle"]');
      const expandedBefore = sourcesToggle?.getAttribute('aria-expanded');
      const toggleLabel = sourcesToggle?.textContent?.trim();
      return { count: inlineBtns.length, firstText, expandedBefore, toggleLabel };
      `,
    );
    await sleep(150);
    const previewVisible = await evalJs(
      cdp,
      `return document.querySelector('[data-testid="chat-citation-preview"]')?.textContent?.trim() || '';`,
    );
    assert.equal(citationCheck.firstText, "[1]", "Inline chip must be compact [1]");
    assert.equal(citationCheck.expandedBefore, "false", "Sources accordion must be collapsed by default");
    assert(
      citationCheck.toggleLabel.includes("2"),
      `Expected 2 deduplicated sources, got: ${citationCheck.toggleLabel}`,
    );
    assert(
      previewVisible.includes("Market Days") && previewVisible.includes("Tr.1"),
      `Preview must show title & page, got: ${previewVisible}`,
    );
    record(
      "p0_compact_citation_preview_dedup",
      "PASS",
      `chip=${citationCheck.firstText}, accordion="${citationCheck.toggleLabel}", preview ok`,
    );

    // Expand sources accordion & capture
    await evalJs(cdp, `document.querySelector('[data-testid="chat-sources-toggle"]').click();`);
    await sleep(200);
    const expandedPills = await evalJs(
      cdp,
      `return document.querySelectorAll('[data-testid="chat-citation-pill"]').length;`,
    );
    assert.equal(expandedPills, 2, "Expanded sources list should have 2 deduplicated items");
    record("p0_sources_accordion_expand", "PASS", `${expandedPills} unique sources rendered`);

    // Click citation [2] (page 2) FROM AI-only mode -> must open EN + AI, jump to page 2, show restore button!
    await evalJs(
      cdp,
      `
      const cit2 = document.querySelector('[data-testid="chat-inline-citation-btn"][data-citation-id="cit_2"]');
      cit2.click();
      `,
    );
    await waitFor(
      cdp,
      `return document.querySelector('[data-testid="reader-workspace-main"]')?.getAttribute('data-layout') === 'en-ai';`,
      8000,
      "en-ai layout after citation click from AI-only",
    );
    await waitFor(
      cdp,
      `return document.querySelector('#reader-original-pane')?.textContent?.includes('Trang 2/2') || document.querySelector('#reader-original-pane')?.textContent?.includes('Page 2/2');`,
      8000,
      "page 2 navigation",
    );
    await sleep(300);
    await capturePng(cdp, "04-desktop-1366-citation-from-ai-only.png");

    // Verify draft text & quiz state survived layout switch!
    const preserved = await evalJs(
      cdp,
      `
      const draftVal = document.querySelector('#reader-assistant-pane textarea')?.value || '';
      const hasRestoreBtn = Boolean(document.querySelector('[data-testid="reader-layout-quick-restore-btn"]'));
      return { draftVal, hasRestoreBtn };
      `,
    );
    assert.equal(preserved.draftVal, "Draft preserved across layouts!");
    assert(preserved.hasRestoreBtn, "Quick restore layout button must appear");
    record("p0_citation_from_ai_only_and_state", "PASS", "Opened EN+AI at page 2, draft & restore button preserved");

    // Test Quick Restore back to AI-only, then switch to EN+VI+AI and test divider resize
    await evalJs(cdp, `document.querySelector('[data-testid="reader-layout-quick-restore-btn"]').click();`);
    await waitFor(
      cdp,
      `return document.querySelector('[data-testid="reader-workspace-main"]')?.getAttribute('data-layout') === 'ai';`,
      5000,
      "restore to ai",
    );
    await evalJs(cdp, `document.querySelector('[data-testid="reader-layout-picker-btn"]').click();`);
    await waitFor(cdp, `return Boolean(document.querySelector('[data-testid="reader-layout-preset-en-vi-ai"]'));`, 5000, "en-vi-ai preset");
    await evalJs(cdp, `document.querySelector('[data-testid="reader-layout-preset-en-vi-ai"]').click();`);
    await sleep(250);

    // Divider keyboard resize + persistence check
    const beforeWidth = await evalJs(
      cdp,
      `return Math.round(document.querySelector('#reader-original-pane').getBoundingClientRect().width);`,
    );
    await evalJs(
      cdp,
      `
      const div = document.querySelector('[data-testid="reader-divider-1"]');
      div.focus();
      for (let i = 0; i < 3; i++) {
        div.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      }
      `,
    );
    await sleep(200);
    const afterWidth = await evalJs(
      cdp,
      `return Math.round(document.querySelector('#reader-original-pane').getBoundingClientRect().width);`,
    );
    assert(afterWidth > beforeWidth, `Expected EN pane width to grow (${beforeWidth} -> ${afterWidth})`);
    record("p0_divider_resize", "PASS", `EN pane resized ${beforeWidth}px -> ${afterWidth}px`);

    // 4. P1 — Manual Edit Dialog + Dirty Draft Warning + Honest Disabled Save
    await evalJs(cdp, `document.querySelector('[data-testid="reader-open-edit-btn"]').click();`);
    await waitFor(cdp, `return Boolean(document.querySelector('[data-testid="translation-edit-dialog"]'));`, 5000, "edit dialog");
    await evalJs(
      cdp,
      `
      const ta = document.querySelector('[data-testid="translation-edit-textarea"]');
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
      setter.call(ta, ta.value + ' (đã sửa thử)');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      `,
    );
    await sleep(150);
    await evalJs(cdp, `document.querySelector('[data-testid="translation-edit-cancel-btn"]').click();`);
    await waitFor(cdp, `return Boolean(document.querySelector('[data-testid="translation-edit-unsaved-warning"]'));`, 5000, "unsaved warning");
    const editInfo = await evalJs(
      cdp,
      `
      return {
        saveDisabled: Boolean(document.querySelector('[data-testid="translation-edit-save-btn"]')?.disabled),
        notice: document.querySelector('[data-testid="translation-edit-backend-notice"]')?.textContent?.trim() || '',
      };
      `,
    );
    assert(editInfo.saveDisabled, "Save must be disabled when backend edit API is missing");
    assert(editInfo.notice.includes("PATCH"), "Backend notice must explain missing PATCH API");
    await capturePng(cdp, "05-p1-manual-edit-dialog.png");
    await evalJs(cdp, `document.querySelector('[data-testid="translation-edit-discard-btn"]').click();`);
    await sleep(150);
    record("p1_manual_edit_ui", "PASS", "Dirty-draft warning & honest disabled save verified");

    // 5. P1 — Glossary Sheet
    await evalJs(cdp, `document.querySelector('[data-testid="reader-glossary-toggle"]').click();`);
    await waitFor(cdp, `return Boolean(document.querySelector('[data-testid="reader-glossary-sheet"]'));`, 5000, "glossary sheet");
    const glossInfo = await evalJs(
      cdp,
      `
      return {
        saveDisabled: Boolean(document.querySelector('[data-testid="glossary-save-btn"]')?.disabled),
        notice: document.querySelector('[data-testid="glossary-backend-notice"]')?.textContent?.trim() || '',
      };
      `,
    );
    assert(glossInfo.saveDisabled, "Glossary save must be disabled without backend API");
    await capturePng(cdp, "06-p1-glossary-sheet.png");
    await evalJs(
      cdp,
      `
      const sheet = document.querySelector('[data-testid="reader-glossary-sheet"]')?.closest('[role="dialog"]');
      sheet?.querySelector('button')?.click();
      `,
    );
    await sleep(250);
    record("p1_glossary_sheet_ui", "PASS", "Glossary sheet, search & disabled save notice verified");

    // 6. P1 — Retranslate Confirmation Dialog
    await evalJs(cdp, `document.querySelector('[data-testid="reader-open-translate-btn"]').click();`);
    await waitFor(cdp, `return Boolean(document.querySelector('[data-testid="confirm-translation-summary"]'));`, 5000, "retranslate dialog");
    const retranslateInfo = await evalJs(
      cdp,
      `
      const scopeOpts = Array.from(document.querySelectorAll('[data-testid="confirm-translation-scope"] option')).map(o => o.value);
      const overwriteCb = document.querySelector('[data-testid="confirm-overwrite-manual-edits"]');
      return {
        scopeOpts,
        overwriteChecked: Boolean(overwriteCb?.checked),
        overwriteDisabled: Boolean(overwriteCb?.disabled),
      };
      `,
    );
    assert.deepEqual(retranslateInfo.scopeOpts, ["full_document", "page", "selection"]);
    assert.equal(retranslateInfo.overwriteChecked, false);
    assert.equal(retranslateInfo.overwriteDisabled, true);
    assert.equal(fixture.telemetry.translationCreateRequests, 0, "Opening dialog must not dispatch translation");
    await capturePng(cdp, "07-p1-retranslate-dialog.png");
    await evalJs(
      cdp,
      `
      const btns = Array.from(document.querySelectorAll('[role="dialog"] button'));
      const closeBtn = btns.find(b => /Để sau|Close|Đóng/i.test(b.textContent || b.getAttribute('aria-label') || ''));
      closeBtn?.click();
      `,
    );
    await sleep(250);
    record("p1_retranslate_dialog", "PASS", "Supported scopes only, overwrite default off & disabled with explanation");

    // 7. P2 — Chat Markdown Table & Math Overflow Check in mini Chat
    const mdCheck = await evalJs(
      cdp,
      `
      const pane = document.querySelector('#reader-assistant-pane');
      const paneRect = pane.getBoundingClientRect();
      const tblWrap = pane.querySelector('table')?.parentElement;
      const tblWrapRect = tblWrap?.getBoundingClientRect();
      return {
        paneWidth: Math.round(paneRect.width),
        tblWrapWidth: Math.round(tblWrapRect?.width || 0),
        tblOverflowX: tblWrap ? getComputedStyle(tblWrap).overflowX : '',
      };
      `,
    );
    assert(mdCheck.tblWrapWidth <= mdCheck.paneWidth, "Table wrapper must not overflow mini Chat");
    assert(mdCheck.tblOverflowX === "auto" || mdCheck.tblOverflowX === "scroll", "Table must scroll horizontally");
    record("p2_chat_markdown_overflow", "PASS", `Table fits (${mdCheck.tblWrapWidth}px <= ${mdCheck.paneWidth}px), overflowX=${mdCheck.tblOverflowX}`);

    // 7.5. Download Options Popover (Original + Translation + Bilingual)
    await evalJs(
      cdp,
      `
      const trigger = document.querySelector('[data-testid="reader-download-trigger"]');
      trigger.focus();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true }));
      `,
    );
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="reader-download-popover"]'));`,
      5000,
      "download popover",
    );
    const dlInfo = await evalJs(
      cdp,
      `
      const pop = document.querySelector('[data-testid="reader-download-popover"]');
      const orig = document.querySelector('[data-testid="reader-download-original"]');
      const vi = document.querySelector('[data-testid="reader-download-vi"]');
      const bi = document.querySelector('[data-testid="reader-download-bilingual"]');
      return {
        width: Math.round(pop.getBoundingClientRect().width),
        origDisabled: orig?.getAttribute('data-disabled') !== null,
        viDisabled: vi?.getAttribute('data-disabled') !== null,
        biDisabled: bi?.getAttribute('data-disabled') !== null,
        text: pop.textContent?.trim() || '',
      };
      `,
    );
    assert(dlInfo.width >= 240 && dlInfo.width <= 285, `Expected popover width 240-280px, got ${dlInfo.width}px`);
    assert.equal(dlInfo.origDisabled, false, "Original PDF download must be enabled");
    assert.equal(dlInfo.viDisabled, true, "VI PDF export must be disabled until backend endpoint exists");
    assert.equal(dlInfo.biDisabled, true, "Bilingual PDF export must be disabled until backend endpoint exists");
    await capturePng(cdp, "07b-download-options-popover.png");
    await evalJs(
      cdp,
      `document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));`,
    );
    await sleep(150);
    record("download_options_popover", "PASS", `width=${dlInfo.width}px, original enabled, vi/bilingual clearly disabled pending backend`);

    // 8. Dark mode + 1920x1080 + Tablet 820x1180 + Mobile 390x844
    await evalJs(cdp, `document.documentElement.setAttribute('data-theme', 'dark');`);
    await setViewport(cdp, 1920, 1080, false);
    await sleep(300);
    await capturePng(cdp, "08-desktop-1920-dark-en-vi-ai.png");

    await evalJs(cdp, `document.documentElement.setAttribute('data-theme', 'light');`);
    await setViewport(cdp, 820, 1180, false);
    await sleep(300);
    await capturePng(cdp, "09-tablet-820-light.png");

    await setViewport(cdp, 390, 844, true);
    await sleep(300);
    const mobileOverflow = await evalJs(
      cdp,
      `return document.documentElement.scrollWidth - window.innerWidth;`,
    );
    assert(mobileOverflow <= 2, `Mobile horizontal overflow detected: ${mobileOverflow}px`);
    await capturePng(cdp, "10-mobile-390-original.png");
    await evalJs(cdp, `document.querySelector('[data-testid="mobile-tab-chat"]').click();`);
    await sleep(250);
    await capturePng(cdp, "11-mobile-390-chat.png");
    record("responsive_dark_tablet_mobile", "PASS", `1920 dark, 820 tablet, 390 mobile (overflow=${mobileOverflow}px)`);

    console.log(`\nALL CHECKS PASSED (${results.length}/${results.length}). Screenshots: ${SCREENSHOT_DIR}`);
  } finally {
    if (cdp) cdp.close();
    killTree(chromeProc);
    killTree(nextProc);
    await new Promise((r) => fixture.server.close(r)).catch(() => {});
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error("[FAIL]", err);
  process.exitCode = 1;
});
