// Invalidation hints carry no identity, document content or authorization state.
export const WORKSPACE_EVENT = "lexora:workspace-changed";
export function notifyWorkspaceChanged() {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(WORKSPACE_EVENT));
  try {
    const channel = new BroadcastChannel(WORKSPACE_EVENT);
    channel.postMessage("invalidate");
    channel.close();
  } catch { /* Storage fallback also covers browsers without BroadcastChannel. */ }
  try { localStorage.setItem(WORKSPACE_EVENT, `${Date.now()}:${Math.random()}`); } catch { /* Private mode. */ }
}
