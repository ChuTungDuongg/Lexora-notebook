"use client";
import { Suspense } from "react";
import { useAuthGuard } from "@/lib/auth";
import { ErrorState, LoadingState } from "@/components/ui";
import { UserWorkspace } from "@/components/workspaces/user/UserWorkspace";
import "@/components/workspaces/workspaces.css";
export default function Page() {
  const auth = useAuthGuard(["user"]);
  if (auth.status === "error")
    return (
      <ErrorState
        message={auth.errorMessage || "Không thể xác minh phiên."}
        onRetry={() => void auth.refresh()}
      />
    );
  if (auth.status !== "authenticated" || !auth.session) return <LoadingState />;
  return (
    <Suspense fallback={<LoadingState />}>
      <UserWorkspace session={auth.session} logout={auth.logout} />
    </Suspense>
  );
}
