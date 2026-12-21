#!/usr/bin/env node
/**
 * Lexora Reader Evaluation — Browser Observation & Replay/Live Runner
 *
 * Strictly aligned with `docs/reader-evaluation.md`:
 * - Emits one `reader-observation.v1` file per case (`--out-dir <dir>` writes `<case_id>.json`),
 *   using `schema: "reader-observation.v1"`, `case_id`, `fingerprint` (from plan),
 *   `kind` ("offline" | "replay" | "live_reader"), and 1-based `turns[]`.
 * - Separates `oracle.json` (`--oracle <path>`) from candidate inputs (`--input <path>`).
 *   Only `query` and `scope` are sent through product UI.
 * - `--mode=replay` (default, Luna budget = 0):
 *     * `--replay-engine=synthetic` (default): pure Node offline replay producing validated
 *       `reader-observation.v1` JSON without launching Chrome or servers.
 *     * `--replay-engine=browser`: replays against a running local Next.js build on test port 3127.
 * - `--mode=live` (`kind: "live_reader"`, BLOCKED BY DEFAULT while Luna budget = 0):
 *     * Requires `--allow-live` + `--luna-budget > 0` + isolated test ports (default 3127/8127;
 *       refuses demo ports 3126/8126).
 *     * Uses real UI login, approved PDFs, real scope controls, real SSE completion,
 *       and verifies actual sent scope + run_id/conversation_id/status from server endpoints.
 *     * NEVER fakes responses, NEVER injects blocks into DOM, NEVER changes mode to rescue tests,
 *       NEVER writes cookies, tokens, secrets, or raw HAR.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  OBSERVATION_SCHEMA,
  QUIZ_RELOAD_EVIDENCE_SCHEMA,
  STANDARD_ACTION_NAMES,
  buildAssetCatalogIndex,
  buildCaseObservation,
  buildQuizReloadEvidenceRecord,
  buildVerifiedCitationObservation,
  evaluateTurnObservation,
  mapScopeToApiPayload,
  reconcileLiveTurnFromServer,
  redactSensitiveText,
  resolveCaseAndTurnOracle,
  resolveCaseFingerprint,
  resolveLiveActualScope,
  resolveSummarySectionsRequirement,
  shouldRunQuizReloadEvidenceCheck,
  summarizeMultiCitationVerification,
  validateObservation,
  verifyReloadHydration,
  verifyReturnToReaderHydration,
} from "./reader-eval-observation.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DEFAULT_OFFLINE_FIXTURE = path.join(
  __dirname,
  "fixtures",
  "reader-eval-offline.json",
);
const DEFAULT_TEST_WEB_PORT = 3127;
const DEFAULT_TEST_API_PORT = 8127;
const DEMO_PORTS = new Set([3126, 8126]);

export function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    mode: "replay",
    kind: "",
    replayEngine: "synthetic",
    inputPath: process.env.LEXORA_READER_EVAL_INPUT || "",
    oraclePath: process.env.LEXORA_READER_EVAL_ORACLE || "",
    assetsPath: process.env.LEXORA_READER_EVAL_ASSETS || "",
    planPath: process.env.LEXORA_READER_EVAL_PLAN || "",
    recordingsPath: process.env.LEXORA_READER_EVAL_RECORDINGS || "",
    outDir: process.env.LEXORA_READER_EVAL_OUT_DIR || "",
    outPath: process.env.LEXORA_READER_EVAL_OUT || "",
    evidenceDir: process.env.LEXORA_READER_EVAL_EVIDENCE_DIR || "",
    caseFilter: "",
    fingerprint: process.env.LEXORA_READER_EVAL_FINGERPRINT || "",
    webPort: Number(process.env.LEXORA_READER_EVAL_WEB_PORT || DEFAULT_TEST_WEB_PORT),
    apiOrigin:
      process.env.LEXORA_READER_EVAL_API_ORIGIN ||
      `http://127.0.0.1:${DEFAULT_TEST_API_PORT}`,
    account: process.env.LEXORA_READER_EVAL_ACCOUNT || "minh.nguyen@lexora.local",
    allowLive: process.env.LEXORA_READER_EVAL_ALLOW_LIVE === "1",
    lunaBudget: Number(process.env.LEXORA_LUNA_BUDGET || "0"),
    quizReloadEvidenceOut: process.env.LEXORA_READER_EVAL_QUIZ_RELOAD_OUT || "",
    quizReloadEvidenceDir: process.env.LEXORA_READER_EVAL_QUIZ_RELOAD_DIR || "",
    quizReloadCases: process.env.LEXORA_READER_EVAL_QUIZ_RELOAD_CASES || "R1-P01",
    quizReloadMinBlocks: Number(process.env.LEXORA_READER_EVAL_QUIZ_RELOAD_MIN_BLOCKS || "5"),
    quiet: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i] ?? "";
    if (arg.startsWith("--mode=")) opts.mode = arg.slice("--mode=".length);
    else if (arg === "--mode") opts.mode = next();
    else if (arg.startsWith("--kind=")) opts.kind = arg.slice("--kind=".length);
    else if (arg === "--kind") opts.kind = next();
    else if (arg.startsWith("--replay-engine=")) {
      opts.replayEngine = arg.slice("--replay-engine=".length);
    } else if (arg === "--replay-engine") opts.replayEngine = next();
    else if (arg.startsWith("--input=")) opts.inputPath = arg.slice("--input=".length);
    else if (arg === "--input") opts.inputPath = next();
    else if (arg.startsWith("--oracle=")) opts.oraclePath = arg.slice("--oracle=".length);
    else if (arg === "--oracle") opts.oraclePath = next();
    else if (arg.startsWith("--assets=")) opts.assetsPath = arg.slice("--assets=".length);
    else if (arg === "--assets") opts.assetsPath = next();
    else if (arg.startsWith("--plan=")) opts.planPath = arg.slice("--plan=".length);
    else if (arg === "--plan") opts.planPath = next();
    else if (arg.startsWith("--recordings=")) {
      opts.recordingsPath = arg.slice("--recordings=".length);
    } else if (arg === "--recordings") opts.recordingsPath = next();
    else if (arg.startsWith("--out-dir=")) opts.outDir = arg.slice("--out-dir=".length);
    else if (arg === "--out-dir") opts.outDir = next();
    else if (arg.startsWith("--out=")) opts.outPath = arg.slice("--out=".length);
    else if (arg === "--out") opts.outPath = next();
    else if (arg.startsWith("--evidence-dir=")) {
      opts.evidenceDir = arg.slice("--evidence-dir=".length);
    } else if (arg === "--evidence-dir") opts.evidenceDir = next();
    else if (arg.startsWith("--case=")) opts.caseFilter = arg.slice("--case=".length);
    else if (arg === "--case") opts.caseFilter = next();
    else if (arg.startsWith("--fingerprint=")) {
      opts.fingerprint = arg.slice("--fingerprint=".length);
    } else if (arg === "--fingerprint") opts.fingerprint = next();
    else if (arg.startsWith("--web-port=")) {
      opts.webPort = Number(arg.slice("--web-port=".length));
    } else if (arg === "--web-port") opts.webPort = Number(next());
    else if (arg.startsWith("--api-origin=")) {
      opts.apiOrigin = arg.slice("--api-origin=".length);
    } else if (arg === "--api-origin") opts.apiOrigin = next();
    else if (arg.startsWith("--account=")) opts.account = arg.slice("--account=".length);
    else if (arg === "--account") opts.account = next();
    else if (arg === "--allow-live") opts.allowLive = true;
    else if (arg.startsWith("--luna-budget=")) {
      opts.lunaBudget = Number(arg.slice("--luna-budget=".length));
    } else if (arg.startsWith("--quiz-reload-evidence-out=")) {
      opts.quizReloadEvidenceOut = arg.slice("--quiz-reload-evidence-out=".length);
    } else if (arg === "--quiz-reload-evidence-out") {
      opts.quizReloadEvidenceOut = next();
    } else if (arg.startsWith("--quiz-reload-evidence-dir=")) {
      opts.quizReloadEvidenceDir = arg.slice("--quiz-reload-evidence-dir=".length);
    } else if (arg === "--quiz-reload-evidence-dir") {
      opts.quizReloadEvidenceDir = next();
    } else if (arg.startsWith("--quiz-reload-cases=")) {
      opts.quizReloadCases = arg.slice("--quiz-reload-cases=".length);
    } else if (arg === "--quiz-reload-cases") {
      opts.quizReloadCases = next();
    } else if (arg.startsWith("--quiz-reload-min-blocks=")) {
      opts.quizReloadMinBlocks = Number(arg.slice("--quiz-reload-min-blocks=".length));
    } else if (arg === "--quiz-reload-min-blocks") {
      opts.quizReloadMinBlocks = Number(next());
    } else if (arg === "--quiet") opts.quiet = true;
  }

  if (opts.mode !== "replay" && opts.mode !== "live") {
    throw new Error(`Unsupported --mode=${opts.mode}; expected "replay" or "live"`);
  }
  if (!opts.kind) {
    opts.kind = opts.mode === "live" ? "live_reader" : "replay";
  }
  if (opts.replayEngine !== "synthetic" && opts.replayEngine !== "browser") {
    throw new Error(
      `Unsupported --replay-engine=${opts.replayEngine}; expected "synthetic" or "browser"`,
    );
  }
  return opts;
}

/**
 * Default-deny guard for `--mode=live`.
 * Protects Luna budget (=0 by default) and refuses demo ports 3126/8126.
 */
export function assertLiveExecutionAllowed(opts) {
  if (!opts.allowLive) {
    throw new Error(
      "LIVE_MODE_BLOCKED: --mode=live is blocked by default (Luna budget is 0). Pass --allow-live (or LEXORA_READER_EVAL_ALLOW_LIVE=1) only after Codex grants live run authorization and budget.",
    );
  }
  if (!Number.isFinite(opts.lunaBudget) || opts.lunaBudget <= 0) {
    throw new Error(
      `LIVE_MODE_BLOCKED: Luna budget is ${opts.lunaBudget} (must be > 0 via --luna-budget or LEXORA_LUNA_BUDGET).`,
    );
  }
  if (DEMO_PORTS.has(opts.webPort)) {
    throw new Error(
      `LIVE_MODE_BLOCKED: Refusing demo web port ${opts.webPort}; use isolated test port ${DEFAULT_TEST_WEB_PORT}.`,
    );
  }
  try {
    const apiUrl = new URL(opts.apiOrigin);
    const apiPort = Number(apiUrl.port || (apiUrl.protocol === "https:" ? 443 : 80));
    if (DEMO_PORTS.has(apiPort)) {
      throw new Error(
        `LIVE_MODE_BLOCKED: Refusing demo API port ${apiPort}; use isolated test API port ${DEFAULT_TEST_API_PORT}.`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.startsWith("LIVE_MODE_BLOCKED")) {
      throw err;
    }
    throw new Error(`Invalid --api-origin: ${opts.apiOrigin}`);
  }
}

/**
 * Loads cases (plain JSON array `eval/reader/v1/inputs.json` OR wrapped internal fixture),
 * separated `oracle.json`, `plan`, and replay recordings.
 */
export function loadEvaluationInputs(opts) {
  const inputFile = opts.inputPath || DEFAULT_OFFLINE_FIXTURE;
  if (!fs.existsSync(inputFile)) {
    throw new Error(`Input file not found: ${inputFile}`);
  }
  const rawInput = JSON.parse(fs.readFileSync(inputFile, "utf8"));

  let cases = [];
  let embeddedPlan = null;
  let embeddedOracle = null;
  let embeddedRecordings = null;

  if (Array.isArray(rawInput)) {
    cases = rawInput;
  } else if (rawInput && typeof rawInput === "object" && Array.isArray(rawInput.cases)) {
    cases = rawInput.cases;
    embeddedPlan = rawInput.plan ?? null;
    embeddedOracle = rawInput.oracle ?? null;
    embeddedRecordings = rawInput.replay_recordings ?? null;
  } else {
    throw new Error(
      `Invalid input JSON in ${inputFile}: expected an array of cases or { cases: [...] }`,
    );
  }

  let plan = embeddedPlan;
  if (opts.planPath) {
    if (!fs.existsSync(opts.planPath)) {
      throw new Error(`Plan file not found: ${opts.planPath}`);
    }
    plan = JSON.parse(fs.readFileSync(opts.planPath, "utf8"));
  }

  let oracle = embeddedOracle || {};
  if (opts.oraclePath) {
    if (!fs.existsSync(opts.oraclePath)) {
      throw new Error(`Oracle file not found: ${opts.oraclePath}`);
    }
    oracle = JSON.parse(fs.readFileSync(opts.oraclePath, "utf8"));
  }

  let assetCatalog = null;
  if (opts.assetsPath) {
    if (!fs.existsSync(opts.assetsPath)) {
      throw new Error(`Assets catalog file not found: ${opts.assetsPath}`);
    }
    assetCatalog = JSON.parse(fs.readFileSync(opts.assetsPath, "utf8"));
  }

  let recordings = embeddedRecordings || {};
  if (opts.recordingsPath) {
    if (!fs.existsSync(opts.recordingsPath)) {
      throw new Error(`Recordings file not found: ${opts.recordingsPath}`);
    }
    recordings = JSON.parse(fs.readFileSync(opts.recordingsPath, "utf8"));
  }

  if (opts.caseFilter) {
    cases = cases.filter((c) => c && c.id === opts.caseFilter);
  }

  return { inputFile, cases, plan, oracle, assetCatalog, recordings };
}

/* ============================================================================
 * Mode 1: Offline Synthetic Replay (Pure Node, Zero Backend, Luna Budget = 0)
 * ============================================================================ */

export function runSyntheticReplay({ cases, plan, oracle, recordings, opts }) {
  const observations = [];
  const kind = opts.kind === "offline" ? "offline" : "replay";

  for (const caseSpec of cases) {
    const recCase = recordings?.[caseSpec.id] || {};
    const turnSpecs = Array.isArray(caseSpec.turns) ? caseSpec.turns : [];

    // Technical cases without `turns` emit `turns: []` cleanly
    if (turnSpecs.length === 0) {
      const obs = buildCaseObservation({
        kind,
        caseSpec,
        plan,
        cliFingerprint: opts.fingerprint || null,
        turns: [],
        browserErrors: recCase.browser_errors || [],
        evidence: recCase.evidence || [],
        evidenceBaseDir: opts.evidenceDir || "",
      });
      observations.push(obs);
      continue;
    }

    const turnObservations = [];
    for (let i = 0; i < turnSpecs.length; i += 1) {
      const turnIndex = i + 1; // 1-based per docs/reader-evaluation.md
      const turnSpec = turnSpecs[i];
      const turnId = turnSpec.turn_id || `turn_${turnIndex}`;
      const turnOracle = resolveCaseAndTurnOracle(oracle, caseSpec, turnIndex);
      const recTurn =
        recCase.turns?.[turnId] || recCase.turns?.[String(turnIndex)] || null;

      if (!recTurn) {
        turnObservations.push(
          evaluateTurnObservation({
            turnSpec,
            oracleSpec: turnOracle,
            turnIndex,
            defaultAsset: caseSpec.asset || null,
            apiReceipt: { status: "error" },
            domSnapshot: { rendered_text: "", blocks: [] },
            actions: [],
            citations: [],
            browserErrors: [`Missing replay recording for ${caseSpec.id}/${turnId}`],
            evidence: [],
            evidenceBaseDir: opts.evidenceDir || "",
          }),
        );
        continue;
      }

      const turnObs = evaluateTurnObservation({
        turnSpec,
        oracleSpec: turnOracle,
        turnIndex,
        defaultAsset: caseSpec.asset || null,
        actualScope: recTurn.scope || turnSpec.scope,
        apiReceipt: recTurn.apiReceipt || null,
        domSnapshot: recTurn.domSnapshot || null,
        actions: recTurn.actions || [],
        citations: recTurn.citations || [],
        browserErrors: recTurn.browser_errors || [],
        evidence: recTurn.evidence || [],
        evidenceBaseDir: opts.evidenceDir || "",
      });
      turnObservations.push(turnObs);
    }

    const obs = buildCaseObservation({
      kind,
      caseSpec,
      plan,
      cliFingerprint: opts.fingerprint || null,
      turns: turnObservations,
      browserErrors: recCase.browser_errors || [],
      evidence: recCase.evidence || [],
      evidenceBaseDir: opts.evidenceDir || "",
    });
    observations.push(obs);
  }

  return observations;
}

/* ============================================================================
 * Minimal CDP Browser Primitives (Zero External Dependencies)
 * ============================================================================ */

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

async function waitForHttp(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status >= 200 && res.status < 500) return true;
    } catch {
      // keep waiting
    }
    await sleep(300);
  }
  return false;
}

