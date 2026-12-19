"use client";

export function LexoraLogo({
  size = "md",
  showWordmark = true,
}: {
  size?: "sm" | "md" | "lg";
  showWordmark?: boolean;
}) {
  const iconCls =
    size === "sm" ? "h-7 w-7" : size === "lg" ? "h-10 w-10" : "h-8 w-8";
  const textCls =
    size === "sm"
      ? "text-base"
      : size === "lg"
        ? "text-2xl"
        : "text-[19px]";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        viewBox="0 0 40 40"
        className={`${iconCls} shrink-0 drop-shadow-xs`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="lx-logo-bg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#38BDF8" />
            <stop offset="45%" stopColor="#2563EB" />
            <stop offset="100%" stopColor="#4F46E5" />
          </linearGradient>
          <linearGradient id="lx-logo-page" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="100%" stopColor="#E0F2FE" />
          </linearGradient>
        </defs>
        <rect width="40" height="40" rx="12" fill="url(#lx-logo-bg)" />
        {/* Dual bilingual overlapping leaves forming a crisp geometric L-book */}
        <rect
          x="9.5"
          y="9.5"
          width="11.5"
          height="21"
          rx="3.5"
          fill="url(#lx-logo-page)"
        />
        <rect
          x="19"
          y="13"
          width="11.5"
          height="17.5"
          rx="3.5"
          fill="#FFFFFF"
          fillOpacity="0.42"
        />
        <path
          d="M14.2 14.5v11h6.8"
          fill="none"
          stroke="#1D4ED8"
          strokeWidth="2.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="26.5" cy="10.8" r="2.3" fill="#FFFFFF" />
      </svg>
      {showWordmark ? (
        <span
          className={`inline-flex items-baseline font-bold tracking-[-0.04em] text-ink ${textCls}`}
        >
          <span>Lex</span>
          <span className="text-primary">ora</span>
          <span className="ml-0.5 inline-block h-1.5 w-1.5 rounded-full bg-primary" />
        </span>
      ) : null}
    </span>
  );
}
