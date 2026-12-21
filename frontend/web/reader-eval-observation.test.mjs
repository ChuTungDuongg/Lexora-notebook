import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  OBSERVATION_SCHEMA,
  QUIZ_RELOAD_EVIDENCE_SCHEMA,
  STANDARD_ACTION_NAMES,
  aggregateBlocks,
  buildAssetCatalogIndex,
  buildCaseObservation,
  buildQuizReloadEvidenceRecord,
  buildVerifiedCitationObservation,
  countSentences,
  evaluateTurnObservation,
  mapApiScopeToObservationScope,
  mapScopeToApiPayload,
  matchCompleteTextInSource,
  normalizeScopeForObservation,
  reconcileLiveTurnFromServer,
  redactSensitiveText,
  resolveCaseAndTurnOracle,
  resolveCaseFingerprint,
  resolveLiveActualScope,
  resolveSummarySectionsRequirement,
  shouldRunQuizReloadEvidenceCheck,
  summarizeMultiCitationVerification,
  toCanonicalCaseObservation,
  validateObservation,
  validateQuizReloadEvidenceRecord,
  verifyReloadHydration,
  verifyReturnToReaderHydration,
} from "./reader-eval-observation.mjs";
import {
  appendQuizReloadEvidence,
  assertLiveExecutionAllowed,
  parseCliArgs,
  runReaderEvaluation,
} from "./reader-eval-browser.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OFFLINE_FIXTURE_PATH = path.join(__dirname, "fixtures", "reader-eval-offline.json");

test("fingerprint comes strictly from plan/input and is never inferred from UI", () => {
  const caseSpec = { id: "c1", asset: "market-days.pdf", turns: [] };
  assert.equal(resolveCaseFingerprint(caseSpec, null, null), null);
  assert.equal(
    resolveCaseFingerprint(caseSpec, { fingerprints: { c1: "fp_from_plan" } }, "fp_cli"),
    "fp_from_plan",
  );
  assert.equal(
    resolveCaseFingerprint({ ...caseSpec, fingerprint: "fp_from_case" }, null, "fp_cli"),
    "fp_from_case",
  );
});

test("canonical scope omits redundant null keys and maps asset <-> document_version_id", () => {
  const docScope = normalizeScopeForObservation({ type: "document", asset: "market-days.pdf" });
  assert.deepEqual(docScope, { type: "document", asset: "market-days.pdf" });
  assert.equal("page" in docScope, false);
  assert.equal("anchor" in docScope, false);

  const pageScope = normalizeScopeForObservation({
    type: "page",
    asset: "market-days.pdf",
    page: 2,
  });
  assert.deepEqual(pageScope, { type: "page", asset: "market-days.pdf", page: 2 });
  assert.equal("anchor" in pageScope, false);

  const assetMap = new Map([
    [
      "market-days.pdf",
      {
        document_id: "doc_1",
        document_version_id: "ver_1",
        notebook_id: "nb_1",
        title: "Market Days",
      },
    ],
  ]);
  const apiMapped = mapScopeToApiPayload({ type: "page", asset: "market-days.pdf", page: 2 }, assetMap);
  assert.deepEqual(apiMapped.apiScope, {
    type: "page",
    document_version_id: "ver_1",
    page_number: 2,
  });

  const verToAsset = new Map([["ver_1", "market-days.pdf"]]);
  const reversed = mapApiScopeToObservationScope(apiMapped.apiScope, verToAsset);
  assert.deepEqual(reversed, { type: "page", asset: "market-days.pdf", page: 2 });
});

test("aggregateBlocks and countSentences work accurately on VI/EN text", () => {
  assert.deepEqual(
    aggregateBlocks([{ kind: "text" }, { kind: "quick_check" }, { kind: "text" }]),
    [
      { kind: "text", count: 2 },
      { kind: "quick_check", count: 1 },
    ],
  );
  assert.equal(
    countSentences("Doanh số đạt 142.5 giỏ hàng ở Tr.2 [1]. Tổng cộng tăng 20% so với tháng trước."),
    2,
  );
  assert.equal(countSentences("One! Two? Three..."), 3);
});

test("keeps real /runs terminal status and records UI regressions in browser_errors", () => {
  const missingBlock = evaluateTurnObservation({
    turnSpec: {
      turn_id: "spec_t1",
      scope: { type: "document", asset: "market-days.pdf" },
    },
    oracleSpec: { expected: { required_blocks: ["text", "quick_check"] } },
    turnIndex: 1,
    apiReceipt: {
      user_message_id: "msg_user_1",
      run_id: "run_1",
      conversation_id: "conv_1",
      status: "completed",
      text: "Here is a quiz.",
      blocks: [{ kind: "text" }, { kind: "quick_check" }],
    },
    domSnapshot: { rendered_text: "Here is a quiz.", blocks: [{ kind: "text" }] },
  });
  assert.equal(missingBlock.index, 1);
  assert.equal(missingBlock.turn_id, "msg_user_1");
  assert.equal(missingBlock.status, "completed");
  assert.ok(missingBlock.browser_errors.some((e) => e.startsWith("missing_block:")));

  const wrongCount = evaluateTurnObservation({
    turnSpec: {
      turn_id: "spec_t2",
      scope: { type: "page", asset: "market-days.pdf", page: 2 },
    },
    oracleSpec: { expected: { sentence_count: 2 } },
    turnIndex: 2,
    apiReceipt: {
      user_message_id: "msg_user_2",
      run_id: "run_2",
      conversation_id: "conv_1",
      status: "completed",
      text: "One. Two. Three.",
      blocks: [{ kind: "text" }],
    },
    domSnapshot: { rendered_text: "One. Two. Three.", blocks: [{ kind: "text" }] },
  });
  assert.equal(wrongCount.index, 2);
  assert.equal(wrongCount.turn_id, "msg_user_2");
  assert.equal(wrongCount.status, "completed");
  assert.ok(wrongCount.browser_errors.some((e) => e.startsWith("wrong_sentence_count:")));

  const emptyUi = evaluateTurnObservation({
    turnSpec: {
      turn_id: "spec_t3",
      scope: { type: "document", asset: "market-days.pdf" },
    },
    turnIndex: 3,
    apiReceipt: {
      user_message_id: "msg_user_3",
      run_id: "run_3",
      conversation_id: "conv_1",
      status: "completed",
      text: "API returned text",
      blocks: [{ kind: "text" }],
    },
    domSnapshot: { rendered_text: "", blocks: [] },
  });
  assert.equal(emptyUi.status, "completed");
  assert.ok(emptyUi.browser_errors.some((e) => e.startsWith("empty_ui:")));
});

