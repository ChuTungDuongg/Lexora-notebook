"use client";

import {
  createContext,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  getChatStore,
  type ChatStoreController,
  type ChatStoreSnapshot,
} from "@/lib/chat-store";

interface ChatContextValue {
  store: ChatStoreController;
  state: ChatStoreSnapshot;
}

const ChatContext = createContext<ChatContextValue | null>(null);

/**
 * Shared ChatProvider mounted at /app/layout.tsx so /app, /app/chat, /app/chat/[id],
 * and /app/notebooks/[notebookId]/documents/[documentId] share ONE DOM-independent
 * ChatStoreController (single poller, single SSE stream, shared drafts/attachments/scope).
 */
export function ChatProvider({ children }: { children: ReactNode }) {
  const store = getChatStore();
  const state = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );

  // Re-verify capabilities on BFCache pageshow and tab focus (respecting revoked permissions).
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        store.wipeAll();
        window.location.reload();
        return;
      }
      if (store.getSnapshot().userId) {
        void store.loadCapabilities({ silent: true });
      }
    };
    const onFocus = () => {
      if (store.getSnapshot().userId) {
        void store.loadCapabilities({ silent: true });
      }
    };
    window.addEventListener("pageshow", onPageShow);
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("focus", onFocus);
      store.stopLiveWatch();
    };
  }, [store]);

  return (
    <ChatContext.Provider value={{ store, state }}>
      {children}
    </ChatContext.Provider>
  );
}

export function useChatStore(): ChatContextValue {
  const ctx = useContext(ChatContext);
  if (!ctx) {
    const store = getChatStore();
    return { store, state: store.getSnapshot() };
  }
  return ctx;
}
