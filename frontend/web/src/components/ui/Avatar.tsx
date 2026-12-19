"use client";

function extractInitials(rawName: string): string {
  const cleaned = rawName.replace(/\([^)]*\)/g, " ").trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "LX";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ""}${words[words.length - 1][0] ?? ""}`.toUpperCase();
}

export function Avatar({ name }: { name: string }) {
  return (
    <span className="lx-avatar" aria-label={name}>
      {extractInitials(name)}
    </span>
  );
}