function killTree(proc) {
  if (!proc || proc.killed) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(proc.pid), "/T", "/F"], { stdio: "ignore" });
    } else {
      proc.kill("SIGTERM");
    }
  } catch {
    // ignore
  }
}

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
          for (const [, p] of this.pending) p.reject(new Error("CDP WebSocket closed"));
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
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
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
            if (set) for (const fn of set) fn(msg.params);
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
    for (let i = 0; i < len; i += 1) masked[i] = payloadBuf[i] ^ mask[i & 3];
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
        "Runtime evaluation exception",
    );
  }
  return res.result?.value;
}

async function waitFor(cdp, body, timeoutMs = 20000, label = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await evalJs(cdp, body);
    if (v) return v;
    await sleep(180);
  }
  throw new Error(`Timeout waiting for ${label}`);
}

async function captureFailureScreenshot(cdp, evidenceDir, caseId, turnId) {
  if (!evidenceDir) return null;
  fs.mkdirSync(evidenceDir, { recursive: true });
  const safeName = `${caseId}_${turnId}_${Date.now()}.png`.replace(/[^A-Za-z0-9._-]/g, "_");
  const fullPath = path.join(evidenceDir, safeName);
  const res = await cdp.send("Page.captureScreenshot", { format: "png" });
  if (res?.data) {
    fs.writeFileSync(fullPath, Buffer.from(res.data, "base64"));
    return fullPath;
  }
  return null;
}

async function navigateReaderToPage(cdp, targetPage) {
  const pageNum = Number(targetPage);
  if (!Number.isInteger(pageNum) || pageNum < 1) {
    throw new Error(`Invalid targetPage: ${targetPage}`);
  }
  await waitFor(
    cdp,
    `const canvas = document.querySelector('#reader-original-pane canvas');
     const tb = document.querySelector('.lx-reader-toolbar')?.innerText || "";
     const m = tb.match(/\\b(\\d+)\\s*\\/\\s*(\\d+)\\b/);
     return Boolean(canvas && canvas.width > 0 && m && Number(m[2]) >= ${pageNum});`,
    20000,
    `PDF canvas loaded with >= ${pageNum} pages`,
  );

  for (let step = 0; step < 30; step += 1) {
    const cur = await evalJs(
      cdp,
      `const tb = document.querySelector('.lx-reader-toolbar')?.innerText || "";
       const m = tb.match(/\\b(\\d+)\\s*\\/\\s*(\\d+)\\b/);
       return m ? { current: Number(m[1]), total: Number(m[2]) } : null;`,
    );
    if (!cur) throw new Error("Reader toolbar page counter not found");
    if (cur.current === pageNum) break;
    if (pageNum > cur.total) {
      throw new Error(`Requested page ${pageNum} exceeds PDF page count ${cur.total}`);
    }
    const sel =
      cur.current < pageNum
        ? '.lx-reader-toolbar button[aria-label="Trang sau"], .lx-reader-toolbar button[aria-label="Next page"]'
        : '.lx-reader-toolbar button[aria-label="Trang trước"], .lx-reader-toolbar button[aria-label="Previous page"]';
    const clicked = await evalJs(
      cdp,
      `const btn = document.querySelector(${JSON.stringify(sel)});
       if (!btn || btn.disabled) return false;
       btn.click();
       return true;`,
    );
    if (!clicked) {
      throw new Error(`Unable to click page navigation button toward page ${pageNum}`);
    }
    await sleep(220);
  }

  await waitFor(
    cdp,
    `const tb = document.querySelector('.lx-reader-toolbar')?.innerText || "";
     const m = tb.match(/\\b(\\d+)\\s*\\/\\s*(\\d+)\\b/);
     const scopePageBtn = document.querySelector('[data-testid="reader-scope-page"]');
     const scopeText = scopePageBtn?.textContent || "";
     return Boolean(m && Number(m[1]) === ${pageNum}) &&
       (!scopePageBtn || scopeText.includes("Trang ${pageNum}") || scopeText.includes("Page ${pageNum}"));`,
    10000,
    `Reader positioned on page ${pageNum}`,
  );
}

async function pickPassageInUi(cdp, scopeSpec = {}, options = {}) {
  const targetPage =
    typeof scopeSpec?.page === "number" && Number.isInteger(scopeSpec.page) && scopeSpec.page > 0
      ? scopeSpec.page
      : null;
  const targetAnchor =
    typeof scopeSpec?.anchor === "string" && scopeSpec.anchor.trim()
      ? scopeSpec.anchor.trim()
      : null;
  const expectedVersionId = options?.assetMeta?.document_version_id || null;

  if (targetPage) {
    await navigateReaderToPage(cdp, targetPage);
  }

  // Wait for TranslationPanel to finish initial fetch
  await waitFor(
    cdp,
    `const panel = document.querySelector('[data-testid="persistent-translation-panel"]');
     return Boolean(panel && !panel.querySelector('.lx-loading'));`,
    15000,
    "translation panel loaded",
  );

  // Switch to Text view when a saved translation is in PDF layout mode, then enable selection scope
  await evalJs(
    cdp,
    `const textBtn = document.querySelector('[data-testid="translation-mode-text"]');
     if (textBtn && textBtn.getAttribute("aria-pressed") !== "true") {
       textBtn.click();
       await new Promise((r) => setTimeout(r, 150));
     }
     const selScopeBtn = document.querySelector('[data-testid="reader-scope-selection"]');
     if (selScopeBtn && selScopeBtn.getAttribute("aria-pressed") !== "true") {
       selScopeBtn.click();
     }`,
  );

  // Wait up to 6s for selectable passage buttons (either translated blocks or untranslated source blocks)
  const deadline = Date.now() + 6000;
  let hasAnyBtn = false;
  while (Date.now() < deadline) {
    hasAnyBtn = await evalJs(
      cdp,
      `return document.querySelectorAll('[data-testid="translation-qa-select-btn"]').length > 0;`,
    );
    if (hasAnyBtn) break;
    await sleep(150);
  }
  if (!hasAnyBtn) {
    return {
      ok: false,
      actual: "translation_qa_select_btn_not_found: no selectable passages available in Reader",
      selectionAttestation: null,
    };
  }

  // Independently fetch authorized source blocks (/pages + /translation) and select ONLY the matching passage.
  // If a target page or target anchor is requested and missing in UI, FAIL rather than clicking pool[0].
  const picked = await evalJs(
    cdp,
    `const targetPage = ${JSON.stringify(targetPage)};
     const targetAnchor = ${JSON.stringify(targetAnchor)};
     let activeVersionId = ${JSON.stringify(expectedVersionId)};

     // Resolve active version ID from authorized /api/documents/{id} if not supplied
     if (!activeVersionId) {
       const docMatch = window.location.pathname.match(/\\/documents\\/([^/?#]+)/);
       if (docMatch) {
         const dr = await fetch("/api/documents/" + encodeURIComponent(decodeURIComponent(docMatch[1])), {
           credentials: "include",
           cache: "no-store",
         });
         if (dr.ok) {
           const dj = await dr.json();
           activeVersionId = dj?.latest_ready_version?.id || dj?.latest_version?.id || dj?.versions?.[0]?.id || null;
         }
       }
     }

     // Fetch authorized source blocks from existing Reader endpoints
     const sourceByBlockId = new Map();
     const sourceBySentenceId = new Map();
     if (activeVersionId) {
       try {
         const pr = await fetch("/api/document-versions/" + encodeURIComponent(activeVersionId) + "/pages", {
           credentials: "include",
           cache: "no-store",
         });
         if (pr.ok) {
           const pj = await pr.json();
           for (const page of pj?.pages || []) {
             const pNum = typeof page?.page_number === "number" ? page.page_number : null;
             for (const blk of page?.blocks || []) {
               if (blk?.id) {
                 sourceByBlockId.set(String(blk.id), {
                   document_version_id: activeVersionId,
                   block_id: String(blk.id),
                   source_sentence_id: null,
                   page_number: pNum,
                   text: typeof blk.text === "string" ? blk.text : "",
                 });
               }
             }
           }
         }
       } catch {
         // keep empty if /pages unavailable
       }
       try {
         const tr = await fetch("/api/document-versions/" + encodeURIComponent(activeVersionId) + "/translation", {
           credentials: "include",
           cache: "no-store",
         });
         if (tr.ok) {
           const tj = await tr.json();
           for (const blk of tj?.blocks || []) {
             const bid = blk?.block_id ? String(blk.block_id) : "";
             const pNum = typeof blk?.page_number === "number" ? blk.page_number : null;
             if (bid && !sourceByBlockId.has(bid) && typeof blk.source_text === "string") {
               sourceByBlockId.set(bid, {
                 document_version_id: activeVersionId,
                 block_id: bid,
                 source_sentence_id: null,
                 page_number: pNum,
                 text: blk.source_text,
               });
             }
             for (const sent of blk?.sentences || []) {
               if (sent?.source_sentence_id) {
                 sourceBySentenceId.set(String(sent.source_sentence_id), {
                   document_version_id: activeVersionId,
                   block_id: String(sent.block_id || bid),
                   source_sentence_id: String(sent.source_sentence_id),
                   page_number: typeof sent.page_number === "number" ? sent.page_number : pNum,
                   text: typeof sent.source_text === "string" ? sent.source_text : "",
                 });
               }
             }
           }
         }
       } catch {
         // translation endpoint may be empty on untranslated documents
       }
     }

     const matchesCompleteText = (haystack, needle) => {
       if (typeof haystack !== "string" || typeof needle !== "string") return false;
       const normH = haystack.replace(/\\s+/g, " ").trim();
       const normN = needle.replace(/\\s+/g, " ").trim();
       if (!normH || !normN) return false;
       const isWord = (ch) => Boolean(ch && /[\\p{L}\\p{N}]/u.test(ch));
       const sw = isWord(normN[0]);
       const ew = isWord(normN[normN.length - 1]);
       let pos = 0;
       while (pos <= normH.length - normN.length) {
         const idx = normH.indexOf(normN, pos);
         if (idx === -1) return false;
         const leftOk = !sw || idx === 0 || !isWord(normH[idx - 1]);
         const rightOk = !ew || idx + normN.length === normH.length || !isWord(normH[idx + normN.length]);
         if (leftOk && rightOk) return true;
         pos = idx + 1;
       }
       return false;
     };

     const allBtns = [...document.querySelectorAll('[data-testid="translation-qa-select-btn"]')];
     let pool = allBtns;
     if (targetPage) {
       const pageContainer = document.querySelector('[data-translation-page="' + targetPage + '"]');
       const inContainer = pageContainer
         ? [...pageContainer.querySelectorAll('[data-testid="translation-qa-select-btn"]')]
         : [];
       const byAttr = allBtns.filter((b) => Number(b.getAttribute("data-page-number") || "0") === targetPage);
       pool = inContainer.length > 0 ? inContainer : byAttr;
       if (pool.length === 0) {
         return {
           ok: false,
           actual: "requested_page_has_no_selectable_passages:page=" + targetPage,
           selectionAttestation: null,
         };
       }
     }
     if (pool.length === 0) {
       return { ok: false, actual: "no_passage_buttons", selectionAttestation: null };
     }

     const readBtnMeta = (btn) => {
       const bid = (btn.getAttribute("data-block-id") || "").trim();
       const sid = (btn.getAttribute("data-source-sentence-id") || "").trim() || null;
       const rawPage = btn.getAttribute("data-page-number") || btn.closest('[data-translation-page]')?.getAttribute("data-translation-page") || "";
       const pageNum = /^\\d+$/.test(rawPage) ? Number(rawPage) : null;
       const inUntranslatedList = Boolean(btn.closest('[data-testid="untranslated-qa-selection-list"]'));
       const blockWrap = btn.closest('[data-translation-block]');
       const domText = inUntranslatedList
         ? (blockWrap?.querySelector("p")?.textContent || "").replace(/\\s+/g, " ").trim()
         : null;
       const srcEntry = (sid && sourceBySentenceId.get(sid)) || (bid && sourceByBlockId.get(bid)) || null;
       return { btn, bid, sid, pageNum, inUntranslatedList, domText, srcEntry };
     };

     const metas = pool.map(readBtnMeta);
     let chosenMeta = null;
     if (targetAnchor) {
       chosenMeta = metas.find((m) => {
         if (m.bid && m.bid === targetAnchor) return true;
         if (m.sid && m.sid === targetAnchor) return true;
         if (m.srcEntry?.text && matchesCompleteText(m.srcEntry.text, targetAnchor)) return true;
         if (m.inUntranslatedList && m.domText && matchesCompleteText(m.domText, targetAnchor)) return true;
         return false;
       }) || null;
       if (!chosenMeta) {
         return {
           ok: false,
           actual: "requested_passage_not_found_in_ui:page=" + (targetPage ?? "any"),
           selectionAttestation: null,
         };
       }
     } else {
       chosenMeta = metas.find((m) => m.btn.getAttribute("aria-pressed") === "true") || metas[0];
     }

     const chosen = chosenMeta.btn;
     if (chosen.getAttribute("aria-pressed") !== "true") {
       chosen.scrollIntoView({ block: "center", behavior: "instant" });
       chosen.click();
       await new Promise((r) => setTimeout(r, 120));
     }
     const pressed = chosen.getAttribute("aria-pressed") === "true";
     const toolbarText = document.querySelector('.lx-reader-toolbar')?.innerText || "";
     const tbPageMatch = toolbarText.match(/\\b(\\d+)\\s*\\/\\s*\\d+\\b/);
     const observedReaderPage = tbPageMatch ? Number(tbPageMatch[1]) : null;

     const selectionAttestation = {
       domLocator: {
         document_version_id: activeVersionId,
         block_id: chosenMeta.bid || null,
         source_sentence_id: chosenMeta.sid || null,
         page_number: chosenMeta.pageNum,
         dom_text: chosenMeta.domText,
         is_source_text: chosenMeta.inUntranslatedList,
         pressed,
       },
       sourceBlock: chosenMeta.srcEntry,
       observedReaderPage,
       declaredAnchor: targetAnchor,
     };
     return {
       ok: pressed,
       blockId: chosenMeta.bid || null,
       page: chosenMeta.pageNum ? String(chosenMeta.pageNum) : null,
       actual: pressed ? "passage_selected" : "passage_click_did_not_stick",
       selectionAttestation,
     };`,
  );

  if (!picked?.ok) {
    return {
      ok: false,
      actual: picked?.actual || "passage_select_failed",
      selectionAttestation: picked?.selectionAttestation || null,
    };
  }

  // Wait until ReaderWorkspace syncs qaSelection into ChatStore (scope button shows count "(N)")
  const synced = await waitFor(
    cdp,
    `const selBtn = document.querySelector('[data-testid="reader-scope-selection"]');
     const txt = selBtn?.textContent || "";
     return /\\(\\d+\\)/.test(txt);`,
    5000,
    "selection scope synced to chat store",
  ).catch(() => false);

  if (!synced) {
    return {
      ok: false,
      actual: "selection_scope_not_synced_to_chat_store",
      selectionAttestation: picked.selectionAttestation || null,
    };
  }
  return {
    ok: true,
    actual: picked.blockId
      ? `passage_selected:${picked.blockId}${picked.page ? `#page=${picked.page}` : ""}`
      : "passage_selected",
    selectionAttestation: picked.selectionAttestation || null,
  };
}