test("enforces 9 standard action names, string expected/actual, non-HAR evidence, and secret redaction", () => {
  assert.equal(STANDARD_ACTION_NAMES.length, 9);
  assert.throws(
    () =>
      evaluateTurnObservation({
        turnSpec: { turn_id: "t1" },
        turnIndex: 1,
        actions: [{ name: "made_up_action", passed: true, expected: "x", actual: "x" }],
      }),
    /Invalid action name/,
  );

  const coerced = evaluateTurnObservation({
    turnSpec: { turn_id: "t1" },
    turnIndex: 1,
    apiReceipt: { status: "completed", run_id: "r1", conversation_id: "c1" },
    domSnapshot: { rendered_text: "ok", blocks: [{ kind: "text" }] },
    actions: [{ name: "answer_quiz", passed: true, expected: 1, actual: null }],
  });
  assert.equal(typeof coerced.actions[0].expected, "string");
  assert.equal(typeof coerced.actions[0].actual, "string");
  assert.equal(coerced.actions[0].expected, "1");
  assert.equal(coerced.actions[0].actual, "");

  assert.throws(
    () =>
      evaluateTurnObservation({
        turnSpec: { turn_id: "t1" },
        turnIndex: 1,
        evidence: ["debug/raw-session.har"],
      }),
    /Raw HAR evidence/,
  );

  const redacted = redactSensitiveText(
    "Authorization: Bearer abcdef1234567890 Cookie: lexora_session=secret123 sk-test123456789012",
  );
  assert.equal(redacted.includes("abcdef1234567890"), false);
  assert.equal(redacted.includes("secret123"), false);
  assert.equal(redacted.includes("sk-test123456789012"), false);
});

test("canonical export emits strictly {schema, case_id, fingerprint, kind, turns} and folds case errors into turns", () => {
  const turn1 = evaluateTurnObservation({
    turnSpec: { turn_id: "t1", scope: { type: "document", asset: "market-days.pdf" } },
    turnIndex: 1,
    apiReceipt: { user_message_id: "msg_u1", run_id: "r1", conversation_id: "c1", status: "completed" },
    domSnapshot: { rendered_text: "ok", blocks: [{ kind: "text" }] },
  });
  const obs = toCanonicalCaseObservation({
    kind: "replay",
    caseSpec: { id: "case_canon", asset: "market-days.pdf" },
    plan: { fingerprints: { case_canon: "fp_canon" } },
    turns: [turn1],
    caseBrowserErrors: ["console_error: sample"],
  });
  assert.deepEqual(Object.keys(obs).sort(), [
    "case_id",
    "fingerprint",
    "kind",
    "schema",
    "turns",
  ]);
  assert.equal(obs.schema, OBSERVATION_SCHEMA);
  assert.equal(obs.turns[0].browser_errors.includes("console_error: sample"), true);

  const techObs = buildCaseObservation({
    kind: "replay",
    caseSpec: { id: "tech_case_1", asset: "market-days.pdf", turns: [] },
    plan: { fingerprints: { tech_case_1: "fp_tech_1" } },
    turns: [],
  });
  assert.deepEqual(techObs.turns, []);
  assert.equal(validateObservation(techObs), true);
});

test("live mode defaults to kind='live_reader' and is blocked when Luna budget is 0 or demo port", () => {
  const liveOpts = parseCliArgs(["--mode=live"]);
  assert.equal(liveOpts.kind, "live_reader");
  assert.throws(() => assertLiveExecutionAllowed(liveOpts), /LIVE_MODE_BLOCKED/);
  assert.throws(
    () => assertLiveExecutionAllowed(parseCliArgs(["--mode=live", "--allow-live"])),
    /Luna budget is 0/,
  );
  assert.throws(
    () =>
      assertLiveExecutionAllowed(
        parseCliArgs(["--mode=live", "--allow-live", "--luna-budget=1", "--web-port=3126"]),
      ),
    /Refusing demo web port 3126/,
  );
  assert.doesNotThrow(() =>
    assertLiveExecutionAllowed(
      parseCliArgs([
        "--mode=live",
        "--allow-live",
        "--luna-budget=1",
        "--web-port=3127",
        "--api-origin=http://127.0.0.1:8127",
      ]),
    ),
  );
});

