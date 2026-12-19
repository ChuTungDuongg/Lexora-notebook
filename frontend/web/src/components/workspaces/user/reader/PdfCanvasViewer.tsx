"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { AlertCircle, FileWarning, Loader2 } from "lucide-react";
import {
  ApiError,
  ExtractedPageItem,
  fetchProtectedPdfBytes,
} from "@/lib/api";
import { useLocale } from "@/lib/i18n";
import type {
  PdfHighlightTarget,
  ReadingAnchor,
} from "@/lib/translation-context";

interface RenderedPage {
  pageNumber: number;
  width: number;
  height: number;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

export function PdfCanvasViewer({
  visible = true,
  versionId,
  zoom,
  currentPage,
  onPagesLoaded,
  onPageSelect,
  onAccessError,
  showThumbnails,
  highlight,
  syncScroll = true,
  readingAnchor,
  onReadingAnchorChange,
  extractedPages,
}: {
  visible?: boolean;
  versionId: string;
  zoom: number;
  currentPage: number;
  onPagesLoaded: (count: number) => void;
  onPageSelect: (page: number) => void;
  onAccessError: (err: ApiError) => void;
  showThumbnails: boolean;
  highlight?: PdfHighlightTarget | null;
  syncScroll?: boolean;
  readingAnchor?: ReadingAnchor | null;
  onReadingAnchorChange?: (anchor: ReadingAnchor) => void;
  extractedPages?: ExtractedPageItem[];
}) {
  const { locale } = useLocale();
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState("");
  const [pages, setPages] = useState<RenderedPage[]>([]);

  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const thumbMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const pageWrapMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const pageSurfaceMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  const loadingTaskRef = useRef<{ destroy: () => Promise<void> } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const observedPageRef = useRef<number>(currentPage);
  const lastAnchorRef = useRef<{ pageNumber: number; pageRatio: number }>({
    pageNumber: currentPage,
    pageRatio: 0,
  });
  const programmaticUntilRef = useRef<number>(0);
  const localSeqRef = useRef<number>(0);
  const lastExternalSeqRef = useRef<number>(-1);
  const lastHighlightKeyRef = useRef<string | null>(null);
  const pendingHighlightRef = useRef<PdfHighlightTarget | null>(null);
  const previousZoomRef = useRef<number>(zoom);
  const previousVisibleRef = useRef<boolean>(visible);

  const scrollToPosition = useCallback(
    (
      pageNumber: number,
      pageRatio: number,
      mode: "focal" | "top" | "center" = "focal",
    ) => {
      const scroller = scrollRef.current;
      const surface =
        pageSurfaceMapRef.current.get(pageNumber) ??
        pageWrapMapRef.current.get(pageNumber);
      if (!scroller || !surface || !scroller.clientHeight) return false;

      const pageRect = surface.getBoundingClientRect();
      const viewport = scroller.getBoundingClientRect();
      if (pageRect.height <= 0) return false;

      const clampedRatio = clamp01(pageRatio);
      const targetOffsetInPage = pageRect.height * clampedRatio;
      const anchorInViewport =
        mode === "top"
          ? 16
          : mode === "center"
            ? scroller.clientHeight / 2
            : Math.min(scroller.clientHeight * 0.25, 140);

      const rawScrollTop =
        scroller.scrollTop +
        (pageRect.top - viewport.top) +
        targetOffsetInPage -
        anchorInViewport;
      const maxScroll = Math.max(
        0,
        scroller.scrollHeight - scroller.clientHeight,
      );
      const nextScrollTop = Math.max(0, Math.min(maxScroll, rawScrollTop));

      programmaticUntilRef.current = performance.now() + 240;
      scroller.scrollTo({ top: nextScrollTop, behavior: "instant" });
      observedPageRef.current = pageNumber;
      lastAnchorRef.current = { pageNumber, pageRatio: clampedRatio };
      return true;
    },
    [],
  );

  const scrollToHighlightTarget = useCallback(
    (target: PdfHighlightTarget) => {
      const matchingSpans = target.spans.filter(
        (span) => span.page_number === target.page_number && span.rects.length > 0,
      );
      if (matchingSpans.length > 0) {
        let minY = 1;
        let maxY = 0;
        for (const span of matchingSpans) {
          for (const rect of span.rects) {
            minY = Math.min(minY, rect[1]);
            maxY = Math.max(maxY, rect[3]);
          }
        }
        const centerY = clamp01((minY + maxY) / 2);
        return scrollToPosition(target.page_number, centerY, "center");
      }
      return scrollToPosition(target.page_number, 0, "top");
    },
    [scrollToPosition],
  );

  // Load protected PDF binary via authenticated endpoint (never static URL or iframe).
  useEffect(() => {
    const controller = new AbortController();
    let destroyed = false;
    const canvases = canvasMapRef.current;
    const thumbs = thumbMapRef.current;

    async function loadPdf() {
      setLoading(true);
      setRenderError("");
      setPages([]);
      if (loadingTaskRef.current) {
        try {
          await loadingTaskRef.current.destroy();
        } catch {
          // Ignore cleanup errors on previous loading task.
        }
        loadingTaskRef.current = null;
      }
      pdfDocRef.current = null;

      try {
        const bytes = await fetchProtectedPdfBytes(
          versionId,
          controller.signal,
        );
        if (destroyed || controller.signal.aborted) return;

        const pdfjs = await import("pdfjs-dist");
        if (destroyed || controller.signal.aborted) return;
        pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";

        const loadingTask = pdfjs.getDocument({ data: bytes });
        loadingTaskRef.current = loadingTask;
        const pdfDoc = await loadingTask.promise;
        if (destroyed || controller.signal.aborted) {
          await loadingTask.destroy();
          return;
        }
        pdfDocRef.current = pdfDoc;
        const count = pdfDoc.numPages;
        onPagesLoaded(count);

        const meta: RenderedPage[] = [];
        for (let p = 1; p <= count; p += 1) {
          const page = await pdfDoc.getPage(p);
          const vp = page.getViewport({ scale: 1 });
          meta.push({ pageNumber: p, width: vp.width, height: vp.height });
        }
        if (!destroyed && !controller.signal.aborted) {
          setPages(meta);
          setLoading(false);
        }
      } catch (err: unknown) {
        if (destroyed || controller.signal.aborted) return;
        setLoading(false);
        if (err instanceof ApiError) {
          onAccessError(err);
          return;
        }
        setRenderError(
          err instanceof Error
            ? err.message
            : "Không thể hiển thị nội dung PDF từ kho lưu trữ riêng tư.",
        );
      }
    }

    void loadPdf();

    return () => {
      destroyed = true;
      controller.abort();
      for (const canvas of [...canvases.values(), ...thumbs.values()]) {
        canvas.width = 0;
        canvas.height = 0;
      }
      pdfDocRef.current = null;
      const task = loadingTaskRef.current;
      loadingTaskRef.current = null;
      if (task) {
        void task.destroy().catch(() => {});
      }
    };
  }, [versionId, onPagesLoaded, onAccessError]);

  // Render pages onto DPR-scaled HTML5 canvases whenever zoom or loaded pages change.
  useEffect(() => {
    const pdfDoc = pdfDocRef.current;
    if (!pdfDoc || !pages.length) return;
    let cancelled = false;
    const activeTasks: Array<{ cancel: () => void }> = [];

    async function renderAll() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      for (const info of pages) {
        if (cancelled) return;
        const canvas = canvasMapRef.current.get(info.pageNumber);
        if (!canvas) continue;
        try {
          const page = await pdfDoc.getPage(info.pageNumber);
          if (cancelled) return;
          const baseScale = 1.25 * (zoom / 100);
          const viewport = page.getViewport({ scale: baseScale });
          canvas.width = Math.floor(viewport.width * dpr);
          canvas.height = Math.floor(viewport.height * dpr);
          canvas.style.width = "100%";
          canvas.style.height = "auto";
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const task = page.render({ canvasContext: ctx, viewport });
          activeTasks.push(task);
          await task.promise;

          const thumb = thumbMapRef.current.get(info.pageNumber);
          if (thumb && showThumbnails && !cancelled) {
            const tvp = page.getViewport({ scale: 0.22 });
            thumb.width = Math.floor(tvp.width * dpr);
            thumb.height = Math.floor(tvp.height * dpr);
            thumb.style.width = `${Math.floor(tvp.width)}px`;
            thumb.style.height = "auto";
            const tctx = thumb.getContext("2d");
            if (tctx) {
              tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
              const ttask = page.render({ canvasContext: tctx, viewport: tvp });
              activeTasks.push(ttask);
              await ttask.promise;
            }
          }
        } catch {
          // Ignore cancelled render tasks during rapid zoom/version switches.
        }
      }
    }

    void renderAll();

    return () => {
      cancelled = true;
      for (const t of activeTasks) {
        try {
          t.cancel();
        } catch {
          // Ignore cancel error.
        }
      }
    };
  }, [pages, zoom, showThumbnails]);