async function selectScopeInUi(cdp, scopeSpec, options = {}) {
  const type = scopeSpec?.type || "none";
  if (type === "document") {
    await evalJs(cdp, `document.querySelector('[data-testid="reader-scope-document"]')?.click();`);
    await waitFor(
      cdp,
      `return document.querySelector('[data-testid="reader-scope-document"]')?.getAttribute("aria-pressed") === "true";`,
      6000,
      "document scope selected",
    );
    return { ok: true, error: null, selectionAttestation: null };
  }
  if (type === "page") {
    const targetPage =
      typeof scopeSpec?.page === "number" && Number.isInteger(scopeSpec.page) && scopeSpec.page > 0
        ? scopeSpec.page
        : 1;
    await navigateReaderToPage(cdp, targetPage);
    await evalJs(cdp, `document.querySelector('[data-testid="reader-scope-page"]')?.click();`);
    await waitFor(
      cdp,
      `return document.querySelector('[data-testid="reader-scope-page"]')?.getAttribute("aria-pressed") === "true";`,
      6000,
      `page ${targetPage} scope selected`,
    );
    return { ok: true, error: null, selectionAttestation: null };
  }
  if (type === "selection") {
    const picked = await pickPassageInUi(cdp, scopeSpec, options);
    if (!picked.ok) {
      return {
        ok: false,
        error: picked.actual,
        selectionAttestation: picked.selectionAttestation || null,
      };
    }
    return {
      ok: true,
      error: null,
      selectionAttestation: picked.selectionAttestation || null,
    };
  }
  const modalOptMap = {
    none: "scope-opt-none",
    owned_library: "scope-opt-owned-library",
    library: "scope-opt-all-library",
  };
  const optTestId = modalOptMap[type];
  if (optTestId) {
    await evalJs(cdp, `document.querySelector('[data-testid="chat-scope-trigger"]')?.click();`);
    await waitFor(
      cdp,
      `return Boolean(document.querySelector('[data-testid="${optTestId}"]'));`,
      6000,
      `scope modal option ${optTestId}`,
    );
    await evalJs(cdp, `document.querySelector('[data-testid="${optTestId}"]')?.click();`);
    await sleep(150);
  }
  return { ok: true, error: null, selectionAttestation: null };
}

async function snapshotHydratedChatDom(cdp, containerSelector = null) {
  return evalJs(
    cdp,
    `const containerSel = ${JSON.stringify(containerSelector)};
     const root = containerSel ? document.querySelector(containerSel) : document;
     const chatPanelOpen = containerSel
       ? Boolean(root)
       : Boolean(document.querySelector('[data-testid="chat-surface-full"], [data-testid="chat-surface-compact"]'));
     const msgs = root
       ? [...root.querySelectorAll('[data-testid="chat-message-assistant"]')]
       : [];
     const assistantMessageIds = msgs
       .map((el) => el.getAttribute("data-message-id") || "")
       .filter(Boolean);
     const blockIdSet = new Set();
     const interactiveBlockIdsByKind = {
       quick_check: [],
       flashcard: [],
       interactive_lesson: [],
       parameter_chart: [],
       process: [],
       pyramid: [],
     };
     const recordInteractive = (kind, el) => {
       const bid =
         el.getAttribute("data-block-id") ||
         el.closest("[data-block-id]")?.getAttribute("data-block-id") ||
         kind;
       if (!interactiveBlockIdsByKind[kind].includes(bid)) {
         interactiveBlockIdsByKind[kind].push(bid);
       }
       if (bid && bid !== kind) blockIdSet.add(bid);
     };
     for (const msg of msgs) {
       for (const el of msg.querySelectorAll("[data-block-id]")) {
         const bid = el.getAttribute("data-block-id") || "";
         if (bid) blockIdSet.add(bid);
       }
       for (const el of msg.querySelectorAll('[data-testid="quick-check"]')) {
         recordInteractive("quick_check", el);
       }
       for (const el of msg.querySelectorAll('[data-testid="flashcard"]')) {
         recordInteractive("flashcard", el);
       }
       for (const el of msg.querySelectorAll('[data-testid="interactive-lesson"]')) {
         recordInteractive("interactive_lesson", el);
       }
       for (const el of msg.querySelectorAll('[data-testid="chat-visual-parameter_chart"]')) {
         recordInteractive("parameter_chart", el);
       }
       for (const el of msg.querySelectorAll('[data-testid="chat-visual-process"]')) {
         recordInteractive("process", el);
       }
       for (const el of msg.querySelectorAll('[data-testid="chat-visual-pyramid"]')) {
         recordInteractive("pyramid", el);
       }
     }
     return {
       pathname: window.location.pathname,
       chatPanelOpen,
       assistantMessageIds,
       blockIds: [...blockIdSet],
       interactiveBlockIdsByKind,
     };`,
  );
}

async function snapshotLatestAssistantDom(cdp) {
  return evalJs(
    cdp,
    `const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
     const msg = msgs[msgs.length - 1];
     if (!msg) return { rendered_text: "", blocks: [] };
     const blocks = [];
     const markdownEls = msg.querySelectorAll('[data-testid="chat-markdown"], [data-block-id]');
     const seenBlockIds = new Set();
     for (const el of markdownEls) {
       const bid = el.getAttribute("data-block-id") || "";
       if (bid && seenBlockIds.has(bid)) continue;
       if (bid) seenBlockIds.add(bid);
       if (el.querySelector('[data-testid="quick-check"]') || el.getAttribute("data-testid") === "quick-check") {
         blocks.push({ kind: "quick_check" });
       } else if (el.querySelector('[data-testid="flashcard"]') || el.getAttribute("data-testid") === "flashcard") {
         blocks.push({ kind: "flashcard" });
       } else if (el.querySelector('[data-testid="interactive-lesson"]') || el.getAttribute("data-testid") === "interactive-lesson") {
         blocks.push({ kind: "interactive_lesson" });
       } else if (el.querySelector('[data-testid="chat-visual-parameter_chart"]')) {
         blocks.push({ kind: "parameter_chart" });
       } else if (el.querySelector('[data-testid="chat-visual-process"]')) {
         blocks.push({ kind: "process" });
       } else if (el.querySelector('[data-testid="chat-visual-pyramid"]')) {
         blocks.push({ kind: "pyramid" });
       } else if ((el.innerText || "").trim().length > 0) {
         blocks.push({ kind: "text" });
       }
     }
     if (msg.querySelector('[data-testid="quick-check"]') && !blocks.some((b) => b.kind === "quick_check")) {
       blocks.push({ kind: "quick_check" });
     }
     if (msg.querySelector('[data-testid="flashcard"]') && !blocks.some((b) => b.kind === "flashcard")) {
       blocks.push({ kind: "flashcard" });
     }
     if (msg.querySelector('[data-testid="interactive-lesson"]') && !blocks.some((b) => b.kind === "interactive_lesson")) {
       blocks.push({ kind: "interactive_lesson" });
     }
     if (msg.querySelector('[data-testid="chat-visual-parameter_chart"]') && !blocks.some((b) => b.kind === "parameter_chart")) {
       blocks.push({ kind: "parameter_chart" });
     }
     if (msg.querySelector('[data-testid="chat-visual-process"]') && !blocks.some((b) => b.kind === "process")) {
       blocks.push({ kind: "process" });
     }
     if (msg.querySelector('[data-testid="chat-visual-pyramid"]') && !blocks.some((b) => b.kind === "pyramid")) {
       blocks.push({ kind: "pyramid" });
     }
     const proseNodes = [...msg.querySelectorAll('[data-testid="chat-markdown"]')];
     const renderedText = proseNodes.length > 0
       ? proseNodes.map((n) => (n.innerText || "").trim()).filter(Boolean).join("\\n\\n")
       : (msg.innerText || "").trim();
     return { rendered_text: renderedText, blocks };`,
  );
}

/**
 * Executes one of the 9 standard oracle actions in real browser UI.
 * Never fabricates a pass for features absent from the current UI.
 */
