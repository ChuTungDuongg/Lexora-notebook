"use client";
import { useAuthGuard } from "@/lib/auth";
import { ErrorState, LoadingState } from "@/components/ui";
import { StaffWorkspace } from "@/components/workspaces/staff/StaffWorkspace";
import "@/components/workspaces/workspaces.css";
export default function Page() { const auth = useAuthGuard(["staff", "admin"]); if (auth.status === "error")
    return <ErrorState message={auth.errorMessage || "Không thể xác minh phiên."} onRetry={() => void auth.refresh()}/>; if (auth.status !== "authenticated" || !auth.session)
    return <LoadingState />; return <StaffWorkspace session={auth.session} logout={auth.logout}/>; }