  // Preserve reading position on container resize (window resize, opening/closing panels).
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !pages.length) return;
    let frame = 0;
    let previousWidth = root.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = root.clientWidth;
      const resized = width > 0 && previousWidth > 0 && width !== previousWidth;
      previousWidth = width;
      if (!resized) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const anchor = lastAnchorRef.current;
        scrollToPosition(anchor.pageNumber, anchor.pageRatio, "focal");
      });
    });
    observer.observe(root);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [pages, scrollToPosition]);

  // Preserve reading position across zoom changes.
  useEffect(() => {
    if (previousZoomRef.current === zoom) return;
    previousZoomRef.current = zoom;
    if (!visible || !pages.length) return;
    const frame = requestAnimationFrame(() => {
      const anchor = lastAnchorRef.current;
      scrollToPosition(anchor.pageNumber, anchor.pageRatio, "focal");
    });
    return () => cancelAnimationFrame(frame);
  }, [zoom, pages, visible, scrollToPosition]);

  // Restore position (or apply pending highlight) when switching mobile tabs back to Original PDF.
  useEffect(() => {
    const becameVisible = visible && !previousVisibleRef.current;
    previousVisibleRef.current = visible;
    if (!becameVisible || !pages.length) return;
    const frame = requestAnimationFrame(() => {
      if (pendingHighlightRef.current) {
        const pending = pendingHighlightRef.current;
        pendingHighlightRef.current = null;
        scrollToHighlightTarget(pending);
        return;
      }
      const anchor = lastAnchorRef.current;
      scrollToPosition(anchor.pageNumber, anchor.pageRatio, "focal");
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, pages, scrollToHighlightTarget, scrollToPosition]);

  // Explicit highlight navigation (clicking a translated sentence/block or Day 08 search hit).
  useEffect(() => {
    if (!highlight || highlight.document_version_id !== versionId) return;
    const key = `${highlight.id}#${highlight.nonce}`;
    if (lastHighlightKeyRef.current === key) return;
    if (!pages.length || !visible) {
      pendingHighlightRef.current = highlight;
      return;
    }
    lastHighlightKeyRef.current = key;
    pendingHighlightRef.current = null;
    observedPageRef.current = highlight.page_number;
    const frame = requestAnimationFrame(() => {
      scrollToHighlightTarget(highlight);
    });
    return () => cancelAnimationFrame(frame);
  }, [highlight, versionId, pages, visible, scrollToHighlightTarget]);

  // Apply pending highlight once pages finish loading on initial mount / version switch.
  useEffect(() => {
    if (!pages.length || !visible || !pendingHighlightRef.current) return;
    const pending = pendingHighlightRef.current;
    if (pending.document_version_id !== versionId) {
      pendingHighlightRef.current = null;
      return;
    }
    observedPageRef.current = pending.page_number;
    const frame = requestAnimationFrame(() => {
      lastHighlightKeyRef.current = `${pending.id}#${pending.nonce}`;
      pendingHighlightRef.current = null;
      scrollToHighlightTarget(pending);
    });
    return () => cancelAnimationFrame(frame);
  }, [pages, visible, versionId, scrollToHighlightTarget]);

  // Explicit page navigation (toolbar Prev/Next or thumbnail click).
  useEffect(() => {
    if (!visible || !pages.length) return;
    if (observedPageRef.current === currentPage) return;
    const frame = requestAnimationFrame(() => {
      scrollToPosition(currentPage, 0, "top");
    });
    return () => cancelAnimationFrame(frame);
  }, [currentPage, pages, visible, scrollToPosition]);

  // Two-way sync: follow reading anchor emitted by TranslationPanel when syncScroll is enabled.
  useEffect(() => {
    if (!syncScroll || !visible || !pages.length) return;
    if (!readingAnchor || readingAnchor.origin !== "translation") return;
    if (readingAnchor.seq === lastExternalSeqRef.current) return;
    lastExternalSeqRef.current = readingAnchor.seq;

    let targetRatio = readingAnchor.pageRatio;
    if (readingAnchor.blockId && extractedPages?.length) {
      const pageMeta = extractedPages.find(
        (p) => p.page_number === readingAnchor.pageNumber,
      );
      const blockMeta = pageMeta?.blocks.find(
        (b) => b.id === readingAnchor.blockId,
      );
      if (
        blockMeta &&
        Array.isArray(blockMeta.normalized_bbox) &&
        blockMeta.normalized_bbox.length === 4 &&
        Number.isFinite(blockMeta.normalized_bbox[1])
      ) {
        targetRatio = clamp01(blockMeta.normalized_bbox[1]);
      }
    }

    scrollToPosition(readingAnchor.pageNumber, targetRatio, "focal");
  }, [syncScroll, visible, pages, readingAnchor, extractedPages, scrollToPosition]);

  // Observe user scrolling inside PDF to update current page & emit reading anchor.
  useEffect(() => {
    if (loading || !pages.length) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;

    const observe = () => {
      if (performance.now() < programmaticUntilRef.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (performance.now() < programmaticUntilRef.current) return;
        const viewport = scroller.getBoundingClientRect();
        if (viewport.height <= 0) return;
        const focalY = viewport.top + Math.min(scroller.clientHeight * 0.25, 140);

        let chosenPage: { number: number; rect: DOMRect } | null = null;
        let maxVisible = -1;
        let fallbackPage: { number: number; rect: DOMRect } | null = null;

        for (const [number, element] of pageSurfaceMapRef.current.entries()) {
          const r = element.getBoundingClientRect();
          if (r.height <= 0) continue;
          if (r.top <= focalY && r.bottom >= focalY) {
            chosenPage = { number, rect: r };
            break;
          }
          const visiblePx = Math.max(
            0,
            Math.min(r.bottom, viewport.bottom) - Math.max(r.top, viewport.top),
          );
          if (visiblePx > maxVisible) {
            maxVisible = visiblePx;
            fallbackPage = { number, rect: r };
          }
        }

        const active = chosenPage ?? fallbackPage;
        if (!active) return;

        const ratio = clamp01((focalY - active.rect.top) / active.rect.height);
        lastAnchorRef.current = { pageNumber: active.number, pageRatio: ratio };

        if (active.number !== observedPageRef.current) {
          observedPageRef.current = active.number;
          onPageSelect(active.number);
        }

        if (syncScroll && onReadingAnchorChange) {
          let blockId: string | null = null;
          const pageMeta = extractedPages?.find(
            (p) => p.page_number === active.number,
          );
          if (pageMeta?.blocks.length) {
            let bestDist = Number.POSITIVE_INFINITY;
            for (const b of pageMeta.blocks) {
              if (b.normalized_bbox?.length === 4) {
                const y0 = b.normalized_bbox[1];
                const y1 = b.normalized_bbox[3];
                if (ratio >= y0 && ratio <= y1) {
                  blockId = b.id;
                  break;
                }
                const dist = Math.min(Math.abs(ratio - y0), Math.abs(ratio - y1));
                if (dist < bestDist) {
                  bestDist = dist;
                  blockId = b.id;
                }
              }
            }
          }
          localSeqRef.current += 1;
          onReadingAnchorChange({
            pageNumber: active.number,
            pageRatio: ratio,
            blockId,
            origin: "pdf",
            seq: localSeqRef.current,
          });
        }
      });
    };

    scroller.addEventListener("scroll", observe, { passive: true });
    return () => {
      scroller.removeEventListener("scroll", observe);
      cancelAnimationFrame(frame);
    };
  }, [
    loading,
    pages,
    onPageSelect,
    syncScroll,
    onReadingAnchorChange,
    extractedPages,
  ]);

  if (loading) {
    return (
      <div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 text-xs text-ink-muted">
        <Loader2
          className="h-6 w-6 animate-spin text-primary"
          aria-hidden="true"
        />
        <p>
          {locale === "vi"
            ? "Đang xác thực quyền và tải tài liệu PDF riêng tư…"
            : "Authorizing and loading your private PDF…"}
        </p>
      </div>
    );
  }

  if (renderError) {
    return (
      <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-6 text-center">
        <FileWarning className="h-8 w-8 text-danger" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">
          {locale === "vi" ? "Không thể hiển thị PDF" : "Could not display PDF"}
        </p>
        <p className="max-w-md text-xs text-ink-secondary">{renderError}</p>
      </div>
    );
  }

  const activeHighlight =
    highlight && highlight.document_version_id === versionId ? highlight : null;

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {showThumbnails ? (
        <div
          aria-label={
            locale === "vi" ? "Danh sách trang thu nhỏ" : "Page thumbnails"
          }
          className="hidden w-36 shrink-0 overflow-y-auto border-r border-border bg-surface-muted p-2.5 sm:block"
        >
          <div className="space-y-2.5">
            {pages.map((p) => (
              <button
                key={p.pageNumber}
                type="button"
                onClick={() => onPageSelect(p.pageNumber)}
                className={`flex w-full flex-col items-center gap-1.5 rounded-xl border p-2 transition-colors ${
                  currentPage === p.pageNumber
                    ? "border-primary bg-primary-soft/60"
                    : "border-border bg-surface hover:border-border-strong"
                }`}
              >
                <canvas
                  ref={(el) => {
                    if (el) thumbMapRef.current.set(p.pageNumber, el);
                    else thumbMapRef.current.delete(p.pageNumber);
                  }}
                  className="max-w-full rounded border border-border/60 bg-white shadow-xs"
                />
                <span className="font-mono text-[10px] font-medium text-ink-secondary">
                  {locale === "vi" ? `Trang ${p.pageNumber}` : `Page ${p.pageNumber}`}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div
        ref={scrollRef}
        data-testid="pdf-scroll-container"
        className="flex-1 overflow-auto bg-canvas-subtle/80 p-4 sm:p-6"
      >
        <div className="mx-auto flex flex-col items-center gap-6">
          {pages.map((p) => {
            const targetWidthPx = Math.floor(p.width * 1.25 * (zoom / 100));
            const pageSpans =
              activeHighlight?.spans.filter(
                (span) => span.page_number === p.pageNumber,
              ) ?? [];

            return (
              <div
                key={p.pageNumber}
                ref={(el) => {
                  if (el) pageWrapMapRef.current.set(p.pageNumber, el);
                  else pageWrapMapRef.current.delete(p.pageNumber);
                }}
                data-pdf-page={p.pageNumber}
                className="relative max-w-full overflow-x-auto rounded-lg border border-border bg-white shadow-sm"
              >
                <div
                  ref={(el) => {
                    if (el) pageSurfaceMapRef.current.set(p.pageNumber, el);
                    else pageSurfaceMapRef.current.delete(p.pageNumber);
                  }}
                  className={
                    zoom > 100
                      ? "relative block shrink-0"
                      : "relative block max-w-full"
                  }
                  style={{
                    width: `${targetWidthPx}px`,
                    aspectRatio: `${p.width} / ${p.height}`,
                  }}
                >
                  <canvas
                    aria-label={`${locale === "vi" ? "Trang" : "Page"} ${p.pageNumber}`}
                    ref={(el) => {
                      if (el) canvasMapRef.current.set(p.pageNumber, el);
                      else canvasMapRef.current.delete(p.pageNumber);
                    }}
                    className="block h-auto w-full"
                  />
                  {pageSpans.map((span, spanIdx) =>
                    span.precision === "page" || span.rects.length === 0 ? (
                      span.precision === "page" ? (
                        <span
                          key={`${span.block_id}-page-${spanIdx}`}
                          data-testid="pdf-highlight-rect"
                          data-precision="page"
                          data-block-id={span.block_id}
                          data-source-sentence-id=""
                          data-highlight-source={activeHighlight?.source ?? ""}
                          className="pointer-events-none absolute inset-0 z-10 rounded-md border-4 border-dashed border-amber-500/85 bg-amber-500/8"
                          aria-label={
                            locale === "vi"
                              ? `Vùng trang Vision: trang ${p.pageNumber}`
                              : `Vision page highlight: page ${p.pageNumber}`
                          }
                        />
                      ) : null
                    ) : (
                      span.rects.map((rect, rectIdx) => (
                        <span
                          key={`${span.block_id}-${span.source_sentence_id ?? "block"}-${spanIdx}-${rectIdx}`}
                          data-testid="pdf-highlight-rect"
                          data-precision={span.precision}
                          data-block-id={span.block_id}
                          data-source-sentence-id={span.source_sentence_id ?? ""}
                          data-highlight-source={activeHighlight?.source ?? ""}
                          className={
                            span.precision === "region"
                              ? "pointer-events-none absolute z-10 rounded-sm border-2 border-amber-500 bg-amber-500/18 ring-2 ring-amber-500/25"
                              : span.precision === "sentence"
                                ? activeHighlight?.source === "retrieval" ||
                                  activeHighlight?.source === "citation"
                                  ? "pointer-events-none absolute z-10 rounded-[2px] border-2 border-primary bg-primary/25 ring-2 ring-primary/30"
                                  : "pointer-events-none absolute z-10 rounded-[2px] border-2 border-primary bg-primary/20"
                                : activeHighlight?.source === "citation"
                                  ? "pointer-events-none absolute z-10 rounded-sm border-2 border-dashed border-primary bg-primary/16 ring-2 ring-primary/20"
                                  : "pointer-events-none absolute z-10 rounded-sm border-2 border-dashed border-primary/80 bg-primary/12"
                          }
                          style={{
                            left: `${rect[0] * 100}%`,
                            top: `${rect[1] * 100}%`,
                            width: `${(rect[2] - rect[0]) * 100}%`,
                            height: `${(rect[3] - rect[1]) * 100}%`,
                          }}
                          aria-label={
                            span.precision === "region"
                              ? `${locale === "vi" ? "Vùng ảnh Vision" : "Vision region"}: ${span.block_id}`
                              : span.precision === "sentence"
                                ? `${locale === "vi" ? "Vùng câu gốc" : "Source sentence region"}: ${span.source_sentence_id ?? span.block_id}`
                                : `${locale === "vi" ? "Vùng đoạn gốc" : "Source block region"}: ${span.block_id}`
                          }
                        />
                      ))
                    ),
                  )}
                </div>
                <span className="pointer-events-none absolute bottom-2 right-2.5 z-20 rounded-md bg-surface-dark/75 px-2 py-0.5 font-mono text-[10px] text-white">
                  {p.pageNumber} / {pages.length}
                </span>
              </div>
            );
          })}
          {!pages.length ? (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <span>
                {locale === "vi"
                  ? "Không có trang PDF để hiển thị."
                  : "No PDF pages to display."}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
