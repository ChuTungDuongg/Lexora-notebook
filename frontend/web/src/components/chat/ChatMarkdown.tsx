"use client";

import { Fragment, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import type { ChatCitation } from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  ChatCitationChip,
  buildCompactCitationIndex,
  type IndexedCitationEntry,
} from "./ChatCitationChip";

const MAX_CODE_BLOCK_CHARS = 12_000;
const MAX_MATH_CHARS = 2_000;

function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed, "https://lexora.invalid");
    if (
      parsed.protocol === "https:" ||
      parsed.protocol === "http:" ||
      parsed.protocol === "mailto:"
    ) {
      // Reject relative-resolved paths that lacked explicit safe protocol
      if (
        !trimmed.startsWith("https://") &&
        !trimmed.startsWith("http://") &&
        !trimmed.startsWith("mailto:")
      ) {
        return null;
      }
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function CodeBlock({
  lang,
  code,
}: {
  lang: string;
  code: string;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const [copied, setCopied] = useState(false);

  const truncated = code.length > MAX_CODE_BLOCK_CHARS;
  const visibleCode = truncated
    ? `${code.slice(0, MAX_CODE_BLOCK_CHARS)}\n…`
    : code;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 1800);
      }
    } catch {
      // Clipboard denied: fail gracefully
    }
  };

  return (
    <div className="my-2.5 overflow-hidden rounded-xl border border-border bg-surface-muted">
      <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-1.5 text-[11px] text-ink-muted">
        <span className="font-mono uppercase">{lang || "code"}</span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:bg-surface hover:text-ink"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-primary" aria-hidden="true" />
              <span>{vi ? "Đã chép" : "Copied"}</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" aria-hidden="true" />
              <span>{vi ? "Sao chép" : "Copy"}</span>
            </>
          )}
        </button>
      </div>
      <pre className="max-h-96 overflow-auto p-3 font-mono text-xs leading-relaxed text-ink">
        <code>{visibleCode}</code>
      </pre>
      {truncated ? (
        <p className="border-t border-border px-3 py-1 text-[10.5px] text-ink-muted">
          {vi
            ? "Đoạn mã quá dài, đã rút gọn hiển thị để đảm bảo hiệu năng."
            : "Code block truncated for display performance."}
        </p>
      ) : null}
    </div>
  );
}

const INLINE_TOKEN_PATTERN_SOURCE =
  "(`[^`\\n]+`|\\$[^$\\n]{1,240}\\$|\\[([^\\]\\n]+)\\]\\(([^)\\s]+)\\)|\\*\\*[^*\\n]+\\*\\*|\\*[^*\\n]+\\*|~~[^~\\n]+~~|\\[(\\d{1,3})\\])";

/**
 * Collects citation IDs that ChatMarkdown will actually render as clickable
 * inline `[N]` citation buttons (skipping fenced code, display math, inline
 * code/math, markdown links, and out-of-range numbers).
 */
