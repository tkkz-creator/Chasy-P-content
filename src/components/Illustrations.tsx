/**
 * Hand-drawn SVG illustrations for the empty states.
 *
 * These replace the generic Lucide glyphs that sat inside `.empty-signal` — a
 * single icon cannot say "nothing here yet, here is what this screen does".
 * Every illustration is:
 *
 * - inline (no network request, works inside the iframe with no CSP holes),
 * - drawn with `currentColor` plus the theme variables, so it follows light and
 *   dark mode without a second asset,
 * - `aria-hidden`, because the heading beside it already carries the meaning.
 */

type ArtProps = {
  /** Rendered width/height in pixels; the viewBox is fixed at 128×128. */
  size?: number;
  className?: string;
};

const base = (size: number, className?: string) => ({
  width: size,
  height: size,
  viewBox: "0 0 128 128",
  fill: "none",
  className: className ? `illustration ${className}` : "illustration",
  "aria-hidden": true as const,
  focusable: "false" as const,
});

/**
 * Two peers talking directly: the local-first, server-less idea, in one picture.
 */
export function ConversationArt({ size = 84, className }: ArtProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="64" cy="64" r="52" fill="var(--brand-bg)" opacity=".5" />
      <circle cx="64" cy="64" r="38" fill="var(--brand-bg)" opacity=".55" />
      {/* The link between the two devices. */}
      <path
        d="M38 62c6-9 14-13 26-13s20 4 26 13"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeDasharray="3 5"
        opacity=".7"
      />
      <rect x="18" y="52" width="34" height="26" rx="7" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.2" />
      <path d="M28 78l-2 8 12-8" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      <rect x="76" y="46" width="34" height="26" rx="7" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.2" />
      <path d="M100 72l2 8-12-8" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="30" cy="65" r="2.6" fill="currentColor" />
      <circle cx="39" cy="65" r="2.6" fill="currentColor" />
      <circle cx="88" cy="59" r="2.6" fill="currentColor" />
      <circle cx="97" cy="59" r="2.6" fill="currentColor" />
    </svg>
  );
}

/**
 * A radio tower broadcasting to anonymous seats — Open Chat.
 */
export function BroadcastArt({ size = 84, className }: ArtProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="64" cy="60" r="52" fill="var(--brand-bg)" opacity=".45" />
      <circle cx="64" cy="60" r="34" fill="var(--brand-bg)" opacity=".6" />
      <path d="M64 48v40" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="64" cy="42" r="7" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.4" />
      <path d="M50 30a20 20 0 0 0 0 24" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity=".75" />
      <path d="M78 30a20 20 0 0 1 0 24" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity=".75" />
      <path d="M42 22a32 32 0 0 0 0 40" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".45" />
      <path d="M86 22a32 32 0 0 1 0 40" stroke="currentColor" strokeWidth="2" strokeLinecap="round" opacity=".45" />
      {/* Anonymous seats around the mast. */}
      <circle cx="26" cy="92" r="7" fill="var(--elevated)" stroke="currentColor" strokeWidth="2" />
      <circle cx="64" cy="100" r="7" fill="var(--elevated)" stroke="currentColor" strokeWidth="2" />
      <circle cx="102" cy="92" r="7" fill="var(--elevated)" stroke="currentColor" strokeWidth="2" />
      <path d="M26 92h0M64 100h0M102 92h0" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

/**
 * A wall of notes, one of them pinned and fresh — the Public Square.
 */
export function SquareArt({ size = 84, className }: ArtProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="64" cy="64" r="52" fill="var(--brand-bg)" opacity=".45" />
      <rect x="24" y="34" width="52" height="38" rx="8" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.2" />
      <path d="M34 46h30M34 55h22" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity=".55" />
      <rect x="52" y="56" width="52" height="38" rx="8" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.2" />
      <path d="M62 68h30M62 77h20" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" opacity=".55" />
      <circle cx="101" cy="57" r="5" fill="currentColor" />
      <path d="M40 84c8 6 18 8 28 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeDasharray="3 5" opacity=".6" />
    </svg>
  );
}

/**
 * An empty contact card with a pending invitation — the friend list.
 */
export function InviteArt({ size = 84, className }: ArtProps) {
  return (
    <svg {...base(size, className)}>
      <circle cx="64" cy="64" r="52" fill="var(--brand-bg)" opacity=".45" />
      <circle cx="52" cy="52" r="14" fill="var(--elevated)" stroke="currentColor" strokeWidth="2.4" />
      <path d="M28 88c2-14 12-22 24-22s22 8 24 22" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="92" cy="74" r="15" fill="var(--brand-bg)" stroke="currentColor" strokeWidth="2.4" />
      <path d="M92 68v12M86 74h12" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
