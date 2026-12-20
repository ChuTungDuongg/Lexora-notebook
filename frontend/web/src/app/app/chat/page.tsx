"use client";

import { useAuthGuard } from "@/lib/auth";
import { ErrorState, LoadingState } from "@/components/ui";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import "@/components/workspaces/workspaces.css";

export default function ChatPage() {
  const auth = useAuthGuard(["user"]);

  if (auth.status === "error") {
    return (
      <ErrorState
        message={auth.errorMessage || "Không thể xác minh phiên."}
        onRetry={() => void auth.refresh()}
      />
    );
  }

  if (auth.status !== "authenticated" || !auth.session) {
    return <LoadingState />;
  }

  return <ChatWorkspace session={auth.session} logout={auth.logout} />;
}
