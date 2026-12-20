"use client";

import { use } from "react";
import { useAuthGuard } from "@/lib/auth";
import { ErrorState, LoadingState } from "@/components/ui";
import { ChatWorkspace } from "@/components/chat/ChatWorkspace";
import "@/components/workspaces/workspaces.css";

export default function ChatConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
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

  return (
    <ChatWorkspace
      session={auth.session}
      logout={auth.logout}
      initialConversationId={decodeURIComponent(id)}
    />
  );
}