test("offline replay runner emits one validated canonical reader-observation.v1 file per case", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexora-re-obs-"));
  try {
    const result = await runReaderEvaluation(
      parseCliArgs([
        "--mode=replay",
        "--replay-engine=synthetic",
        `--input=${OFFLINE_FIXTURE_PATH}`,
        `--out-dir=${tmpDir}`,
        "--quiet",
      ]),
    );
    assert.equal(result.schema, OBSERVATION_SCHEMA);
    assert.equal(result.kind, "replay");
    assert.equal(result.observations.length, 6);
    assert.equal(result.writtenFiles.length, 6);

    const c1File = path.join(tmpDir, "re_off_01_bilingual_multi_turn.json");
    assert.equal(fs.existsSync(c1File), true);
    const c1 = JSON.parse(fs.readFileSync(c1File, "utf8"));
    assert.equal(c1.schema, "reader-observation.v1");
    assert.equal(c1.kind, "replay");
    assert.equal(c1.fingerprint, "fp_plan_off_01_bilingual_v1");
    assert.equal(c1.turns.length, 2);
    assert.equal(c1.turns[0].index, 1);
    assert.equal(c1.turns[0].turn_id, "msg_user_replay_01_t1");
    assert.equal(c1.turns[1].index, 2);
    assert.equal(c1.turns[1].turn_id, "msg_user_replay_01_t2");
    assert.equal(c1.turns[0].status, "completed");
    assert.equal(c1.turns[1].status, "completed");
    assert.deepEqual(c1.turns[0].scope, { type: "document", asset: "market-days.pdf" });
    assert.deepEqual(c1.turns[1].scope, { type: "page", asset: "market-days.pdf", page: 2 });
    assert.equal(c1.turns[0].conversation_id, c1.turns[1].conversation_id);
    assert.equal(c1.turns[0].citations[0].opened, true);

    const byId = new Map(result.observations.map((o) => [o.case_id, o]));
    assert.equal(byId.get("re_off_02_diagram_and_controls").turns[0].status, "completed");
    assert.equal(byId.get("re_off_03_missing_interactive_block").turns[0].status, "completed");
    assert.ok(
      byId
        .get("re_off_03_missing_interactive_block")
        .turns[0].browser_errors.some((e) => e.startsWith("missing_block:")),
    );
    assert.equal(byId.get("re_off_04_wrong_sentence_count").turns[0].status, "completed");
    assert.ok(
      byId
        .get("re_off_04_wrong_sentence_count")
        .turns[0].browser_errors.some((e) => e.startsWith("wrong_sentence_count:")),
    );
    assert.equal(byId.get("re_off_05_api_ok_empty_ui").turns[0].status, "completed");
    assert.ok(
      byId
        .get("re_off_05_api_ok_empty_ui")
        .turns[0].browser_errors.some((e) => e.startsWith("empty_ui:")),
    );
    assert.deepEqual(byId.get("re_off_06_technical_no_turns").turns, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("buildAssetCatalogIndex maps short aliases (light/market/water/survey/lab/lab2) and real versions via --assets or workspace", () => {
  const { assetMap, versionToAssetMap } = buildAssetCatalogIndex({
    assetCatalog: {
      lab: { document_id: "doc_lab", document_version_id: "ver_lab_v1", notebook_id: "nb_1", versions: ["ver_lab_v1"] },
      lab2: { document_id: "doc_lab", document_version_id: "ver_lab_v2", notebook_id: "nb_1", versions: ["ver_lab_v2"] },
    },
    workspaceDocuments: [
      { id: "d_light", notebook_id: "nb_1", status: "ready", title: "Light Wavelength", original_filename: "light-wavelength.pdf", latest_version_id: "ver_light_2" },
      { id: "d_market", notebook_id: "nb_1", status: "ready", title: "Market Days", original_filename: "market-days.pdf", latest_version_id: "ver_market_1" },
      { id: "d_water", notebook_id: "nb_1", status: "ready", title: "Water Cycle", original_filename: "water_cycle.pdf", latest_version_id: "ver_water_1" },
      { id: "d_survey", notebook_id: "nb_1", status: "ready", title: "Field Survey", original_filename: "survey-2026.pdf", latest_version_id: "ver_survey_1" },
    ],
    documentDetailsById: {
      d_light: { versions: [{ id: "ver_light_1" }, { id: "ver_light_2" }] },
    },
  });

  assert.equal(assetMap.get("lab")?.document_version_id, "ver_lab_v1");
  assert.equal(assetMap.get("lab2")?.document_version_id, "ver_lab_v2");
  assert.equal(assetMap.get("light")?.document_version_id, "ver_light_2");
  assert.equal(assetMap.get("market")?.document_version_id, "ver_market_1");
  assert.equal(assetMap.get("water")?.document_version_id, "ver_water_1");
  assert.equal(assetMap.get("survey")?.document_version_id, "ver_survey_1");
  assert.equal(versionToAssetMap.get("ver_light_1"), "light");
  assert.equal(versionToAssetMap.get("ver_light_2"), "light");
  assert.equal(versionToAssetMap.get("ver_lab_v1"), "lab");
  assert.equal(versionToAssetMap.get("ver_lab_v2"), "lab2");
});

test("resolveLiveActualScope never falls back to turnSpec.scope when receipt is missing or version unmapped", () => {
  const verMap = new Map([["ver_market_1", "market"]]);

  const missing = resolveLiveActualScope({ sentScope: null, versionToAssetMap: verMap });
  assert.deepEqual(missing.scope, { type: "none" });
  assert.ok(missing.error?.includes("missing_live_scope_receipt"));

  const unmapped = resolveLiveActualScope({
    sentScope: { type: "page", document_version_id: "ver_unknown_99", page_number: 3 },
    versionToAssetMap: verMap,
  });
  assert.deepEqual(unmapped.scope, { type: "page" });
  assert.ok(unmapped.error?.includes("unmapped_live_scope_version"));

  const valid = resolveLiveActualScope({
    sentScope: { type: "page", document_version_id: "ver_market_1", page_number: 2 },
    versionToAssetMap: verMap,
  });
  assert.equal(valid.error, null);
  assert.deepEqual(valid.scope, { type: "page", asset: "market", page: 2 });
});

test("resolveCaseAndTurnOracle maps case-level checks.actions and checks.blocks to exact turns without duplicating quiz/flashcard actions", () => {
  const caseSpec = {
    id: "case_py_oracle",
    asset: "market",
    turns: [
      { turn_id: "t1", query: "Tóm tắt doanh số tháng Tư kèm trích dẫn.", scope: { type: "document", asset: "market" } },
      { turn_id: "t2", query: "Đố mình một câu trắc nghiệm nhanh nhé.", scope: { type: "page", asset: "market", page: 2 } },
    ],
  };
  const pythonOracle = {
    case_py_oracle: {
      checks: {
        actions: ["open_citation", "answer_quiz", "reload"],
        blocks: ["quick_check"],
      },
    },
  };

  const t1Oracle = resolveCaseAndTurnOracle(pythonOracle, caseSpec, 1);
  const t2Oracle = resolveCaseAndTurnOracle(pythonOracle, caseSpec, 2);

  assert.deepEqual(t1Oracle.actions.map((a) => a.name), ["open_citation"]);
  assert.equal(t1Oracle.expected.required_blocks, undefined);

  assert.deepEqual(t2Oracle.actions.map((a) => a.name), ["answer_quiz", "reload"]);
  assert.deepEqual(t2Oracle.expected.required_blocks, [{ kind: "quick_check", count: 1 }]);
});

test("buildVerifiedCitationObservation verifies page/doc/version match and stores real source excerpt as anchor", () => {
  const verMap = new Map([["ver_market_1", "market"]]);
  const resolvedHit = {
    id: "cit_1",
    document_id: "doc_market",
    document_version_id: "ver_market_1",
    version_number: 1,
    page_number: 2,
    excerpt: "April sales reached 142 baskets across riverside stalls.",
    spans: [{ block_id: "blk_p2_1", source_sentence_id: "sent_p2_1", page_number: 2, rects: [] }],
  };

  const ok = buildVerifiedCitationObservation({
    resolvedCitation: resolvedHit,
    observed: { highlightPage: 2, documentId: "doc_market", versionNumber: 1 },
    versionToAssetMap: verMap,
  });
  assert.equal(ok.passed, true);
  assert.deepEqual(ok.citation, {
    asset: "market",
    page: 2,
    anchor: "April sales reached 142 baskets across riverside stalls.",
    opened: true,
  });

  const mismatch = buildVerifiedCitationObservation({
    resolvedCitation: resolvedHit,
    observed: { highlightPage: 1, documentId: "doc_market", versionNumber: 1 },
    versionToAssetMap: verMap,
  });
  assert.equal(mismatch.passed, false);
  assert.equal(mismatch.citation.opened, false);
  assert.ok(mismatch.actual.includes("page_mismatch:resolved=2,observed=1"));
});

test("reconcileLiveTurnFromServer preserves failed turn run_id and user turn_id when no assistant message exists", () => {
  const reconciled = reconcileLiveTurnFromServer({
    conversationId: "conv_live_err",
    postedTurnReceipt: {
      conversation_id: "conv_live_err",
      run_id: "run_failed_99",
      status: "running",
      sent_scope: { type: "page", document_version_id: "ver_market_1", page_number: 2 },
    },
    messages: [
      {
        id: "msg_user_prev",
        role: "user",
        scope: { type: "document", document_version_id: "ver_market_1" },
      },
      {
        id: "msg_user_failed_turn",
        role: "user",
        scope: { type: "page", document_version_id: "ver_market_1", page_number: 2 },
      },
    ],
    prevUserMessageIds: new Set(["msg_user_prev"]),
    prevAssistantMessageIds: new Set(),
    runDetail: {
      run_id: "run_failed_99",
      conversation_id: "conv_live_err",
      status: "failed",
    },
  });

  assert.equal(reconciled.conversation_id, "conv_live_err");
  assert.equal(reconciled.user_message_id, "msg_user_failed_turn");
  assert.equal(reconciled.run_id, "run_failed_99");
  assert.equal(reconciled.status, "failed");
  assert.equal(reconciled.has_assistant_message, false);
  assert.deepEqual(reconciled.sent_scope, {
    type: "page",
    document_version_id: "ver_market_1",
    page_number: 2,
  });
});

test("resolveSummarySectionsRequirement activates multi-citation mode ONLY when oracle requires summary_sections", () => {
  const oracle = {
    "R1-S01": {
      checks: {
        actions: ["open_citation"],
        summary_sections: [
          { id: "sec_intro", page: 1 },
          { id: "sec_findings", page: 3 },
        ],
      },
    },
    "R1-T02": {
      checks: {
        actions: ["open_citation"],
      },
    },
  };

  const s01Sections = resolveSummarySectionsRequirement(oracle, { id: "R1-S01" }, null);
  assert.equal(Array.isArray(s01Sections), true);
  assert.equal(s01Sections.length, 2);

  const t02Sections = resolveSummarySectionsRequirement(oracle, { id: "R1-T02" }, null);
  assert.equal(t02Sections, null);
});

test("multi-citation verification covers all summary_sections and catches wrong navigation / locator or only-first-citation", () => {
  const verMap = new Map([["ver_survey_1", "survey"]]);
  const summarySections = [
    { id: "sec_1", page: 1 },
    { id: "sec_2", page: 3 },
  ];

  const cit1Ok = buildVerifiedCitationObservation({
    resolvedCitation: {
      id: "cit_1",
      document_id: "doc_survey",
      document_version_id: "ver_survey_1",
      version_number: 1,
      page_number: 1,
      excerpt: "Section 1 introduces the coastal sampling frame.",
      spans: [{ block_id: "blk_p1_1", source_sentence_id: "s1", page_number: 1, rects: [] }],
    },
    observed: {
      highlightPage: 1,
      documentId: "doc_survey",
      versionNumber: 1,
      highlightBlockId: "blk_p1_1",
    },
    versionToAssetMap: verMap,
  });

  const cit2Ok = buildVerifiedCitationObservation({
    resolvedCitation: {
      id: "cit_2",
      document_id: "doc_survey",
      document_version_id: "ver_survey_1",
      version_number: 1,
      page_number: 3,
      excerpt: "Section 3 reports a 24% increase in station coverage.",
      spans: [{ block_id: "blk_p3_2", source_sentence_id: "s9", page_number: 3, rects: [] }],
    },
    observed: {
      highlightPage: 3,
      documentId: "doc_survey",
      versionNumber: 1,
      highlightBlockId: "blk_p3_2",
    },
    versionToAssetMap: verMap,
  });

  // 1. All unique section citations verified -> 1 canonical open_citation passed + per-citation proofs
  const allGood = summarizeMultiCitationVerification(
    [
      { citationId: "cit_1", ...cit1Ok },
      { citationId: "cit_2", ...cit2Ok },
    ],
    { summarySections },
  );
  assert.equal(allGood.passed, true);
  assert.equal(allGood.citations.length, 2);
  assert.equal(allGood.citations[0].opened, true);
  assert.equal(allGood.citations[1].opened, true);
  assert.ok(allGood.actual.includes("opened:2/2"));

  // 2. Regression: wrong navigation / wrong locator on second citation captured independently
  const cit2WrongNav = buildVerifiedCitationObservation({
    resolvedCitation: {
      id: "cit_2",
      document_id: "doc_survey",
      document_version_id: "ver_survey_1",
      version_number: 1,
      page_number: 3,
      excerpt: "Section 3 reports a 24% increase in station coverage.",
      spans: [{ block_id: "blk_p3_2", source_sentence_id: "s9", page_number: 3, rects: [] }],
    },
    observed: {
      highlightPage: 1,
      documentId: "doc_survey",
      versionNumber: 1,
      highlightBlockId: "blk_p1_1",
    },
    versionToAssetMap: verMap,
  });
  const wrongNav = summarizeMultiCitationVerification(
    [
      { citationId: "cit_1", ...cit1Ok },
      { citationId: "cit_2", ...cit2WrongNav },
    ],
    { summarySections },
  );
  assert.equal(wrongNav.passed, false);
  assert.equal(wrongNav.citations[0].opened, true);
  assert.equal(wrongNav.citations[1].opened, false);
  assert.ok(wrongNav.actual.includes("page_mismatch:resolved=3,observed=1"));
  assert.ok(wrongNav.actual.includes("locator_mismatch:resolved=blk_p3_2,observed=blk_p1_1"));

  // 2b. Regression: click does not render any highlight locator even though toolbar is already on the same page
  const cit1NoHighlight = buildVerifiedCitationObservation({
    resolvedCitation: {
      id: "cit_1",
      document_id: "doc_survey",
      document_version_id: "ver_survey_1",
      version_number: 1,
      page_number: 1,
      excerpt: "Section 1 introduces the coastal sampling frame.",
      spans: [{ block_id: "blk_p1_1", source_sentence_id: "s1", page_number: 1, rects: [[0.1, 0.2, 0.8, 0.25]] }],
    },
    observed: {
      highlightPage: null,
      toolbarPage: 1,
      documentId: "doc_survey",
      versionNumber: 1,
      highlightBlockId: null,
      highlightBlockIds: [],
      requireHighlight: true,
    },
    versionToAssetMap: verMap,
  });
  assert.equal(cit1NoHighlight.passed, false);
  assert.equal(cit1NoHighlight.citation.opened, false);
  assert.ok(cit1NoHighlight.actual.includes("missing_highlight_locator"));

  // 3. Regression: only first citation clicked when oracle requires coverage across 2 summary_sections
  const onlyFirst = summarizeMultiCitationVerification(
    [{ citationId: "cit_1", ...cit1Ok }],
    { summarySections },
  );
  assert.equal(onlyFirst.passed, false);
  assert.equal(onlyFirst.citations.length, 1);
  assert.equal(onlyFirst.citations[0].opened, true);
  assert.ok(onlyFirst.actual.includes("uncovered_section_2:expected_page=3"));

  // Same check when summary_sections lists unnamed string sections (no explicit page numbers)
  const onlyFirstUnnamed = summarizeMultiCitationVerification(
    [{ citationId: "cit_1", ...cit1Ok }],
    { summarySections: ["overview", "findings"] },
  );
  assert.equal(onlyFirstUnnamed.passed, false);
  assert.ok(onlyFirstUnnamed.actual.includes("insufficient_section_coverage:opened_unique=1,required_sections=2"));
});

test("A01 live selection scope canonicalization: correct DOM/ref + authorized source block attests page and confirmed complete text", () => {
  const verMap = new Map([["ver_light_1", "light"]]);
  const blockText =
    "Dispersion occurs because glass bends shorter wavelengths more strongly. White light separates into a continuous spectrum when passing through a prism.";
  const targetSentence =
    "White light separates into a continuous spectrum when passing through a prism.";

  assert.equal(matchCompleteTextInSource(blockText, targetSentence), targetSentence);
  // Word-boundary guard: partial token inside a word must NOT pass as complete text
  assert.equal(matchCompleteTextInSource("Sunlight warms the prism.", "light"), null);

  const ok = resolveLiveActualScope({
    sentScope: {
      type: "selection",
      document_version_id: "ver_light_1",
      selection: [{ block_id: "blk_light_p3_2", source_sentence_id: null }],
    },
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 3,
        dom_text: blockText,
        is_source_text: true,
        pressed: true,
      },
      sourceBlock: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 3,
        text: blockText,
      },
      observedReaderPage: 3,
      declaredAnchor: targetSentence,
    },
  });

  assert.equal(ok.error, null);
  assert.deepEqual(ok.scope, {
    type: "selection",
    asset: "light",
    page: 3,
    anchor: targetSentence,
  });
});

