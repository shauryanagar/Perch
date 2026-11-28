"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { UnlockWatcher } from "./UnlockModal";
import { Wobble } from "./Wobble";

const TABS = ["study", "library", "stats"] as const;
type Tab = (typeof TABS)[number];

/**
 * The frame every signed-in screen sits in: the white sidebar on desktop
 * (logo, hand-lettered tabs, whatever the screen puts in the middle, a pill
 * pinned to the bottom) and the curved bottom bar on tablet/phone.
 */
export function AppShell({
  side,
  sideFoot,
  bottomBar = true,
  suppressUnlocks = false,
  className = "",
  children,
  after,
}: {
  /** Middle of the sidebar: the week on home, your spaces inside a space. */
  side?: React.ReactNode;
  /** Pinned to the sidebar's bottom (New space / Fly off). */
  sideFoot?: React.ReactNode;
  /** Tablet/phone tab bar. Space screens don't have one (they have a way back instead). */
  bottomBar?: boolean;
  /** Temporarily defer UnlockWatcher while onboarding's squee popup is open. */
  suppressUnlocks?: boolean;
  className?: string;
  children: React.ReactNode;
  /** Anything outside <main> (e.g. a right-hand panel). */
  after?: React.ReactNode;
}) {
  // Stats isn't built yet; clicking it moves the highlight as in the sandbox.
  const [tab, setTab] = useState<Tab>("study");
  const pathname = usePathname();
  const router = useRouter();
  const activeTab: Tab | null =
    pathname === "/archive"
      ? null
      : pathname === "/library"
        ? "library"
        : pathname === "/stats"
          ? "stats"
          : tab === "stats"
            ? "stats"
            : "study";
  const pickTab = (t: Tab) => {
    setTab(t);
    if (t === "study" && pathname !== "/study") router.push("/study");
    if (t === "library" && pathname !== "/library") router.push("/library");
    if (t === "stats" && pathname !== "/stats") router.push("/stats");
  };
  return (
    <div className={`shell ${bottomBar ? "" : "no-bottombar"} ${className}`}>
      <aside className="sidebar">
        <Link href="/study" className="hand logo">
          perch
        </Link>
        <Tabs tab={activeTab} onChange={pickTab} where="side" />
        <div className="side-mid">{side}</div>
        {sideFoot}
      </aside>

      {children}
      {after}

      {bottomBar && (
        <nav className="bottombar">
          <Tabs tab={activeTab} onChange={pickTab} where="bottom" />
        </nav>
      )}
      {!suppressUnlocks && <UnlockWatcher />}
    </div>
  );
}

function Tabs({ tab, onChange, where }: { tab: Tab | null; onChange: (t: Tab) => void; where: "side" | "bottom" }) {
  return (
    <div className={`tabs tabs-${where}`} role="tablist">
      {TABS.map((t) => (
        <button
          key={t}
          role="tab"
          aria-selected={tab === t}
          className={`tab hand ${tab === t ? "is-on" : ""}`}
          onClick={() => onChange(t)}
        >
          {tab === t && <Wobble seedKey={`tab:${where}:${t}`} fill="var(--ink)" estWidth={66} className="tab-pill" />}
          <span className="tab-label">{t}</span>
        </button>
      ))}
    </div>
  );
}

/** Shared bottom navigation links: Archive folder directly above Sign out. */
export function FootNav({
  userName,
  archivedCount,
  onSignOut,
  archiveActive = false,
}: {
  userName: string;
  archivedCount: number;
  onSignOut: () => void;
  archiveActive?: boolean;
}) {
  return (
    <div className="foot-nav">
      <Link href="/archive" className={`archive-nav ${archiveActive ? "is-on" : ""}`} aria-current={archiveActive ? "page" : undefined}>
        <span className="hand archive-nav-label">archive</span>
        {archivedCount > 0 && <span className="archive-nav-n">{archivedCount}</span>}
      </Link>
      <p className="signout">
        not {userName}?{" "}
        <button type="button" onClick={onSignOut}>
          sign out
        </button>
      </p>
    </div>
  );
}

/** "this week" dots. Filled = a day you sat down somewhere. */
export function WeekDots({ week, copy }: { week: boolean[]; copy: string }) {
  return (
    <div className="week">
      <div className="hand week-title">this week</div>
      <div className="week-dots">
        {week.map((on, i) => (
          <span key={i} className="week-dot">
            {on ? (
              <Wobble seedKey={`week:${i}`} fill="var(--live)" estWidth={18} />
            ) : (
              <Wobble seedKey={`week:${i}`} stroke="var(--ink-soft)" strokeWidth={1.2} dashed={[2.6, 2.2]} estWidth={18} />
            )}
          </span>
        ))}
      </div>
      <p className="week-copy">{copy}</p>
    </div>
  );
}
