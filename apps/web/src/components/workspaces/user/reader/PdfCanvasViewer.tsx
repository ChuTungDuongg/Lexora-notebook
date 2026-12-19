"use client";

import { useEffect, useRef, useState } from "react";
import { AlertCircle, FileWarning, Loader2 } from "lucide-react";
import { ApiError, fetchProtectedPdfBytes } from "@/lib/api";

interface RenderedPage {
  pageNumber: number;
  width: number;
  height: number;
}

export function PdfCanvasViewer({
  versionId,
  zoom,
  currentPage,
  onPagesLoaded,
  onPageSelect,
  onAccessError,
  showThumbnails,
}: {
  versionId: string;
  zoom: number;
  currentPage: number;
  onPagesLoaded: (count: number) => void;
  onPageSelect: (page: number) => void;
  onAccessError: (err: ApiError) => void;
  showThumbnails: boolean;
}) {
  const [loading, setLoading] = useState(true);
  const [renderError, setRenderError] = useState("");
  const [pages, setPages] = useState<RenderedPage[]>([]);
  const canvasMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const thumbMapRef = useRef<Map<number, HTMLCanvasElement>>(new Map());
  const pageWrapMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDocRef = useRef<any>(null);
  const loadingTaskRef = useRef<{ destroy: () => Promise<void> } | null>(null);

  // Load real protected PDF binary via authenticated endpoint (never static URL or iframe).
  useEffect(() => {
    const controller = new AbortController();
    let destroyed = false;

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
        const bytes = await fetchProtectedPdfBytes(versionId, controller.signal);
        if (destroyed || controller.signal.aborted) return;

        const pdfjs = await import("pdfjs-dist");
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
          canvas.style.height = `${Math.floor(viewport.height)}px`;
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
            thumb.style.height = `${Math.floor(tvp.height)}px`;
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

  // Smooth scroll to requested page when page indicator or citation changes.
  useEffect(() => {
    const el = pageWrapMapRef.current.get(currentPage);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [currentPage]);

  if (loading) {
    return (
      <div className="flex h-full min-h-[360px] flex-col items-center justify-center gap-3 text-xs text-ink-muted">
        <Loader2 className="h-6 w-6 animate-spin text-primary" aria-hidden="true" />
        <p>Đang xác thực quyền và tải tài liệu PDF riêng tư…</p>
      </div>
    );
  }

  if (renderError) {
    return (
      <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-2 p-6 text-center">
        <FileWarning className="h-8 w-8 text-danger" aria-hidden="true" />
        <p className="text-sm font-semibold text-ink">Không thể hiển thị PDF</p>
        <p className="max-w-md text-xs text-ink-secondary">{renderError}</p>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {showThumbnails ? (
        <div
          aria-label="Danh sách trang thu nhỏ"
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

      <div className="flex-1 overflow-auto bg-canvas-subtle/80 p-4 sm:p-6">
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
                aria-label={`Trang ${p.pageNumber}`}
                ref={(el) => {
                  if (el) canvasMapRef.current.set(p.pageNumber, el);
                  else canvasMapRef.current.delete(p.pageNumber);
                }}
                className="block max-w-full"
              />
              <span className="pointer-events-none absolute bottom-2 right-2.5 rounded-md bg-surface-dark/75 px-2 py-0.5 font-mono text-[10px] text-white">
                {p.pageNumber} / {pages.length}
              </span>
            </div>
          ))}
          {!pages.length ? (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <AlertCircle className="h-4 w-4" aria-hidden="true" />
              <span>Không có trang PDF để hiển thị.</span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