test("A01 live selection scope regressions: forged/stale DOM locator, wrong page/version, and missing actual anchor all fail without falling back to expected scope", () => {
  const verMap = new Map([["ver_light_1", "light"]]);
  const sentScope = {
    type: "selection",
    document_version_id: "ver_light_1",
    selection: [{ block_id: "blk_light_p3_2", source_sentence_id: null }],
  };
  const validSourceBlock = {
    document_version_id: "ver_light_1",
    block_id: "blk_light_p3_2",
    source_sentence_id: null,
    page_number: 3,
    text: "White light separates into a continuous spectrum when passing through a prism.",
  };
  const declaredAnchor =
    "White light separates into a continuous spectrum when passing through a prism.";

  // 1. Stale / forged DOM locator (different block_id or not pressed)
  const staleDom = resolveLiveActualScope({
    sentScope,
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p1_0",
        source_sentence_id: null,
        page_number: 3,
        dom_text: validSourceBlock.text,
        is_source_text: true,
        pressed: true,
      },
      sourceBlock: validSourceBlock,
      observedReaderPage: 3,
      declaredAnchor,
    },
  });
  assert.ok(staleDom.error?.includes("selection_dom_block_mismatch"));
  assert.notEqual(staleDom.scope.anchor, declaredAnchor);

  const unpressedDom = resolveLiveActualScope({
    sentScope,
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 3,
        dom_text: "Forged DOM text unrelated to source block",
        is_source_text: true,
        pressed: false,
      },
      sourceBlock: validSourceBlock,
      observedReaderPage: 3,
      declaredAnchor,
    },
  });
  assert.ok(unpressedDom.error?.includes("selection_dom_not_pressed"));
  assert.ok(unpressedDom.error?.includes("selection_dom_text_mismatch_against_source_api"));
  assert.notEqual(unpressedDom.scope.anchor, declaredAnchor);

  // 2. Wrong page (DOM/Reader page conflicts with authorized source block page) & wrong version
  const wrongPage = resolveLiveActualScope({
    sentScope,
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 2,
        dom_text: validSourceBlock.text,
        is_source_text: true,
        pressed: true,
      },
      sourceBlock: validSourceBlock,
      observedReaderPage: 2,
      declaredAnchor,
    },
  });
  assert.ok(wrongPage.error?.includes("selection_page_mismatch:source=3,dom=2"));
  assert.equal(wrongPage.scope.page, undefined);
  assert.notEqual(wrongPage.scope.anchor, declaredAnchor);

  const wrongVersion = resolveLiveActualScope({
    sentScope,
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_old",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 3,
        dom_text: validSourceBlock.text,
        is_source_text: true,
        pressed: true,
      },
      sourceBlock: { ...validSourceBlock, document_version_id: "ver_light_old" },
      observedReaderPage: 3,
      declaredAnchor,
    },
  });
  assert.ok(wrongVersion.error?.includes("selection_dom_version_mismatch"));
  assert.ok(wrongVersion.error?.includes("selection_source_version_mismatch"));
  assert.notEqual(wrongVersion.scope.anchor, declaredAnchor);

  // 3. Missing actual anchor (declared sentence not in selected source block, or empty source text)
  const anchorNotInBlock = resolveLiveActualScope({
    sentScope,
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 3,
        dom_text: "A completely different paragraph from page 3.",
        is_source_text: true,
        pressed: true,
      },
      sourceBlock: {
        ...validSourceBlock,
        text: "A completely different paragraph from page 3.",
      },
      observedReaderPage: 3,
      declaredAnchor,
    },
  });
  assert.ok(anchorNotInBlock.error?.includes("selection_declared_anchor_not_confirmed_in_source"));
  assert.notEqual(anchorNotInBlock.scope.anchor, declaredAnchor);

  const missingSourceText = resolveLiveActualScope({
    sentScope,
    versionToAssetMap: verMap,
    selectionAttestation: {
      domLocator: {
        document_version_id: "ver_light_1",
        block_id: "blk_light_p3_2",
        source_sentence_id: null,
        page_number: 3,
        dom_text: null,
        is_source_text: false,
        pressed: true,
      },
      sourceBlock: null,
      observedReaderPage: 3,
      declaredAnchor,
    },
  });
  assert.ok(missingSourceText.error?.includes("missing_actual_selection_source_text"));
  assert.notEqual(missingSourceText.scope.anchor, declaredAnchor);
});