async function executeBrowserAction(cdp, actionSpec, context) {
  const name = actionSpec.name;
  const expected = actionSpec.expected ?? "ok";
  const turnsBefore =
    typeof context?.getPostedTurnCount === "function"
      ? context.getPostedTurnCount()
      : null;
  const getTurnsDelta = () =>
    turnsBefore !== null && typeof context?.getPostedTurnCount === "function"
      ? Math.max(0, context.getPostedTurnCount() - turnsBefore)
      : 0;
  const finalizeLocal = (result) => {
    const delta = getTurnsDelta();
    if (delta > 0) {
      return {
        ...result,
        passed: false,
        actual: `${result.actual || "ok"}; unexpected_turn_post_during_${name}:delta=${delta}`,
      };
    }
    return result;
  };

  switch (name) {
    case "answer_quiz": {
      const idx = typeof actionSpec.choice_index === "number" ? actionSpec.choice_index : 0;
      const cardIndex =
        typeof actionSpec.card_index === "number" &&
        Number.isInteger(actionSpec.card_index) &&
        actionSpec.card_index >= 0
          ? actionSpec.card_index
          : 0;
      const targetMsgId = context?.latestAssistantMessageId || null;
      const res = await evalJs(
        cdp,
        `const choiceIdx = ${JSON.stringify(idx)};
         const cardIndex = ${JSON.stringify(cardIndex)};
         const targetMsgId = ${JSON.stringify(targetMsgId)};
         const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
         const msgEl =
           (targetMsgId && msgs.find((m) => m.getAttribute("data-message-id") === targetMsgId)) ||
           [...msgs].reverse().find((m) => m.querySelector('[data-testid="quick-check"], [data-testid="interactive-lesson"]')) ||
           msgs[msgs.length - 1] ||
           null;
         const scopeRoot = msgEl || document;
         const cards = [...scopeRoot.querySelectorAll('[data-testid="quick-check"]')];
         if (cards.length > 0) {
           const card = cards[cardIndex] || null;
           if (!card) {
             return { ok: false, actual: "quiz_card_missing:index=" + cardIndex + ",rendered=" + cards.length };
           }
           const blockId = (
             card.getAttribute("data-block-id") ||
             card.closest("[data-block-id]")?.getAttribute("data-block-id") ||
             ""
           ).trim();
           if (blockId && cardIndex > 0) {
             const priorIds = cards.slice(0, cardIndex).map((c) => (
               c.getAttribute("data-block-id") ||
               c.closest("[data-block-id]")?.getAttribute("data-block-id") ||
               ""
             ).trim());
             if (priorIds.includes(blockId)) {
               return { ok: false, actual: "duplicate_quiz_block_id:" + blockId };
             }
           }
           const choice = card.querySelector('[data-testid="quick-check-choice-' + choiceIdx + '"]');
           if (!choice) {
             return { ok: false, actual: (blockId ? blockId + ":" : "") + "quiz_choice_not_found" };
           }
           choice.scrollIntoView({ block: "center", behavior: "instant" });
           choice.click();
           await new Promise((r) => setTimeout(r, 150));
           const fb = card.querySelector('[data-testid="quick-check-feedback"]');
           const resultTag = fb?.dataset?.result || (fb?.textContent || "").trim().slice(0, 80) || "no_feedback";
           return {
             ok: Boolean(fb && (fb.textContent || "").trim().length > 0),
             actual: blockId ? blockId + ":" + resultTag : resultTag,
           };
         }
         if (cardIndex > 0) {
           return { ok: false, actual: "quiz_card_missing:index=" + cardIndex + ",rendered=0" };
         }
         const choice = scopeRoot.querySelector('[data-testid="interactive-lesson-quiz-choice-' + choiceIdx + '"]');
         if (!choice) return { ok: false, actual: "quiz_choice_not_found" };
         choice.scrollIntoView({ block: "center", behavior: "instant" });
         choice.click();
         await new Promise((r) => setTimeout(r, 150));
         const fb = scopeRoot.querySelector('[data-testid="interactive-lesson-quiz-feedback"]');
         return {
           ok: Boolean(fb && (fb.textContent || "").trim().length > 0),
           actual: fb?.dataset?.result || (fb?.textContent || "").trim().slice(0, 80) || "no_feedback",
         };`,
      );
      return finalizeLocal({ name, passed: Boolean(res.ok), expected, actual: res.actual });
    }

    case "reveal_flashcard": {
      const cardIndex =
        typeof actionSpec.card_index === "number" &&
        Number.isInteger(actionSpec.card_index) &&
        actionSpec.card_index >= 0
          ? actionSpec.card_index
          : 0;
      const targetMsgId = context?.latestAssistantMessageId || null;
      const res = await evalJs(
        cdp,
        `const cardIndex = ${JSON.stringify(cardIndex)};
         const targetMsgId = ${JSON.stringify(targetMsgId)};
         const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
         const msgEl =
           (targetMsgId && msgs.find((m) => m.getAttribute("data-message-id") === targetMsgId)) ||
           [...msgs].reverse().find((m) => m.querySelector('[data-testid="flashcard"]')) ||
           msgs[msgs.length - 1] ||
           null;
         const scopeRoot = msgEl || document;
         const cards = [...scopeRoot.querySelectorAll('[data-testid="flashcard"]')];
         const card = cards[cardIndex] || null;
         if (!card) {
           return { ok: false, actual: "flashcard_missing:index=" + cardIndex + ",rendered=" + cards.length };
         }
         const blockId = (
           card.getAttribute("data-block-id") ||
           card.closest("[data-block-id]")?.getAttribute("data-block-id") ||
           ""
         ).trim();
         if (card.getAttribute("data-revealed") !== "true") {
           const btn = card.querySelector('[data-testid="flashcard-reveal-btn"]');
           if (!btn) {
             return { ok: false, actual: (blockId ? blockId + ":" : "") + "flashcard_reveal_btn_not_found" };
           }
           btn.scrollIntoView({ block: "center", behavior: "instant" });
           btn.click();
           await new Promise((r) => setTimeout(r, 120));
         }
         const back = card.querySelector('[data-testid="flashcard-back"]');
         const ok = Boolean(back && (back.textContent || "").trim().length > 0);
         const tag = ok ? "flashcard_revealed" : "flashcard_back_not_rendered";
         return {
           ok,
           actual: blockId ? blockId + ":" + tag : tag,
         };`,
      );
      return finalizeLocal({ name, passed: Boolean(res.ok), expected, actual: res.actual });
    }

    case "inspect_diagram": {
      const sliderVal =
        typeof actionSpec.slider_value === "number" ? String(actionSpec.slider_value) : "4";
      const res = await evalJs(
        cdp,
        `const chart = document.querySelector('[data-testid="chat-visual-parameter_chart"]');
         if (chart) {
           const slider = chart.querySelector('[data-testid="chat-chart-slider"]');
           const before = chart.querySelector('[data-testid="chat-chart-computed-value"]')?.textContent || "";
           if (!slider) return { ok: false, actual: "chart_slider_missing" };
           const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
           setter.call(slider, ${JSON.stringify(sliderVal)});
           slider.dispatchEvent(new Event("input", { bubbles: true }));
           slider.dispatchEvent(new Event("change", { bubbles: true }));
           await new Promise((r) => setTimeout(r, 120));
           const after = chart.querySelector('[data-testid="chat-chart-computed-value"]')?.textContent || "";
           return { ok: after.length > 0 && after !== before, actual: before + " -> " + after };
         }
         const procBtn = document.querySelector('[data-testid="chat-visual-process"] [data-testid="chat-visual-element-btn"], [data-testid="chat-process-branch-btn"]');
         if (procBtn) {
           procBtn.click();
           return { ok: true, actual: "process_step_clicked" };
         }
         const pyrBtn = document.querySelector('[data-testid="chat-visual-pyramid"] [data-testid="chat-visual-element-btn"]');
         if (pyrBtn) {
           pyrBtn.click();
           return { ok: true, actual: "pyramid_tier_clicked" };
         }
         return { ok: false, actual: "no_diagram_block_found" };`,
      );
      return finalizeLocal({ name, passed: Boolean(res.ok), expected, actual: res.actual });
    }

    case "open_citation": {
      const summarySections = Array.isArray(context?.summarySections)
        ? context.summarySections
        : null;
      const multiCitationMode = Boolean(summarySections && summarySections.length >= 2);

      // Multi-citation mode ONLY when frozen oracle requires `summary_sections` coverage
      if (multiCitationMode) {
        const listed = await evalJs(
          cdp,
          `const sel = '[data-testid="chat-inline-citation-btn"], [data-testid="chat-block-citation-btn"], [data-testid="chat-citation-pill"]';
           const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
           const msgEl = msgs[msgs.length - 1];
           if (!msgEl) return { ok: false, reason: "no_assistant_message", citationIds: [] };
           const messageId = msgEl.getAttribute("data-message-id") || "";
           if (!messageId) return { ok: false, reason: "missing_message_id", citationIds: [] };
           const seen = new Set();
           const citationIds = [];
           for (const el of msgEl.querySelectorAll(sel)) {
             const r = el.getBoundingClientRect();
             if (r.width <= 0 || r.height <= 0) continue;
             const cid = el.getAttribute("data-citation-id") || "";
             if (!cid || seen.has(cid)) continue;
             seen.add(cid);
             citationIds.push(cid);
             if (citationIds.length >= 16) break;
           }
           return { ok: citationIds.length > 0, reason: citationIds.length > 0 ? null : "no_visible_citation_button", messageId, citationIds };`,
        );

        if (!listed?.ok) {
          const reason = listed?.reason || "no_visible_citation_button";
          if (context?.citations) {
            context.citations.push({ asset: null, page: null, anchor: null, opened: false });
          }
          return { name, passed: false, expected, actual: reason };
        }

        const perCitationResults = [];
        for (const citationId of listed.citationIds) {
          const clickResult = await evalJs(
            cdp,
            `const messageId = ${JSON.stringify(listed.messageId)};
             const citationId = ${JSON.stringify(citationId)};
             const sel = '[data-testid="chat-inline-citation-btn"], [data-testid="chat-block-citation-btn"], [data-testid="chat-citation-pill"]';
             // 1. Resolve authoritative expected target first so we do not break on stale highlights from prior clicks
             const resp = await fetch(
               "/api/chat/messages/" + encodeURIComponent(messageId) + "/citations/" + encodeURIComponent(citationId),
               { credentials: "include", cache: "no-store" },
             );
             const resolvedCitation = resp.ok ? await resp.json() : null;
             if (!resp.ok || !resolvedCitation) {
               return { ok: false, httpStatus: resp.status, resolvedCitation: null, observed: {} };
             }

             // 2. Locate visible rendered button for this unique citationId and wait until clickable
             const findBtn = () => {
               const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
               const msgEl = msgs.find((m) => m.getAttribute("data-message-id") === messageId) || msgs[msgs.length - 1];
               if (!msgEl) return null;
               return [...msgEl.querySelectorAll(sel)].find((el) => {
                 const r = el.getBoundingClientRect();
                 return r.width > 0 && r.height > 0 && el.getAttribute("data-citation-id") === citationId;
               }) || null;
             };
             const enableDeadline = Date.now() + 4000;
             while (Date.now() < enableDeadline) {
               const b = findBtn();
               if (b && !b.disabled) break;
               await new Promise((r) => setTimeout(r, 120));
             }
             const btn = findBtn();
             if (!btn || btn.disabled) {
               return { ok: false, reason: "citation_button_unavailable:" + citationId, resolvedCitation, observed: {} };
             }
             btn.scrollIntoView({ block: "center", behavior: "instant" });
             btn.click();

             // 3. Wait until in-flight resolution finishes AND Reader DOM reflects target page/locator (or timeout)
             const expectedPage = typeof resolvedCitation.page_number === "number" ? resolvedCitation.page_number : null;
             const expectedBlocks = Array.isArray(resolvedCitation.spans)
               ? resolvedCitation.spans.map((s) => s?.block_id).filter(Boolean)
               : [];
             const expectsHighlight = Array.isArray(resolvedCitation.spans) && resolvedCitation.spans.some(
               (s) => s && (s.precision === "page" || (Array.isArray(s.rects) && s.rects.length > 0)),
             );
             const jumpDeadline = Date.now() + 8000;
             let observed = {};
             while (Date.now() < jumpDeadline) {
               await new Promise((r) => setTimeout(r, 160));
               const currentBtn = findBtn();
               const stillResolving = Boolean(currentBtn && currentBtn.disabled);
               const hlEls = [...document.querySelectorAll('[data-testid="pdf-highlight-rect"][data-highlight-source="citation"]')];
               const hlPages = hlEls
                 .map((el) => el.closest('[data-pdf-page]')?.getAttribute("data-pdf-page"))
                 .filter((raw) => raw && /^\\d+$/.test(raw))
                 .map((raw) => Number(raw));
               const highlightPage =
                 expectedPage !== null && hlPages.includes(expectedPage)
                   ? expectedPage
                   : hlPages[0] ?? null;
               const highlightBlockIds = [...new Set(hlEls.map((el) => el.getAttribute("data-block-id") || "").filter(Boolean))];
               const highlightBlockId =
                 highlightBlockIds.find((id) => expectedBlocks.includes(id)) ||
                 highlightBlockIds[0] ||
                 null;
               const highlightSentenceId = hlEls[0]?.getAttribute("data-source-sentence-id") || null;
               const docMatch = window.location.pathname.match(/\\/documents\\/([^/?#]+)/);
               const documentId = docMatch ? decodeURIComponent(docMatch[1]) : null;
               const toolbarText = document.querySelector('.lx-reader-toolbar')?.innerText || "";
               const verMatch = toolbarText.match(/\\bv(\\d+)\\b/);
               const versionNumber = verMatch ? Number(verMatch[1]) : null;
               const tbPageMatch = toolbarText.match(/\\b(\\d+)\\s*\\/\\s*\\d+\\b/);
               const toolbarPage = tbPageMatch ? Number(tbPageMatch[1]) : null;
               observed = {
                 highlightPage,
                 toolbarPage,
                 documentId,
                 versionNumber,
                 highlightBlockId,
                 highlightBlockIds,
                 highlightSentenceId,
                 requireHighlight: expectsHighlight,
               };
               const curPage = expectsHighlight ? highlightPage : (highlightPage ?? toolbarPage);
               const pageMatched = expectedPage !== null && curPage === expectedPage;
               const locatorMatched =
                 !expectsHighlight ||
                 expectedBlocks.length === 0 ||
                 (Boolean(highlightBlockId) && expectedBlocks.includes(highlightBlockId));
               if (!stillResolving && pageMatched && locatorMatched) {
                 break;
               }
             }
             return { ok: true, resolvedCitation, observed };`,
          );

          if (!clickResult?.ok) {
            perCitationResults.push({
              citationId,
              citation: {
                asset:
                  (clickResult?.resolvedCitation?.document_version_id &&
                    context?.versionToAssetMap?.get(
                      clickResult.resolvedCitation.document_version_id,
                    )) ||
                  null,
                page: clickResult?.resolvedCitation?.page_number ?? null,
                anchor: null,
                opened: false,
              },
              passed: false,
              actual:
                clickResult?.reason ||
                `citation_resolve_http_${clickResult?.httpStatus ?? "error"}`,
            });
            continue;
          }

          const verified = buildVerifiedCitationObservation({
            resolvedCitation: clickResult.resolvedCitation,
            observed: clickResult.observed,
            versionToAssetMap: context?.versionToAssetMap || null,
          });
          perCitationResults.push({
            citationId,
            ...verified,
          });
        }

        const aggregated = summarizeMultiCitationVerification(perCitationResults, {
          summarySections,
        });
        if (context?.citations) {
          context.citations.push(...aggregated.citations);
        }
        return finalizeLocal({
          name,
          passed: aggregated.passed,
          expected,
          actual: aggregated.actual,
        });
      }

      // Default one-click mode (preserved verbatim for all non-summary_sections cases)
      const domClick = await evalJs(
        cdp,
        `const sel = '[data-testid="chat-inline-citation-btn"], [data-testid="chat-block-citation-btn"], [data-testid="chat-citation-pill"]';
         const msgs = [...document.querySelectorAll('[data-testid="chat-message-assistant"]')];
         const msgEl = msgs[msgs.length - 1];
         if (!msgEl) return { ok: false, reason: "no_assistant_message" };
         const messageId = msgEl.getAttribute("data-message-id") || "";
         const btn = [...msgEl.querySelectorAll(sel)].find((el) => {
           const r = el.getBoundingClientRect();
           return r.width > 0 && r.height > 0 && !el.disabled;
         });
         if (!btn) return { ok: false, reason: "no_visible_citation_button" };
         const citationId = btn.getAttribute("data-citation-id") || "";
         if (!messageId || !citationId) {
           return { ok: false, reason: "missing_citation_dom_ids", messageId, citationId };
         }
         btn.scrollIntoView({ block: "center", behavior: "instant" });
         btn.click();
         // Wait briefly for citation resolution & Reader PDF jump/highlight
         const deadline = Date.now() + 8000;
         while (Date.now() < deadline) {
           const hl = document.querySelector('[data-testid="pdf-highlight-rect"][data-highlight-source="citation"]');
           const retBtn = document.querySelector('[data-testid="pdf-return-prev-location"]');
           if (hl || retBtn) break;
           await new Promise((r) => setTimeout(r, 150));
         }
         await new Promise((r) => setTimeout(r, 200));
         const hlEl = document.querySelector('[data-testid="pdf-highlight-rect"][data-highlight-source="citation"]');
         const hlPageRaw = hlEl?.closest('[data-pdf-page]')?.getAttribute("data-pdf-page");
         const highlightPage = hlPageRaw && /^\\d+$/.test(hlPageRaw) ? Number(hlPageRaw) : null;
         const docMatch = window.location.pathname.match(/\\/documents\\/([^/?#]+)/);
         const documentId = docMatch ? decodeURIComponent(docMatch[1]) : null;
         const toolbarText = document.querySelector('.lx-reader-toolbar')?.innerText || "";
         const verMatch = toolbarText.match(/\\bv(\\d+)\\b/);
         const versionNumber = verMatch ? Number(verMatch[1]) : null;
         const tbPageMatch = toolbarText.match(/\\b(\\d+)\\s*\\/\\s*\\d+\\b/);
         const toolbarPage = tbPageMatch ? Number(tbPageMatch[1]) : null;
         // Authoritatively resolve citation excerpt, page & version from server API
         const resp = await fetch(
           "/api/chat/messages/" + encodeURIComponent(messageId) + "/citations/" + encodeURIComponent(citationId),
           { credentials: "include", cache: "no-store" },
         );
         const resolvedCitation = resp.ok ? await resp.json() : null;
         return {
           ok: resp.ok,
           httpStatus: resp.status,
           messageId,
           citationId,
           resolvedCitation,
           observed: {
             highlightPage,
             toolbarPage,
             documentId,
             versionNumber,
             highlightBlockId: hlEl?.getAttribute("data-block-id") || null,
             highlightSentenceId: hlEl?.getAttribute("data-source-sentence-id") || null,
           },
         };`,
      );

      if (!domClick?.ok) {
        const reason = domClick?.reason || `citation_resolve_http_${domClick?.httpStatus ?? "error"}`;
        if (context?.citations) {
          context.citations.push({
            asset: null,
            page: null,
            anchor: null,
            opened: false,
          });
        }
        return { name, passed: false, expected, actual: reason };
      }

      const verified = buildVerifiedCitationObservation({
        resolvedCitation: domClick.resolvedCitation,
        observed: domClick.observed,
        versionToAssetMap: context?.versionToAssetMap || null,
      });
      if (context?.citations) {
        context.citations.push(verified.citation);
      }
      return finalizeLocal({
        name,
        passed: verified.passed,
        expected,
        actual: verified.actual,
      });
    }

    case "expand_chat": {
      const expectedConvId = context?.activeConversationId || null;
      const expectedMsgIds = Array.isArray(context?.persistedAssistantMessageIds)
        ? context.persistedAssistantMessageIds
        : [];
      const res = await evalJs(
        cdp,
        `const btn = document.querySelector('[data-testid="reader-chat-expand-btn"]');
         if (!btn) return { ok: false, actual: "expand_btn_not_found" };
         btn.click();
         return { ok: true, actual: "clicked" };`,
      );
      if (!res.ok) return finalizeLocal({ name, passed: false, expected, actual: res.actual });
      await waitFor(
        cdp,
        `const p = window.location.pathname;
         const expectedConv = ${JSON.stringify(expectedConvId)};
         const expectedMsgs = ${JSON.stringify(expectedMsgIds)};
         if (!p.startsWith("/app/chat") || !document.querySelector('[data-testid="chat-surface-full"]')) return false;
         if (expectedConv) {
           const m = p.match(/^\\/app\\/chat\\/([^/?#]+)/);
           if (!m || decodeURIComponent(m[1]) !== expectedConv) return false;
         }
         if (expectedMsgs.length > 0) {
           const rendered = new Set([...document.querySelectorAll('[data-testid="chat-message-assistant"]')].map((e) => e.getAttribute("data-message-id") || ""));
           if (!expectedMsgs.every((id) => rendered.has(id))) return false;
         }
         return true;`,
        15000,
        "expanded full chat hydrated",
      ).catch(() => false);
      const snap = await snapshotHydratedChatDom(cdp);
      const chatMatch = snap.pathname.match(/^\/app\/chat\/([^/?#]+)/);
      const actualConvId = chatMatch ? decodeURIComponent(chatMatch[1]) : null;
      const convOk = !expectedConvId || actualConvId === expectedConvId;
      const renderedSet = new Set(snap.assistantMessageIds);
      const missingMsgs = expectedMsgIds.filter((id) => !renderedSet.has(id));
      const passed = snap.pathname.startsWith("/app/chat") && convOk && missingMsgs.length === 0;
      const actual = passed
        ? `${snap.pathname} assistant_messages=${snap.assistantMessageIds.length}`
        : [
            !snap.pathname.startsWith("/app/chat") ? `not_full_chat:${snap.pathname}` : null,
            !convOk ? `expand_conversation_mismatch:expected=${expectedConvId},actual=${actualConvId ?? snap.pathname}` : null,
            missingMsgs.length > 0 ? `expand_missing_assistant_messages:${missingMsgs.join(",")}` : null,
          ].filter(Boolean).join("; ");
      return finalizeLocal({ name, passed, expected, actual });
    }

    case "return_to_reader": {
      const expectedDocumentId = context?.assetMeta?.document_id || null;
      const expectedNotebookId = context?.assetMeta?.notebook_id || null;
      const expectedConvId = context?.activeConversationId || null;
      const expectedMsgIds = Array.isArray(context?.persistedAssistantMessageIds)
        ? context.persistedAssistantMessageIds
        : [];
      const expectedBlockIds = Array.isArray(context?.persistedBlockIds)
        ? context.persistedBlockIds
        : [];
      const expectedInteractiveKinds = Array.isArray(context?.persistedInteractiveKinds)
        ? context.persistedInteractiveKinds
        : [];

      const btnReady = await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="chat-return-to-reader-btn"]'));`,
        4000,
        "return to reader button",
      ).catch(() => false);
      if (!btnReady) {
        return finalizeLocal({ name, passed: false, expected, actual: "return_to_reader_btn_not_found" });
      }
      const res = await evalJs(
        cdp,
        `const btn = document.querySelector('[data-testid="chat-return-to-reader-btn"]');
         if (!btn) return { ok: false, actual: "return_to_reader_btn_not_found" };
         btn.click();
         return { ok: true, actual: "clicked" };`,
      );
      if (!res.ok) return finalizeLocal({ name, passed: false, expected, actual: res.actual });
      await waitFor(
        cdp,
        `return window.location.pathname.includes("/documents/") && Boolean(document.querySelector('[data-testid="reader-ai-toggle"], [data-testid="chat-surface-compact"]'));`,
        15000,
        "returned to reader document route",
      ).catch(() => false);

      // Reopen compact Reader chat panel if closed on return, then wait for exact persisted messages & blocks
      await evalJs(
        cdp,
        `if (!document.querySelector('[data-testid="chat-surface-compact"]')) {
           document.querySelector('[data-testid="reader-ai-toggle"]')?.click();
         }`,
      );
      await waitFor(
        cdp,
        `const surface = document.querySelector('[data-testid="chat-surface-compact"]');
         if (!surface) return false;
         const expectedMsgs = ${JSON.stringify(expectedMsgIds)};
         const expectedBlocks = ${JSON.stringify(expectedBlockIds)};
         if (expectedMsgs.length > 0) {
           const rendered = new Set([...surface.querySelectorAll('[data-testid="chat-message-assistant"]')].map((e) => e.getAttribute("data-message-id") || ""));
           if (!expectedMsgs.every((id) => rendered.has(id))) return false;
         }
         if (expectedBlocks.length > 0) {
           const renderedBlocks = new Set([...surface.querySelectorAll('[data-block-id]')].map((e) => e.getAttribute("data-block-id") || ""));
           if (!expectedBlocks.every((bid) => renderedBlocks.has(bid))) return false;
         }
         return true;`,
        12000,
        "reader compact chat hydrated after return",
      ).catch(() => false);
      await sleep(200);

      const observed = await snapshotHydratedChatDom(cdp, '[data-testid="chat-surface-compact"]');
      const verified = verifyReturnToReaderHydration({
        expectedDocumentId,
        expectedNotebookId,
        expectedConversationId: expectedConvId,
        expectedAssistantMessageIds: expectedMsgIds,
        expectedBlockIds,
        expectedInteractiveKinds,
        observed,
        turnsPostedDelta: getTurnsDelta(),
      });
      return { name, passed: verified.passed, expected, actual: verified.actual };
    }

    case "reload": {
      const preReload = await snapshotHydratedChatDom(cdp);
      const expectedConvId = context?.activeConversationId || null;
      const expectedPathname =
        preReload.pathname || (expectedConvId ? `/app/chat/${encodeURIComponent(expectedConvId)}` : null);

      const expectedMsgIds = Array.from(
        new Set([
          ...(Array.isArray(context?.persistedAssistantMessageIds)
            ? context.persistedAssistantMessageIds
            : []),
          ...(preReload.assistantMessageIds || []),
        ]),
      );
      const expectedBlockIds = Array.from(
        new Set([
          ...(Array.isArray(context?.persistedBlockIds) ? context.persistedBlockIds : []),
          ...Object.values(preReload.interactiveBlockIdsByKind || {}).flat().filter(Boolean),
        ]),
      );
      const expectedInteractiveKinds = Array.from(
        new Set([
          ...(Array.isArray(context?.persistedInteractiveKinds)
            ? context.persistedInteractiveKinds
            : []),
          ...Object.entries(preReload.interactiveBlockIdsByKind || {})
            .filter(([, ids]) => Array.isArray(ids) && ids.length > 0)
            .map(([k]) => k),
        ]),
      );

      await cdp.send("Page.reload", { ignoreCache: true });

      // Wait for FULL hydration (same path + persisted assistant message IDs + persisted interactive blocks),
      // NEVER exiting early on composer readiness alone!
      await waitFor(
        cdp,
        `if (document.readyState !== "complete") return false;
         if (!document.querySelector('[data-testid="chat-composer-input"], [data-testid="reader-ai-toggle"]')) return false;
         const expectedPath = ${JSON.stringify(expectedPathname)};
         const expectedMsgs = ${JSON.stringify(expectedMsgIds)};
         const expectedBlocks = ${JSON.stringify(expectedBlockIds)};
         if (expectedPath && expectedPath.startsWith("/app/chat/") && window.location.pathname !== expectedPath) {
           return false;
         }
         if (expectedMsgs.length > 0) {
           const rendered = new Set([...document.querySelectorAll('[data-testid="chat-message-assistant"]')].map((e) => e.getAttribute("data-message-id") || ""));
           if (!expectedMsgs.every((id) => rendered.has(id))) return false;
         } else if (window.location.pathname.startsWith("/app/chat/")) {
           if (document.querySelectorAll('[data-testid="chat-message-assistant"]').length === 0) return false;
         }
         if (expectedBlocks.length > 0) {
           const renderedBlocks = new Set([...document.querySelectorAll('[data-testid="chat-message-assistant"] [data-block-id]')].map((e) => e.getAttribute("data-block-id") || ""));
           if (!expectedBlocks.every((bid) => renderedBlocks.has(bid))) return false;
         }
         return true;`,
        20000,
        "reloaded conversation messages and interactive blocks hydrated",
      ).catch(() => false);
      await sleep(250);

      const observed = await snapshotHydratedChatDom(cdp);
      const verified = verifyReloadHydration({
        expectedPathname,
        expectedConversationId: expectedConvId,
        expectedAssistantMessageIds: expectedMsgIds,
        expectedBlockIds,
        expectedInteractiveKinds,
        observed,
        turnsPostedDelta: getTurnsDelta(),
      });
      return { name, passed: verified.passed, expected, actual: verified.actual };
    }

    case "select_passage": {
      // Do NOT toggle OFF an already-selected passage when selectScopeInUi selected it before the turn!
      const already = await evalJs(
        cdp,
        `const selBtn = document.querySelector('[data-testid="reader-scope-selection"]');
         const activePick = document.querySelector('[data-testid="translation-qa-select-btn"][aria-pressed="true"]');
         const hasCount = /\\(\\d+\\)/.test(selBtn?.textContent || "");
         if (activePick && hasCount) {
           return {
             ok: true,
             blockId: activePick.getAttribute("data-block-id") || null,
             actual: activePick.getAttribute("data-block-id")
               ? "passage_selected:" + activePick.getAttribute("data-block-id")
               : "passage_selected",
           };
         }
         return null;`,
      );
      if (already?.ok) {
        const attestedBlock = context?.selectionAttestation?.domLocator?.block_id || null;
        if (attestedBlock && already.blockId && attestedBlock !== already.blockId) {
          return finalizeLocal({
            name,
            passed: false,
            expected,
            actual: `selection_dom_block_mismatch:attested=${attestedBlock},active=${already.blockId}`,
          });
        }
        return finalizeLocal({ name, passed: true, expected, actual: already.actual });
      }
      const picked = await pickPassageInUi(cdp, context?.turnScope || {}, {
        assetMeta: context?.assetMeta || null,
      });
      return finalizeLocal({ name, passed: Boolean(picked.ok), expected, actual: picked.actual });
    }

    case "switch_version": {
      const res = await evalJs(
        cdp,
        `const sel = document.querySelector('[data-testid="reader-version-select"]');
         if (!sel) return { ok: false, actual: "unsupported_in_current_ui: no manual version switcher control in ReaderToolbar" };
         return { ok: true, actual: sel.value || "switched" };`,
      );
      return { name, passed: Boolean(res.ok), expected, actual: res.actual };
    }

    default:
      throw new Error(
        `Unsupported action "${name}". Standard actions: ${STANDARD_ACTION_NAMES.join(", ")}`,
      );
  }
}

/* ============================================================================
 * Opt-In Append-Only Quiz Reload Supplemental Evidence Helpers
 * ============================================================================ */

export function appendQuizReloadEvidence(opts, record) {
  const outPath = typeof opts?.quizReloadEvidenceOut === "string" ? opts.quizReloadEvidenceOut.trim() : "";
  const outDir = typeof opts?.quizReloadEvidenceDir === "string" ? opts.quizReloadEvidenceDir.trim() : "";
  const written = [];
  const safeCase = String(record.case_id || "case").replace(/[^A-Za-z0-9._-]/g, "_");
  const tsSlug = new Date().toISOString().replace(/[:.]/g, "-");

  if (outPath) {
    const resolved = path.resolve(outPath);
    if (resolved.toLowerCase().endsWith(".jsonl")) {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.appendFileSync(resolved, `${JSON.stringify(record)}\n`, "utf8");
      written.push(resolved);
    } else if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) {
      const target = path.join(resolved, `${safeCase}.${tsSlug}.quiz-reload.v1.json`);
      fs.writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      written.push(target);
    } else if (!fs.existsSync(resolved)) {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      fs.writeFileSync(resolved, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      written.push(resolved);
    } else {
      // Strictly append-only: never overwrite an existing JSON file; write a unique sibling instead
      const ext = path.extname(resolved) || ".json";
      const base = resolved.slice(0, resolved.length - ext.length);
      const sibling = `${base}.${tsSlug}${ext}`;
      fs.writeFileSync(sibling, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      written.push(sibling);
    }
  }

  if (outDir) {
    const resolvedDir = path.resolve(outDir);
    fs.mkdirSync(resolvedDir, { recursive: true });
    let target = path.join(resolvedDir, `${safeCase}.${tsSlug}.quiz-reload.v1.json`);
    let seq = 1;
    while (fs.existsSync(target)) {
      target = path.join(resolvedDir, `${safeCase}.${tsSlug}.${seq}.quiz-reload.v1.json`);
      seq += 1;
    }
    fs.writeFileSync(target, `${JSON.stringify(record, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
    written.push(target);
  }

  return written;
}

async function snapshotQuizBlocksOnAssistantMessage(cdp, assistantMessageId, containerSelector = null) {
  return evalJs(
    cdp,
    `const msgId = ${JSON.stringify(assistantMessageId)};
     const containerSel = ${JSON.stringify(containerSelector)};
     const root = containerSel ? document.querySelector(containerSel) : document;
     const chatPanelOpen = containerSel
       ? Boolean(root)
       : Boolean(document.querySelector('[data-testid="chat-surface-full"], [data-testid="chat-surface-compact"]'));
     const allMsgs = root ? [...root.querySelectorAll('[data-testid="chat-message-assistant"]')] : [];
     const assistantMessageIds = allMsgs.map((el) => el.getAttribute("data-message-id") || "").filter(Boolean);
     const targetMsg = msgId
       ? allMsgs.find((el) => el.getAttribute("data-message-id") === msgId) || null
       : allMsgs[allMsgs.length - 1] || null;
     const quizCards = targetMsg ? [...targetMsg.querySelectorAll('[data-testid="quick-check"]')] : [];
     const rawQuizIds = quizCards
       .map((el) => (el.getAttribute("data-block-id") || el.closest("[data-block-id]")?.getAttribute("data-block-id") || "").trim())
       .filter(Boolean);
     const distinctQuizBlockIds = [...new Set(rawQuizIds)];
     const blockIds = targetMsg
       ? [...new Set([...targetMsg.querySelectorAll("[data-block-id]")].map((el) => (el.getAttribute("data-block-id") || "").trim()).filter(Boolean))]
       : [];
     const initialFeedbackCount = targetMsg
       ? targetMsg.querySelectorAll('[data-testid="quick-check-feedback"]').length
       : 0;
     const progBar = targetMsg
       ? targetMsg.querySelector('[data-testid="practice-progress-bar"][data-practice-kind="quick_check"]')
       : null;
     const progAttemptedRaw = progBar?.getAttribute("data-attempted");
     const initialProgressAttempted =
       progAttemptedRaw !== null && progAttemptedRaw !== undefined && /^\\d+$/.test(progAttemptedRaw)
         ? Number(progAttemptedRaw)
         : null;
     return {
       pathname: window.location.pathname,
       chatPanelOpen,
       assistantMessageIds,
       assistantMessageIdPresent: Boolean(targetMsg),
       distinctQuizBlockIds,
       blockIds,
       interactiveBlockIdsByKind: { quick_check: distinctQuizBlockIds },
       initialFeedbackCount,
       initialProgressAttempted,
     };`,
  );
}

async function fetchPersistedQuizBlocksForMessage(cdp, conversationId, assistantMessageId) {
  if (!conversationId) {
    return { ok: false, assistantMessageIdPresent: false, distinctQuizBlockIds: [] };
  }
  return evalJs(
    cdp,
    `const convId = ${JSON.stringify(conversationId)};
     const msgId = ${JSON.stringify(assistantMessageId)};
     const r = await fetch("/api/chat/conversations/" + encodeURIComponent(convId) + "/messages?limit=50", {
       credentials: "include",
       cache: "no-store",
     });
     if (!r.ok) return { ok: false, assistantMessageIdPresent: false, distinctQuizBlockIds: [] };
     const data = await r.json();
     const items = Array.isArray(data?.items) ? data.items : [];
     const msg = msgId
       ? items.find((m) => m && m.role === "assistant" && m.id === msgId) || null
       : [...items].reverse().find((m) => m && m.role === "assistant") || null;
     if (!msg) return { ok: true, assistantMessageIdPresent: false, distinctQuizBlockIds: [] };
     const ids = [...new Set(
       (Array.isArray(msg.blocks) ? msg.blocks : [])
         .filter((b) => b && b.kind === "quick_check" && typeof b.block_id === "string" && b.block_id.trim())
         .map((b) => b.block_id.trim())
     )];
     return { ok: true, assistantMessageIdPresent: true, distinctQuizBlockIds: ids };`,
  );
}

/**
 * Narrow opt-in supplemental reload/persistence check for multi-quiz responses (e.g. R1-P01).
 * Runs ONLY after normal case turns & canonical observation are finalized; zero extra turns,
 * zero mutations to canonical `reader-observation.v1` or locked oracle/manifest.
 */
async function runOptInQuizReloadEvidenceCheck(
  cdp,
  {
    caseSpec,
    plan,
    opts,
    assetMeta,
    conversationId,
    assistantMessageId,
    getTurnsCount,
    getApiPostCount,
  },
) {
  const turnsBefore = getTurnsCount();
  const apiPostsBefore = getApiPostCount();
  const fingerprint = resolveCaseFingerprint(caseSpec, plan, opts.fingerprint || null);
  const expectedMin =
    typeof opts.quizReloadMinBlocks === "number" && opts.quizReloadMinBlocks >= 1
      ? opts.quizReloadMinBlocks
      : 5;

  // 1. Persisted `/messages` before reload + expand to full chat if currently in Reader
  const persistedBefore = await fetchPersistedQuizBlocksForMessage(
    cdp,
    conversationId,
    assistantMessageId,
  );
  const onFullChat = await evalJs(cdp, `return window.location.pathname.startsWith("/app/chat");`);
  if (!onFullChat) {
    const clickedExpand = await evalJs(
      cdp,
      `const btn = document.querySelector('[data-testid="reader-chat-expand-btn"]');
       if (!btn) return false;
       btn.click();
       return true;`,
    );
    if (clickedExpand) {
      await waitFor(
        cdp,
        `const p = window.location.pathname;
         const msgId = ${JSON.stringify(assistantMessageId)};
         if (!p.startsWith("/app/chat") || !document.querySelector('[data-testid="chat-surface-full"]')) return false;
         if (!msgId) return true;
         return Boolean(document.querySelector('[data-testid="chat-message-assistant"][data-message-id="' + msgId + '"]'));`,
        15000,
        "expanded full chat for opt-in quiz reload check",
      ).catch(() => false);
      await sleep(150);
    }
  }

  const beforeReload = await snapshotQuizBlocksOnAssistantMessage(cdp, assistantMessageId);
  const expectedPathname =
    (beforeReload?.pathname?.startsWith("/app/chat/") ? beforeReload.pathname : null) ||
    (conversationId ? `/app/chat/${encodeURIComponent(conversationId)}` : null);
  const expectedBlockIds =
    persistedBefore.distinctQuizBlockIds.length > 0
      ? persistedBefore.distinctQuizBlockIds
      : beforeReload.distinctQuizBlockIds;

  // 2. Full browser reload + wait for exact path, assistant message ID, and all quiz block IDs
  await cdp.send("Page.reload", { ignoreCache: true });
  await waitFor(
    cdp,
    `if (document.readyState !== "complete") return false;
     if (!document.querySelector('[data-testid="chat-composer-input"], [data-testid="reader-ai-toggle"]')) return false;
     const expectedPath = ${JSON.stringify(expectedPathname)};
     const msgId = ${JSON.stringify(assistantMessageId)};
     const expectedBlocks = ${JSON.stringify(expectedBlockIds)};
     if (expectedPath && expectedPath.startsWith("/app/chat/") && window.location.pathname !== expectedPath) {
       return false;
     }
     const msgEl = msgId
       ? document.querySelector('[data-testid="chat-message-assistant"][data-message-id="' + msgId + '"]')
       : document.querySelector('[data-testid="chat-message-assistant"]');
     if (!msgEl) return false;
     if (expectedBlocks.length > 0) {
       const rendered = new Set([...msgEl.querySelectorAll('[data-testid="quick-check"]')].map((e) => (e.getAttribute("data-block-id") || "").trim()));
       if (!expectedBlocks.every((bid) => rendered.has(bid))) return false;
     }
     return true;`,
    20000,
    "opt-in quiz reload hydration",
  ).catch(() => false);
  await sleep(250);

  const afterReload = await snapshotQuizBlocksOnAssistantMessage(cdp, assistantMessageId);
  const persistedAfter = await fetchPersistedQuizBlocksForMessage(
    cdp,
    conversationId,
    assistantMessageId,
  );
  const uiSelectionPersistence = {
    initialFeedbackCountAfterReload: afterReload.initialFeedbackCount,
    initialProgressAttemptedAfterReload: afterReload.initialProgressAttempted,
    localSelectionsResetOnReload:
      afterReload.initialFeedbackCount === 0 &&
      (afterReload.initialProgressAttempted === null ||
        afterReload.initialProgressAttempted === 0),
  };

  // 3. Attest wrong + correct feedback ONCE locally after reload with zero new requests
  const postReloadFeedbackCheck = await evalJs(
    cdp,
    `const msgId = ${JSON.stringify(assistantMessageId)};
     const msgEl = msgId
       ? document.querySelector('[data-testid="chat-message-assistant"][data-message-id="' + msgId + '"]')
       : document.querySelector('[data-testid="chat-message-assistant"]');
     const card = msgEl?.querySelector('[data-testid="quick-check"]') || null;
     if (!card) {
       return { blockId: null, wrongFeedbackObserved: false, correctFeedbackObserved: false, retryWorked: false };
     }
     const blockId = (card.getAttribute("data-block-id") || "").trim() || null;
     const choices = [...card.querySelectorAll('button[data-testid^="quick-check-choice-"]')];
     let wrongObserved = false;
     let correctObserved = false;
     let retryWorked = false;
     for (let i = 0; i < choices.length; i += 1) {
       choices[i].scrollIntoView({ block: "center", behavior: "instant" });
       choices[i].click();
       await new Promise((r) => setTimeout(r, 120));
       const fb = card.querySelector('[data-testid="quick-check-feedback"]');
       const res = fb?.getAttribute("data-result") || "";
       if (res === "wrong") wrongObserved = true;
       if (res === "correct") correctObserved = true;
       const retryBtn = card.querySelector('[data-testid="quick-check-retry"]');
       if (retryBtn) {
         retryBtn.click();
         await new Promise((r) => setTimeout(r, 100));
         if (!card.querySelector('[data-testid="quick-check-feedback"]')) {
           retryWorked = true;
         }
       }
       if (wrongObserved && correctObserved && retryWorked) break;
     }
     return {
       blockId,
       wrongFeedbackObserved: wrongObserved,
       correctFeedbackObserved: correctObserved,
       retryWorked,
     };`,
  );

  // 4. Return to Reader and verify exact doc route + same assistant message & 5 quiz blocks once reopened
  let returnToReader = null;
  const hasReturnBtn = await waitFor(
    cdp,
    `return Boolean(document.querySelector('[data-testid="chat-return-to-reader-btn"]'));`,
    4000,
    "return to reader button in quiz reload check",
  ).catch(() => false);
  if (hasReturnBtn) {
    await evalJs(cdp, `document.querySelector('[data-testid="chat-return-to-reader-btn"]')?.click();`);
    await waitFor(
      cdp,
      `return window.location.pathname.includes("/documents/") && Boolean(document.querySelector('[data-testid="reader-ai-toggle"], [data-testid="chat-surface-compact"]'));`,
      15000,
      "returned to reader in quiz reload check",
    ).catch(() => false);
    await evalJs(
      cdp,
      `if (!document.querySelector('[data-testid="chat-surface-compact"]')) {
         document.querySelector('[data-testid="reader-ai-toggle"]')?.click();
       }`,
    );
    await waitFor(
      cdp,
      `const surface = document.querySelector('[data-testid="chat-surface-compact"]');
       if (!surface) return false;
       const msgId = ${JSON.stringify(assistantMessageId)};
       const expectedBlocks = ${JSON.stringify(expectedBlockIds)};
       const msgEl = msgId
         ? surface.querySelector('[data-testid="chat-message-assistant"][data-message-id="' + msgId + '"]')
         : surface.querySelector('[data-testid="chat-message-assistant"]');
       if (!msgEl) return false;
       if (expectedBlocks.length > 0) {
         const rendered = new Set([...msgEl.querySelectorAll('[data-testid="quick-check"]')].map((e) => (e.getAttribute("data-block-id") || "").trim()));
         if (!expectedBlocks.every((bid) => rendered.has(bid))) return false;
       }
       return true;`,
      12000,
      "reader compact chat hydrated in quiz reload check",
    ).catch(() => false);
    await sleep(200);
    returnToReader = await snapshotQuizBlocksOnAssistantMessage(
      cdp,
      assistantMessageId,
      '[data-testid="chat-surface-compact"]',
    );
  }

  const turnsPostedDelta = Math.max(0, getTurnsCount() - turnsBefore);
  const extraApiPostDelta = Math.max(0, getApiPostCount() - apiPostsBefore);
  const record = buildQuizReloadEvidenceRecord({
    caseId: caseSpec.id,
    fingerprint,
    kind: "live_reader",
    expectedMinDistinctQuizBlocks: expectedMin,
    expectedDocumentId: assetMeta?.document_id || null,
    expectedNotebookId: assetMeta?.notebook_id || null,
    conversationId,
    assistantMessageId,
    persistedMessagesCheck: persistedAfter.ok ? persistedAfter : persistedBefore,
    beforeReload,
    afterReload: { ...afterReload, expectedPathname },
    returnToReader,
    postReloadFeedbackCheck,
    uiSelectionPersistence,
    turnsPostedDelta,
    extraApiPostDelta,
  });
  const writtenPaths = appendQuizReloadEvidence(opts, record);
  return { record, writtenPaths };
}

/* ============================================================================
 * Mode 2: Live E2E Runner (kind="live_reader", blocked by default)
 * ============================================================================ */

async function runLiveBrowserEvaluation({ cases, plan, oracle, assetCatalog, opts }) {
  assertLiveExecutionAllowed(opts);

  const webOrigin = `http://127.0.0.1:${opts.webPort}`;
  const webUp = await waitForHttp(`${webOrigin}/login`, 3000);
  if (!webUp) {
    throw new Error(
      `Test web server is not reachable at ${webOrigin} (live mode does not auto-start servers)`,
    );
  }
  const apiUp = await waitForHttp(`${opts.apiOrigin}/api/auth/providers`, 3000);
  if (!apiUp) {
    throw new Error(`Test API server is not reachable at ${opts.apiOrigin}`);
  }

  const chromeBin = findChromeBinary();
  if (!chromeBin) {
    throw new Error("Chrome/Edge binary not found for live browser E2E");
  }

  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexora-reader-eval-live-"));
  const cdpPort = await getFreePort();
  const chromeProc = spawn(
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

  let cdp = null;
  const observations = [];

  try {
    const cdpReady = await waitForHttp(`http://127.0.0.1:${cdpPort}/json/list`, 12000);
    if (!cdpReady) throw new Error("Chrome CDP endpoint failed to open");
    const targets = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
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

    const pageErrors = [];
    const pendingTurnRequests = new Map();
    const postedTurnReceipts = [];
    let apiPostCount = 0;
    cdp.on("Runtime.exceptionThrown", (ev) => {
      pageErrors.push(
        redactSensitiveText(
          ev.exceptionDetails?.exception?.description ||
            ev.exceptionDetails?.text ||
            "Uncaught page error",
        ),
      );
    });
    cdp.on("Network.requestWillBeSent", (ev) => {
      try {
        const u = new URL(ev.request.url);
        if (ev.request.method === "POST" && u.pathname.startsWith("/api/")) {
          apiPostCount += 1;
        }
        const m = u.pathname.match(/^\/api\/chat\/conversations\/([^/]+)\/turns$/);
        if (ev.request.method === "POST" && m) {
          let sentScope = null;
          if (ev.request.postData && ev.request.postData.startsWith("{")) {
            try {
              const parsed = JSON.parse(ev.request.postData);
              if (parsed?.scope && typeof parsed.scope === "object") {
                sentScope = parsed.scope;
              }
            } catch {
              // ignore non-JSON body
            }
          }
          pendingTurnRequests.set(ev.requestId, {
            conversation_id: decodeURIComponent(m[1]),
            sent_scope: sentScope,
            http_status: null,
          });
        }
      } catch {
        // ignore
      }
    });
    cdp.on("Network.responseReceived", (ev) => {
      const pending = pendingTurnRequests.get(ev.requestId);
      if (pending) {
        pending.http_status = ev.response.status;
      }
    });
    cdp.on("Network.loadingFinished", (ev) => {
      const pending = pendingTurnRequests.get(ev.requestId);
      if (!pending) return;
      pendingTurnRequests.delete(ev.requestId);
      void cdp
        .send("Network.getResponseBody", { requestId: ev.requestId })
        .then((res) => {
          let parsed = null;
          try {
            const raw = res?.base64Encoded
              ? Buffer.from(res.body || "", "base64").toString("utf8")
              : res?.body || "";
            parsed = raw ? JSON.parse(raw) : null;
          } catch {
            parsed = null;
          }
          postedTurnReceipts.push({
            conversation_id: parsed?.conversation_id || pending.conversation_id,
            run_id: typeof parsed?.run_id === "string" ? parsed.run_id : null,
            status:
              typeof parsed?.status === "string"
                ? parsed.status
                : pending.http_status && pending.http_status >= 400
                  ? "error"
                  : null,
            user_message_id:
              typeof parsed?.user_message_id === "string" ? parsed.user_message_id : null,
            sent_scope: pending.sent_scope,
            http_status: pending.http_status,
          });
        })
        .catch(() => {
          postedTurnReceipts.push({
            conversation_id: pending.conversation_id,
            run_id: null,
            status: pending.http_status && pending.http_status >= 400 ? "error" : null,
            user_message_id: null,
            sent_scope: pending.sent_scope,
            http_status: pending.http_status,
          });
        });
    });

    // Real dev-idp login through UI route
    await cdp.send("Page.navigate", {
      url: `${webOrigin}/api/auth/login?account=${encodeURIComponent(opts.account)}&next=%2Fapp`,
    });
    await waitFor(
      cdp,
      `return window.location.pathname.startsWith("/app");`,
      20000,
      "login redirect",
    );

    const ws = await evalJs(
      cdp,
      `const r = await fetch("/api/user/workspace", { credentials: "include", cache: "no-store" });
       if (!r.ok) return null;
       const data = await r.json();
       const details = {};
       for (const doc of data?.documents || []) {
         if (doc.status !== "ready") continue;
         try {
           const dr = await fetch("/api/documents/" + encodeURIComponent(doc.id), { credentials: "include", cache: "no-store" });
           if (dr.ok) details[doc.id] = await dr.json();
         } catch {
           // ignore single document detail error
         }
       }
       return { documents: data?.documents || [], details };`,
    );
    const { assetMap, versionToAssetMap } = buildAssetCatalogIndex({
      assetCatalog,
      workspaceDocuments: ws?.documents || [],
      documentDetailsById: ws?.details || null,
    });

    for (const caseSpec of cases) {
      const caseErrorsBefore = pageErrors.length;
      const assetMeta = caseSpec.asset
        ? assetMap.get(caseSpec.asset.toLowerCase()) || null
        : null;

      if (assetMeta) {
        await cdp.send("Page.navigate", {
          url: `${webOrigin}/app/notebooks/${encodeURIComponent(assetMeta.notebook_id)}/documents/${encodeURIComponent(assetMeta.document_id)}`,
        });
        await waitFor(
          cdp,
          `const toggle = document.querySelector('[data-testid="reader-ai-toggle"]');
           const canvas = document.querySelector('#reader-original-pane canvas');
           return Boolean(toggle && canvas && canvas.width > 0);`,
          25000,
          "reader and PDF canvas ready",
        );
      }

      const turnSpecs = Array.isArray(caseSpec.turns) ? caseSpec.turns : [];
      if (turnSpecs.length === 0) {
        observations.push(
          buildCaseObservation({
            kind: "live_reader",
            caseSpec,
            plan,
            cliFingerprint: opts.fingerprint || null,
            turns: [],
            browserErrors: pageErrors.slice(caseErrorsBefore),
            evidenceBaseDir: opts.evidenceDir || "",
          }),
        );
        continue;
      }

      // Open compact Reader Chat AI and start a fresh conversation for turn 1
      await evalJs(
        cdp,
        `if (!document.querySelector('[data-testid="chat-surface-compact"]')) {
           document.querySelector('[data-testid="reader-ai-toggle"]')?.click();
         }`,
      );
      await waitFor(
        cdp,
        `return Boolean(document.querySelector('[data-testid="chat-composer-input"]'));`,
        15000,
        "reader chat composer ready",
      );
      await evalJs(
        cdp,
        `document.querySelector('[data-testid="chat-surface-compact"] button[aria-label*="Hội thoại mới"], [data-testid="chat-surface-compact"] button[aria-label*="New chat"]')?.click();`,
      );
      await sleep(200);

      const turnObservations = [];
      let activeConversationId = null;
      const seenUserMessageIds = new Set();
      const seenAssistantMessageIds = new Set();
      const persistedAssistantMessageIds = [];
      const persistedBlockIds = new Set();
      const persistedInteractiveKinds = new Set();
      const INTERACTIVE_BLOCK_KINDS = new Set([
        "quick_check",
        "flashcard",
        "interactive_lesson",
        "parameter_chart",
        "process",
        "pyramid",
      ]);

      for (let i = 0; i < turnSpecs.length; i += 1) {
        const turnIndex = i + 1; // 1-based
        const turnSpec = turnSpecs[i];
        const turnOracle = resolveCaseAndTurnOracle(oracle, caseSpec, turnIndex);
        const turnErrorsBefore = pageErrors.length;
        const receiptsBefore = postedTurnReceipts.length;
        const turnEvidence = [];
        const citations = [];

        const { error: scopeErr } = mapScopeToApiPayload(
          turnSpec.scope,
          assetMap,
          caseSpec.asset || null,
        );
        if (scopeErr) {
          turnObservations.push(
            evaluateTurnObservation({
              turnSpec,
              oracleSpec: turnOracle,
              turnIndex,
              defaultAsset: caseSpec.asset || null,
              apiReceipt: { status: "error" },
              domSnapshot: { rendered_text: "", blocks: [] },
              browserErrors: [scopeErr],
              evidence: turnEvidence,
              evidenceBaseDir: opts.evidenceDir || "",
            }),
          );
          continue;
        }

        // Send only query and scope through product UI (navigates to target page for page scope, e.g. R1-T02 page 2)
        const scopeUiResult = await selectScopeInUi(cdp, turnSpec.scope, { assetMeta });
        if (!scopeUiResult.ok) {
          const scopeError = scopeUiResult.error || "scope_ui_selection_failed";
          const actionResults = [];
          const actionsToRun =
            (Array.isArray(turnOracle?.actions) && turnOracle.actions.length > 0 && turnOracle.actions) ||
            (Array.isArray(turnSpec.actions) && turnSpec.actions) ||
            [];
          for (const actionSpec of actionsToRun) {
            if (actionSpec.name === "select_passage") {
              actionResults.push({
                name: "select_passage",
                passed: false,
                expected: actionSpec.expected ?? "passage_selected",
                actual: scopeError,
              });
            }
          }
          const failTurnObs = evaluateTurnObservation({
            turnSpec,
            oracleSpec: turnOracle,
            turnIndex,
            defaultAsset: caseSpec.asset || null,
            actualScope: { type: "none" },
            apiReceipt: { status: "error", conversation_id: activeConversationId },
            domSnapshot: { rendered_text: "", blocks: [] },
            actions: actionResults,
            citations: [],
            browserErrors: [...pageErrors.slice(turnErrorsBefore), scopeError],
            evidence: turnEvidence,
            evidenceBaseDir: opts.evidenceDir || "",
          });
          if (opts.evidenceDir) {
            const shotPath = await captureFailureScreenshot(
              cdp,
              opts.evidenceDir,
              caseSpec.id,
              failTurnObs.turn_id,
            );
            if (shotPath) {
              failTurnObs.evidence.push(
                path.relative(opts.evidenceDir, shotPath).replace(/\\/g, "/"),
              );
            }
          }
          turnObservations.push(failTurnObs);
          continue;
        }

        const prevAssistantCount = await evalJs(
          cdp,
          `return document.querySelectorAll('[data-testid="chat-message-assistant"]').length;`,
        );
        await evalJs(
          cdp,
          `const ta = document.querySelector('[data-testid="chat-composer-input"]');
           const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
           setter.call(ta, ${JSON.stringify(turnSpec.query || "")});
           ta.dispatchEvent(new Event("input", { bubbles: true }));`,
        );
        await sleep(100);
        await evalJs(cdp, `document.querySelector('[data-testid="chat-send-btn"]')?.click();`);

        // Wait for POST /turns receipt first so failed turns without assistant messages are NEVER dropped
        const postDeadline = Date.now() + 20000;
        while (Date.now() < postDeadline && postedTurnReceipts.length <= receiptsBefore) {
          await sleep(150);
        }
        const postedTurnReceipt =
          postedTurnReceipts.length > receiptsBefore
            ? postedTurnReceipts[postedTurnReceipts.length - 1]
            : null;
        if (postedTurnReceipt?.conversation_id) {
          activeConversationId = postedTurnReceipt.conversation_id;
        }

        // Wait until live run finishes (either assistant reply appears, or run hits terminal state, or UI settles without progress)
        const terminalStatuses = new Set([
          "completed",
          "failed",
          "cancelled",
          "insufficient_evidence",
          "error",
        ]);
        let runDetail = null;
        const settleDeadline = Date.now() + 60000;
        while (Date.now() < settleDeadline) {
          const uiState = await evalJs(
            cdp,
            `return {
               inProgress: Boolean(document.querySelector('[data-testid="chat-run-progress"]')),
               assistantCount: document.querySelectorAll('[data-testid="chat-message-assistant"]').length,
               hasErrorBanner: Boolean(document.querySelector('[data-testid="chat-surface-compact"] [role="alert"], [data-testid="chat-surface-full"] [role="alert"]')),
             };`,
          );
          if (postedTurnReceipt?.run_id) {
            const fetchedRun = await evalJs(
              cdp,
              `const r = await fetch("/api/chat/runs/" + encodeURIComponent(${JSON.stringify(postedTurnReceipt.run_id)}), { credentials: "include", cache: "no-store" });
               return r.ok ? await r.json() : null;`,
            );
            if (fetchedRun) runDetail = fetchedRun;
          }
          const runIsTerminal =
            (runDetail && terminalStatuses.has(runDetail.status)) ||
            (postedTurnReceipt?.status && terminalStatuses.has(postedTurnReceipt.status)) ||
            (postedTurnReceipt?.http_status && postedTurnReceipt.http_status >= 400);
          if (!uiState.inProgress && (uiState.assistantCount > prevAssistantCount || runIsTerminal || uiState.hasErrorBanner)) {
            break;
          }
          await sleep(250);
        }

        // Read the EXACT active conversation's `/messages` and reconcile even when no assistant message exists
        const convMessages = activeConversationId
          ? await evalJs(
              cdp,
              `const r = await fetch("/api/chat/conversations/" + encodeURIComponent(${JSON.stringify(activeConversationId)}) + "/messages?limit=50", { credentials: "include", cache: "no-store" });
               if (!r.ok) return [];
               const data = await r.json();
               return Array.isArray(data?.items) ? data.items : [];`,
            )
          : [];

        // If run_id came from assistant/user message rather than POST receipt, fetch its /runs/{id}
        let reconciled = reconcileLiveTurnFromServer({
          conversationId: activeConversationId,
          postedTurnReceipt,
          messages: convMessages,
          prevUserMessageIds: seenUserMessageIds,
          prevAssistantMessageIds: seenAssistantMessageIds,
          runDetail,
        });
        if (!runDetail && reconciled.run_id) {
          runDetail = await evalJs(
            cdp,
            `const r = await fetch("/api/chat/runs/" + encodeURIComponent(${JSON.stringify(reconciled.run_id)}), { credentials: "include", cache: "no-store" });
             return r.ok ? await r.json() : null;`,
          );
          reconciled = reconcileLiveTurnFromServer({
            conversationId: activeConversationId,
            postedTurnReceipt,
            messages: convMessages,
            prevUserMessageIds: seenUserMessageIds,
            prevAssistantMessageIds: seenAssistantMessageIds,
            runDetail,
          });
        }
        if (reconciled.user_message_id) seenUserMessageIds.add(reconciled.user_message_id);
        if (reconciled.assistant_message_id) {
          seenAssistantMessageIds.add(reconciled.assistant_message_id);
        }
        // Record exact persisted assistant message IDs and interactive block IDs/kinds across turns
        for (const m of convMessages || []) {
          if (m?.role === "assistant" && typeof m.id === "string" && m.id) {
            if (!persistedAssistantMessageIds.includes(m.id)) {
              persistedAssistantMessageIds.push(m.id);
            }
            for (const blk of Array.isArray(m.blocks) ? m.blocks : []) {
              if (blk?.kind && INTERACTIVE_BLOCK_KINDS.has(blk.kind)) {
                persistedInteractiveKinds.add(blk.kind);
                if (typeof blk.block_id === "string" && blk.block_id) {
                  persistedBlockIds.add(blk.block_id);
                }
              }
            }
          }
        }

        // Live mode MUST NEVER fall back to turnSpec.scope when server sent_scope is missing/unmapped.
        // For selection scope, require independent DOM + authorized source block + page attestation.
        const liveScopeRes = resolveLiveActualScope({
          sentScope: reconciled.sent_scope,
          versionToAssetMap,
          selectionAttestation:
            reconciled.sent_scope?.type === "selection"
              ? (scopeUiResult.selectionAttestation || {})
              : null,
        });
        const actualScope = liveScopeRes.scope;
        const liveScopeErrors = liveScopeRes.error ? [liveScopeRes.error] : [];

        const domSnapshot = reconciled.has_assistant_message
          ? await snapshotLatestAssistantDom(cdp)
          : { rendered_text: "", blocks: [] };
        const preActionsHydratedDom = await snapshotHydratedChatDom(cdp);
        for (const [kind, ids] of Object.entries(
          preActionsHydratedDom?.interactiveBlockIdsByKind || {},
        )) {
          if (Array.isArray(ids) && ids.length > 0) {
            persistedInteractiveKinds.add(kind);
            for (const bid of ids) {
              if (bid && bid !== kind) persistedBlockIds.add(bid);
            }
          }
        }
        const actionResults = [];
        const actionsToRun =
          (Array.isArray(turnOracle?.actions) && turnOracle.actions.length > 0 && turnOracle.actions) ||
          (Array.isArray(turnSpec.actions) && turnSpec.actions) ||
          [];
        const summarySections = resolveSummarySectionsRequirement(
          oracle,
          caseSpec,
          turnOracle,
        );
        for (const actionSpec of actionsToRun) {
          actionResults.push(
            await executeBrowserAction(cdp, actionSpec, {
              citations,
              defaultAsset: caseSpec.asset || null,
              versionToAssetMap,
              assetMeta,
              activeConversationId,
              latestAssistantMessageId: reconciled.assistant_message_id || null,
              persistedAssistantMessageIds: [...persistedAssistantMessageIds],
              persistedBlockIds: [...persistedBlockIds],
              persistedInteractiveKinds: [...persistedInteractiveKinds],
              selectionAttestation: scopeUiResult.selectionAttestation || null,
              turnScope: turnSpec.scope,
              summarySections,
              getPostedTurnCount: () => postedTurnReceipts.length,
            }),
          );
        }

        const turnErrors = [...pageErrors.slice(turnErrorsBefore), ...liveScopeErrors];
        const turnObs = evaluateTurnObservation({
          turnSpec,
          oracleSpec: turnOracle,
          turnIndex,
          defaultAsset: caseSpec.asset || null,
          actualScope,
          apiReceipt: reconciled,
          domSnapshot,
          actions: actionResults,
          citations,
          browserErrors: turnErrors,
          evidence: turnEvidence,
          evidenceBaseDir: opts.evidenceDir || "",
        });

        const hasFailure =
          turnObs.status !== "completed" ||
          turnObs.browser_errors.length > 0 ||
          turnObs.actions.some((a) => !a.passed);
        if (hasFailure && opts.evidenceDir) {
          const shotPath = await captureFailureScreenshot(
            cdp,
            opts.evidenceDir,
            caseSpec.id,
            turnObs.turn_id,
          );
          if (shotPath) {
            turnObs.evidence.push(
              path.relative(opts.evidenceDir, shotPath).replace(/\\/g, "/"),
            );
          }
        }
        turnObservations.push(turnObs);
      }

      observations.push(
        buildCaseObservation({
          kind: "live_reader",
          caseSpec,
          plan,
          cliFingerprint: opts.fingerprint || null,
          turns: turnObservations,
          caseBrowserErrors: pageErrors.slice(caseErrorsBefore),
        }),
      );

      // Narrow opt-in, append-only supplemental quiz reload evidence check (default OFF).
      // Runs strictly after canonical observation is built; never edits observation/actions/oracle.
      const latestQuizAssistantId =
        persistedAssistantMessageIds[persistedAssistantMessageIds.length - 1] || null;
      const latestQuickCheckCount = turnObservations.reduce((maxCount, t) => {
        const qc = (t.blocks || []).find((b) => b.kind === "quick_check");
        return Math.max(maxCount, qc?.count || 0);
      }, 0);
      if (
        shouldRunQuizReloadEvidenceCheck({
          caseId: caseSpec.id,
          opts,
          distinctQuizBlockCount: latestQuickCheckCount,
        })
      ) {
        const { record: quizReloadRecord, writtenPaths } =
          await runOptInQuizReloadEvidenceCheck(cdp, {
            caseSpec,
            plan,
            opts,
            assetMeta,
            conversationId: activeConversationId,
            assistantMessageId: latestQuizAssistantId,
            getTurnsCount: () => postedTurnReceipts.length,
            getApiPostCount: () => apiPostCount,
          });
        if (!opts.quiet) {
          console.log(
            `  [${QUIZ_RELOAD_EVIDENCE_SCHEMA}] ${caseSpec.id}: passed=${quizReloadRecord.passed} after_reload=${quizReloadRecord.after_reload.distinct_quiz_block_count} written=${writtenPaths.join(",")}`,
          );
        }
      }
    }
  } finally {
    try {
      cdp?.close();
    } catch {
      // ignore
    }
    killTree(chromeProc);
    await sleep(250);
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }

  return observations;
}

/* ============================================================================
 * CLI Entrypoint
 * ============================================================================ */

export async function runReaderEvaluation(rawOpts = null) {
  const opts = rawOpts || parseCliArgs();
  if (opts.mode === "live") {
    assertLiveExecutionAllowed(opts);
  }
  const { inputFile, cases, plan, oracle, assetCatalog, recordings } =
    loadEvaluationInputs(opts);

  let observations = [];
  if (opts.mode === "replay") {
    if (opts.replayEngine === "browser") {
      throw new Error(
        "Browser replay engine requires a running Next.js server on --web-port (default 3127) and Chrome binary; run --replay-engine=synthetic for pure Node offline replay or launch reader-bilingual-chat-qa.mjs --offline-proxy for Chrome proxy verification.",
      );
    }
    observations = runSyntheticReplay({ cases, plan, oracle, recordings, opts });
  } else {
    observations = await runLiveBrowserEvaluation({
      cases,
      plan,
      oracle,
      assetCatalog,
      opts,
    });
  }

  for (const obs of observations) {
    validateObservation(obs);
  }

  // Per docs/reader-evaluation.md: one observation file per case when --out-dir is provided
  const writtenFiles = [];
  if (opts.outDir) {
    fs.mkdirSync(path.resolve(opts.outDir), { recursive: true });
    for (const obs of observations) {
      const fileName = `${obs.case_id.replace(/[^A-Za-z0-9._-]/g, "_")}.json`;
      const targetPath = path.join(opts.outDir, fileName);
      fs.writeFileSync(targetPath, `${JSON.stringify(obs, null, 2)}\n`, "utf8");
      writtenFiles.push(targetPath);
    }
  }

  // Optional single-file write (writes single case object if 1 case, else array of case observations)
  if (opts.outPath) {
    fs.mkdirSync(path.dirname(path.resolve(opts.outPath)), { recursive: true });
    const payload = observations.length === 1 ? observations[0] : observations;
    fs.writeFileSync(opts.outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    writtenFiles.push(opts.outPath);
  }

  if (!opts.quiet) {
    console.log(
      `[${OBSERVATION_SCHEMA}] mode=${opts.mode} kind=${opts.kind} cases=${observations.length} input=${path.basename(inputFile)}`,
    );
    for (const obs of observations) {
      const statuses = obs.turns.length
        ? obs.turns.map((t) => `#${t.index}:${t.turn_id}=${t.status}`).join(", ")
        : "technical(turns=[])";
      console.log(`  - ${obs.case_id} [fp=${obs.fingerprint ?? "null"}]: ${statuses}`);
    }
  }

  return {
    schema: OBSERVATION_SCHEMA,
    kind: opts.kind,
    observations,
    writtenFiles,
  };
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  runReaderEvaluation().catch((err) => {
    console.error(`[FAIL] ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  });
}
