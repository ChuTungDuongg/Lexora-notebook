"use client";

import { useMemo, useState } from "react";
import { FileText, FileWarning, Loader2, RotateCw } from "lucide-react";
import type { TranslationBlock, TranslationSentence } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import {
  type NormalizedRect,
  type PdfHighlightTarget,
  normalizeRect,
  normalizeValidRects,
} from "@/lib/translation-context";

export interface LayoutPageImageState {
  status: "idle" | "loading" | "loaded" | "error";
  objectUrl?: string;
  errorStatus?: number;
  errorCode?: string;
  errorMessage?: string;
}

interface BboxHotspot {
  key: string;
  rect: NormalizedRect;
  block: TranslationBlock;
  sentence: TranslationSentence | null;
  precision: "sentence" | "block";
  ariaLabel: string;
}

const DEFAULT_PAGE_WIDTH = 595;
const DEFAULT_PAGE_HEIGHT = 842;

function formatLayoutErrorText(
  state: LayoutPageImageState,
  pageNumber: number,
  locale: Locale,
): string {
  if (state.errorStatus === 409) {
    return locale === "vi"
      ? `Trang ${pageNumber} chưa có ảnh bố cục PDF hoặc không thể dàn trang tự động.`
      : `Page ${pageNumber} does not have a rendered PDF layout or could not be laid out.`;
  }
  if (state.errorStatus === 422) {
    return locale === "vi"
      ? `Không thể kết xuất ảnh bố cục cho trang ${pageNumber}.`
      : `Unable to render the layout image for page ${pageNumber}.`;
  }
  if (state.errorStatus === 404) {
    return locale === "vi"
      ? `Không tìm thấy ảnh bố cục cho trang ${pageNumber}.`
      : `Layout image for page ${pageNumber} was not found.`;
  }
  if (state.errorMessage) {
    return state.errorMessage;
  }
  return locale === "vi"
    ? `Không thể tải ảnh bố cục trang ${pageNumber}.`
    : `Unable to load layout image for page ${pageNumber}.`;
}

