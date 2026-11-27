"use client";

/** The one hand-drawn chevron (not an icon font). Used wherever there's a way back. */
export function BackButton({ onClick, label = "Back", className = "" }: { onClick: () => void; label?: string; className?: string }) {
  return (
    <button type="button" className={`onb-back back-btn ${className}`} onClick={onClick} aria-label={label}>
      <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
        <path d="M15.2 4.6 L8.1 11.8 L15.6 19.3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}