test("C04 reload & return_to_reader hydration checks: pass when exact messages + quiz persist, and fail on 0 messages, wrong conversation, missing interactive block, or unexpected new turns", () => {
  const expectedConvId = "conv_c04_1";
  const expectedPath = `/app/chat/${expectedConvId}`;
  const expectedMsgIds = ["msg_asst_1", "msg_asst_2"];
  const expectedBlockIds = ["check"];
  const expectedInteractiveKinds = ["quick_check"];

  // 1. Healthy reload hydration
  const reloadOk = verifyReloadHydration({
    expectedPathname: expectedPath,
    expectedConversationId: expectedConvId,
    expectedAssistantMessageIds: expectedMsgIds,
    expectedBlockIds,
    expectedInteractiveKinds,
    observed: {
      pathname: expectedPath,
      assistantMessageIds: ["msg_asst_1", "msg_asst_2"],
      blockIds: ["b1", "b2", "check"],
      interactiveBlockIdsByKind: { quick_check: ["check"] },
    },
    turnsPostedDelta: 0,
  });
  assert.equal(reloadOk.passed, true);
  assert.ok(reloadOk.actual.includes("assistant_messages=2"));

  // 2. Regression: 0 messages before hydration (previously false-passed via count >= 0)
  const reloadZero = verifyReloadHydration({
    expectedPathname: expectedPath,
    expectedConversationId: expectedConvId,
    expectedAssistantMessageIds: expectedMsgIds,
    expectedBlockIds,
    expectedInteractiveKinds,
    observed: {
      pathname: expectedPath,
      assistantMessageIds: [],
      blockIds: [],
      interactiveBlockIdsByKind: { quick_check: [] },
    },
    turnsPostedDelta: 0,
  });
  assert.equal(reloadZero.passed, false);
  assert.ok(reloadZero.actual.includes("reload_zero_assistant_messages"));
  assert.ok(reloadZero.actual.includes("reload_missing_interactive_block:quick_check"));

  // 3. Regression: wrong conversation after reload
  const reloadWrongConv = verifyReloadHydration({
    expectedPathname: expectedPath,
    expectedConversationId: expectedConvId,
    expectedAssistantMessageIds: expectedMsgIds,
    expectedBlockIds,
    expectedInteractiveKinds,
    observed: {
      pathname: "/app/chat/conv_other_99",
      assistantMessageIds: ["msg_other_1"],
      blockIds: ["b1"],
      interactiveBlockIdsByKind: { quick_check: [] },
    },
    turnsPostedDelta: 0,
  });
  assert.equal(reloadWrongConv.passed, false);
  assert.ok(reloadWrongConv.actual.includes("reload_path_mismatch"));
  assert.ok(reloadWrongConv.actual.includes("reload_conversation_mismatch"));
  assert.ok(reloadWrongConv.actual.includes("reload_missing_assistant_messages:msg_asst_1,msg_asst_2"));

  // 4. Regression: messages hydrated but persisted quick_check card is missing
  const reloadMissingQuiz = verifyReloadHydration({
    expectedPathname: expectedPath,
    expectedConversationId: expectedConvId,
    expectedAssistantMessageIds: expectedMsgIds,
    expectedBlockIds,
    expectedInteractiveKinds,
    observed: {
      pathname: expectedPath,
      assistantMessageIds: ["msg_asst_1", "msg_asst_2"],
      blockIds: ["b1", "b2"],
      interactiveBlockIdsByKind: { quick_check: [] },
    },
    turnsPostedDelta: 0,
  });
  assert.equal(reloadMissingQuiz.passed, false);
  assert.ok(reloadMissingQuiz.actual.includes("reload_missing_blocks:check"));
  assert.ok(reloadMissingQuiz.actual.includes("reload_missing_interactive_block:quick_check"));

  // 5. Healthy return_to_reader hydration (same doc route + reopened compact chat + exact messages & quiz + 0 new turns)
  const returnOk = verifyReturnToReaderHydration({
    expectedDocumentId: "doc_light",
    expectedNotebookId: "nb_1",
    expectedConversationId: expectedConvId,
    expectedAssistantMessageIds: expectedMsgIds,
    expectedBlockIds,
    expectedInteractiveKinds,
    observed: {
      pathname: "/app/notebooks/nb_1/documents/doc_light",
      chatPanelOpen: true,
      assistantMessageIds: ["msg_asst_1", "msg_asst_2"],
      blockIds: ["b1", "b2", "check"],
      interactiveBlockIdsByKind: { quick_check: ["check"] },
    },
    turnsPostedDelta: 0,
  });
  assert.equal(returnOk.passed, true);

  // 6. Return-to-reader regressions: wrong doc route, 0 messages / wrong conv, missing interactive block, unexpected new turn
  const returnBad = verifyReturnToReaderHydration({
    expectedDocumentId: "doc_light",
    expectedNotebookId: "nb_1",
    expectedConversationId: expectedConvId,
    expectedAssistantMessageIds: expectedMsgIds,
    expectedBlockIds,
    expectedInteractiveKinds,
    observed: {
      pathname: "/app/notebooks/nb_1/documents/doc_wrong",
      chatPanelOpen: true,
      activeConversationId: "conv_wrong",
      assistantMessageIds: [],
      blockIds: [],
      interactiveBlockIdsByKind: { quick_check: [] },
    },
    turnsPostedDelta: 1,
  });
  assert.equal(returnBad.passed, false);
  assert.ok(returnBad.actual.includes("unexpected_turn_post_during_return:delta=1"));
  assert.ok(returnBad.actual.includes("return_doc_route_mismatch:expected=doc_light,actual=doc_wrong"));
  assert.ok(returnBad.actual.includes("return_conversation_mismatch:expected=conv_c04_1,actual=conv_wrong"));
  assert.ok(returnBad.actual.includes("return_zero_assistant_messages"));
  assert.ok(returnBad.actual.includes("return_missing_interactive_block:quick_check"));
});

