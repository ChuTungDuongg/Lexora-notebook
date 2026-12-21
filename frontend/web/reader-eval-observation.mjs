/**
 * Lexora Reader Evaluation — Browser Observation Contract (reader-observation.v1)
 *
 * Strictly aligned with `docs/reader-evaluation.md` and Codex Python consumer:
 * - Canonical per-case observation:
 *   `{ schema: "reader-observation.v1", case_id, fingerprint, kind, turns }`
 * - `kind`: "offline" | "replay" | "live_api" | "live_reader"
 * - `fingerprint`: supplied strictly by plan / case input (NEVER inferred from UI)
 * - `turns`: 1-based `index` (1, 2, ...), empty array `[]` for technical cases without turns
 * - `turn.turn_id`: user message ID (`user_message_id` from `/messages` / server turn) when available
 * - `turn.status`: REAL terminal status from `/runs` (NEVER overwritten with UI-only labels;
 *   UI regressions such as `empty_ui`, `missing_block`, `wrong_sentence_count` are recorded in
 *   `turn.browser_errors` and `turn.actions` so API status stays aligned 1-to-1 with server receipts)
 * - `turn.scope`: `{ type, asset?, page?, anchor? }` with NO redundant `null` keys
 * - `turn.actions`: `[{ name, passed, expected, actual }]` with string `expected` & `actual`
 * - `turn.citations`: `[{ asset, page, anchor, opened }]`
 * - `turn.evidence`: array of relative sanitized file paths per turn (NEVER cookies, tokens, or HAR)
 */

import path from "node:path";

export const OBSERVATION_SCHEMA = "reader-observation.v1";
export const QUIZ_RELOAD_EVIDENCE_SCHEMA = "reader-quiz-reload-evidence.v1";

export const VALID_OBSERVATION_KINDS = Object.freeze([
  "offline",
  "replay",
  "live_api",
  "live_reader",
]);

const VALID_KIND_SET = new Set(VALID_OBSERVATION_KINDS);

export const STANDARD_ACTION_NAMES = Object.freeze([
  "answer_quiz",
  "reveal_flashcard",
  "inspect_diagram",
  "open_citation",
  "expand_chat",
  "reload",
  "return_to_reader",
  "switch_version",
  "select_passage",
]);

const STANDARD_ACTION_SET = new Set(STANDARD_ACTION_NAMES);

/** Real terminal statuses from `/api/chat/runs/{id}` (plus skipped/error for unrun turns). */
export const VALID_RUN_TERMINAL_STATUSES = Object.freeze([
  "completed",
  "failed",
  "cancelled",
  "insufficient_evidence",
  "error",
  "skipped",
]);

const VALID_STATUS_SET = new Set(VALID_RUN_TERMINAL_STATUSES);

const SENSITIVE_PATTERNS = [
  { re: /(authorization\s*[:=]\s*)(bearer\s+)?[A-Za-z0-9._~+/=-]{8,}/gi, rep: "$1[REDACTED]" },
  { re: /\bbearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, rep: "Bearer [REDACTED]" },
  { re: /(set-cookie|cookie)\s*[:=]\s*[^\r\n;]+(?:;\s*[^\r\n]+)*/gi, rep: "$1: [REDACTED]" },
  { re: /\b(lexora_session|session_id|csrf_token|x-csrf-token|access_token|refresh_token|id_token)\s*[:=]\s*["']?[^"'\s,;}{]+["']?/gi, rep: "$1=[REDACTED]" },
  { re: /\b(sk-[A-Za-z0-9_-]{12,}|AIza[0-9A-Za-z_-]{20,}|ghp_[A-Za-z0-9]{20,})\b/g, rep: "[REDACTED_KEY]" },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, rep: "[REDACTED_JWT]" },
];

export function redactSensitiveText(input) {
  if (input === null || input === undefined) return "";
  let out = String(input);
  for (const { re, rep } of SENSITIVE_PATTERNS) {
    out = out.replace(re, rep);
  }
  return out;
}

/**
 * Normalizes an evidence path to a safe relative forward-slash path.
 * Rejects `.har` files and strips any absolute host path prefix.
 */
export function sanitizeEvidencePath(rawPath, baseDir = "") {
  if (!rawPath || typeof rawPath !== "string") return null;
  let cleaned = redactSensitiveText(rawPath.trim());
  if (!cleaned) return null;
  if (/\.har$/i.test(cleaned)) {
    throw new Error("Raw HAR evidence is strictly forbidden by reader-observation.v1");
  }
  if (baseDir && path.isAbsolute(cleaned)) {
    const rel = path.relative(baseDir, cleaned);
    if (rel && !rel.startsWith("..") && !path.isAbsolute(rel)) {
      cleaned = rel;
    } else {
      cleaned = path.basename(cleaned);
    }
  } else if (path.isAbsolute(cleaned)) {
    cleaned = path.basename(cleaned);
  }
  return cleaned.replace(/\\/g, "/");
}

/**
 * Resolves `fingerprint` strictly from plan / case input / explicit CLI flag.
 * NEVER hashes or infers fingerprint from rendered UI.
 */
export function resolveCaseFingerprint(caseSpec, plan = null, cliFingerprint = null) {
  if (plan && typeof plan === "object") {
    if (
      plan.fingerprints &&
      typeof plan.fingerprints === "object" &&
      typeof plan.fingerprints[caseSpec.id] === "string" &&
      plan.fingerprints[caseSpec.id].trim()
    ) {
      return plan.fingerprints[caseSpec.id].trim();
    }
    if (Array.isArray(plan.cases)) {
      const matched = plan.cases.find(
        (c) => c && (c.id === caseSpec.id || c.case_id === caseSpec.id),
      );
      if (matched && typeof matched.fingerprint === "string" && matched.fingerprint.trim()) {
        return matched.fingerprint.trim();
      }
    }
    if (typeof plan.fingerprint === "string" && plan.fingerprint.trim()) {
      return plan.fingerprint.trim();
    }
  }
  if (typeof caseSpec?.fingerprint === "string" && caseSpec.fingerprint.trim()) {
    return caseSpec.fingerprint.trim();
  }
  if (typeof cliFingerprint === "string" && cliFingerprint.trim()) {
    return cliFingerprint.trim();
  }
  return null;
}

/**
 * Aggregates rendered blocks into `[{ kind, count }]` preserving first-seen order.
 */
export function aggregateBlocks(rawBlocks) {
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) return [];
  const counts = new Map();
  for (const item of rawBlocks) {
    if (!item) continue;
    if (typeof item === "string") {
      const kind = item.trim();
      if (!kind) continue;
      counts.set(kind, (counts.get(kind) || 0) + 1);
      continue;
    }
    if (typeof item === "object" && typeof item.kind === "string" && item.kind.trim()) {
      const kind = item.kind.trim();
      const inc =
        typeof item.count === "number" && Number.isInteger(item.count) && item.count > 0
          ? item.count
          : 1;
      counts.set(kind, (counts.get(kind) || 0) + inc);
    }
  }
  return Array.from(counts.entries()).map(([kind, count]) => ({ kind, count }));
}

/**
 * Counts sentences in Vietnamese/English prose, avoiding splits on decimals,
 * common abbreviations ("Tr.2", "p.2", "v1.0", "e.g."), and inline citations ("[1]").
 */
export function countSentences(text) {
  if (typeof text !== "string") return 0;
  const cleaned = text
    .replace(/\[\d{1,3}\]/g, "")
    .replace(/\b(e\.g|i\.e|vs|Dr|Mr|Mrs|Ms|Prof|Tr|tr|p|pp|Fig|No)\./g, "$1")
    .replace(/(\d)\.(\d)/g, "$1_$2")
    .replace(/\bv(\d+)\.(\d+)/gi, "v$1_$2")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return 0;
  const segments = cleaned
    .split(/(?:[.!?…]+(?:\s+|$))+/)
    .map((s) => s.trim())
    .filter((s) => /[A-Za-z0-9\u00C0-\u024F\u1E00-\u1EFF]/.test(s));
  return segments.length;
}

/**
 * Normalizes scope for canonical `reader-observation.v1` WITHOUT redundant `null` keys.
 * Allowed canonical keys: `type`, `asset`, `page`, `anchor` (omit absent/null fields).
 */
export function normalizeScopeForObservation(scopeSpec, defaultAsset = null) {
  const s = scopeSpec && typeof scopeSpec === "object" ? scopeSpec : {};
  const type = typeof s.type === "string" && s.type.trim() ? s.type.trim() : "none";
  const asset =
    typeof s.asset === "string" && s.asset.trim()
      ? s.asset.trim()
      : type === "none" || type === "library" || type === "owned_library"
        ? null
        : typeof defaultAsset === "string" && defaultAsset.trim()
          ? defaultAsset.trim()
          : null;
  const page =
    typeof s.page === "number" && Number.isInteger(s.page) && s.page > 0
      ? s.page
      : typeof s.page_number === "number" && Number.isInteger(s.page_number) && s.page_number > 0
        ? s.page_number
        : null;
  const anchor =
    typeof s.anchor === "string" && s.anchor.trim() ? s.anchor.trim() : null;

  const out = { type };
  if (asset !== null) out.asset = asset;
  if (page !== null) out.page = page;
  if (anchor !== null) out.anchor = anchor;
  return out;
}

/**
 * Maps an input scope `{ type, asset, page?, anchor? }` to the Lexora Chat API scope payload
 * using approved workspace assets.
 */
export function mapScopeToApiPayload(scopeSpec, assetMap, defaultAsset = null) {
  const norm = normalizeScopeForObservation(scopeSpec, defaultAsset);
  const lookupAsset = (assetName) => {
    if (!assetName || !assetMap) return null;
    return assetMap.get(assetName.trim().toLowerCase()) || null;
  };

  if (norm.type === "none") return { apiScope: { type: "none" }, resolvedAsset: null };
  if (norm.type === "owned_library") {
    return { apiScope: { type: "owned_library" }, resolvedAsset: null };
  }
  if (norm.type === "library") {
    return { apiScope: { type: "library" }, resolvedAsset: null };
  }

  const matched = lookupAsset(norm.asset);
  if (!matched) {
    return {
      apiScope: null,
      resolvedAsset: null,
      error: `Asset not found in approved workspace: ${norm.asset ?? "<missing>"}`,
    };
  }

  if (norm.type === "document") {
    return {
      apiScope: {
        type: "document",
        document_version_id: matched.document_version_id,
      },
      resolvedAsset: matched,
    };
  }
  if (norm.type === "page") {
    return {
      apiScope: {
        type: "page",
        document_version_id: matched.document_version_id,
        page_number: norm.page ?? 1,
      },
      resolvedAsset: matched,
    };
  }
  if (norm.type === "selection") {
    return {
      apiScope: {
        type: "selection",
        document_version_id: matched.document_version_id,
        selection: norm.anchor
          ? [{ block_id: norm.anchor, source_sentence_id: null }]
          : [],
      },
      resolvedAsset: matched,
    };
  }
  if (norm.type === "notebook") {
    return {
      apiScope: {
        type: "notebook",
        ids: [matched.notebook_id],
      },
      resolvedAsset: matched,
    };
  }
  if (norm.type === "document_versions") {
    return {
      apiScope: {
        type: "document_versions",
        ids: [matched.document_version_id],
      },
      resolvedAsset: matched,
    };
  }
  return {
    apiScope: null,
    resolvedAsset: matched,
    error: `Unsupported scope type: ${norm.type}`,
  };
}

const KNOWN_ASSET_ALIASES = Object.freeze([
  "light",
  "market",
  "water",
  "survey",
  "lab2",
  "lab",
]);