export function TranslationLayoutPage({
  pageNumber,
  totalPageCount,
  blocks,
  pageWidth,
  pageHeight,
  zoom,
  versionId,
  locale,
  imageState,
  activeHighlight,
  onSelectSentence,
  onSelectBlock,
  onSwitchToText,
  onRetryPage,
  onDecodeError,
  setPageRef,
}: {
  pageNumber: number;
  totalPageCount: number;
  blocks: TranslationBlock[];
  pageWidth?: number;
  pageHeight?: number;
  zoom: number;
  versionId: string;
  locale: Locale;
  imageState: LayoutPageImageState;
  activeHighlight?: PdfHighlightTarget | null;
  onSelectSentence: (
    sentence: TranslationSentence,
    block: TranslationBlock,
  ) => void;
  onSelectBlock: (block: TranslationBlock) => void;
  onSwitchToText: () => void;
  onRetryPage: (pageNumber: number) => void;
  onDecodeError: (pageNumber: number) => void;
  setPageRef: (el: HTMLDivElement | null) => void;
}) {
  const [naturalSize, setNaturalSize] = useState<{
    src: string;
    width: number;
    height: number;
  } | null>(null);

  const baseWidth =
    pageWidth && Number.isFinite(pageWidth) && pageWidth > 0
      ? pageWidth
      : DEFAULT_PAGE_WIDTH;
  const baseHeight =
    pageHeight && Number.isFinite(pageHeight) && pageHeight > 0
      ? pageHeight
      : DEFAULT_PAGE_HEIGHT;

  const targetWidthPx = Math.floor(baseWidth * 1.25 * (zoom / 100));
  const matchedNatural =
    imageState.objectUrl && naturalSize?.src === imageState.objectUrl
      ? naturalSize
      : null;
  const aspectWidth = matchedNatural ? matchedNatural.width : baseWidth;
  const aspectHeight = matchedNatural ? matchedNatural.height : baseHeight;

  // Build transparent interactive hotspots matching normalized PDF coordinates [0..1].
  // Zero text is rendered on top of the backend-laid-out PNG image.
  const hotspots = useMemo<BboxHotspot[]>(() => {
    const items: BboxHotspot[] = [];
    for (const block of blocks) {
      const hasSentences =
        Array.isArray(block.sentences) &&
        block.sentences.length > 0 &&
        block.edited_at == null;

      let addedSentenceHotspot = false;
      if (hasSentences) {
        for (const sentence of block.sentences!) {
          const validRects = normalizeValidRects(sentence.rects);
          if (validRects.length > 0) {
            addedSentenceHotspot = true;
            validRects.forEach((rect, rectIdx) => {
              items.push({
                key: `s:${block.block_id}:${sentence.source_sentence_id}:${sentence.sentence_index}:${rectIdx}`,
                rect,
                block,
                sentence,
                precision: sentence.precision === "block" ? "block" : "sentence",
                ariaLabel:
                  locale === "vi"
                    ? `Đối chiếu câu ${sentence.sentence_index + 1}, trang ${pageNumber}`
                    : `Compare sentence ${sentence.sentence_index + 1}, page ${pageNumber}`,
              });
            });
          }
        }
      }

      if (!addedSentenceHotspot) {
        const blockRect = normalizeRect(block.bbox);
        if (blockRect) {
          items.push({
            key: `b:${block.block_id}`,
            rect: blockRect,
            block,
            sentence: null,
            precision: "block",
            ariaLabel:
              locale === "vi"
                ? `Đối chiếu đoạn ${block.block_id}, trang ${pageNumber}`
                : `Compare block ${block.block_id}, page ${pageNumber}`,
          });
        }
      }
    }
    return items;
  }, [blocks, locale, pageNumber]);

  const highlightMatchesVersion =
    activeHighlight && activeHighlight.document_version_id === versionId
      ? activeHighlight
      : null;

  return (
    <div
      data-translation-page={pageNumber}
      className="relative max-w-full overflow-x-auto rounded-lg border border-border bg-white shadow-sm"
    >
      <div
        ref={setPageRef}
        data-testid={`translation-layout-page-${pageNumber}`}
        className={
          zoom > 100
            ? "relative block shrink-0 bg-white"
            : "relative block max-w-full bg-white"
        }
        style={{
          width: `${targetWidthPx}px`,
          aspectRatio: `${aspectWidth} / ${aspectHeight}`,
        }}
      >
        {imageState.status === "loaded" && imageState.objectUrl ? (
          <div className="relative w-full">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={imageState.objectUrl}
              alt={
                locale === "vi"
                  ? `Bản dịch bố cục PDF trang ${pageNumber}`
                  : `Translated PDF layout page ${pageNumber}`
              }
              draggable={false}
              onLoad={(event) => {
                const img = event.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  setNaturalSize({
                    src: imageState.objectUrl!,
                    width: img.naturalWidth,
                    height: img.naturalHeight,
                  });
                }
              }}
              onError={() => onDecodeError(pageNumber)}
              className="block h-auto w-full select-none"
            />

            {hotspots.length > 0 ? (
              <div
                aria-label={
                  locale === "vi"
                    ? `Vùng đối chiếu trang ${pageNumber}`
                    : `Interactive regions on page ${pageNumber}`
                }
                className="pointer-events-none absolute inset-0 z-10"
              >
                {hotspots.map((spot) => {
                  const isSelected = Boolean(
                    highlightMatchesVersion &&
                      highlightMatchesVersion.block_id === spot.block.block_id &&
                      (spot.sentence
                        ? highlightMatchesVersion.source_sentence_id ===
                            spot.sentence.source_sentence_id ||
                          highlightMatchesVersion.source_sentence_id === null
                        : true),
                  );

                  return (
                    <button
                      key={spot.key}
                      type="button"
                      data-testid="translation-layout-hotspot"
                      data-block-id={spot.block.block_id}
                      data-source-sentence-id={
                        spot.sentence?.source_sentence_id ?? ""
                      }
                      data-page-number={pageNumber}
                      data-precision={spot.precision}
                      aria-label={spot.ariaLabel}
                      aria-pressed={isSelected}
                      onClick={() => {
                        if (spot.sentence) {
                          onSelectSentence(spot.sentence, spot.block);
                        } else {
                          onSelectBlock(spot.block);
                        }
                      }}
                      className={`pointer-events-auto absolute cursor-pointer rounded-[2px] border transition-colors focus-visible:outline-2 focus-visible:outline-primary ${
                        isSelected
                          ? "border-primary bg-primary/15 ring-1 ring-primary/30"
                          : "border-transparent bg-transparent hover:border-primary/40 hover:bg-primary/8"
                      }`}
                      style={{
                        left: `${spot.rect[0] * 100}%`,
                        top: `${spot.rect[1] * 100}%`,
                        width: `${(spot.rect[2] - spot.rect[0]) * 100}%`,
                        height: `${(spot.rect[3] - spot.rect[1]) * 100}%`,
                      }}
                    />
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : imageState.status === "error" ? (
          <div
            role="status"
            data-testid={`translation-layout-error-${pageNumber}`}
            className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-surface-muted/45 p-6 text-center"
          >
            <FileWarning
              className="h-7 w-7 text-warning"
              aria-hidden="true"
            />
            <div className="max-w-sm space-y-1">
              <p className="text-sm font-semibold text-ink">
                {locale === "vi"
                  ? `Không thể hiển thị bố cục trang ${pageNumber}`
                  : `Could not display layout for page ${pageNumber}`}
              </p>
              <p className="text-xs leading-relaxed text-ink-secondary">
                {formatLayoutErrorText(imageState, pageNumber, locale)}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                data-testid="translation-layout-fallback-text-btn"
                onClick={onSwitchToText}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover"
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {locale === "vi" ? "Xem dạng Văn bản" : "View as Text"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => onRetryPage(pageNumber)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-3 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{locale === "vi" ? "Thử lại" : "Retry"}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-white text-xs text-ink-muted">
            <Loader2
              className={`h-5 w-5 text-primary ${
                imageState.status === "loading" ? "animate-spin" : "opacity-40"
              }`}
              aria-hidden="true"
            />
            <span>
              {imageState.status === "loading"
                ? locale === "vi"
                  ? `Đang tải bố cục trang ${pageNumber}…`
                  : `Loading layout page ${pageNumber}…`
                : locale === "vi"
                  ? `Trang ${pageNumber}`
                  : `Page ${pageNumber}`}
            </span>
          </div>
        )}
      </div>

      <span className="pointer-events-none absolute bottom-2 right-2.5 z-20 rounded-md bg-surface-dark/75 px-2 py-0.5 font-mono text-[10px] text-white">
        {pageNumber} / {totalPageCount}
      </span>
    </div>
  );
}