test("R1-P01 multi-quiz / multi-flashcard expansion binds each action to distinct card_index without altering canonical action schema", () => {
  const p01Case = {
    id: "R1-P01",
    asset: "light",
    turns: [
      { turn_id: "t1", query: "Tạo 5 câu trắc nghiệm nhanh về ánh sáng và màu sắc.", scope: { type: "document", asset: "light" } },
    ],
  };
  const p01Oracle = {
    "R1-P01": {
      checks: {
        actions: ["answer_quiz"],
        blocks: { quick_check: 5 },
      },
    },
  };
  const resolved = resolveCaseAndTurnOracle(p01Oracle, p01Case, 1);
  assert.equal(resolved.actions.length, 5);
  assert.deepEqual(
    resolved.actions.map((a) => a.card_index),
    [0, 1, 2, 3, 4],
  );
  assert.deepEqual(
    resolved.actions.map((a) => a.name),
    ["answer_quiz", "answer_quiz", "answer_quiz", "answer_quiz", "answer_quiz"],
  );
  assert.deepEqual(resolved.expected.required_blocks, [{ kind: "quick_check", count: 5 }]);

  // Canonical observation record must keep only { name, passed, expected, actual }
  const turnObs = evaluateTurnObservation({
    turnSpec: p01Case.turns[0],
    oracleSpec: resolved,
    turnIndex: 1,
    defaultAsset: "light",
    actualScope: { type: "document", asset: "light" },
    apiReceipt: { status: "completed", user_message_id: "u1", run_id: "r1", conversation_id: "c1" },
    domSnapshot: {
      rendered_text: "Năm câu hỏi kiểm tra nhanh.",
      blocks: [
        { kind: "text" },
        { kind: "quick_check" },
        { kind: "quick_check" },
        { kind: "quick_check" },
        { kind: "quick_check" },
        { kind: "quick_check" },
      ],
    },
    actions: resolved.actions.map((a) => ({
      ...a,
      passed: true,
      expected: "ok",
      actual: `check_${a.card_index + 1}:correct`,
    })),
  });
  assert.equal(turnObs.actions.length, 5);
  for (const act of turnObs.actions) {
    assert.deepEqual(Object.keys(act).sort(), ["actual", "expected", "name", "passed"]);
  }

  // Flashcard multi-block expansion also maps to distinct card indices
  const fcOracle = {
    "R1-FC": {
      checks: {
        actions: ["reveal_flashcard"],
        blocks: [{ kind: "flashcard", count: 3 }],
      },
    },
  };
  const fcResolved = resolveCaseAndTurnOracle(
    fcOracle,
    { id: "R1-FC", asset: "light", turns: [{ turn_id: "t1", query: "Tạo 3 thẻ ghi nhớ.", scope: { type: "document", asset: "light" } }] },
    1,
  );
  assert.deepEqual(
    fcResolved.actions.map((a) => a.card_index),
    [0, 1, 2],
  );
});

