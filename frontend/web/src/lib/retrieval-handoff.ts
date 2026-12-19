import type { RetrievalHit } from "./api";

/**
 * Ephemeral in-memory handoff for navigating from an authorized Day 08
 * POST /api/retrieval/resolve hit into the Reader without ever writing
 * private queries, snippets, or spans to URLs or persistent browser storage.
 */
interface PendingRetrievalTarget {
  userId: string;
  documentId: string;
  hit: RetrievalHit;
  createdAt: number;
}

let pendingTarget: PendingRetrievalTarget | null = null;
const MAX_HANDOFF_AGE_MS = 60_000;

export function setPendingRetrievalTarget(
  userId: string,
  documentId: string,
  hit: RetrievalHit,
): void {
  pendingTarget = {
    userId,
    documentId,
    hit,
    createdAt: Date.now(),
  };
}

export function consumePendingRetrievalTarget(
  userId: string,
  documentId: string,
): RetrievalHit | null {
  if (!pendingTarget) return null;
  const expired = Date.now() - pendingTarget.createdAt > MAX_HANDOFF_AGE_MS;
  const matches =
    !expired &&
    pendingTarget.userId === userId &&
    pendingTarget.documentId === documentId;
  const hit = matches ? pendingTarget.hit : null;
  pendingTarget = null;
  return hit;
}

export function clearPendingRetrievalTarget(): void {
  pendingTarget = null;
}
