"use client";

import { useEffect, useState } from "react";
import { ImageOff, Loader2, Maximize2 } from "lucide-react";
import { Dialog } from "@/components/ui";
import { fetchChatAttachmentBlob } from "@/lib/chat-api";
import { useLocale } from "@/lib/i18n";

/**
 * Authenticated attachment preview using GET /api/chat/attachments/{id} -> Blob URL.
 * Revokes ObjectURL immediately on unmount; never stores base64 in storage.
 */
export function ChatAttachmentImage({
  attachmentId,
}: {
  attachmentId: string;
}) {
  const { locale } = useLocale();
  const vi = locale === "vi";
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [zoomed, setZoomed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;

    fetchChatAttachmentBlob(attachmentId, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setUrl(createdUrl);
        setFailed(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setFailed(true);
        }
      });

    return () => {
      controller.abort();
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [attachmentId]);

  if (failed) {
    return (
      <div className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-surface-muted px-2.5 py-2 text-[11px] text-ink-muted">
        <ImageOff className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{vi ? "Ảnh không còn khả dụng" : "Image unavailable"}</span>
      </div>
    );
  }

  if (!url) {
    return (
      <div className="inline-flex h-20 w-24 items-center justify-center rounded-xl border border-border bg-surface-muted">
        <Loader2 className="h-4 w-4 animate-spin text-ink-muted" aria-hidden="true" />
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setZoomed(true)}
        aria-label={vi ? "Phóng lớn ảnh đính kèm" : "Enlarge attached image"}
        className="group relative overflow-hidden rounded-xl border border-border bg-surface transition-colors hover:border-primary/50"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt={vi ? "Ảnh đính kèm trong tin nhắn" : "Attached message image"}
          className="h-24 w-auto max-w-[180px] object-cover"
        />
        <span className="pointer-events-none absolute right-1.5 bottom-1.5 inline-flex h-6 w-6 items-center justify-center rounded-md bg-surface/90 text-ink opacity-0 shadow-xs transition-opacity group-hover:opacity-100">
          <Maximize2 className="h-3 w-3" aria-hidden="true" />
        </span>
      </button>

      <Dialog
        open={zoomed}
        title={vi ? "Ảnh đính kèm" : "Attached image"}
        onClose={() => setZoomed(false)}
        className="!w-[min(780px,calc(100vw-24px))]"
      >
        <div className="flex justify-center pt-1">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={vi ? "Ảnh đính kèm phóng lớn" : "Enlarged attached image"}
            className="max-h-[70dvh] w-auto max-w-full rounded-xl object-contain"
          />
        </div>
      </Dialog>
    </>
  );
}