function normalizeStem(filenameOrTitle) {
  if (typeof filenameOrTitle !== "string") return "";
  return filenameOrTitle
    .trim()
    .toLowerCase()
    .replace(/\.pdf$/i, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function inferAliasFromDoc(doc) {
  const filenameStem = normalizeStem(doc?.original_filename || "");
  const titleStem = normalizeStem(doc?.title || "");
  const combined = `${filenameStem} ${titleStem}`.trim();
  const tokens = combined.split(/\s+/).filter(Boolean);
  // Check exact token match first so "lab2" never collapses into "lab"
  for (const alias of KNOWN_ASSET_ALIASES) {
    if (tokens.includes(alias)) return alias;
  }
  if (filenameStem) {
    const firstToken = filenameStem.split(/\s+/)[0];
    if (firstToken) return firstToken;
  }
  return (doc?.original_filename || doc?.title || doc?.id || "").trim().toLowerCase();
}

/**
 * Builds bidirectional asset lookup maps (`assetMap`: alias/filename/title/id -> doc meta,
 * `versionToAssetMap`: document_version_id -> canonical alias) from an optional Codex-supplied
 * `--assets` catalog JSON and/or live `/api/user/workspace` + `/api/documents/{id}` versions.
 */
export function buildAssetCatalogIndex({
  assetCatalog = null,
  workspaceDocuments = [],
  documentDetailsById = null,
} = {}) {
  const assetMap = new Map();
  const versionToAssetMap = new Map();

  const registerEntry = (canonicalAlias, entry, extraKeys = []) => {
    const cleanAlias = String(canonicalAlias || "").trim();
    if (!cleanAlias || !entry?.document_version_id) return;
    const normalizedEntry = {
      asset: cleanAlias,
      document_id: entry.document_id || null,
      document_version_id: entry.document_version_id,
      notebook_id: entry.notebook_id || null,
      title: entry.title || cleanAlias,
      original_filename: entry.original_filename || null,
      version_ids: Array.isArray(entry.version_ids)
        ? Array.from(new Set([entry.document_version_id, ...entry.version_ids.filter(Boolean)]))
        : [entry.document_version_id],
    };

    const keys = [
      cleanAlias,
      `${cleanAlias}.pdf`,
      normalizedEntry.original_filename,
      normalizedEntry.original_filename?.replace(/\.pdf$/i, ""),
      normalizedEntry.title,
      normalizedEntry.document_id,
      ...extraKeys,
    ].filter((k) => typeof k === "string" && k.trim().length > 0);

    for (const k of keys) {
      const lower = k.trim().toLowerCase();
      if (!assetMap.has(lower)) {
        assetMap.set(lower, normalizedEntry);
      }
    }
    for (const vid of normalizedEntry.version_ids) {
      if (!versionToAssetMap.has(vid)) {
        versionToAssetMap.set(vid, cleanAlias);
      }
    }
  };

  // 1. Explicit catalog supplied via --assets takes highest priority
  if (assetCatalog && typeof assetCatalog === "object") {
    const rawMap =
      !Array.isArray(assetCatalog) && assetCatalog.assets && typeof assetCatalog.assets === "object"
        ? assetCatalog.assets
        : assetCatalog;
    const items = Array.isArray(rawMap)
      ? rawMap.map((item) => [item?.asset || item?.alias || item?.id, item])
      : Object.entries(rawMap);

    for (const [aliasKey, item] of items) {
      if (!aliasKey || !item || typeof item !== "object") continue;
      const versionIds = [];
      const primaryVer =
        item.document_version_id || item.version_id || item.latest_version_id || null;
      if (primaryVer) versionIds.push(primaryVer);
      if (Array.isArray(item.versions)) {
        for (const v of item.versions) {
          const vid = typeof v === "string" ? v : v?.id || v?.document_version_id;
          if (vid) versionIds.push(vid);
        }
      }
      if (Array.isArray(item.version_ids)) {
        for (const vid of item.version_ids) {
          if (typeof vid === "string" && vid) versionIds.push(vid);
        }
      }
      if (!primaryVer && versionIds.length === 0) continue;
      registerEntry(
        String(item.asset || aliasKey),
        {
          document_id: item.document_id || item.id || null,
          document_version_id: primaryVer || versionIds[0],
          notebook_id: item.notebook_id || null,
          title: item.title || String(aliasKey),
          original_filename: item.original_filename || item.filename || null,
          version_ids: versionIds,
        },
        Array.isArray(item.aliases) ? item.aliases : [],
      );
    }
  }

  // 2. Live workspace documents + real `/api/documents/{id}` version lists
  for (const doc of workspaceDocuments || []) {
    if (!doc || (doc.status && doc.status !== "ready")) continue;
    const detail =
      documentDetailsById && typeof documentDetailsById.get === "function"
        ? documentDetailsById.get(doc.id)
        : documentDetailsById?.[doc.id] || null;
    const versions = Array.isArray(detail?.versions) ? detail.versions : [];
    const primaryVer =
      doc.latest_version_id ||
      detail?.latest_ready_version?.id ||
      detail?.latest_version?.id ||
      versions[0]?.id ||
      null;
    if (!primaryVer) continue;
    const versionIds = [
      primaryVer,
      ...versions.map((v) => v?.id).filter((id) => typeof id === "string" && id),
    ];
    const alias = inferAliasFromDoc(doc);
    registerEntry(alias, {
      document_id: doc.id,
      document_version_id: primaryVer,
      notebook_id: doc.notebook_id || detail?.document?.notebook_id || null,
      title: doc.title || alias,
      original_filename: doc.original_filename || null,
      version_ids: versionIds,
    });
  }

  return { assetMap, versionToAssetMap };
}

/**
 * Confirms that `declaredAnchor` appears verbatim (after whitespace normalization) as a complete
 * matched text span inside `actualSourceText`, respecting word boundaries at alphanumeric edges.
 * Returns the exact matched substring from `actualSourceText` when confirmed, or `null` otherwise.
 */
export function matchCompleteTextInSource(actualSourceText, declaredAnchor) {
  if (typeof actualSourceText !== "string" || typeof declaredAnchor !== "string") {
    return null;
  }
  const normActual = actualSourceText.replace(/\s+/g, " ").trim();
  const normDeclared = declaredAnchor.replace(/\s+/g, " ").trim();
  if (!normActual || !normDeclared) return null;

  const isWordChar = (ch) => Boolean(ch && /[\p{L}\p{N}]/u.test(ch));
  const startsWithWord = isWordChar(normDeclared[0]);
  const endsWithWord = isWordChar(normDeclared[normDeclared.length - 1]);

  let fromIndex = 0;
  while (fromIndex <= normActual.length - normDeclared.length) {
    const idx = normActual.indexOf(normDeclared, fromIndex);
    if (idx === -1) return null;
    const beforeChar = idx > 0 ? normActual[idx - 1] : "";
    const afterChar =
      idx + normDeclared.length < normActual.length
        ? normActual[idx + normDeclared.length]
        : "";
    const leftOk = !startsWithWord || !isWordChar(beforeChar);
    const rightOk = !endsWithWord || !isWordChar(afterChar);
    if (leftOk && rightOk) {
      return normActual.slice(idx, idx + normDeclared.length);
    }
    fromIndex = idx + 1;
  }
  return null;
}

/**
 * Strictly maps a live server `sent_scope` into canonical observation scope.
 * NEVER falls back to `turnSpec.scope` or guessed asset names when receipt/mapping is missing.
 *
 * For `type === "selection"`, when `selectionAttestation` is supplied, canonical `{ page, anchor }`
 * is emitted ONLY after independently attesting:
 *  - `sentScope` `document_version_id`, `block_id`, and `source_sentence_id` match the live pressed DOM locator
 *  - Authorized source block data (`GET /api/document-versions/{verId}/pages` or `/translation`)
 *    agrees on `document_version_id`, `block_id`, `source_sentence_id`, and `page_number`
 *  - Independently observed page matches across source API, DOM locator, and Reader toolbar
 *  - If a target textual anchor (`declaredAnchor`) is present, it is confirmed as complete matched
 *    text inside the actual selected source text (never echoed on mismatch or missing source text).
 */
export function resolveLiveActualScope({
  sentScope,
  versionToAssetMap,
  selectionAttestation = null,
}) {
  if (!sentScope || typeof sentScope !== "object" || typeof sentScope.type !== "string") {
    return {
      scope: { type: "none" },
      error: "missing_live_scope_receipt: server turn did not report sent user scope",
    };
  }
  const type = sentScope.type;
  if (type === "none" || type === "library" || type === "owned_library") {
    return { scope: { type }, error: null };
  }

  const lookupVersionAsset = (verId) => {
    if (!verId || !versionToAssetMap) return null;
    return versionToAssetMap.get(verId) || null;
  };

  if (type === "document" || type === "page" || type === "selection") {
    const verId = sentScope.document_version_id;
    const asset = lookupVersionAsset(verId);
    if (!asset) {
      return {
        scope: { type },
        error: `unmapped_live_scope_version: document_version_id=${verId ?? "<missing>"} not in known asset catalog`,
      };
    }
    const out = { type, asset };
    if (
      type === "page" &&
      typeof sentScope.page_number === "number" &&
      Number.isInteger(sentScope.page_number) &&
      sentScope.page_number > 0
    ) {
      out.page = sentScope.page_number;
    }
    if (type === "selection") {
      const firstSel = Array.isArray(sentScope.selection) ? sentScope.selection[0] : null;
      const sentBlockId =
        typeof firstSel?.block_id === "string" && firstSel.block_id.trim()
          ? firstSel.block_id.trim()
          : null;
      const sentSentenceId =
        typeof firstSel?.source_sentence_id === "string" &&
        firstSel.source_sentence_id.trim()
          ? firstSel.source_sentence_id.trim()
          : null;

      if (!sentBlockId) {
        return {
          scope: out,
          error: "missing_live_selection_locator: POST /turns selection scope missing block_id",
        };
      }

      // Legacy non-attested call (e.g., server-only scope without UI attestation object)
      if (!selectionAttestation || typeof selectionAttestation !== "object") {
        const opaqueAnchor = sentSentenceId || sentBlockId;
        if (opaqueAnchor) out.anchor = opaqueAnchor;
        return { scope: out, error: null };
      }

      const dom =
        selectionAttestation.domLocator &&
        typeof selectionAttestation.domLocator === "object"
          ? selectionAttestation.domLocator
          : null;
      const src =
        selectionAttestation.sourceBlock &&
        typeof selectionAttestation.sourceBlock === "object"
          ? selectionAttestation.sourceBlock
          : null;
      const declaredAnchor =
        typeof selectionAttestation.declaredAnchor === "string" &&
        selectionAttestation.declaredAnchor.trim()
          ? selectionAttestation.declaredAnchor.trim()
          : null;
      const observedReaderPage =
        typeof selectionAttestation.observedReaderPage === "number" &&
        Number.isInteger(selectionAttestation.observedReaderPage) &&
        selectionAttestation.observedReaderPage > 0
          ? selectionAttestation.observedReaderPage
          : null;

      const errors = [];

      // 1. Verify live DOM locator against exact POST sent_scope (catches forged / stale DOM)
      if (!dom || typeof dom.block_id !== "string" || !dom.block_id.trim()) {
        errors.push("missing_selection_dom_locator");
      } else {
        if (dom.pressed !== true) {
          errors.push("selection_dom_not_pressed");
        }
        const domBlockId = dom.block_id.trim();
        if (domBlockId !== sentBlockId) {
          errors.push(
            `selection_dom_block_mismatch:sent=${sentBlockId},dom=${domBlockId}`,
          );
        }
        const domSentenceId =
          typeof dom.source_sentence_id === "string" &&
          dom.source_sentence_id.trim()
            ? dom.source_sentence_id.trim()
            : null;
        if (domSentenceId !== sentSentenceId) {
          errors.push(
            `selection_dom_sentence_mismatch:sent=${sentSentenceId ?? "null"},dom=${domSentenceId ?? "null"}`,
          );
        }
        if (
          typeof dom.document_version_id === "string" &&
          dom.document_version_id.trim() &&
          dom.document_version_id.trim() !== verId
        ) {
          errors.push(
            `selection_dom_version_mismatch:sent=${verId},dom=${dom.document_version_id.trim()}`,
          );
        }
      }

      // 2. Verify authorized source block metadata against POST sent_scope & DOM text
      if (src) {
        if (
          typeof src.document_version_id === "string" &&
          src.document_version_id.trim() &&
          src.document_version_id.trim() !== verId
        ) {
          errors.push(
            `selection_source_version_mismatch:sent=${verId},source=${src.document_version_id.trim()}`,
          );
        }
        if (
          typeof src.block_id === "string" &&
          src.block_id.trim() &&
          src.block_id.trim() !== sentBlockId
        ) {
          errors.push(
            `selection_source_block_mismatch:sent=${sentBlockId},source=${src.block_id.trim()}`,
          );
        }
        if (
          sentSentenceId &&
          typeof src.source_sentence_id === "string" &&
          src.source_sentence_id.trim() &&
          src.source_sentence_id.trim() !== sentSentenceId
        ) {
          errors.push(
            `selection_source_sentence_mismatch:sent=${sentSentenceId},source=${src.source_sentence_id.trim()}`,
          );
        }
        if (
          dom &&
          dom.is_source_text === true &&
          typeof dom.dom_text === "string" &&
          dom.dom_text.trim() &&
          typeof src.text === "string" &&
          src.text.trim()
        ) {
          const normDom = dom.dom_text.replace(/\s+/g, " ").trim();
          const normSrc = src.text.replace(/\s+/g, " ").trim();
          if (
            normDom !== normSrc &&
            !normSrc.includes(normDom) &&
            !normDom.includes(normSrc)
          ) {
            errors.push("selection_dom_text_mismatch_against_source_api");
          }
        }
      }

      // 3. Independent page attestation (all observed sources must agree)
      const domPage =
        typeof dom?.page_number === "number" &&
        Number.isInteger(dom.page_number) &&
        dom.page_number > 0
          ? dom.page_number
          : null;
      const srcPage =
        typeof src?.page_number === "number" &&
        Number.isInteger(src.page_number) &&
        src.page_number > 0
          ? src.page_number
          : null;

      if (domPage !== null && srcPage !== null && domPage !== srcPage) {
        errors.push(`selection_page_mismatch:source=${srcPage},dom=${domPage}`);
      }
      if (
        observedReaderPage !== null &&
        srcPage !== null &&
        observedReaderPage !== srcPage
      ) {
        errors.push(
          `selection_reader_page_mismatch:source=${srcPage},reader=${observedReaderPage}`,
        );
      }
      if (
        observedReaderPage !== null &&
        domPage !== null &&
        observedReaderPage !== domPage
      ) {
        errors.push(
          `selection_reader_page_mismatch:dom=${domPage},reader=${observedReaderPage}`,
        );
      }
      const attestedPage = srcPage ?? domPage ?? observedReaderPage ?? null;
      if (attestedPage === null) {
        errors.push("missing_attested_selection_page");
      }

      // 4. Actual source text + complete-match verification (NEVER echo unconfirmed declared text)
      const rawActualSource =
        typeof src?.text === "string" && src.text.trim()
          ? src.text
          : dom?.is_source_text !== false &&
              typeof dom?.dom_text === "string" &&
              dom.dom_text.trim()
            ? dom.dom_text
            : "";
      const actualSourceText = redactSensitiveText(rawActualSource)
        .replace(/\s+/g, " ")
        .trim();

      let attestedAnchor = null;
      if (!actualSourceText) {
        errors.push("missing_actual_selection_source_text");
      } else if (
        declaredAnchor &&
        declaredAnchor !== sentBlockId &&
        declaredAnchor !== sentSentenceId
      ) {
        const confirmed = matchCompleteTextInSource(
          actualSourceText,
          declaredAnchor,
        );
        if (confirmed) {
          attestedAnchor = confirmed;
        } else {
          errors.push("selection_declared_anchor_not_confirmed_in_source");
        }
      } else {
        attestedAnchor = actualSourceText;
      }

      if (errors.length > 0) {
        const hasPageConflict = errors.some((e) => e.includes("page_mismatch"));
        if (attestedPage !== null && !hasPageConflict) {
          out.page = attestedPage;
        }
        out.anchor = sentSentenceId || sentBlockId;
        return {
          scope: out,
          error: errors.join("; "),
        };
      }

      out.page = attestedPage;
      out.anchor = attestedAnchor;
      return { scope: out, error: null };
    }
    return { scope: out, error: null };
  }

  if (type === "document_versions") {
    const firstId = Array.isArray(sentScope.ids) ? sentScope.ids[0] : null;
    const asset = lookupVersionAsset(firstId);
    if (!asset) {
      return {
        scope: { type },
        error: `unmapped_live_scope_version: document_versions[0]=${firstId ?? "<missing>"} not in known asset catalog`,
      };
    }
    return { scope: { type, asset }, error: null };
  }

  return { scope: { type }, error: null };
}

function normalizeCaseCheckAction(rawAction) {
  if (typeof rawAction === "string" && rawAction.trim()) {
    return { name: rawAction.trim() };
  }
  if (rawAction && typeof rawAction === "object" && typeof rawAction.name === "string") {
    return { ...rawAction, name: rawAction.name.trim() };
  }
  return null;
}

function normalizeCaseCheckBlocks(rawBlocks) {
  if (!rawBlocks) return [];
  if (Array.isArray(rawBlocks)) {
    return rawBlocks
      .map((item) => {
        if (typeof item === "string" && item.trim()) return { kind: item.trim(), count: 1 };
        if (item && typeof item === "object" && typeof item.kind === "string" && item.kind.trim()) {
          return {
            kind: item.kind.trim(),
            count: typeof item.count === "number" && item.count > 0 ? item.count : 1,
          };
        }
        return null;
      })
      .filter(Boolean);
  }
  if (typeof rawBlocks === "object") {
    return Object.entries(rawBlocks)
      .filter(([k, v]) => k && typeof v === "number" && v > 0)
      .map(([kind, count]) => ({ kind, count }));
  }
  return [];
}

function pickTargetTurnIndexForCaseAction(actionSpec, turnSpecs) {
  const total = turnSpecs.length;
  if (total <= 1) return 1;
  if (typeof actionSpec.turn_index === "number" && actionSpec.turn_index >= 1 && actionSpec.turn_index <= total) {
    return actionSpec.turn_index;
  }
  if (typeof actionSpec.turn === "number" && actionSpec.turn >= 1 && actionSpec.turn <= total) {
    return actionSpec.turn;
  }
  if (typeof actionSpec.turn_id === "string" && actionSpec.turn_id.trim()) {
    const idx = turnSpecs.findIndex((t) => t?.turn_id === actionSpec.turn_id.trim());
    if (idx >= 0) return idx + 1;
  }

  const name = actionSpec.name;
  // Route passage/citation actions to matching scoped turn (or turn 1)
  if (name === "select_passage") {
    const idx = turnSpecs.findIndex((t) => t?.scope?.type === "selection");
    return idx >= 0 ? idx + 1 : 1;
  }
  if (name === "open_citation") {
    return 1;
  }
  // Route quiz/flashcard/diagram actions to the turn whose query asks for them (fallback: last turn)
  if (name === "answer_quiz") {
    const idx = turnSpecs.findIndex((t) =>
      /quiz|đố|trắc nghiệm|kiểm tra|câu hỏi/i.test(String(t?.query || "")),
    );
    return idx >= 0 ? idx + 1 : total;
  }
  if (name === "reveal_flashcard") {
    const idx = turnSpecs.findIndex((t) =>
      /flashcard|thẻ ghi nhớ|lật thẻ/i.test(String(t?.query || "")),
    );
    return idx >= 0 ? idx + 1 : total;
  }
  if (name === "inspect_diagram") {
    const idx = turnSpecs.findIndex((t) =>
      /sơ đồ|biểu đồ|tháp|diagram|chart|process|pyramid/i.test(String(t?.query || "")),
    );
    return idx >= 0 ? idx + 1 : total;
  }
  // Navigation / persistence actions run on the final turn by default
  return total;
}

/**
 * Resolves per-turn oracle expectations & actions from BOTH turn-level oracle entries AND
 * Python case-level `checks.actions` / `checks.blocks`.
 * - Each case-level action is assigned to EXACTLY ONE target turn (preserving exact quiz/flashcard count).
 * - Multi-turn case-level `checks.blocks` are NOT blindly enforced on every intermediate turn,
 *   preserving backend case-level evaluation criteria cleanly.
 */
export function resolveCaseAndTurnOracle(oracle, caseSpec, turnIndex) {
  const turnSpecs = Array.isArray(caseSpec?.turns) ? caseSpec.turns : [];
  const turnSpec = turnSpecs[turnIndex - 1] || {};
  const turnId = turnSpec.turn_id || `turn_${turnIndex}`;

  if (!oracle || typeof oracle !== "object") {
    return { expected: {}, actions: [] };
  }

  const caseOracle = Array.isArray(oracle)
    ? oracle.find((c) => c && (c.id === caseSpec.id || c.case_id === caseSpec.id))
    : oracle[caseSpec.id] || oracle.cases?.[caseSpec.id] || null;

  if (!caseOracle || typeof caseOracle !== "object") {
    return { expected: {}, actions: [] };
  }

  // 1. Direct per-turn oracle (if supplied)
  let turnEntry = null;
  if (caseOracle.turns) {
    if (Array.isArray(caseOracle.turns)) {
      turnEntry =
        caseOracle.turns.find((t) => t && (t.turn_id === turnId || t.index === turnIndex)) ||
        caseOracle.turns[turnIndex - 1] ||
        null;
    } else if (typeof caseOracle.turns === "object") {
      turnEntry = caseOracle.turns[turnId] || caseOracle.turns[String(turnIndex)] || null;
    }
  }

  const expected = {
    ...(turnEntry?.expected && typeof turnEntry.expected === "object"
      ? turnEntry.expected
      : {}),
  };
  const actions = Array.isArray(turnEntry?.actions)
    ? turnEntry.actions.map(normalizeCaseCheckAction).filter(Boolean)
    : [];

  // 2. Python case-level `checks.actions` and `checks.blocks`
  const checks = caseOracle.checks && typeof caseOracle.checks === "object"
    ? caseOracle.checks
    : null;
  if (checks) {
    const caseBlocks = normalizeCaseCheckBlocks(checks.blocks);
    const caseBlockCountByKind = new Map(caseBlocks.map((b) => [b.kind, b.count]));

    if (Array.isArray(checks.actions) && actions.length === 0) {
      const normalizedCaseActions = checks.actions
        .map(normalizeCaseCheckAction)
        .filter(Boolean);
      const rawActionNameCounts = new Map();
      for (const act of normalizedCaseActions) {
        rawActionNameCounts.set(act.name, (rawActionNameCounts.get(act.name) || 0) + 1);
      }

      for (const normAct of normalizedCaseActions) {
        const targetTurn = pickTargetTurnIndexForCaseAction(normAct, turnSpecs);
        if (targetTurn === turnIndex) {
          let repeat = 1;
          if (
            typeof normAct.count === "number" &&
            Number.isInteger(normAct.count) &&
            normAct.count >= 1
          ) {
            repeat = normAct.count;
          } else if (
            normAct.name === "answer_quiz" &&
            rawActionNameCounts.get("answer_quiz") === 1 &&
            (caseBlockCountByKind.get("quick_check") || 0) > 1
          ) {
            repeat = caseBlockCountByKind.get("quick_check");
          } else if (
            normAct.name === "reveal_flashcard" &&
            rawActionNameCounts.get("reveal_flashcard") === 1 &&
            (caseBlockCountByKind.get("flashcard") || 0) > 1
          ) {
            repeat = caseBlockCountByKind.get("flashcard");
          }

          for (let r = 0; r < repeat; r += 1) {
            if (
              repeat > 1 &&
              (normAct.name === "answer_quiz" || normAct.name === "reveal_flashcard")
            ) {
              actions.push({
                ...normAct,
                card_index: r,
                card_ordinal: r + 1,
                card_total: repeat,
              });
            } else {
              actions.push({ ...normAct });
            }
          }
        }
      }
    }

    if (caseBlocks.length > 0 && !expected.required_blocks && !expected.blocks) {
      if (turnSpecs.length <= 1) {
        expected.required_blocks = caseBlocks;
      } else {
        // Multi-turn: only bind interactive block expectations to the turn executing that action
        // so intermediate turns don't fail falsely while backend still scores case-level blocks.
        const actionNamesOnTurn = new Set(actions.map((a) => a.name));
        const matchedBlocks = caseBlocks.filter((b) => {
          if (b.kind === "quick_check") return actionNamesOnTurn.has("answer_quiz");
          if (b.kind === "flashcard") return actionNamesOnTurn.has("reveal_flashcard");
          if (["parameter_chart", "process", "pyramid", "interactive_lesson"].includes(b.kind)) {
            return actionNamesOnTurn.has("inspect_diagram");
          }
          return false;
        });
        if (matchedBlocks.length > 0) {
          expected.required_blocks = matchedBlocks;
        }
      }
    }
  }

  return { expected, actions };
}

/**
 * Verifies an `open_citation` browser action against the authoritative server response from
 * `GET /api/chat/messages/{message_id}/citations/{citation_id}` and observed Reader DOM state.
 * - Stores the actual source excerpt as canonical `anchor` (redacted, whitespace-normalized).
 * - Sets `opened: true` ONLY when resolution succeeded, excerpt/anchor is present, and Reader
 *   landed on the exact resolved page (and matching document/version when observed).
 */
export function buildVerifiedCitationObservation({
  resolvedCitation = null,
  observed = {},
  versionToAssetMap = null,
}) {
  if (!resolvedCitation || typeof resolvedCitation !== "object") {
    return {
      citation: { asset: null, page: null, anchor: null, opened: false },
      passed: false,
      actual: "citation_resolve_missing",
    };
  }

  const resolvedPage =
    typeof resolvedCitation.page_number === "number" &&
    Number.isInteger(resolvedCitation.page_number) &&
    resolvedCitation.page_number > 0
      ? resolvedCitation.page_number
      : null;

  const asset =
    (resolvedCitation.document_version_id &&
      versionToAssetMap?.get(resolvedCitation.document_version_id)) ||
    null;

  const rawExcerpt =
    typeof resolvedCitation.excerpt === "string" && resolvedCitation.excerpt.trim()
      ? resolvedCitation.excerpt
      : typeof resolvedCitation.quote === "string" && resolvedCitation.quote.trim()
        ? resolvedCitation.quote
        : typeof resolvedCitation.source_text === "string" && resolvedCitation.source_text.trim()
          ? resolvedCitation.source_text
          : "";
  const normalizedExcerpt = redactSensitiveText(rawExcerpt).replace(/\s+/g, " ").trim();
  const firstSpan = Array.isArray(resolvedCitation.spans) ? resolvedCitation.spans[0] : null;
  const anchor =
    normalizedExcerpt ||
    (typeof firstSpan?.source_sentence_id === "string" && firstSpan.source_sentence_id.trim()
      ? firstSpan.source_sentence_id.trim()
      : typeof firstSpan?.block_id === "string" && firstSpan.block_id.trim()
        ? firstSpan.block_id.trim()
        : null);

  const observedPage =
    typeof observed?.highlightPage === "number" && Number.isInteger(observed.highlightPage)
      ? observed.highlightPage
      : typeof observed?.toolbarPage === "number" && Number.isInteger(observed.toolbarPage)
        ? observed.toolbarPage
        : null;

  const reasons = [];
  if (resolvedPage === null) reasons.push("missing_resolved_page");
  if (observedPage === null) reasons.push("missing_observed_reader_page");
  if (resolvedPage !== null && observedPage !== null && observedPage !== resolvedPage) {
    reasons.push(`page_mismatch:resolved=${resolvedPage},observed=${observedPage}`);
  }
  if (
    resolvedCitation.document_id &&
    observed?.documentId &&
    observed.documentId !== resolvedCitation.document_id
  ) {
    reasons.push(
      `document_mismatch:resolved=${resolvedCitation.document_id},observed=${observed.documentId}`,
    );
  }
  if (
    typeof resolvedCitation.version_number === "number" &&
    typeof observed?.versionNumber === "number" &&
    observed.versionNumber !== resolvedCitation.version_number
  ) {
    reasons.push(
      `version_mismatch:resolved=v${resolvedCitation.version_number},observed=v${observed.versionNumber}`,
    );
  }
  const expectedBlockIds = Array.isArray(resolvedCitation.spans)
    ? resolvedCitation.spans
        .map((s) => (typeof s?.block_id === "string" ? s.block_id.trim() : ""))
        .filter(Boolean)
    : [];
  const observedBlockIds = Array.isArray(observed?.highlightBlockIds)
    ? observed.highlightBlockIds
        .map((b) => (typeof b === "string" ? b.trim() : ""))
        .filter(Boolean)
    : typeof observed?.highlightBlockId === "string" && observed.highlightBlockId.trim()
      ? [observed.highlightBlockId.trim()]
      : [];
  if (observed?.requireHighlight && observed?.highlightPage == null && observedBlockIds.length === 0) {
    reasons.push("missing_highlight_locator");
  } else if (
    expectedBlockIds.length > 0 &&
    observedBlockIds.length > 0 &&
    !observedBlockIds.some((id) => expectedBlockIds.includes(id))
  ) {
    reasons.push(
      `locator_mismatch:resolved=${expectedBlockIds.join("|")},observed=${observedBlockIds.join("|")}`,
    );
  }
  if (!anchor) reasons.push("missing_source_excerpt_anchor");

  const opened = reasons.length === 0;
  return {
    citation: {
      asset,
      page: resolvedPage,
      anchor,
      opened,
    },
    passed: opened,
    actual: opened
      ? `opened:${asset ?? "doc"}#page=${resolvedPage}`
      : reasons.join("; "),
  };
}

/**
 * Extracts `summary_sections` requirement (if any) from frozen oracle at case or turn level.
 * Multi-citation mode is activated ONLY when the frozen oracle requires `summary_sections` coverage,
 * preserving one-click verification and existing acceptance for all other cases.
 */
export function resolveSummarySectionsRequirement(oracle, caseSpec, turnOracle = null) {
  const extractSections = (obj) => {
    if (!obj || typeof obj !== "object") return null;
    const raw =
      obj.summary_sections ??
      obj.checks?.summary_sections ??
      obj.expected?.summary_sections ??
      null;
    if (Array.isArray(raw) && raw.length >= 2) return raw;
    if (typeof raw === "number" && Number.isInteger(raw) && raw >= 2) {
      return Array.from({ length: raw }, (_, i) => `section_${i + 1}`);
    }
    if (raw === true) return ["section_1", "section_2"];
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const entries = Object.entries(raw);
      if (entries.length >= 2) return entries.map(([k, v]) => (typeof v === "object" && v ? { id: k, ...v } : k));
    }
    return null;
  };

  const fromTurn = extractSections(turnOracle);
  if (fromTurn) return fromTurn;

  if (!oracle || typeof oracle !== "object" || !caseSpec?.id) return null;
  const caseOracle = Array.isArray(oracle)
    ? oracle.find((c) => c && (c.id === caseSpec.id || c.case_id === caseSpec.id))
    : oracle[caseSpec.id] || oracle.cases?.[caseSpec.id] || null;
  return extractSections(caseOracle);
}

/**
 * Aggregates independent per-citation verification results into one canonical `open_citation`
 * action result + full per-citation `opened` proofs, verifying section coverage when required.
 */
export function summarizeMultiCitationVerification(results, options = {}) {
  const list = Array.isArray(results) ? results : [];
  const summarySections = Array.isArray(options.summarySections)
    ? options.summarySections
    : [];

  if (list.length === 0) {
    return {
      citations: [{ asset: null, page: null, anchor: null, opened: false }],
      passed: false,
      actual: "no_visible_citation_button",
    };
  }

  const citations = list.map((r) => r.citation);
  const openedItems = list.filter((r) => r.passed && r.citation?.opened);
  const failedItems = list.filter((r) => !r.passed || !r.citation?.opened);

  const coverageErrors = [];
  if (summarySections.length >= 2) {
    const openedPages = new Set(
      openedItems
        .map((r) => r.citation?.page)
        .filter((p) => typeof p === "number" && p > 0),
    );
    const sectionRequiredPages = summarySections
      .map((sec) => {
        if (!sec || typeof sec !== "object") return null;
        if (typeof sec.page === "number" && sec.page > 0) return [sec.page];
        if (Array.isArray(sec.pages) && sec.pages.length > 0) {
          return sec.pages.filter((p) => typeof p === "number" && p > 0);
        }
        return null;
      })
      .filter(Boolean);

    if (sectionRequiredPages.length > 0) {
      for (let i = 0; i < sectionRequiredPages.length; i += 1) {
        const allowedPages = sectionRequiredPages[i];
        if (!allowedPages.some((p) => openedPages.has(p))) {
          coverageErrors.push(`uncovered_section_${i + 1}:expected_page=${allowedPages.join("|")}`);
        }
      }
    } else if (openedItems.length < 2) {
      coverageErrors.push(
        `insufficient_section_coverage:opened_unique=${openedItems.length},required_sections=${summarySections.length}`,
      );
    }
  }

  const passed = failedItems.length === 0 && coverageErrors.length === 0 && openedItems.length > 0;
  const openedSummary = openedItems
    .map((r) => `${r.citation?.asset ?? "doc"}#p${r.citation?.page ?? "?"}`)
    .join(", ");
  const failedSummary = failedItems
    .map((r, idx) => `${r.citationId || `cit_${idx + 1}`}(${r.actual || "failed"})`)
    .join("; ");

  const parts = [`opened:${openedItems.length}/${list.length}`];
  if (openedSummary) parts.push(`(${openedSummary})`);
  if (failedSummary) parts.push(`failed:${failedSummary}`);
  if (coverageErrors.length > 0) parts.push(coverageErrors.join("; "));

  return {
    citations,
    passed,
    actual: redactSensitiveText(parts.join(" ")),
  };
}

/**
 * Verifies post-reload hydration on Full Chat (`/app/chat/{id}`) or Reader:
 * - Refuses `0` assistant messages when persisted messages exist (never accepts `count >= 0` pre-hydration!)
 * - Verifies exact same chat pathname / conversation ID
 * - Verifies exact persisted assistant message IDs and block IDs (including interactive cards like `quick_check`)
 * - Verifies zero new turns were posted during reload
 */
export function verifyReloadHydration({
  expectedPathname = null,
  expectedConversationId = null,
  expectedAssistantMessageIds = [],
  expectedBlockIds = [],
  expectedInteractiveKinds = [],
  observed = {},
  turnsPostedDelta = 0,
}) {
  const errors = [];
  const actualPath = typeof observed?.pathname === "string" ? observed.pathname : "";
  const actualMsgIds = Array.isArray(observed?.assistantMessageIds)
    ? observed.assistantMessageIds.filter((x) => typeof x === "string" && x)
    : [];
  const actualBlockIds = Array.isArray(observed?.blockIds)
    ? observed.blockIds.filter((x) => typeof x === "string" && x)
    : [];
  const interactiveMap =
    observed?.interactiveBlockIdsByKind &&
    typeof observed.interactiveBlockIdsByKind === "object"
      ? observed.interactiveBlockIdsByKind
      : {};

  if (turnsPostedDelta > 0) {
    errors.push(`unexpected_turn_post_during_reload:delta=${turnsPostedDelta}`);
  }
  if (expectedPathname && actualPath !== expectedPathname) {
    errors.push(`reload_path_mismatch:expected=${expectedPathname},actual=${actualPath || "<empty>"}`);
  }
  if (expectedConversationId) {
    const chatMatch = actualPath.match(/^\/app\/chat\/([^/?#]+)/);
    const observedConvFromPath = chatMatch ? decodeURIComponent(chatMatch[1]) : null;
    if (expectedPathname?.startsWith("/app/chat/") || actualPath.startsWith("/app/chat")) {
      if (observedConvFromPath !== expectedConversationId) {
        errors.push(
          `reload_conversation_mismatch:expected=${expectedConversationId},actual=${observedConvFromPath ?? actualPath}`,
        );
      }
    }
    if (
      observed?.activeConversationId &&
      observed.activeConversationId !== expectedConversationId
    ) {
      errors.push(
        `reload_active_conversation_mismatch:expected=${expectedConversationId},actual=${observed.activeConversationId}`,
      );
    }
  }

  const expectedMsgSet = Array.isArray(expectedAssistantMessageIds)
    ? expectedAssistantMessageIds.filter((x) => typeof x === "string" && x)
    : [];
  if (actualMsgIds.length === 0) {
    errors.push("reload_zero_assistant_messages");
  } else if (expectedMsgSet.length > 0) {
    const actualSet = new Set(actualMsgIds);
    const missingMsgs = expectedMsgSet.filter((id) => !actualSet.has(id));
    if (missingMsgs.length > 0) {
      errors.push(`reload_missing_assistant_messages:${missingMsgs.join(",")}`);
    }
  }

  const expectedBlocks = Array.isArray(expectedBlockIds)
    ? expectedBlockIds.filter((x) => typeof x === "string" && x)
    : [];
  if (expectedBlocks.length > 0) {
    const actualBlockSet = new Set(actualBlockIds);
    const missingBlocks = expectedBlocks.filter((bid) => !actualBlockSet.has(bid));
    if (missingBlocks.length > 0) {
      errors.push(`reload_missing_blocks:${missingBlocks.join(",")}`);
    }
  }

  const expectedKinds = Array.isArray(expectedInteractiveKinds)
    ? expectedInteractiveKinds.filter((x) => typeof x === "string" && x)
    : [];
  for (const kind of expectedKinds) {
    const renderedIds = Array.isArray(interactiveMap[kind]) ? interactiveMap[kind] : [];
    if (renderedIds.length === 0) {
      errors.push(`reload_missing_interactive_block:${kind}`);
    }
  }

  const passed = errors.length === 0;
  return {
    passed,
    errors,
    actual: passed
      ? `reloaded:${actualPath} assistant_messages=${actualMsgIds.length} blocks=${actualBlockIds.length}`
      : redactSensitiveText(errors.join("; ")),
  };
}

/**
 * Verifies `return_to_reader` hydration:
 * - Same exact document route (`/documents/{expectedDocumentId}` + matching notebook if known)
 * - Compact Reader chat panel reopened with the same conversation, exact persisted assistant
 *   message IDs, and interactive block IDs/kinds
 * - Zero new turns posted during return or local reopening
 */
export function verifyReturnToReaderHydration({
  expectedDocumentId = null,
  expectedNotebookId = null,
  expectedConversationId = null,
  expectedAssistantMessageIds = [],
  expectedBlockIds = [],
  expectedInteractiveKinds = [],
  observed = {},
  turnsPostedDelta = 0,
}) {
  const errors = [];
  const actualPath = typeof observed?.pathname === "string" ? observed.pathname : "";
  const docMatch = actualPath.match(/\/documents\/([^/?#]+)/);
  const actualDocId = docMatch ? decodeURIComponent(docMatch[1]) : null;
  const nbMatch = actualPath.match(/\/notebooks\/([^/?#]+)/);
  const actualNbId = nbMatch ? decodeURIComponent(nbMatch[1]) : null;

  if (turnsPostedDelta > 0) {
    errors.push(`unexpected_turn_post_during_return:delta=${turnsPostedDelta}`);
  }
  if (!actualDocId) {
    errors.push(`return_not_on_document_route:actual=${actualPath || "<empty>"}`);
  } else if (expectedDocumentId && actualDocId !== expectedDocumentId) {
    errors.push(
      `return_doc_route_mismatch:expected=${expectedDocumentId},actual=${actualDocId}`,
    );
  }
  if (expectedNotebookId && actualNbId && actualNbId !== expectedNotebookId) {
    errors.push(
      `return_notebook_route_mismatch:expected=${expectedNotebookId},actual=${actualNbId}`,
    );
  }
  if (observed?.chatPanelOpen !== true) {
    errors.push("reader_chat_not_reopened");
  }
  if (
    expectedConversationId &&
    observed?.activeConversationId &&
    observed.activeConversationId !== expectedConversationId
  ) {
    errors.push(
      `return_conversation_mismatch:expected=${expectedConversationId},actual=${observed.activeConversationId}`,
    );
  }

  const actualMsgIds = Array.isArray(observed?.assistantMessageIds)
    ? observed.assistantMessageIds.filter((x) => typeof x === "string" && x)
    : [];
  const actualBlockIds = Array.isArray(observed?.blockIds)
    ? observed.blockIds.filter((x) => typeof x === "string" && x)
    : [];
  const interactiveMap =
    observed?.interactiveBlockIdsByKind &&
    typeof observed.interactiveBlockIdsByKind === "object"
      ? observed.interactiveBlockIdsByKind
      : {};

  const expectedMsgSet = Array.isArray(expectedAssistantMessageIds)
    ? expectedAssistantMessageIds.filter((x) => typeof x === "string" && x)
    : [];
  if (expectedMsgSet.length > 0) {
    if (actualMsgIds.length === 0) {
      errors.push("return_zero_assistant_messages");
    } else {
      const actualSet = new Set(actualMsgIds);
      const missingMsgs = expectedMsgSet.filter((id) => !actualSet.has(id));
      if (missingMsgs.length > 0) {
        errors.push(`return_missing_assistant_messages:${missingMsgs.join(",")}`);
      }
    }
  }

  const expectedBlocks = Array.isArray(expectedBlockIds)
    ? expectedBlockIds.filter((x) => typeof x === "string" && x)
    : [];
  if (expectedBlocks.length > 0) {
    const actualBlockSet = new Set(actualBlockIds);
    const missingBlocks = expectedBlocks.filter((bid) => !actualBlockSet.has(bid));
    if (missingBlocks.length > 0) {
      errors.push(`return_missing_blocks:${missingBlocks.join(",")}`);
    }
  }

  const expectedKinds = Array.isArray(expectedInteractiveKinds)
    ? expectedInteractiveKinds.filter((x) => typeof x === "string" && x)
    : [];
  for (const kind of expectedKinds) {
    const renderedIds = Array.isArray(interactiveMap[kind]) ? interactiveMap[kind] : [];
    if (renderedIds.length === 0) {
      errors.push(`return_missing_interactive_block:${kind}`);
    }
  }

  const passed = errors.length === 0;
  return {
    passed,
    errors,
    actual: passed
      ? `returned:${actualPath} assistant_messages=${actualMsgIds.length} blocks=${actualBlockIds.length}`
      : redactSensitiveText(errors.join("; ")),
  };
}

/**
 * Reconciles live turn metadata from `POST /turns` receipt, `/messages`, and `GET /runs/{id}`.
 * Preserves failed/errored turns that have NO assistant message by falling back to `POST /turns`
 * `run_id` and the newly created user message's `id` and `scope`.
 */
export function reconcileLiveTurnFromServer({
  conversationId = null,
  postedTurnReceipt = null,
  messages = [],
  prevUserMessageIds = new Set(),
  prevAssistantMessageIds = new Set(),
  runDetail = null,
}) {
  const items = Array.isArray(messages) ? messages : [];
  const newAssistants = items.filter(
    (m) => m && m.role === "assistant" && m.id && !prevAssistantMessageIds.has(m.id),
  );
  const newAssistant = newAssistants[newAssistants.length - 1] || null;

  const newUsers = items.filter(
    (m) => m && m.role === "user" && m.id && !prevUserMessageIds.has(m.id),
  );

  let matchedUser = null;
  if (newAssistant?.parent_message_id) {
    matchedUser =
      items.find((m) => m && m.role === "user" && m.id === newAssistant.parent_message_id) ||
      null;
  }
  if (!matchedUser) {
    matchedUser = newUsers[newUsers.length - 1] || null;
  }

  const runId =
    (typeof newAssistant?.run_id === "string" && newAssistant.run_id.trim()) ||
    (typeof postedTurnReceipt?.run_id === "string" && postedTurnReceipt.run_id.trim()) ||
    (typeof matchedUser?.run_id === "string" && matchedUser.run_id.trim()) ||
    (typeof runDetail?.run_id === "string" && runDetail.run_id.trim()) ||
    null;

  const resolvedConvId =
    conversationId ||
    postedTurnReceipt?.conversation_id ||
    runDetail?.conversation_id ||
    null;

  const status =
    (typeof runDetail?.status === "string" && runDetail.status.trim()) ||
    (typeof postedTurnReceipt?.status === "string" && postedTurnReceipt.status.trim()) ||
    "error";

  const sentScope = matchedUser?.scope || postedTurnReceipt?.sent_scope || null;

  return {
    conversation_id: resolvedConvId,
    user_message_id: matchedUser?.id || postedTurnReceipt?.user_message_id || null,
    assistant_message_id: newAssistant?.id || null,
    run_id: runId,
    status,
    sent_scope: sentScope,
    text: typeof newAssistant?.text === "string" ? newAssistant.text : "",
    blocks: Array.isArray(newAssistant?.blocks)
      ? newAssistant.blocks.map((b) => ({ kind: b.kind }))
      : [],
    has_assistant_message: Boolean(newAssistant),
  };
}

/**
 * Maps an actual sent Chat API scope (from server turn / user message) back to
 * canonical `{ type, asset?, page?, anchor? }` using a `document_version_id -> asset` map.
 */
export function mapApiScopeToObservationScope(apiScope, versionToAssetMap, fallbackAsset = null) {
  if (!apiScope || typeof apiScope !== "object" || typeof apiScope.type !== "string") {
    return normalizeScopeForObservation({ type: "none" });
  }
  const type = apiScope.type;
  const resolveAssetByVersion = (verId) => {
    if (!verId || !versionToAssetMap) return fallbackAsset || null;
    return versionToAssetMap.get(verId) || fallbackAsset || null;
  };

  if (type === "none" || type === "library" || type === "owned_library") {
    return { type };
  }
  if (type === "document") {
    return normalizeScopeForObservation({
      type,
      asset: resolveAssetByVersion(apiScope.document_version_id),
    });
  }
  if (type === "page") {
    return normalizeScopeForObservation({
      type,
      asset: resolveAssetByVersion(apiScope.document_version_id),
      page: apiScope.page_number,
    });
  }
  if (type === "selection") {
    const firstSel = Array.isArray(apiScope.selection) ? apiScope.selection[0] : null;
    const anchor = firstSel?.source_sentence_id || firstSel?.block_id || null;
    return normalizeScopeForObservation({
      type,
      asset: resolveAssetByVersion(apiScope.document_version_id),
      ...(anchor ? { anchor } : {}),
    });
  }
  if (type === "document_versions" && Array.isArray(apiScope.ids) && apiScope.ids.length > 0) {
    return normalizeScopeForObservation({
      type,
      asset: resolveAssetByVersion(apiScope.ids[0]),
    });
  }
  return normalizeScopeForObservation({ type, asset: fallbackAsset });
}

function coerceActionString(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return redactSensitiveText(value);
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return redactSensitiveText(JSON.stringify(value));
}

/**
 * Normalizes an action record to canonical `{ name, passed, expected, actual }`
 * where `expected` and `actual` are ALWAYS strings.
 */
export function normalizeActionRecord(action) {
  const name = typeof action?.name === "string" ? action.name.trim() : "";
  if (!STANDARD_ACTION_SET.has(name)) {
    throw new Error(
      `Invalid action name "${name}". Allowed actions: ${STANDARD_ACTION_NAMES.join(", ")}`,
    );
  }
  return {
    name,
    passed: Boolean(action?.passed),
    expected: coerceActionString(action?.expected),
    actual: coerceActionString(action?.actual),
  };
}

export function normalizeCitationRecord(cit, defaultAsset = null) {
  return {
    asset:
      typeof cit?.asset === "string" && cit.asset.trim()
        ? cit.asset.trim()
        : defaultAsset || null,
    page:
      typeof cit?.page === "number" && Number.isInteger(cit.page) && cit.page > 0
        ? cit.page
        : null,
    anchor:
      typeof cit?.anchor === "string" && cit.anchor.trim()
        ? redactSensitiveText(cit.anchor.trim())
        : null,
    opened: Boolean(cit?.opened),
  };
}

/**
 * Normalizes evidence entries into safe relative path strings (no raw HAR, cookies, or absolute paths).
 */
export function normalizeEvidenceList(rawEvidence, baseDir = "") {
  if (!Array.isArray(rawEvidence)) return [];
  const out = [];
  for (const item of rawEvidence) {
    if (!item) continue;
    if (typeof item === "string") {
      const safe = sanitizeEvidencePath(item, baseDir);
      if (safe) out.push(safe);
    } else if (typeof item === "object") {
      if (typeof item.type === "string" && item.type.toLowerCase().includes("har")) {
        throw new Error("Raw HAR evidence is strictly forbidden by reader-observation.v1");
      }
      const safe = sanitizeEvidencePath(item.path, baseDir);
      if (safe) out.push(safe);
    }
  }
  return out;
}

/**
 * Evaluates a single turn (1-based `turnIndex`: 1, 2, ...).
 *
 * CRITICAL CONTRACT RULE:
 * - `turn.status` stores ONLY the real terminal run status from `/runs` (e.g. `completed`,
 *   `failed`, `cancelled`, `insufficient_evidence`, `error`).
 * - UI/oracle anomalies (`empty_ui`, `missing_block`, `wrong_sentence_count`) are NEVER conflated
 *   into API `status`; they are emitted as structured prefixes in `turn.browser_errors` and returned
 *   separately via `uiChecks` helper (`inspectTurnUiHealth`) when internal diagnostics need them.
 * - `turn.turn_id` prefers the real server user message ID (`apiReceipt.user_message_id` /
 *   `apiReceipt.turn_id`) so it reconciles directly against `POST /turns` and `/messages`.
 */
export function evaluateTurnObservation({
  turnSpec = {},
  oracleSpec = null,
  turnIndex = 1,
  defaultAsset = null,
  actualScope = null,
  apiReceipt = null,
  domSnapshot = null,
  actions = [],
  citations = [],
  browserErrors = [],
  evidence = [],
  evidenceBaseDir = "",
}) {
  if (!Number.isInteger(turnIndex) || turnIndex < 1) {
    throw new Error(`turnIndex must be a 1-based integer (got ${turnIndex})`);
  }

  // Reconcile turn_id using server user message ID first, falling back to spec/index in offline replay
  const turnId =
    (typeof apiReceipt?.user_message_id === "string" && apiReceipt.user_message_id.trim()) ||
    (typeof apiReceipt?.turn_id === "string" && apiReceipt.turn_id.trim()) ||
    (typeof turnSpec.turn_id === "string" && turnSpec.turn_id.trim()) ||
    `turn_${turnIndex}`;

  const runId =
    typeof apiReceipt?.run_id === "string" && apiReceipt.run_id.trim()
      ? apiReceipt.run_id.trim()
      : null;
  const conversationId =
    typeof apiReceipt?.conversation_id === "string" && apiReceipt.conversation_id.trim()
      ? apiReceipt.conversation_id.trim()
      : null;

  const scope = normalizeScopeForObservation(
    actualScope || turnSpec.scope,
    defaultAsset,
  );
  const renderedText = redactSensitiveText(domSnapshot?.rendered_text ?? "").trim();
  const blocks = aggregateBlocks(domSnapshot?.blocks ?? []);
  const normActions = (actions || []).map(normalizeActionRecord);
  const normCitations = (citations || []).map((c) =>
    normalizeCitationRecord(c, scope.asset || defaultAsset),
  );
  const normErrors = (browserErrors || [])
    .filter(Boolean)
    .map((e) => redactSensitiveText(e));
  const normEvidence = normalizeEvidenceList(evidence, evidenceBaseDir);

  const expected =
    (oracleSpec?.expected && typeof oracleSpec.expected === "object"
      ? oracleSpec.expected
      : null) ||
    (turnSpec.expected && typeof turnSpec.expected === "object"
      ? turnSpec.expected
      : {});

  // Real terminal status from `/runs` (never replaced by UI-only labels)
  const rawReceiptStatus =
    typeof apiReceipt?.status === "string" && apiReceipt.status.trim()
      ? apiReceipt.status.trim()
      : "error";
  const status = VALID_STATUS_SET.has(rawReceiptStatus)
    ? rawReceiptStatus
    : rawReceiptStatus === "ok"
      ? "completed"
      : "error";

  // UI/Oracle checks (recorded strictly in browser_errors, never mutating API run status)
  const apiHasContent = Boolean(
    apiReceipt &&
      status === "completed" &&
      (Boolean(String(apiReceipt.text || "").trim()) ||
        (Array.isArray(apiReceipt.blocks) && apiReceipt.blocks.length > 0) ||
        apiReceipt.has_response_content === true),
  );
  const uiIsEmpty = renderedText.length === 0 && blocks.length === 0;
  if (apiHasContent && uiIsEmpty) {
    normErrors.push(
      "empty_ui: server run completed with response content but rendered UI is empty",
    );
  }

  const blockCountByKind = new Map(blocks.map((b) => [b.kind, b.count]));
  const requiredBlocks = Array.isArray(expected.required_blocks)
    ? expected.required_blocks
    : Array.isArray(expected.blocks)
      ? expected.blocks
      : [];
  const missingBlocks = [];
  for (const req of requiredBlocks) {
    if (typeof req === "string") {
      if ((blockCountByKind.get(req) || 0) < 1) {
        missingBlocks.push({ kind: req, expectedMin: 1, actual: 0 });
      }
    } else if (req && typeof req === "object" && typeof req.kind === "string") {
      const minCount = typeof req.count === "number" ? req.count : 1;
      const actualCount = blockCountByKind.get(req.kind) || 0;
      if (actualCount < minCount) {
        missingBlocks.push({ kind: req.kind, expectedMin: minCount, actual: actualCount });
      }
    }
  }
  if (Array.isArray(apiReceipt?.blocks)) {
    const apiInteractiveKinds = new Set(
      apiReceipt.blocks
        .map((b) => (typeof b === "string" ? b : b?.kind))
        .filter((k) => k && k !== "text"),
    );
    for (const kind of apiInteractiveKinds) {
      if ((blockCountByKind.get(kind) || 0) < 1) {
        if (!missingBlocks.some((m) => m.kind === kind)) {
          missingBlocks.push({ kind, expectedMin: 1, actual: 0 });
        }
      }
    }
  }
  if (missingBlocks.length > 0) {
    normErrors.push(
      `missing_block: ${missingBlocks.map((m) => `${m.kind}(expected>=${m.expectedMin},actual=${m.actual})`).join(", ")}`,
    );
  }

  const actualSentenceCount = countSentences(renderedText);
  let wrongSentenceCount = false;
  if (typeof expected.sentence_count === "number") {
    wrongSentenceCount = actualSentenceCount !== expected.sentence_count;
  } else {
    if (
      typeof expected.min_sentences === "number" &&
      actualSentenceCount < expected.min_sentences
    ) {
      wrongSentenceCount = true;
    }
    if (
      typeof expected.max_sentences === "number" &&
      actualSentenceCount > expected.max_sentences
    ) {
      wrongSentenceCount = true;
    }
  }
  if (wrongSentenceCount) {
    const expDesc =
      typeof expected.sentence_count === "number"
        ? `=${expected.sentence_count}`
        : `[${expected.min_sentences ?? 0}..${expected.max_sentences ?? "inf"}]`;
    normErrors.push(
      `wrong_sentence_count: expected ${expDesc}, actual ${actualSentenceCount}`,
    );
  }

  return {
    index: turnIndex,
    turn_id: turnId,
    run_id: runId,
    conversation_id: conversationId,
    status,
    scope,
    rendered_text: renderedText,
    blocks,
    actions: normActions,
    citations: normCitations,
    browser_errors: normErrors,
    evidence: normEvidence,
  };
}

/**
 * Exports the strict canonical per-case `reader-observation.v1` object expected by Codex Python:
 * `{ schema, case_id, fingerprint, kind, turns }`.
 * Any case-level errors are folded into the last turn's `browser_errors` when turns exist.
 */
export function toCanonicalCaseObservation({
  kind = "replay",
  caseSpec,
  plan = null,
  cliFingerprint = null,
  turns = [],
  caseBrowserErrors = [],
}) {
  if (!caseSpec || typeof caseSpec.id !== "string" || !caseSpec.id.trim()) {
    throw new Error("caseSpec.id is required to build reader-observation.v1");
  }
  if (!VALID_KIND_SET.has(kind)) {
    throw new Error(
      `Invalid observation kind "${kind}". Allowed: ${VALID_OBSERVATION_KINDS.join(", ")}`,
    );
  }

  const fingerprint = resolveCaseFingerprint(caseSpec, plan, cliFingerprint);
  const normCaseErrors = (caseBrowserErrors || [])
    .filter(Boolean)
    .map((e) => redactSensitiveText(e));

  const clonedTurns = Array.isArray(turns)
    ? turns.map((t) => ({
        ...t,
        browser_errors: [...(t.browser_errors || [])],
        evidence: [...(t.evidence || [])],
      }))
    : [];

  if (normCaseErrors.length > 0 && clonedTurns.length > 0) {
    const lastTurn = clonedTurns[clonedTurns.length - 1];
    for (const err of normCaseErrors) {
      if (!lastTurn.browser_errors.includes(err)) {
        lastTurn.browser_errors.push(err);
      }
    }
  }

  const canonical = {
    schema: OBSERVATION_SCHEMA,
    case_id: caseSpec.id.trim(),
    fingerprint,
    kind,
    turns: clonedTurns,
  };

  validateObservation(canonical);
  return canonical;
}

/**
 * Alias kept for internal callers/tests; returns canonical per-case observation.
 */
export function buildCaseObservation(params) {
  return toCanonicalCaseObservation({
    kind: params.kind,
    caseSpec: params.caseSpec,
    plan: params.plan,
    cliFingerprint: params.cliFingerprint,
    turns: params.turns,
    caseBrowserErrors: params.caseBrowserErrors ?? params.browserErrors ?? [],
  });
}

/**
 * Strictly validates a canonical per-case observation against `reader-observation.v1`.
 */
export function validateObservation(obs) {
  if (!obs || typeof obs !== "object") {
    throw new Error("Observation must be an object");
  }
  const allowedTopKeys = new Set(["schema", "case_id", "fingerprint", "kind", "turns"]);
  for (const k of Object.keys(obs)) {
    if (!allowedTopKeys.has(k)) {
      throw new Error(`Unexpected top-level key "${k}" in canonical reader-observation.v1`);
    }
  }
  if (obs.schema !== OBSERVATION_SCHEMA) {
    throw new Error(`Expected schema=${OBSERVATION_SCHEMA} (got ${obs.schema})`);
  }
  if (typeof obs.case_id !== "string" || !obs.case_id.trim()) {
    throw new Error("Observation missing non-empty case_id");
  }
  if (obs.fingerprint !== null && typeof obs.fingerprint !== "string") {
    throw new Error("Observation fingerprint must be string or null");
  }
  if (!VALID_KIND_SET.has(obs.kind)) {
    throw new Error(`Observation has invalid kind: ${obs.kind}`);
  }
  if (!Array.isArray(obs.turns)) {
    throw new Error("Observation turns must be an array");
  }

  const allowedScopeKeys = new Set(["type", "asset", "page", "anchor"]);

  for (let i = 0; i < obs.turns.length; i += 1) {
    const t = obs.turns[i];
    const expectedIndex = i + 1;
    if (t.index !== expectedIndex) {
      throw new Error(`Turn at position ${i} must have 1-based index=${expectedIndex} (got ${t.index})`);
    }
    if (typeof t.turn_id !== "string" || !t.turn_id) {
      throw new Error(`Turn ${expectedIndex} missing turn_id`);
    }
    if (!VALID_STATUS_SET.has(t.status)) {
      throw new Error(`Turn ${expectedIndex} has non-terminal/invalid run status: ${t.status}`);
    }
    if (!t.scope || typeof t.scope !== "object" || typeof t.scope.type !== "string") {
      throw new Error(`Turn ${expectedIndex} missing valid scope`);
    }
    for (const key of Object.keys(t.scope)) {
      if (!allowedScopeKeys.has(key)) {
        throw new Error(`Turn ${expectedIndex} scope has disallowed key "${key}"`);
      }
      if (t.scope[key] === null || t.scope[key] === undefined) {
        throw new Error(`Turn ${expectedIndex} scope must omit null/undefined key "${key}"`);
      }
    }
    if (typeof t.rendered_text !== "string") {
      throw new Error(`Turn ${expectedIndex} rendered_text must be string`);
    }
    if (!Array.isArray(t.blocks)) {
      throw new Error(`Turn ${expectedIndex} blocks must be array`);
    }
    for (const b of t.blocks) {
      if (typeof b.kind !== "string" || !Number.isInteger(b.count) || b.count < 1) {
        throw new Error(`Turn ${expectedIndex} has invalid block: ${JSON.stringify(b)}`);
      }
    }
    if (!Array.isArray(t.actions)) {
      throw new Error(`Turn ${expectedIndex} actions must be array`);
    }
    for (const a of t.actions) {
      if (!STANDARD_ACTION_SET.has(a.name) || typeof a.passed !== "boolean") {
        throw new Error(`Turn ${expectedIndex} has invalid action: ${JSON.stringify(a)}`);
      }
      if (typeof a.expected !== "string" || typeof a.actual !== "string") {
        throw new Error(`Turn ${expectedIndex} action ${a.name} expected/actual must be strings`);
      }
    }
    if (!Array.isArray(t.citations)) {
      throw new Error(`Turn ${expectedIndex} citations must be array`);
    }
    for (const c of t.citations) {
      if (typeof c.opened !== "boolean") {
        throw new Error(`Turn ${expectedIndex} citation missing boolean opened`);
      }
      for (const reqKey of ["asset", "page", "anchor", "opened"]) {
        if (!(reqKey in c)) {
          throw new Error(`Turn ${expectedIndex} citation missing key "${reqKey}"`);
        }
      }
    }
    if (!Array.isArray(t.browser_errors) || !Array.isArray(t.evidence)) {
      throw new Error(`Turn ${expectedIndex} missing browser_errors or evidence array`);
    }
    for (const evPath of t.evidence) {
      if (typeof evPath !== "string" || !evPath || path.isAbsolute(evPath) || /\.har$/i.test(evPath)) {
        throw new Error(`Turn ${expectedIndex} has invalid evidence path: ${JSON.stringify(evPath)}`);
      }
    }
  }

  // Secret-leak guard across serialized JSON
  const serialized = JSON.stringify(obs);
  for (const { re } of SENSITIVE_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(serialized)) {
      throw new Error("Observation validation failed: unredacted sensitive token detected");
    }
  }

  return true;
}

/* ============================================================================
 * Opt-In Supplemental Quiz Reload Evidence (reader-quiz-reload-evidence.v1)
 * ============================================================================
 * Strictly opt-in and separate from canonical `reader-observation.v1`:
 * - Never alters locked oracle/manifest, never adds a new graded action,
 *   never mutates canonical observations or old reports.
 * - Verifies N distinct `quick_check` block IDs on the same assistant message
 *   and conversation across before-reload DOM, persisted `/messages`, after-reload
 *   hydration, and return-to-reader, with zero extra turns / API POSTs.
 * - Explicitly distinguishes server-persisted quiz blocks from intentionally
 *   ephemeral in-memory quiz selections/progress in ChatStore.
 */

const QUIZ_RELOAD_ALLOWED_TOP_KEYS = new Set([
  "schema",
  "recorded_at",
  "case_id",
  "fingerprint",
  "kind",
  "passed",
  "conversation_id",
  "assistant_message_id",
  "expected_min_distinct_quiz_blocks",
  "persisted_messages_endpoint",
  "before_reload",
  "after_reload",
  "return_to_reader",
  "post_reload_feedback_check",
  "ui_selection_persistence",
  "network_invariants",
  "errors",
]);

function dedupeNonEmptyStrings(items) {
  if (!Array.isArray(items)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of items) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

function sameStringSet(a, b) {
  const sa = new Set(dedupeNonEmptyStrings(a));
  const sb = new Set(dedupeNonEmptyStrings(b));
  if (sa.size !== sb.size) return false;
  for (const item of sa) {
    if (!sb.has(item)) return false;
  }
  return true;
}

/**
 * Determines whether the narrow opt-in quiz-reload supplemental evidence check
 * should run for a given case. Default is strictly OFF unless an explicit output
 * path/dir is configured.
 */
export function shouldRunQuizReloadEvidenceCheck({
  caseId,
  opts = {},
  distinctQuizBlockCount = 0,
}) {
  const hasOutputTarget = Boolean(
    (typeof opts?.quizReloadEvidenceOut === "string" &&
      opts.quizReloadEvidenceOut.trim()) ||
      (typeof opts?.quizReloadEvidenceDir === "string" &&
        opts.quizReloadEvidenceDir.trim()),
  );
  if (!hasOutputTarget) return false;

  const minBlocks =
    typeof opts?.quizReloadMinBlocks === "number" &&
    Number.isInteger(opts.quizReloadMinBlocks) &&
    opts.quizReloadMinBlocks >= 1
      ? opts.quizReloadMinBlocks
      : 5;

  const rawCases =
    typeof opts?.quizReloadCases === "string" && opts.quizReloadCases.trim()
      ? opts.quizReloadCases.trim()
      : "R1-P01";
  const tokens = rawCases
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (tokens.length === 0) return false;

  const lowerTokens = tokens.map((t) => t.toLowerCase());
  if (lowerTokens.includes("auto") || lowerTokens.includes("*")) {
    return distinctQuizBlockCount >= minBlocks;
  }
  const normCaseId = typeof caseId === "string" ? caseId.trim().toLowerCase() : "";
  return Boolean(normCaseId && lowerTokens.includes(normCaseId));
}

/**
 * Builds and validates a safe, sanitized `reader-quiz-reload-evidence.v1` record.
 * Reuses C04 `verifyReloadHydration` & `verifyReturnToReaderHydration` directly.
 */
export function buildQuizReloadEvidenceRecord({
  caseId,
  fingerprint = null,
  kind = "live_reader",
  expectedMinDistinctQuizBlocks = 5,
  expectedDocumentId = null,
  expectedNotebookId = null,
  conversationId = null,
  assistantMessageId = null,
  persistedMessagesCheck = null,
  beforeReload = null,
  afterReload = null,
  returnToReader = null,
  postReloadFeedbackCheck = null,
  uiSelectionPersistence = null,
  turnsPostedDelta = 0,
  extraApiPostDelta = 0,
  recordedAt = new Date().toISOString(),
}) {
  if (typeof caseId !== "string" || !caseId.trim()) {
    throw new Error("caseId is required for reader-quiz-reload-evidence.v1");
  }
  const minBlocks =
    typeof expectedMinDistinctQuizBlocks === "number" &&
    Number.isInteger(expectedMinDistinctQuizBlocks) &&
    expectedMinDistinctQuizBlocks >= 1
      ? expectedMinDistinctQuizBlocks
      : 5;

  const errors = [];
  const normConvId =
    typeof conversationId === "string" && conversationId.trim()
      ? conversationId.trim()
      : null;
  const normMsgId =
    typeof assistantMessageId === "string" && assistantMessageId.trim()
      ? assistantMessageId.trim()
      : null;

  if (!normConvId) errors.push("missing_conversation_id");
  if (!normMsgId) errors.push("missing_assistant_message_id");

  const persistedIds = dedupeNonEmptyStrings(
    persistedMessagesCheck?.distinctQuizBlockIds ??
      persistedMessagesCheck?.distinct_quiz_block_ids ??
      [],
  );
  const persistedOk = Boolean(persistedMessagesCheck?.ok);
  const persistedMsgPresent = Boolean(
    persistedMessagesCheck?.assistantMessageIdPresent ??
      persistedMessagesCheck?.assistant_message_id_present,
  );
  if (!persistedOk) errors.push("persisted_messages_endpoint_failed");
  if (!persistedMsgPresent) errors.push("persisted_assistant_message_missing");
  if (persistedIds.length < minBlocks) {
    errors.push(
      `persisted_insufficient_distinct_quiz_blocks:count=${persistedIds.length},expected_min=${minBlocks}`,
    );
  }

  const beforeIds = dedupeNonEmptyStrings(
    beforeReload?.distinctQuizBlockIds ??
      beforeReload?.distinct_quiz_block_ids ??
      [],
  );
  const beforeMsgPresent = Boolean(
    beforeReload?.assistantMessageIdPresent ??
      beforeReload?.assistant_message_id_present ??
      (normMsgId &&
        Array.isArray(beforeReload?.assistantMessageIds) &&
        beforeReload.assistantMessageIds.includes(normMsgId)),
  );
  if (!beforeMsgPresent) errors.push("before_reload_assistant_message_missing");
  if (beforeIds.length < minBlocks) {
    errors.push(
      `before_reload_insufficient_distinct_quiz_blocks:count=${beforeIds.length},expected_min=${minBlocks}`,
    );
  }

  const expectedBlockIds = persistedIds.length > 0 ? persistedIds : beforeIds;
  const expectedReloadPath =
    typeof afterReload?.expectedPathname === "string" && afterReload.expectedPathname
      ? afterReload.expectedPathname
      : normConvId
        ? `/app/chat/${encodeURIComponent(normConvId)}`
        : null;

  const afterIds = dedupeNonEmptyStrings(
    afterReload?.distinctQuizBlockIds ??
      afterReload?.distinct_quiz_block_ids ??
      afterReload?.interactiveBlockIdsByKind?.quick_check ??
      [],
  );
  const reloadCheck = verifyReloadHydration({
    expectedPathname: expectedReloadPath,
    expectedConversationId: normConvId,
    expectedAssistantMessageIds: normMsgId ? [normMsgId] : [],
    expectedBlockIds,
    expectedInteractiveKinds: ["quick_check"],
    observed: {
      pathname: afterReload?.pathname || "",
      assistantMessageIds: Array.isArray(afterReload?.assistantMessageIds)
        ? afterReload.assistantMessageIds
        : [],
      blockIds: Array.isArray(afterReload?.blockIds)
        ? afterReload.blockIds
        : afterIds,
      interactiveBlockIdsByKind: afterReload?.interactiveBlockIdsByKind || {
        quick_check: afterIds,
      },
      activeConversationId: afterReload?.activeConversationId ?? null,
    },
    turnsPostedDelta,
  });
  const afterMatchPersisted =
    expectedBlockIds.length > 0 && sameStringSet(afterIds, expectedBlockIds);
  const afterMatchBefore =
    beforeIds.length > 0 && sameStringSet(afterIds, beforeIds);
  if (!reloadCheck.passed) {
    errors.push(...reloadCheck.errors);
  }
  if (afterIds.length < minBlocks) {
    errors.push(
      `after_reload_insufficient_distinct_quiz_blocks:count=${afterIds.length},expected_min=${minBlocks}`,
    );
  }
  if (!afterMatchPersisted) {
    errors.push("after_reload_quiz_block_ids_mismatch_persisted");
  }
  if (!afterMatchBefore) {
    errors.push("after_reload_quiz_block_ids_mismatch_before_reload");
  }

  let returnSection = null;
  if (returnToReader && typeof returnToReader === "object") {
    const returnIds = dedupeNonEmptyStrings(
      returnToReader.distinctQuizBlockIds ??
        returnToReader.distinct_quiz_block_ids ??
        returnToReader.interactiveBlockIdsByKind?.quick_check ??
        [],
    );
    const returnCheck = verifyReturnToReaderHydration({
      expectedDocumentId,
      expectedNotebookId,
      expectedConversationId: normConvId,
      expectedAssistantMessageIds: normMsgId ? [normMsgId] : [],
      expectedBlockIds,
      expectedInteractiveKinds: ["quick_check"],
      observed: {
        pathname: returnToReader.pathname || "",
        chatPanelOpen: Boolean(returnToReader.chatPanelOpen),
        assistantMessageIds: Array.isArray(returnToReader.assistantMessageIds)
          ? returnToReader.assistantMessageIds
          : [],
        blockIds: Array.isArray(returnToReader.blockIds)
          ? returnToReader.blockIds
          : returnIds,
        interactiveBlockIdsByKind: returnToReader.interactiveBlockIdsByKind || {
          quick_check: returnIds,
        },
        activeConversationId: returnToReader.activeConversationId ?? null,
      },
      turnsPostedDelta,
    });
    const returnMatchPersisted =
      expectedBlockIds.length > 0 && sameStringSet(returnIds, expectedBlockIds);
    if (!returnCheck.passed) {
      errors.push(...returnCheck.errors);
    }
    if (returnIds.length < minBlocks) {
      errors.push(
        `return_to_reader_insufficient_distinct_quiz_blocks:count=${returnIds.length},expected_min=${minBlocks}`,
      );
    }
    if (!returnMatchPersisted) {
      errors.push("return_to_reader_quiz_block_ids_mismatch_persisted");
    }
    returnSection = {
      pathname: typeof returnToReader.pathname === "string" ? returnToReader.pathname : "",
      passed: returnCheck.passed && returnIds.length >= minBlocks && returnMatchPersisted,
      actual: returnCheck.actual,
      chat_panel_open: Boolean(returnToReader.chatPanelOpen),
      assistant_message_id_present: Boolean(
        normMsgId &&
          Array.isArray(returnToReader.assistantMessageIds) &&
          returnToReader.assistantMessageIds.includes(normMsgId),
      ),
      distinct_quiz_block_ids: returnIds,
      distinct_quiz_block_count: returnIds.length,
      exact_block_ids_match_persisted: returnMatchPersisted,
    };
  }

  let feedbackSection = null;
  if (postReloadFeedbackCheck && typeof postReloadFeedbackCheck === "object") {
    const wrongOk = Boolean(
      postReloadFeedbackCheck.wrongFeedbackObserved ??
        postReloadFeedbackCheck.wrong_feedback_observed,
    );
    const correctOk = Boolean(
      postReloadFeedbackCheck.correctFeedbackObserved ??
        postReloadFeedbackCheck.correct_feedback_observed,
    );
    const retryOk = Boolean(
      postReloadFeedbackCheck.retryWorked ?? postReloadFeedbackCheck.retry_worked,
    );
    const fbPassed = wrongOk && correctOk && retryOk && turnsPostedDelta === 0 && extraApiPostDelta === 0;
    if (!wrongOk) errors.push("post_reload_wrong_feedback_not_observed");
    if (!correctOk) errors.push("post_reload_correct_feedback_not_observed");
    if (!retryOk) errors.push("post_reload_retry_not_worked");
    feedbackSection = {
      block_id:
        typeof postReloadFeedbackCheck.blockId === "string"
          ? postReloadFeedbackCheck.blockId
          : typeof postReloadFeedbackCheck.block_id === "string"
            ? postReloadFeedbackCheck.block_id
            : null,
      wrong_feedback_observed: wrongOk,
      correct_feedback_observed: correctOk,
      retry_worked: retryOk,
      passed: fbPassed,
    };
  }

  const zeroNewRequests = turnsPostedDelta === 0 && extraApiPostDelta === 0;
  if (extraApiPostDelta > 0) {
    errors.push(`unexpected_api_post_during_quiz_reload_check:delta=${extraApiPostDelta}`);
  }

  const initFeedbackCount =
    typeof uiSelectionPersistence?.initialFeedbackCountAfterReload === "number"
      ? uiSelectionPersistence.initialFeedbackCountAfterReload
      : typeof uiSelectionPersistence?.initial_feedback_count_after_reload === "number"
        ? uiSelectionPersistence.initial_feedback_count_after_reload
        : null;
  const initProgressAttempted =
    typeof uiSelectionPersistence?.initialProgressAttemptedAfterReload === "number"
      ? uiSelectionPersistence.initialProgressAttemptedAfterReload
      : typeof uiSelectionPersistence?.initial_progress_attempted_after_reload === "number"
        ? uiSelectionPersistence.initial_progress_attempted_after_reload
        : null;
  const localSelectionsReset =
    typeof uiSelectionPersistence?.localSelectionsResetOnReload === "boolean"
      ? uiSelectionPersistence.localSelectionsResetOnReload
      : initFeedbackCount !== null
        ? initFeedbackCount === 0 && (initProgressAttempted === null || initProgressAttempted === 0)
        : true;

  const dedupedErrors = dedupeNonEmptyStrings(errors.map((e) => redactSensitiveText(e)));
  const record = {
    schema: QUIZ_RELOAD_EVIDENCE_SCHEMA,
    recorded_at: typeof recordedAt === "string" && recordedAt ? recordedAt : new Date().toISOString(),
    case_id: caseId.trim(),
    fingerprint: typeof fingerprint === "string" && fingerprint.trim() ? fingerprint.trim() : null,
    kind,
    passed: dedupedErrors.length === 0,
    conversation_id: normConvId,
    assistant_message_id: normMsgId,
    expected_min_distinct_quiz_blocks: minBlocks,
    persisted_messages_endpoint: {
      ok: persistedOk,
      assistant_message_id_present: persistedMsgPresent,
      distinct_quiz_block_ids: persistedIds,
      distinct_quiz_block_count: persistedIds.length,
    },
    before_reload: {
      pathname: typeof beforeReload?.pathname === "string" ? beforeReload.pathname : "",
      assistant_message_id_present: beforeMsgPresent,
      distinct_quiz_block_ids: beforeIds,
      distinct_quiz_block_count: beforeIds.length,
    },
    after_reload: {
      pathname: typeof afterReload?.pathname === "string" ? afterReload.pathname : "",
      passed:
        reloadCheck.passed &&
        afterIds.length >= minBlocks &&
        afterMatchPersisted &&
        afterMatchBefore,
      actual: reloadCheck.actual,
      assistant_message_id_present: Boolean(
        normMsgId &&
          Array.isArray(afterReload?.assistantMessageIds) &&
          afterReload.assistantMessageIds.includes(normMsgId),
      ),
      distinct_quiz_block_ids: afterIds,
      distinct_quiz_block_count: afterIds.length,
      exact_block_ids_match_persisted: afterMatchPersisted,
      exact_block_ids_match_before_reload: afterMatchBefore,
    },
    return_to_reader: returnSection,
    post_reload_feedback_check: feedbackSection,
    ui_selection_persistence: {
      server_blocks_persisted: persistedOk && afterMatchPersisted && afterIds.length >= minBlocks,
      local_selections_reset_on_reload: localSelectionsReset,
      initial_feedback_count_after_reload: initFeedbackCount,
      initial_progress_attempted_after_reload: initProgressAttempted,
      product_behavior_note:
        "Server-backed quick_check blocks persist across browser reload via /messages; learner answer selections and practice progress are intentionally in-memory in ChatStore and reset on full browser reload.",
    },
    network_invariants: {
      turns_posted_delta: turnsPostedDelta,
      extra_api_post_delta: extraApiPostDelta,
      zero_new_requests: zeroNewRequests,
    },
    errors: dedupedErrors,
  };

  validateQuizReloadEvidenceRecord(record);
  return record;
}

/**
 * Validates a supplemental `reader-quiz-reload-evidence.v1` record:
 * - Enforces exact top-level allowlist (no raw provider responses, no prose/answers, no cookies)
 * - Runs secret-leak guard across serialized JSON
 */
export function validateQuizReloadEvidenceRecord(record) {
  if (!record || typeof record !== "object") {
    throw new Error("Quiz reload evidence record must be an object");
  }
  for (const key of Object.keys(record)) {
    if (!QUIZ_RELOAD_ALLOWED_TOP_KEYS.has(key)) {
      throw new Error(`Unexpected top-level key "${key}" in ${QUIZ_RELOAD_EVIDENCE_SCHEMA}`);
    }
  }
  if (record.schema !== QUIZ_RELOAD_EVIDENCE_SCHEMA) {
    throw new Error(`Expected schema=${QUIZ_RELOAD_EVIDENCE_SCHEMA} (got ${record.schema})`);
  }
  if (typeof record.case_id !== "string" || !record.case_id.trim()) {
    throw new Error("Quiz reload evidence missing case_id");
  }
  if (typeof record.passed !== "boolean") {
    throw new Error("Quiz reload evidence missing boolean passed");
  }
  if (!record.ui_selection_persistence || typeof record.ui_selection_persistence !== "object") {
    throw new Error("Quiz reload evidence missing ui_selection_persistence");
  }
  if (!record.network_invariants || typeof record.network_invariants !== "object") {
    throw new Error("Quiz reload evidence missing network_invariants");
  }
  const serialized = JSON.stringify(record);
  for (const { re } of SENSITIVE_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(serialized)) {
      throw new Error("Quiz reload evidence validation failed: unredacted sensitive token detected");
    }
  }
  return true;
}
