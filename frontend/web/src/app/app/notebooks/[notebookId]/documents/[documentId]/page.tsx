"use client";

import { use } from "react";
import { useAuthGuard } from "@/lib/auth";
import { ErrorState, LoadingState } from "@/components/ui";
import { ReaderWorkspace } from "@/components/workspaces/user/reader/ReaderWorkspace";
import "@/components/workspaces/workspaces.css";

export default function DocumentReaderPage({
  params,
}: {
  params: Promise<{ notebookId: string; documentId: string }>;
}) {
  const { notebookId, documentId } = use(params);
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
    <ReaderWorkspace
      session={auth.session}
      logout={auth.logout}
      notebookId={decodeURIComponent(notebookId)}
      documentId={decodeURIComponent(documentId)}
    />
  );
}
