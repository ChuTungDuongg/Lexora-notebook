"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, FileWarning, Loader2 } from "lucide-react";
import { ApiError, TranslationBlock, fetchProtectedPdfBytes } from "@/lib/api";
import { useLocale } from "@/lib/i18n";

interface RenderedPage {
  pageNumber: number;
  width: number;
  height: number;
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
}: {
  visible?: boolean;
  versionId: string;
  zoom: number;
  currentPage: number;
  onPagesLoaded: (count: number) => void;
  onPageSelect: (page: number) => void;
  onAccessError: (err: ApiError) => void;
  showThumbnails: boolean;
  highlight?: TranslationBlock | null;
}) {
  const { locale } = useLocale();
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState("");
  const [pages, setPages] = useState<RenderedPage[]>([]);
  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const thumbMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const pageWrapMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  const loadingTaskRef = useRef<{ destroy: () => Promise<void> } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const observedPageRef = useRef<number | null>(null);
  const programmaticScrollRef = useRef(false);
  const previousHighlightRef = useRef<TranslationBlock | null | undefined>(null);
  const previousZoomRef = useRef(zoom);

  // Load real protected PDF binary via authenticated endpoint (never static URL or iframe).
  useEffect(() => {
    const controller = new AbortController();
    let destroyed = false;
    const canvases=canvasMapRef.current;const thumbs=thumbMapRef.current;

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
      for (const canvas of [...canvases.values(), ...thumbs.values()]) { canvas.width=0; canvas.height=0; }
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
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          // max-width may shrink this canvas on mobile; preserve the bitmap ratio.
          canvas.style.height = "auto";
          const ctx = canvas.getContext("2d");
          if (!ctx) continue;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const task = page.render({ canvasContext: ctx, viewport });
          activeTasks.push(task);
          await task.promise;

          // Render thumbnail if sidebar visible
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

  // Resize changes rendered CSS geometry independently of PDF coordinates.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !highlight) return;
    let frame = 0;
    let previousWidth = root.clientWidth;
    const observer = new ResizeObserver(() => {
      const width = root.clientWidth;
      const resized = width > 0 && previousWidth > 0 && width !== previousWidth;
      previousWidth = width;
      // Hiding/revealing a mounted mobile pane must preserve its reading position.
      if (!resized) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const target = pageWrapMapRef.current.get(highlight.page_number);
        if (!target || !root.clientHeight) return;
        const box = target.getBoundingClientRect();
        const viewport = root.getBoundingClientRect();
        const center = box.height * (highlight.bbox[1] + highlight.bbox[3]) / 2;
        root.scrollTop += box.top - viewport.top + center - root.clientHeight / 2;
      });
    });
    observer.observe(root);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [highlight, pages]);

  // Explicit navigation scrolls; observing a normal scroll must never snap the page.
  useEffect(() => {
    const highlightChanged = previousHighlightRef.current !== highlight;
    const zoomChanged = previousZoomRef.current !== zoom;
    previousZoomRef.current = zoom;
    previousHighlightRef.current = highlight;
    if (!visible) return;
    if (observedPageRef.current === currentPage && !highlightChanged && !zoomChanged) return;
    const target = pageWrapMapRef.current.get(currentPage);
    const scroller = scrollRef.current;
    if (!target || !scroller) return;
    programmaticScrollRef.current = true;
    const pageRect = target.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    const blockCenter = highlight?.page_number === currentPage && highlight.bbox.length === 4
      ? pageRect.height * (highlight.bbox[1] + highlight.bbox[3]) / 2
      : 0;
    const offset = blockCenter ? blockCenter - scroller.clientHeight / 2 : -16;
    scroller.scrollTo({top: scroller.scrollTop + pageRect.top - viewport.top + offset, behavior: "instant"});
    observedPageRef.current = currentPage;
    const frame = requestAnimationFrame(() => { programmaticScrollRef.current = false; });
    return () => cancelAnimationFrame(frame);
  }, [currentPage, highlight, pages, zoom, visible]);

  useEffect(() => {
    if (loading || !pages.length) return;
    const scroller = scrollRef.current;
    if (!scroller) return;
    let frame = 0;
    const observe = () => {
      if (programmaticScrollRef.current) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const viewport = scroller.getBoundingClientRect();
        const visible = [...pageWrapMapRef.current.entries()].map(([number,element]) => {
          const r = element.getBoundingClientRect();
          return {number, visible: Math.max(0,Math.min(r.bottom,viewport.bottom)-Math.max(r.top,viewport.top))};
        }).sort((a,b) => b.visible-a.visible)[0];
        if (visible?.visible && visible.number !== observedPageRef.current) {
          observedPageRef.current = visible.number;
          onPageSelect(visible.number);
        }
      });
    };
    scroller.addEventListener('scroll',observe,{passive:true});
    return () => { scroller.removeEventListener('scroll',observe); cancelAnimationFrame(frame); };
  }, [loading, pages, onPageSelect]);

  if (loading) {
    return (
      <div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 text-xs text-ink-muted">
        <Loader2
          className="h-6 w-6 animate-spin text-primary"
          aria-hidden="true"
        />
        <p>{locale === "vi" ? "Đang xác thực quyền và tải tài liệu PDF riêng tư…" : "Authorizing and loading your private PDF…"}</p>
      </div>
    );
  }

  if (renderError) {
    return (
      <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-6 text-center">
        <FileWarning className="h-8 w-8 text-danger" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">{locale === "vi" ? "Không thể hiển thị PDF" : "Could not display PDF"}</p>
        <p className="max-w-md text-xs text-ink-secondary">{renderError}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {showThumbnails ? (
        <div
          aria-label={locale === "vi" ? "Danh sách trang thu nhỏ" : "Page thumbnails"}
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
                  Trang {p.pageNumber}
                </span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div ref={scrollRef} className="flex-1 overflow-auto bg-canvas-subtle/80 p-4 sm:p-6">
        <div className="mx-auto flex flex-col items-center gap-6">
          {pages.map((p) => (
            <div
              key={p.pageNumber}
              ref={(el) => {
                if (el) pageWrapMapRef.current.set(p.pageNumber, el);
                else pageWrapMapRef.current.delete(p.pageNumber);
              }}
              data-pdf-page={p.pageNumber}
              className="relative max-w-full overflow-x-auto rounded-lg border border-border bg-white shadow-sm"
            >
              <canvas
                aria-label={`${locale === "vi" ? "Trang" : "Page"} ${p.pageNumber}`}
                ref={(el) => {
                  if (el) canvasMapRef.current.set(p.pageNumber, el);
                  else canvasMapRef.current.delete(p.pageNumber);
                }}
                className="block max-w-full"
              />
              {highlight?.page_number === p.pageNumber &&
              highlight.bbox.length === 4 ? (
                <span
                  data-testid="pdf-block-highlight"
                  className="pointer-events-none absolute z-10 border-2 border-primary bg-primary/20"
                  style={{
                    left: `${highlight.bbox[0] * 100}%`,
                    top: `${highlight.bbox[1] * 100}%`,
                    width: `${(highlight.bbox[2] - highlight.bbox[0]) * 100}%`,
                    height: `${(highlight.bbox[3] - highlight.bbox[1]) * 100}%`,
                  }}
                  aria-label={`${locale === "vi" ? "Vùng gốc" : "Source region"}: ${highlight.block_id}`}
                />
              ) : null}
              <span className="pointer-events-none absolute bottom-2 right-2.5 rounded-md bg-surface-dark/75 px-2 py-0.5 font-mono text-[10px] text-white">
                {p.pageNumber} / {pages.length}
              </span>
            </div>
          ))}
          {!pages.length ? (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <span>{locale === "vi" ? "Không có trang PDF để hiển thị." : "No PDF pages to display."}</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