export function extractRenderedMarkdownCitationIds(
  content: string,
  citations: ChatCitation[],
): Set<string> {
  const found = new Set<string>();
  if (!content || citations.length === 0) return found;

  const citationIdByNumber = new Map<number, string>();
  citations.forEach((cit, idx) => {
    citationIdByNumber.set(idx + 1, cit.id);
  });

  const scanLine = (lineText: string) => {
    const pattern = new RegExp(INLINE_TOKEN_PATTERN_SOURCE, "g");
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(lineText)) !== null) {
      if (match[4] !== undefined) {
        const num = Number.parseInt(match[4], 10);
        const id = citationIdByNumber.get(num);
        if (id) found.add(id);
      }
    }
  };

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }
    if (trimmed.startsWith("```")) {
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        i += 1;
      }
      if (i < lines.length) i += 1;
      continue;
    }
    if (trimmed.startsWith("$$")) {
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        i += 1;
      } else {
        i += 1;
        while (i < lines.length && !lines[i].trim().endsWith("$$")) {
          i += 1;
        }
        if (i < lines.length) i += 1;
      }
      continue;
    }
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      scanLine(headingMatch[2]);
      i += 1;
      continue;
    }
    if (
      lines[i].includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      for (const cell of splitTableRow(lines[i])) scanLine(cell);
      i += 2;
      let rowCount = 0;
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes("|") &&
        rowCount < 100
      ) {
        for (const cell of splitTableRow(lines[i])) scanLine(cell);
        i += 1;
        rowCount += 1;
      }
      continue;
    }
    if (trimmed.startsWith(">")) {
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        scanLine(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      continue;
    }
    if (/^[-*+]\s+/.test(trimmed)) {
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        scanLine(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      continue;
    }
    if (/^\d+\.\s+/.test(trimmed)) {
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        scanLine(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      continue;
    }
    scanLine(lines[i]);
    i += 1;
  }

  return found;
}

function renderInlineTokens(
  text: string,
  options: {
    messageId?: string;
    citationByOriginalNumber: Map<number, IndexedCitationEntry>;
    resolvingCitationKey?: string | null;
    activeCitationId?: string | null;
    onOpenCitation?: (citationId: string) => void;
    vi: boolean;
  },
): ReactNode[] {
  // Tokenize inline code, math $...$, links [label](url), bold **...**, italic *...*, strike ~~...~~, and [1] citation markers.
  const pattern = new RegExp(INLINE_TOKEN_PATTERN_SOURCE, "g");

  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyCounter = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    keyCounter += 1;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={`c-${keyCounter}`}
          className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[0.88em] text-ink"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith("$") && token.endsWith("$")) {
      const expr = token.slice(1, -1).slice(0, MAX_MATH_CHARS);
      nodes.push(
        <span
          key={`m-${keyCounter}`}
          className="inline-block max-w-full overflow-x-auto align-bottom rounded bg-canvas px-1.5 py-0.5 font-mono text-[0.9em] italic text-ink"
          aria-label={expr}
        >
          {expr}
        </span>,
      );
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const safeUrl = sanitizeHref(match[3]);
      if (safeUrl) {
        nodes.push(
          <a
            key={`a-${keyCounter}`}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          >
            {match[2]}
          </a>,
        );
      } else {
        // Blocked unsafe protocol (e.g. javascript:, data:) -> render inert text only.
        nodes.push(match[2]);
      }
    } else if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${keyCounter}`} className="font-semibold text-ink">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`i-${keyCounter}`} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={`s-${keyCounter}`} className="text-ink-muted line-through">
          {token.slice(2, -2)}
        </del>,
      );
    } else if (match[4] !== undefined) {
      const num = Number.parseInt(match[4], 10);
      const entry = options.citationByOriginalNumber.get(num);
      if (entry && options.onOpenCitation) {
        nodes.push(
          <ChatCitationChip
            key={`cit-${keyCounter}`}
            number={entry.number}
            citation={entry.citation}
            messageId={options.messageId}
            resolvingCitationKey={options.resolvingCitationKey}
            activeCitationId={options.activeCitationId}
            onOpenCitation={options.onOpenCitation}
            vi={options.vi}
            testId="chat-inline-citation-btn"
          />,
        );
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

type TableColumnAlign = "left" | "center" | "right";

function parseTableAlignments(line: string): TableColumnAlign[] {
  return splitTableRow(line).map((cell) => {
    const startsColon = cell.startsWith(":");
    const endsColon = cell.endsWith(":");
    if (startsColon && endsColon) return "center";
    if (endsColon) return "right";
    return "left";
  });
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const cells = trimmed
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

/**
 * Strict safe Markdown renderer (zero dangerouslySetInnerHTML, zero raw HTML/SVG/script).
 */
export function ChatMarkdown({
  content,
  messageId,
  citations = [],
  resolvingCitationKey,
  activeCitationId,
  onOpenCitation,
  className,
}: {
  content: string;
  messageId?: string;
  citations?: ChatCitation[];
  resolvingCitationKey?: string | null;
  activeCitationId?: string | null;
  onOpenCitation?: (citationId: string) => void;
  className?: string;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";

  const { byOriginalNumber: citationByOriginalNumber } =
    buildCompactCitationIndex(citations);

  const inlineOpts = {
    messageId,
    citationByOriginalNumber,
    resolvingCitationKey,
    activeCitationId,
    onOpenCitation,
    vi,
  };

  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Fenced code block ```lang
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim().slice(0, 32);
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <CodeBlock key={`code-${i}`} lang={lang} code={codeLines.join("\n")} />,
      );
      continue;
    }

    // Display math block $$ ... $$
    if (trimmed.startsWith("$$")) {
      const mathLines: string[] = [];
      if (trimmed.length > 4 && trimmed.endsWith("$$")) {
        mathLines.push(trimmed.slice(2, -2).trim());
        i += 1;
      } else {
        const rest = trimmed.slice(2).trim();
        if (rest) mathLines.push(rest);
        i += 1;
        while (i < lines.length && !lines[i].trim().endsWith("$$")) {
          mathLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          const endPart = lines[i].trim().slice(0, -2).trim();
          if (endPart) mathLines.push(endPart);
          i += 1;
        }
      }
      const expr = mathLines.join("\n").slice(0, MAX_MATH_CHARS);
      blocks.push(
        <div
          key={`math-${i}`}
          className="my-2.5 max-w-full overflow-x-auto rounded-xl border border-border bg-surface-muted px-3.5 py-2.5 text-center font-mono text-xs text-ink"
        >
          <span className="inline-block whitespace-pre">{expr}</span>
        </div>,
      );
      continue;
    }

    // Horizontal rule --- or ***
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-border" />);
      i += 1;
      continue;
    }

    // Headings # .. ####
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const body = renderInlineTokens(headingMatch[2], inlineOpts);
      if (level === 1) {
        blocks.push(
          <h3
            key={`h-${i}`}
            className="mt-4 mb-1.5 text-base font-semibold tracking-tight text-ink first:mt-0"
          >
            {body}
          </h3>,
        );
      } else if (level === 2) {
        blocks.push(
          <h4
            key={`h-${i}`}
            className="mt-3.5 mb-1.5 text-[15px] font-semibold tracking-tight text-ink first:mt-0"
          >
            {body}
          </h4>,
        );
      } else {
        blocks.push(
          <h5
            key={`h-${i}`}
            className="mt-3 mb-1 text-sm font-semibold text-ink first:mt-0"
          >
            {body}
          </h5>,
        );
      }
      i += 1;
      continue;
    }

    // GFM Table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      const alignments = parseTableAlignments(lines[i + 1]);
      i += 2;
      const rows: string[][] = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        lines[i].includes("|") &&
        rows.length < 100
      ) {
        rows.push(splitTableRow(lines[i]));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          role="region"
          tabIndex={0}
          aria-label={
            vi
              ? "Bảng dữ liệu có thể cuộn ngang"
              : "Scrollable data table"
          }
          className="my-2.5 w-full min-w-0 max-w-full overflow-x-auto rounded-xl border border-border bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-1 focus-visible:ring-offset-surface"
        >
          <table className="w-full min-w-max border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border bg-surface-muted text-ink-secondary">
                {headers.map((h, idx) => {
                  const align = alignments[idx] ?? "left";
                  return (
                    <th
                      key={idx}
                      scope="col"
                      className={cn(
                        "max-w-[240px] whitespace-normal break-words px-3 py-2 font-semibold",
                        align === "right" && "text-right tabular-nums",
                        align === "center" && "text-center",
                      )}
                    >
                      {renderInlineTokens(h, inlineOpts)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {rows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-canvas/40">
                  {headers.map((_, cIdx) => {
                    const align = alignments[cIdx] ?? "left";
                    return (
                      <td
                        key={cIdx}
                        className={cn(
                          "max-w-[260px] whitespace-normal break-words px-3 py-2 align-top text-ink",
                          align === "right" && "text-right tabular-nums",
                          align === "center" && "text-center",
                        )}
                      >
                        {renderInlineTokens(row[cIdx] ?? "", inlineOpts)}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2 border-l-2 border-primary/50 bg-canvas/50 py-1.5 pl-3 pr-2 text-[13px] leading-relaxed text-ink-secondary"
        >
          {quoteLines.map((ql, qIdx) => (
            <p key={qIdx}>{renderInlineTokens(ql, inlineOpts)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul
          key={`ul-${i}`}
          className="my-2 list-disc space-y-1 pl-5 leading-[1.65] text-ink"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineTokens(item, inlineOpts)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          className="my-2 list-decimal space-y-1 pl-5 leading-[1.65] text-ink"
        >
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineTokens(item, inlineOpts)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // Paragraph (coalesce consecutive plain lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("$$") &&
      !lines[i].trim().startsWith(">") &&
      !/^(#{1,4})\s+/.test(lines[i].trim()) &&
      !/^[-*+]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      if (
        lines[i].includes("|") &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i += 1;
    }

    blocks.push(
      <p key={`p-${i}`} className="my-1.5 whitespace-pre-wrap break-words leading-[1.65] first:mt-0 last:mb-0">
        {paraLines.map((pl, pIdx) => (
          <Fragment key={pIdx}>
            {pIdx > 0 ? <br /> : null}
            {renderInlineTokens(pl, inlineOpts)}
          </Fragment>
        ))}
      </p>,
    );
  }

  return (
    <div className={cn("min-w-0 break-words text-[14px] text-ink", className)}>
      {blocks}
    </div>
  );
}
