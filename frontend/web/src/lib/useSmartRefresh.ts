"use client";
import { useEffect, useRef } from "react";
import { WORKSPACE_EVENT } from "./workspace-events";

/** One request group at a time. Idle has no timer; server authorization remains authoritative. */
export function useSmartRefresh(task: (signal: AbortSignal) => Promise<void>, active: boolean, scope: string, initial = false) {
  const firstScope = useRef<string | null>(null);
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    let pending = false;
    const schedule = () => {
      clearTimeout(timer);
      if (!disposed && active && !document.hidden) timer = setTimeout(() => void refresh(), Math.min(30000, 4000 * 2 ** failures));
    };
    const refresh = async () => {
      if (disposed || document.hidden) return;
      if (controller) { pending = true; return; }
      clearTimeout(timer);
      firstScope.current = scope;
      controller = new AbortController();
      try { await task(controller.signal); failures = 0; }
      catch { if (!controller.signal.aborted) failures = Math.min(failures + 1, 3); }
      finally {
        controller = null;
        if (pending && !disposed && !document.hidden) { pending = false; void refresh(); }
        else schedule();
      }
    };
    const visible = () => {
      if (document.hidden) { clearTimeout(timer); controller?.abort(); }
      else void refresh();
    };
    const invalidate = () => { void refresh(); };
    const storage = (e: StorageEvent) => { if (e.key === WORKSPACE_EVENT) invalidate(); };
    let channel: BroadcastChannel | undefined;
    try { channel = new BroadcastChannel(WORKSPACE_EVENT); channel.onmessage = invalidate; } catch { /* storage fallback */ }
    window.addEventListener("focus", invalidate);
    window.addEventListener(WORKSPACE_EVENT, invalidate);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", visible);
    if (initial && firstScope.current !== scope) {
      timer = setTimeout(() => void refresh(), 0);
    } else schedule();
    return () => {
      disposed = true; clearTimeout(timer); controller?.abort(); channel?.close();
      window.removeEventListener("focus", invalidate);
      window.removeEventListener(WORKSPACE_EVENT, invalidate);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [task, active, scope, initial]);
}
