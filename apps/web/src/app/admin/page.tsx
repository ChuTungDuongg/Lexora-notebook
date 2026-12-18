"use client";
import { useAuthGuard } from "@/lib/auth";
import { ErrorState, LoadingState } from "@/components/ui";
import { AdminWorkspace } from "@/components/workspaces/admin/AdminWorkspace";
import "@/components/workspaces/workspaces.css";
export default function Page() { const auth = useAuthGuard(["admin"]); if (auth.status === "error")
    return <ErrorState message={auth.errorMessage || "Không thể xác minh phiên."} onRetry={() => void auth.refresh()}/>; if (auth.status !== "authenticated" || !auth.session)
    return <LoadingState />; return <AdminWorkspace session={auth.session} logout={auth.logout}/>; }
