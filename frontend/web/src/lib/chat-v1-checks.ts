import {
  countCodePoints,
  normalizeNfcTrim,
  sliceByCodePoints,
  utf16OffsetToCodePointOffset,
} from "./chat-api";
import { CHAT_V1_PUBLIC_FIXTURE } from "./chat-fixture";

export interface ChatCheckResult {
  name: string;
  passed: boolean;
  detail: string;
}

/**
 * Isolated deterministic UI logic checks using public synthetic fixture data
 * (CHAT_V1_PUBLIC_FIXTURE). Never makes network calls or claims model quality.
 */
export function runChatV1IsolatedChecks(): ChatCheckResult[] {
  const results: ChatCheckResult[] = [];

  // 1. NFC trim + Unicode code-point counting (Vietnamese combining marks + emoji)
  const decomposedVi = "  Tie\u0302\u0301ng Vie\u0323\u0302t 😀  ";
  const normalized = normalizeNfcTrim(decomposedVi);
  const cpCount = countCodePoints(normalized);
  results.push({
    name: "nfc_trim_code_points",
    passed: normalized === "Tiếng Việt 😀" && cpCount === 12,
    detail: `normalized="${normalized}", codePoints=${cpCount}`,
  });

  // 2. Duplicate sentence code-point offset precision
  const dupText = "Đọc trục hoành. Đọc trục hoành.";
  const secondIdx = dupText.indexOf("Đọc trục hoành.", 5);
  const startCp = utf16OffsetToCodePointOffset(dupText, secondIdx);
  const endCp = utf16OffsetToCodePointOffset(
    dupText,
    secondIdx + "Đọc trục hoành.".length,
  );
  const sliced = sliceByCodePoints(dupText, startCp, endCp);
  results.push({
    name: "duplicate_sentence_code_point_slice",
    passed: startCp === 16 && sliced === "Đọc trục hoành.",
    detail: `start=${startCp}, end=${endCp}, slice="${sliced}"`,
  });

  // 3. Public fixture schema sanity
  const conv = CHAT_V1_PUBLIC_FIXTURE.conversation;
  const firstMsg = CHAT_V1_PUBLIC_FIXTURE.items[0];
  results.push({
    name: "public_fixture_contract_shape",
    passed:
      conv.id === "c_demo" &&
      conv.revision === 2 &&
      firstMsg?.blocks[0]?.kind === "text" &&
      CHAT_V1_PUBLIC_FIXTURE.events.length === 2,
    detail: `conv=${conv.id} rev=${conv.revision} msg=${firstMsg?.id}`,
  });

  return results;
}