test("R1-P01 opt-in supplemental quiz reload evidence: default OFF, verifies 5 distinct quiz block IDs, reports UI selection reset explicitly, and writes append-only", () => {
  // 1. Strictly opt-in: default CLI opts keep check OFF
  const defaultOpts = parseCliArgs([]);
  assert.equal(
    shouldRunQuizReloadEvidenceCheck({ caseId: "R1-P01", opts: defaultOpts, distinctQuizBlockCount: 5 }),
    false,
  );

  // Enabled for R1-P01 by default when output path is supplied
  const optInOpts = parseCliArgs(["--quiz-reload-evidence-out=/tmp/p01.jsonl"]);
  assert.equal(
    shouldRunQuizReloadEvidenceCheck({ caseId: "R1-P01", opts: optInOpts, distinctQuizBlockCount: 5 }),
    true,
  );
  assert.equal(
    shouldRunQuizReloadEvidenceCheck({ caseId: "R1-T02", opts: optInOpts, distinctQuizBlockCount: 0 }),
    false,
  );

  // Data-driven auto mode triggers only when distinct quiz blocks >= minBlocks
  const autoOpts = parseCliArgs([
    "--quiz-reload-evidence-dir=/tmp/qr",
    "--quiz-reload-cases=auto",
    "--quiz-reload-min-blocks=5",
  ]);
  assert.equal(
    shouldRunQuizReloadEvidenceCheck({ caseId: "CUSTOM-QUIZ", opts: autoOpts, distinctQuizBlockCount: 5 }),
    true,
  );
  assert.equal(
    shouldRunQuizReloadEvidenceCheck({ caseId: "CUSTOM-QUIZ", opts: autoOpts, distinctQuizBlockCount: 4 }),
    false,
  );

  // 2. Healthy 5-quiz reload + return + post-reload wrong/correct feedback + zero new requests
  const quizIds = ["check_1", "check_2", "check_3", "check_4", "check_5"];
  const goodRecord = buildQuizReloadEvidenceRecord({
    caseId: "R1-P01",
    fingerprint: "fp_p01_v1",
    kind: "live_reader",
    expectedMinDistinctQuizBlocks: 5,
    expectedDocumentId: "doc_light",
    expectedNotebookId: "nb_1",
    conversationId: "conv_p01",
    assistantMessageId: "msg_asst_p01",
    persistedMessagesCheck: {
      ok: true,
      assistantMessageIdPresent: true,
      distinctQuizBlockIds: quizIds,
    },
    beforeReload: {
      pathname: "/app/chat/conv_p01",
      assistantMessageIdPresent: true,
      distinctQuizBlockIds: quizIds,
    },
    afterReload: {
      expectedPathname: "/app/chat/conv_p01",
      pathname: "/app/chat/conv_p01",
      assistantMessageIds: ["msg_asst_p01"],
      blockIds: ["b1", ...quizIds],
      distinctQuizBlockIds: quizIds,
      interactiveBlockIdsByKind: { quick_check: quizIds },
    },
    returnToReader: {
      pathname: "/app/notebooks/nb_1/documents/doc_light",
      chatPanelOpen: true,
      assistantMessageIds: ["msg_asst_p01"],
      blockIds: ["b1", ...quizIds],
      distinctQuizBlockIds: quizIds,
      interactiveBlockIdsByKind: { quick_check: quizIds },
    },
    postReloadFeedbackCheck: {
      blockId: "check_1",
      wrongFeedbackObserved: true,
      correctFeedbackObserved: true,
      retryWorked: true,
    },
    uiSelectionPersistence: {
      initialFeedbackCountAfterReload: 0,
      initialProgressAttemptedAfterReload: 0,
      localSelectionsResetOnReload: true,
    },
    turnsPostedDelta: 0,
    extraApiPostDelta: 0,
  });

  assert.equal(goodRecord.schema, QUIZ_RELOAD_EVIDENCE_SCHEMA);
  assert.equal(goodRecord.passed, true);
  assert.equal(goodRecord.persisted_messages_endpoint.distinct_quiz_block_count, 5);
  assert.equal(goodRecord.after_reload.exact_block_ids_match_persisted, true);
  assert.equal(goodRecord.after_reload.exact_block_ids_match_before_reload, true);
  assert.equal(goodRecord.return_to_reader.passed, true);
  assert.equal(goodRecord.post_reload_feedback_check.passed, true);
  assert.equal(goodRecord.ui_selection_persistence.server_blocks_persisted, true);
  assert.equal(goodRecord.ui_selection_persistence.local_selections_reset_on_reload, true);
  assert.equal(goodRecord.network_invariants.zero_new_requests, true);

  // 3. Failure regressions: fewer than 5 restored quiz blocks, block ID mismatch, missing feedback, extra POST
  const badRecord = buildQuizReloadEvidenceRecord({
    caseId: "R1-P01",
    fingerprint: "fp_p01_v1",
    kind: "live_reader",
    expectedMinDistinctQuizBlocks: 5,
    expectedDocumentId: "doc_light",
    conversationId: "conv_p01",
    assistantMessageId: "msg_asst_p01",
    persistedMessagesCheck: {
      ok: true,
      assistantMessageIdPresent: true,
      distinctQuizBlockIds: quizIds,
    },
    beforeReload: {
      pathname: "/app/chat/conv_p01",
      assistantMessageIdPresent: true,
      distinctQuizBlockIds: quizIds,
    },
    afterReload: {
      expectedPathname: "/app/chat/conv_p01",
      pathname: "/app/chat/conv_p01",
      assistantMessageIds: ["msg_asst_p01"],
      blockIds: ["b1", "check_1", "check_2", "check_3"],
      distinctQuizBlockIds: ["check_1", "check_2", "check_3"],
      interactiveBlockIdsByKind: { quick_check: ["check_1", "check_2", "check_3"] },
    },
    postReloadFeedbackCheck: {
      blockId: "check_1",
      wrongFeedbackObserved: true,
      correctFeedbackObserved: false,
      retryWorked: true,
    },
    turnsPostedDelta: 0,
    extraApiPostDelta: 1,
  });
  assert.equal(badRecord.passed, false);
  assert.equal(badRecord.after_reload.exact_block_ids_match_persisted, false);
  assert.equal(badRecord.network_invariants.zero_new_requests, false);
  assert.ok(badRecord.errors.some((e) => e.includes("after_reload_insufficient_distinct_quiz_blocks")));
  assert.ok(badRecord.errors.some((e) => e.includes("post_reload_correct_feedback_not_observed")));
  assert.ok(badRecord.errors.some((e) => e.includes("unexpected_api_post_during_quiz_reload_check")));

  // 4. Schema guard rejects disallowed raw provider response fields
  assert.throws(
    () => validateQuizReloadEvidenceRecord({ ...goodRecord, raw_provider_response: "{}" }),
    /Unexpected top-level key/,
  );

  // 5. Append-only writer: .jsonl appends without clobbering, existing .json creates unique sibling
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lexora-quiz-reload-ev-"));
  try {
    const jsonlPath = path.join(tmpDir, "evidence.jsonl");
    appendQuizReloadEvidence({ quizReloadEvidenceOut: jsonlPath }, goodRecord);
    appendQuizReloadEvidence({ quizReloadEvidenceOut: jsonlPath }, badRecord);
    const lines = fs.readFileSync(jsonlPath, "utf8").trim().split("\n");
    assert.equal(lines.length, 2);
    assert.equal(JSON.parse(lines[0]).passed, true);
    assert.equal(JSON.parse(lines[1]).passed, false);

    const jsonPath = path.join(tmpDir, "p01.json");
    const firstWrite = appendQuizReloadEvidence({ quizReloadEvidenceOut: jsonPath }, goodRecord);
    const secondWrite = appendQuizReloadEvidence({ quizReloadEvidenceOut: jsonPath }, badRecord);
    assert.equal(firstWrite[0], jsonPath);
    assert.notEqual(secondWrite[0], jsonPath);
    assert.equal(JSON.parse(fs.readFileSync(jsonPath, "utf8")).passed, true);
    assert.equal(JSON.parse(fs.readFileSync(secondWrite[0], "utf8")).passed, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
