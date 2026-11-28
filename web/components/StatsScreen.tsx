"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import type { User } from "@/lib/auth/types";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import type { BirdHandle } from "@/lib/bird3d/stage";
import { weekStart } from "@/lib/dates";
import { useSeed } from "@/lib/seed";
import {
  isSitting,
  spaceTitle,
  useAllSpaces,
  useArchivedSpaces,
  useNow,
  usePeople,
  usePresenceOf,
  useSessions,
  useSpaces,
  useTotalsMap,
} from "@/lib/store/spaces";
import {
  DEFAULT_DAILY_GOAL,
  EMOTE_OPTIONS,
  formatDurationMin,
  formatGoalPhrase,
  formatGoalShort,
  formatHourRange,
  GOAL_PRESETS,
  HAT_OPTIONS,
  LOWER_OPTIONS,
  useStudyStats,
  type DayBucket,
  type UnlockRuleId,
  type WeekBerry,
} from "@/lib/store/stats";
import { firstName, joinNames, myWeek, weekCopy } from "@/lib/store/views";
import { useWide } from "@/lib/useWide";
import { rng } from "@/lib/random";
import { AppShell, FootNav, WeekDots } from "./AppShell";
import { Bird } from "./Bird";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";
import { Wobble } from "./Wobble";

type SheetTab = "time" | "insights" | "bird" | "points";
type CustomSubTab = "hat" | "lower" | "emotes";
type PointsScope = "everyone" | "branches";

export function StatsScreen({ user, onSignOut }: { user: User & { name: string }; onSignOut: () => void }) {
  const router = useRouter();
  const { updatePrefs } = useAuth();
  const wide = useWide();

  const me = user.uid;
  const activeSpaces = useSpaces(me);
  const allSpaces = useAllSpaces(me);
  const archived = useArchivedSpaces(me);
  const activeIds = useMemo(() => activeSpaces.map((s) => s.id), [activeSpaces]);
  const allIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);

  const sessions = useSessions(allIds);
  const presenceOf = usePresenceOf(activeIds);
  const totalsBySpace = useTotalsMap(allIds);
  const people = usePeople();
  const now = useNow(20_000);

  const dailyGoal = user.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL;
  const stats = useStudyStats(me, allSpaces, sessions, totalsBySpace, presenceOf, now, dailyGoal);
  const equippedHat: HatId = user.hat ?? "none";
  const equippedLower: LowerId = user.lower ?? "none";
  const equippedEmote: EmoteId = user.emote ?? "chirp";

  const [goalOpen, setGoalOpen] = useState(false);
  const [customGoalInput, setCustomGoalInput] = useState("");
  const [sheetTab, setSheetTab] = useState<SheetTab>("time");
  const [windowIndex, setWindowIndex] = useState(0);
  const [hoveredBarIdx, setHoveredBarIdx] = useState<number | null>(null);
  const [customTab, setCustomTab] = useState<CustomSubTab>("emotes");
  const [pointsScope, setPointsScope] = useState<PointsScope>("everyone");

  // Sidebar week dots (same contract as StudyScreen / LibraryScreen)
  const sittingSince = activeSpaces.map((s) => presenceOf[s.id]?.[me]).find((p) => isSitting(p, now))?.since ?? null;
  const sideWeek = myWeek(me, sessions, sittingSince, now);

  const daysMet = stats.weekDays.filter((d) => d.minutes >= dailyGoal).length;
  const daysStudied = stats.weekDays.filter((d) => d.minutes > 0).length;

  const lede =
    stats.allTimeMin === 0
      ? "Fresh snow. No minutes logged yet."
      : `${formatDurationMin(stats.allTimeMin)} in all. ${formatDurationMin(stats.thisWeekMin)} this week, ${daysMet} of ${daysStudied} ${daysStudied === 1 ? "day" : "days"} hit goal.`;

  // Branchmates who also studied this week (for social streak branch when not solo)
  const weekStartMs = weekStart(new Date(now));
  const branchmates = useMemo(() => {
    const others = new Set<string>();
    for (const sp of allSpaces) {
      for (const uid of sp.members) {
        if (uid === me) continue;
        const hasSession = sessions.some((s) => s.uid === uid && s.end >= weekStartMs);
        const sittingNow = isSitting(presenceOf[sp.id]?.[uid], now);
        if (hasSession || sittingNow) others.add(uid);
      }
    }
    return [...others].slice(0, 2);
  }, [allSpaces, me, sessions, weekStartMs, presenceOf, now]);

  const activeSheetTab: SheetTab = wide && (sheetTab === "bird" || sheetTab === "points") ? "time" : sheetTab;
  const effectiveWindowIndex = Math.min(windowIndex, stats.maxWindowIndex);
  const chartWindow = useMemo(() => stats.getWindow(effectiveWindowIndex), [stats, effectiveWindowIndex]);
  const priorWindow = useMemo(
    () => (effectiveWindowIndex < stats.maxWindowIndex ? stats.getWindow(effectiveWindowIndex + 1) : null),
    [stats, effectiveWindowIndex],
  );

  const pickGoal = (min: number) => {
    const clamped = Math.max(5, Math.min(720, Math.round(min)));
    setGoalOpen(false);
    setCustomGoalInput("");
    updatePrefs({ dailyGoalMinutes: clamped }).catch(() => {});
  };

  const addSpace = () => router.push("/new");
  const foot = <FootNav userName={user.name} archivedCount={archived.length} onSignOut={onSignOut} />;

  const birdSection = (
    <BirdCustomizer
      user={user}
      hat={equippedHat}
      lower={equippedLower}
      emote={equippedEmote}
      unlocks={stats.unlocks}
      customTab={customTab}
      onCustomTab={setCustomTab}
      onSelectHat={(hat) => updatePrefs({ hat }).catch(() => {})}
      onSelectLower={(lower) => updatePrefs({ lower }).catch(() => {})}
      onSelectEmote={(emote) => updatePrefs({ emote }).catch(() => {})}
    />
  );

  const pointsSection = (
    <WeeklyPoints
      me={me}
      user={user}
      allSpaces={allSpaces}
      sessions={sessions}
      totalsBySpace={totalsBySpace}
      presenceOf={presenceOf}
      people={people}
      now={now}
      scope={pointsScope}
      onScope={setPointsScope}
    />
  );

  return (
    <AppShell
      className="shell-stats"
      side={
        <>
          <WeekDots week={sideWeek} copy={weekCopy(sideWeek)} />
          <div className="side-foot">{foot}</div>
        </>
      }
      sideFoot={
        <PillButton seedKey="new-space:side" estWidth={190} size="lg" className="side-new" onClick={addSpace}>
          New space
        </PillButton>
      }
      after={
        wide && (
          <aside className="sp-right st-right" aria-label="Your bird and weekly points">
            {birdSection}
            <div className="st-right-divider" />
            {pointsSection}
          </aside>
        )
      }
    >
      <main className="main st-main">
        {/* TOP SKY HERO */}
        <section className="st-hero">
          <header className="page-head st-head">
            <div>
              <h1 className="hand">stats</h1>
              <p className="lede">{lede}</p>
            </div>
            <PillButton seedKey="new-space:top" estWidth={160} className="top-new" onClick={addSpace}>
              New space
            </PillButton>
          </header>

          {/* Daily Goal Setter */}
          <div className="st-goal-bar">
            <button
              type="button"
              className="hand st-goal-trigger"
              aria-expanded={goalOpen}
              onClick={() => setGoalOpen((o) => !o)}
            >
              <span>goal: {formatGoalPhrase(dailyGoal)}</span>
              <GoalUnderline seedKey="stats:goal-line" />
            </button>
          </div>

          {goalOpen && (
            <div className="st-goal-picker" role="group" aria-label="Choose daily study goal">
              {GOAL_PRESETS.map((p) => {
                const on = dailyGoal === p.min;
                return (
                  <button
                    key={p.min}
                    type="button"
                    className={`st-pill-sm hand ${on ? "is-on" : ""}`}
                    onClick={() => pickGoal(p.min)}
                  >
                    <Wobble
                      seedKey={`goal:${p.min}`}
                      fill={on ? "var(--ink)" : "rgba(255,255,255,0.55)"}
                      stroke={on ? "var(--ink)" : "var(--ink-soft)"}
                      strokeWidth={1.4}
                      estWidth={72}
                    />
                    <span className="st-pill-label">{p.label}</span>
                  </button>
                );
              })}
              <form
                className="st-goal-custom"
                onSubmit={(e) => {
                  e.preventDefault();
                  const v = Number(customGoalInput);
                  if (Number.isFinite(v) && v >= 5) pickGoal(v);
                }}
              >
                <div className="st-goal-input-wrap">
                  <Wobble seedKey="goal:custom" fill="rgba(255,255,255,0.72)" stroke="var(--ink-soft)" strokeWidth={1.4} estWidth={76} />
                  <input
                    type="number"
                    min={5}
                    max={720}
                    inputMode="numeric"
                    placeholder="min"
                    aria-label="Custom daily goal in minutes"
                    value={customGoalInput}
                    onChange={(e) => setCustomGoalInput(e.target.value)}
                    className="st-goal-input"
                  />
                </div>
                {customGoalInput.trim() && (
                  <button type="submit" className="st-pill-sm hand is-on">
                    <Wobble seedKey="goal:set" fill="var(--ink)" estWidth={46} />
                    <span className="st-pill-label">set</span>
                  </button>
                )}
              </form>
            </div>
          )}

          {/* Weekly Goal Berry Branch */}
          <div className="st-berry-sec">
            <SkyBranch seedKey="stats:berry-branch" className="st-sky-branch" />
            <div className="st-berry-row">
              {stats.weekDays.map((d) => (
                <BerryDay key={d.iso} day={d} dailyGoal={dailyGoal} />
              ))}
            </div>
          </div>

          {/* Streak Branch */}
          <div className="st-streak-sec">
            <SkyBranch seedKey="stats:streak-branch" className="st-streak-branch">
              {(seat) => (
                <>
                  {branchmates.length === 0 ? (
                    <div className="st-streak-bird" style={seat(0.24)}>
                      <Bird
                        id={me}
                        name={user.name}
                        color={user.color}
                        hat={equippedHat}
                        lower={equippedLower}
                        emote={equippedEmote}
                      />
                    </div>
                  ) : (
                    [me, ...branchmates].map((uid, i) => {
                      const u = uid === me ? user : people[uid];
                      const x = 0.16 + i * 0.13;
                      return (
                        <div key={uid} className="st-streak-bird" style={seat(x)}>
                          <Bird
                            id={uid}
                            name={u?.name ?? "someone"}
                            color={u?.color}
                            hat={uid === me ? equippedHat : u?.hat}
                            lower={uid === me ? equippedLower : u?.lower}
                            emote={uid === me ? equippedEmote : undefined}
                          />
                        </div>
                      );
                    })
                  )}
                </>
              )}
            </SkyBranch>
            <div className="st-streak-copy">
              <p className="st-streak-num">
                {stats.streakDays} {stats.streakDays === 1 ? "day" : "days"}
              </p>
              <p className="st-streak-sub">
                {stats.streakDays === 0
                  ? "fresh snow, start today"
                  : branchmates.length === 0
                    ? "in a row, all you"
                    : branchmates.length === 1
                      ? `in a row, you and ${firstName(people[branchmates[0]])}`
                      : `in a row, the ${branchmates.length + 1} of you`}
              </p>
            </div>
          </div>
        </section>

        {/* LOWER WHITE PAPER SHEET */}
        <section className="sheet st-sheet">
          <div className="st-sheet-tabs" role="tablist" aria-label="Stats views">
            {(
              [
                { id: "time", label: "time", w: 78 },
                { id: "insights", label: "insights", w: 96 },
                ...(!wide
                  ? [
                      { id: "bird" as const, label: "your bird", w: 102 },
                      { id: "points" as const, label: "points", w: 84 },
                    ]
                  : []),
              ] as const
            ).map((t) => {
              const on = activeSheetTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  className={`st-sheet-tab hand ${on ? "is-on" : ""}`}
                  onClick={() => {
                    setSheetTab(t.id);
                    setHoveredBarIdx(null);
                  }}
                >
                  <Wobble
                    seedKey={`st-tab:${t.id}`}
                    fill={on ? "var(--ink)" : "none"}
                    stroke={on ? "var(--ink)" : "var(--ink-soft)"}
                    strokeWidth={1.4}
                    estWidth={t.w}
                  />
                  <span className="st-pill-label">{t.label}</span>
                </button>
              );
            })}
          </div>

          {activeSheetTab === "time" && (
            <TimeChart
              todayMin={stats.todayMin}
              thisWeekMin={stats.thisWeekMin}
              allTimeMin={stats.allTimeMin}
              dailyGoal={dailyGoal}
              windowData={chartWindow}
              canPageBack={effectiveWindowIndex < stats.maxWindowIndex}
              canPageForward={effectiveWindowIndex > 0}
              hoveredBarIdx={hoveredBarIdx}
              onHoverBar={setHoveredBarIdx}
              onPage={(delta) => {
                setWindowIndex((w) => Math.max(0, Math.min(stats.maxWindowIndex, w + delta)));
                setHoveredBarIdx(null);
              }}
            />
          )}

          {activeSheetTab === "insights" && (
            <InsightsList
              windowData={chartWindow}
              priorData={priorWindow}
              allTimeMin={stats.allTimeMin}
              branchCount={allSpaces.length}
              canPageBack={effectiveWindowIndex < stats.maxWindowIndex}
              canPageForward={effectiveWindowIndex > 0}
              onPage={(delta) => setWindowIndex((w) => Math.max(0, Math.min(stats.maxWindowIndex, w + delta)))}
            />
          )}

          {activeSheetTab === "bird" && !wide && birdSection}
          {activeSheetTab === "points" && !wide && pointsSection}
        </section>

        <div className="main-foot st-main-foot">{foot}</div>
      </main>
    </AppShell>
  );
}

function GoalUnderline({ seedKey }: { seedKey: string }) {
  const seed = useSeed(seedKey);
  const d = useMemo(() => {
    const r = rng(seed);
    const y1 = (3.6 + r.range(-1, 1)).toFixed(1);
    const y2 = (2.4 + r.range(-1, 1)).toFixed(1);
    const y3 = (3.4 + r.range(-1, 1)).toFixed(1);
    return `M2 ${y1} Q 45 ${y2}, 92 ${y3} T 138 3`;
  }, [seed]);
  return (
    <svg className="st-goal-underline" viewBox="0 0 140 6" preserveAspectRatio="none" aria-hidden>
      <path d={d} stroke="var(--ink-soft)" strokeWidth="1.4" strokeLinecap="round" fill="none" opacity="0.55" />
    </svg>
  );
}

function BerryDay({ day, dailyGoal }: { day: WeekBerry; dailyGoal: number }) {
  const state: "met" | "partial" | "empty" = day.minutes >= dailyGoal ? "met" : day.minutes > 0 ? "partial" : "empty";
  const minLabel = day.minutes > 0 ? formatDurationMin(day.minutes) : "rest day";

  return (
    <div className="st-berry-day" tabIndex={0} aria-label={`${day.short}, ${minLabel}`}>
      <div className="st-berry-stem" aria-hidden />
      <div className="st-berry-dot">
        {state === "met" ? (
          <>
            <Wobble seedKey={`berry:${day.short}`} fill="var(--live)" estWidth={30} />
            <span className="st-berry-shine" aria-hidden />
          </>
        ) : (
          <>
            <Wobble
              seedKey={`berry:${day.short}`}
              stroke="var(--ink-soft)"
              strokeWidth={1.6}
              dashed={[3.2, 3.1]}
              estWidth={30}
            />
            {state === "partial" && <span className="st-berry-inner" aria-hidden />}
          </>
        )}
      </div>
      <span className="hand st-berry-label st-berry-wide">{day.short}</span>
      <span className="hand st-berry-label st-berry-narrow">{day.narrow}</span>
      <span className="hand st-berry-minutes">{minLabel}</span>
    </div>
  );
}

function TimeChart({
  todayMin,
  thisWeekMin,
  allTimeMin,
  dailyGoal,
  windowData,
  canPageBack,
  canPageForward,
  hoveredBarIdx,
  onHoverBar,
  onPage,
}: {
  todayMin: number;
  thisWeekMin: number;
  allTimeMin: number;
  dailyGoal: number;
  windowData: DayBucket[];
  canPageBack: boolean;
  canPageForward: boolean;
  hoveredBarIdx: number | null;
  onHoverBar: (idx: number | null) => void;
  onPage: (delta: number) => void;
}) {
  const rangeText = windowData.length ? `${windowData[0].fullDate} to ${windowData[windowData.length - 1].fullDate}` : "";
  const maxDataMin = Math.max(...windowData.map((d) => d.minutes), dailyGoal);
  const yMax = Math.max(60, Math.ceil((maxDataMin + 15) / 30) * 30);
  const yStep = yMax <= 90 ? 30 : yMax <= 180 ? 30 : 60;

  const W = 540;
  const H = 235;
  const padL = 46;
  const padR = 56;
  const padT = 26;
  const padB = 34;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const yTicks: number[] = [];
  for (let m = 0; m <= yMax; m += yStep) yTicks.push(m);

  const goalY = padT + plotH - (dailyGoal / yMax) * plotH;
  const slotW = plotW / Math.max(1, windowData.length);
  const barW = Math.min(28, slotW * 0.6);

  return (
    <div>
      <div className="st-summary-strip">
        <div>
          <div className="hand st-summary-label">today</div>
          <div className="st-summary-val">{formatDurationMin(todayMin)}</div>
        </div>
        <div>
          <div className="hand st-summary-label">this week</div>
          <div className="st-summary-val">{formatDurationMin(thisWeekMin)}</div>
        </div>
        <div>
          <div className="hand st-summary-label">all time</div>
          <div className="st-summary-val">{formatDurationMin(allTimeMin)}</div>
        </div>
      </div>

      <div className="st-chart-head">
        <span className="hand st-chart-range">{rangeText}</span>
        <div className="st-chart-nav">
          <button type="button" className="st-pager-btn hand" aria-label="Earlier 10 days" disabled={!canPageBack} onClick={() => onPage(1)}>
            <Wobble seedKey="pager:prev" stroke="var(--ink-soft)" strokeWidth={1.4} estWidth={32} />
            <span className="st-pill-label">&lt;</span>
          </button>
          <button type="button" className="st-pager-btn hand" aria-label="Later 10 days" disabled={!canPageForward} onClick={() => onPage(-1)}>
            <Wobble seedKey="pager:next" stroke="var(--ink-soft)" strokeWidth={1.4} estWidth={32} />
            <span className="st-pill-label">&gt;</span>
          </button>
        </div>
      </div>

      <div className="st-chart-wrap">
        <svg className="st-chart-svg" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Daily study minutes bar chart for ${rangeText}`}>
          {yTicks.map((m) => {
            const y = padT + plotH - (m / yMax) * plotH;
            const lbl = m === 0 ? "0m" : m < 60 ? `${m}m` : m % 60 === 0 ? `${m / 60}h` : `${Math.floor(m / 60)}h ${m % 60}m`;
            return (
              <g key={m}>
                <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="rgba(59, 47, 44, 0.09)" strokeWidth="1" />
                <text x={padL - 9} y={y + 4} textAnchor="end" fontSize="11.5" fill="var(--text)" opacity="0.78">
                  {lbl}
                </text>
              </g>
            );
          })}

          {windowData.map((d, idx) => {
            const cx = padL + slotW * idx + slotW / 2;
            const x = cx - barW / 2;
            const barH = d.minutes > 0 ? Math.max(4, (d.minutes / yMax) * plotH) : 0;
            const y = padT + plotH - barH;
            const met = d.minutes >= dailyGoal;
            const opacity = met ? 1 : 0.48;
            const isHovered = hoveredBarIdx === idx;
            const readoutY = Math.max(15, y - 8);
            const readoutX = Math.max(padL + 34, Math.min(W - padR - 34, cx));

            return (
              <g
                key={d.iso}
                onMouseEnter={() => onHoverBar(idx)}
                onMouseLeave={() => onHoverBar(null)}
                onClick={() => onHoverBar(isHovered ? null : idx)}
              >
                <rect x={padL + slotW * idx} y={padT} width={slotW} height={plotH + 22} fill="transparent" style={{ cursor: "pointer" }} />
                {barH > 0 ? (
                  <rect className="st-chart-bar" x={x} y={y} width={barW} height={barH} rx={3} fill="var(--bark)" opacity={opacity} />
                ) : (
                  <line
                    x1={cx - 5}
                    y1={padT + plotH - 1}
                    x2={cx + 5}
                    y2={padT + plotH - 1}
                    stroke="var(--ink-soft)"
                    strokeWidth="1.4"
                    opacity="0.25"
                    strokeLinecap="round"
                  />
                )}
                <text
                  x={cx}
                  y={H - 10}
                  textAnchor="middle"
                  fontSize="11.5"
                  fill="var(--text)"
                  opacity={isHovered ? 1 : 0.8}
                  fontWeight={isHovered ? 800 : 400}
                >
                  {d.shortDate}
                </text>
                <text className="st-chart-readout hand" x={readoutX} y={readoutY} textAnchor="middle" opacity={isHovered ? 1 : 0}>
                  {d.fullDate}, {formatDurationMin(d.minutes)}
                </text>
              </g>
            );
          })}

          <line
            x1={padL}
            y1={goalY}
            x2={W - padR}
            y2={goalY}
            stroke="var(--ink-soft)"
            strokeWidth="1.3"
            strokeDasharray="5 5"
            opacity="0.4"
          />
          <text x={W - padR + 6} y={goalY + 4} fontSize="14" fill="var(--ink-soft)" opacity="0.82" className="hand">
            {formatGoalShort(dailyGoal)}
          </text>
        </svg>
      </div>

      <p className="st-chart-footnote">Full bark bars met your {formatGoalPhrase(dailyGoal)} goal. Lighter bars were shorter sits.</p>
    </div>
  );
}

function InsightsList({
  windowData,
  priorData,
  allTimeMin,
  branchCount,
  canPageBack,
  canPageForward,
  onPage,
}: {
  windowData: DayBucket[];
  priorData: DayBucket[] | null;
  allTimeMin: number;
  branchCount: number;
  canPageBack: boolean;
  canPageForward: boolean;
  onPage: (delta: number) => void;
}) {
  const rangeText = windowData.length ? `${windowData[0].fullDate} to ${windowData[windowData.length - 1].fullDate}` : "All time";
  const activeDays = windowData.filter((d) => d.minutes > 0).length;
  const windowTotal = windowData.reduce((a, d) => a + d.minutes, 0);
  const dailyAvg = windowData.length ? Math.round(windowTotal / windowData.length) : 0;
  const totalSessions = windowData.reduce((a, d) => a + d.sessions, 0);
  const sessionsPerDay = windowData.length ? (totalSessions / windowData.length).toFixed(1) : "0.0";

  const hourTotals: Record<number, number> = {};
  for (const d of windowData) {
    for (const [h, m] of Object.entries(d.hourBuckets)) {
      const hn = Number(h);
      hourTotals[hn] = (hourTotals[hn] ?? 0) + m;
    }
  }
  const peakEntry = Object.entries(hourTotals).sort((a, b) => b[1] - a[1])[0];
  const busiestHour = activeDays < 3 || !peakEntry ? "Still learning your rhythm." : formatHourRange(Number(peakEntry[0]));

  let avgCompare = "steady across the window";
  if (priorData && priorData.length) {
    const priorAvg = Math.round(priorData.reduce((a, d) => a + d.minutes, 0) / priorData.length);
    const diff = dailyAvg - priorAvg;
    if (diff > 0) avgCompare = `${diff} min more than prior 10 days`;
    else if (diff < 0) avgCompare = `${Math.abs(diff)} min less than prior 10 days`;
    else avgCompare = "same as prior 10 days";
  }

  return (
    <div>
      <div className="st-chart-head">
        <p className="st-insights-sub">Based on {rangeText}</p>
        <div className="st-chart-nav">
          <button type="button" className="st-pager-btn hand" aria-label="Earlier 10 days" disabled={!canPageBack} onClick={() => onPage(1)}>
            <Wobble seedKey="ins:prev" stroke="var(--ink-soft)" strokeWidth={1.4} estWidth={32} />
            <span className="st-pill-label">&lt;</span>
          </button>
          <button type="button" className="st-pager-btn hand" aria-label="Later 10 days" disabled={!canPageForward} onClick={() => onPage(-1)}>
            <Wobble seedKey="ins:next" stroke="var(--ink-soft)" strokeWidth={1.4} estWidth={32} />
            <span className="st-pill-label">&gt;</span>
          </button>
        </div>
      </div>

      <div className="st-insights-list">
        <div className="st-insight-row">
          <div className="st-insight-left">
            <span className="hand st-insight-label">busiest hour</span>
            <span className="st-insight-aside">when you sit the most</span>
          </div>
          <span className="st-insight-val">{busiestHour}</span>
        </div>

        <div className="st-insight-row">
          <div className="st-insight-left">
            <span className="hand st-insight-label">daily average</span>
            <span className="st-insight-aside">{avgCompare}</span>
          </div>
          <span className="st-insight-val">{dailyAvg} min a day</span>
        </div>

        <div className="st-insight-row">
          <div className="st-insight-left">
            <span className="hand st-insight-label">sessions a day</span>
            <span className="st-insight-aside">
              {totalSessions} {totalSessions === 1 ? "sit" : "sits"} in {windowData.length} days
            </span>
          </div>
          <span className="st-insight-val">{sessionsPerDay} a day</span>
        </div>

        <div className="st-insight-row">
          <div className="st-insight-left">
            <span className="hand st-insight-label">total time</span>
            <span className="st-insight-aside">
              across {branchCount} {branchCount === 1 ? "branch" : "branches"}
            </span>
          </div>
          <span className="st-insight-val">{formatDurationMin(allTimeMin)}</span>
        </div>
      </div>
    </div>
  );
}

function TileSwatch({ category, id, selected }: { category: CustomSubTab; id: string; selected: boolean }) {
  const ink = selected ? "#ffffff" : "#3b2f2c";
  if (id === "none") {
    return (
      <svg width="20" height="18" viewBox="0 0 20 18" aria-hidden>
        <circle cx="10" cy="9" r="5.5" fill="none" stroke={ink} strokeWidth="1.4" strokeDasharray="2.5 2.5" opacity="0.7" />
      </svg>
    );
  }
  if (category === "hat") {
    if (id === "nerd glasses")
      return (
        <svg width="26" height="18" viewBox="0 0 26 18" aria-hidden>
          <path d="M3 5.5 H23" stroke={ink} strokeWidth="2.1" strokeLinecap="round" />
          <path d="M4.5 5.5 L5.2 13 H10.8 L11.5 5.5" fill="none" stroke={ink} strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M14.5 5.5 L15.2 13 H20.8 L21.5 5.5" fill="none" stroke={ink} strokeWidth="1.7" strokeLinejoin="round" />
        </svg>
      );
    if (id === "beanie")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M5 13 C5 6 19 6 19 13 Z M4 13 H20 V16 H4 Z" fill="none" stroke={ink} strokeWidth="1.4" strokeLinejoin="round" />
          <circle cx="12" cy="4.5" r="2" fill={ink} />
        </svg>
      );
    if (id === "beret")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M4 13 C3 7 18 5 20 11 C20 13 13 14 4 13 Z M12 7 L13 4" fill="none" stroke={ink} strokeWidth="1.4" strokeLinecap="round" />
        </svg>
      );
    if (id === "snow cap")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M4 13 C5 8 10 6 13 8 C16 6 20 9 20 13 Z" fill="none" stroke={ink} strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    if (id === "twig crown")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M4 14 L6 6 L10 10 L12 4 L14 10 L18 6 L20 14 Z" fill="none" stroke={ink} strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    if (id === "paper boat")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M5 12 L12 4 L19 12 M3 12 H21 L18 15 H6 Z" fill="none" stroke={ink} strokeWidth="1.3" strokeLinejoin="round" />
        </svg>
      );
  }
  if (category === "lower") {
    if (id === "scarf")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M4 7 Q12 11 20 7 V11 Q12 15 4 11 Z M15 10 L17 17 H13 L12 11" fill="none" stroke={ink} strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    if (id === "bow tie")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M5 5 L12 9 L5 13 Z M19 5 L12 9 L19 13 Z" fill="none" stroke={ink} strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
      );
    if (id === "little bell")
      return (
        <svg width="20" height="18" viewBox="0 0 20 18" aria-hidden>
          <path d="M4 6 Q10 10 16 6" fill="none" stroke={ink} strokeWidth="1.3" />
          <circle cx="10" cy="12" r="3.5" fill="none" stroke={ink} strokeWidth="1.4" />
        </svg>
      );
    if (id === "wool collar")
      return (
        <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
          <path d="M4 8 C6 13 10 12 12 10 C14 12 18 13 20 8" fill="none" stroke={ink} strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      );
    if (id === "tiny satchel")
      return (
        <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden>
          <path d="M4 4 L13 11" stroke={ink} strokeWidth="1.4" />
          <rect x="11" y="9" width="8" height="7" rx="1.5" fill="none" stroke={ink} strokeWidth="1.4" />
        </svg>
      );
    if (id === "tech bro lanyard")
      return (
        <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden>
          <path d="M6 2 L11 8 L16 2" fill="none" stroke={ink} strokeWidth="1.4" strokeLinecap="round" />
          <rect x="8" y="8.5" width="6" height="7.5" rx="1" fill="none" stroke={ink} strokeWidth="1.4" />
        </svg>
      );
  }
  if (id === "griddy") {
    return (
      <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
        <path d="M4 13 L9 13 L11 10 M14 8 L19 8 L20 11" fill="none" stroke={ink} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (id === "six seven") {
    return (
      <svg width="24" height="18" viewBox="0 0 24 18" aria-hidden>
        <path d="M5 11 H10 M14 7 H19 M7.5 13.5 V11 M16.5 9.5 V7" fill="none" stroke={ink} strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }
  const mark =
    id === "chirp"
      ? "♪"
      : id === "squee"
        ? "^ ^"
        : id === "flutter"
          ? "~ ~"
          : id === "dance"
            ? "♪ ♪"
            : id === "determined"
              ? "> <"
              : id === "sleepy"
                ? "z z"
                : "?";
  return (
    <span className="hand" style={{ fontSize: 15, color: ink, lineHeight: 1 }}>
      {mark}
    </span>
  );
}

function BirdCustomizer({
  user,
  hat,
  lower,
  emote,
  unlocks,
  customTab,
  onCustomTab,
  onSelectHat,
  onSelectLower,
  onSelectEmote,
}: {
  user: User & { name: string };
  hat: HatId;
  lower: LowerId;
  emote: EmoteId;
  unlocks: Record<UnlockRuleId, boolean>;
  customTab: CustomSubTab;
  onCustomTab: (t: CustomSubTab) => void;
  onSelectHat: (h: HatId) => void;
  onSelectLower: (l: LowerId) => void;
  onSelectEmote: (e: EmoteId) => void;
}) {
  const previewHandle = useRef<BirdHandle | null>(null);
  const [aside, setAside] = useState<{ text: string; key: number } | null>(null);
  const [trialHat, setTrialHat] = useState<HatId | null>(null);
  const [trialLower, setTrialLower] = useState<LowerId | null>(null);
  const [trialNote, setTrialNote] = useState<string | null>(null);
  const trialTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTrial = () => {
    if (trialTimer.current) clearTimeout(trialTimer.current);
    setTrialHat(null);
    setTrialLower(null);
    setTrialNote(null);
  };

  const startTrialNote = (unlockText: string) => {
    if (trialTimer.current) clearTimeout(trialTimer.current);
    setTrialNote(`try-on: ${unlockText} to keep`);
    trialTimer.current = setTimeout(() => {
      setTrialHat(null);
      setTrialLower(null);
      setTrialNote(null);
    }, 3600);
  };

  const triggerEmote = (em: EmoteId) => {
    previewHandle.current?.playEmote(em);
    if (em !== "chirp") {
      const meta = EMOTE_OPTIONS.find((e) => e.id === em);
      if (meta) {
        const key = Date.now() + Math.random();
        setAside({ text: meta.aside, key });
        setTimeout(() => setAside((cur) => (cur?.key === key ? null : cur)), em === "sleepy" ? 2400 : 1800);
      }
    }
  };

  return (
    <section>
      <h2 className="hand st-pane-heading">your bird</h2>

      <div className="st-preview-stage">
        <span className="hand st-preview-hint" aria-hidden>
          tap to pat
        </span>
        <SkyBranch seedKey="stats:preview" className="st-preview-branch">
          {(seat) => (
            <div className="st-preview-bird" style={seat(0.5)}>
              <Bird
                id={user.uid}
                name={user.name}
                color={user.color}
                hat={trialHat ?? hat}
                lower={trialLower ?? lower}
                emote={emote}
                aside={aside}
                onPat={() => triggerEmote(emote)}
                onHandle={(h) => {
                  previewHandle.current = h;
                }}
              />
            </div>
          )}
        </SkyBranch>
      </div>

      {trialNote && (
        <p className="hand st-trial-note" aria-live="polite">
          {trialNote}
        </p>
      )}

      <div className="st-custom-subtabs" role="tablist" aria-label="Customize your bird">
        {(["emotes", "hat", "lower"] as const).map((t) => {
          const on = customTab === t;
          return (
            <button key={t} type="button" role="tab" aria-selected={on} className={`st-pill-sm hand ${on ? "is-on" : ""}`} onClick={() => onCustomTab(t)}>
              <Wobble seedKey={`cust:${t}`} fill={on ? "var(--ink)" : "none"} stroke={on ? "var(--ink)" : "var(--ink-soft)"} strokeWidth={1.4} estWidth={72} />
              <span className="st-pill-label">{t}</span>
            </button>
          );
        })}
      </div>

      <div className="st-custom-grid">
        {customTab === "hat" &&
          HAT_OPTIONS.map((item) => {
            const locked = !!item.rule && !unlocks[item.rule];
            const selected = !locked && hat === item.id;
            const trying = locked && trialHat === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-disabled={locked || undefined}
                className={`st-custom-tile ${selected ? "is-on" : ""} ${locked ? "is-locked" : ""}`}
                onClick={() => {
                  if (locked) {
                    setTrialHat(item.id);
                    setTrialLower(null);
                    startTrialNote(item.unlockText ?? "");
                    triggerEmote("chirp");
                  } else {
                    clearTrial();
                    onSelectHat(item.id);
                    triggerEmote("chirp");
                  }
                }}
              >
                <Wobble
                  seedKey={`tile:hat:${item.id}`}
                  fill={selected ? "var(--ink)" : trying ? "rgba(183, 194, 214, 0.28)" : "none"}
                  stroke={selected ? "var(--ink)" : "var(--ink-soft)"}
                  strokeWidth={locked ? 1.3 : 1.4}
                  dashed={locked ? [4, 3.5] : undefined}
                  radius={16}
                  estWidth={92}
                />
                <span className="st-tile-doodle">
                  <TileSwatch category="hat" id={item.id} selected={selected} />
                </span>
                <span className="hand st-tile-label">{item.label}</span>
                {locked && item.unlockText && <span className="st-tile-sub">{item.unlockText}</span>}
              </button>
            );
          })}

        {customTab === "lower" &&
          LOWER_OPTIONS.map((item) => {
            const locked = !!item.rule && !unlocks[item.rule];
            const selected = !locked && lower === item.id;
            const trying = locked && trialLower === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-disabled={locked || undefined}
                className={`st-custom-tile ${selected ? "is-on" : ""} ${locked ? "is-locked" : ""}`}
                onClick={() => {
                  if (locked) {
                    setTrialLower(item.id);
                    setTrialHat(null);
                    startTrialNote(item.unlockText ?? "");
                    triggerEmote("chirp");
                  } else {
                    clearTrial();
                    onSelectLower(item.id);
                    triggerEmote("chirp");
                  }
                }}
              >
                <Wobble
                  seedKey={`tile:lower:${item.id}`}
                  fill={selected ? "var(--ink)" : trying ? "rgba(183, 194, 214, 0.28)" : "none"}
                  stroke={selected ? "var(--ink)" : "var(--ink-soft)"}
                  strokeWidth={locked ? 1.3 : 1.4}
                  dashed={locked ? [4, 3.5] : undefined}
                  radius={16}
                  estWidth={92}
                />
                <span className="st-tile-doodle">
                  <TileSwatch category="lower" id={item.id} selected={selected} />
                </span>
                <span className="hand st-tile-label">{item.label}</span>
                {locked && item.unlockText && <span className="st-tile-sub">{item.unlockText}</span>}
              </button>
            );
          })}

        {customTab === "emotes" &&
          EMOTE_OPTIONS.map((item) => {
            const locked = !!item.rule && !unlocks[item.rule];
            const selected = !locked && emote === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-disabled={locked || undefined}
                className={`st-custom-tile ${selected ? "is-on" : ""} ${locked ? "is-locked" : ""}`}
                onClick={() => {
                  if (locked) {
                    setTrialHat(null);
                    setTrialLower(null);
                    startTrialNote(item.unlockText ?? "");
                    triggerEmote(item.id);
                  } else {
                    clearTrial();
                    onSelectEmote(item.id);
                    triggerEmote(item.id);
                  }
                }}
              >
                <Wobble
                  seedKey={`tile:emote:${item.id}`}
                  fill={selected ? "var(--ink)" : "none"}
                  stroke={selected ? "var(--ink)" : "var(--ink-soft)"}
                  strokeWidth={locked ? 1.3 : 1.4}
                  dashed={locked ? [4, 3.5] : undefined}
                  radius={16}
                  estWidth={92}
                />
                <span className="st-tile-doodle">
                  <TileSwatch category="emotes" id={item.id} selected={selected} />
                </span>
                <span className="hand st-tile-label">{item.label}</span>
                {locked && item.unlockText && <span className="st-tile-sub">{item.unlockText}</span>}
              </button>
            );
          })}
      </div>
    </section>
  );
}

function WeeklyPoints({
  me,
  user,
  allSpaces,
  sessions,
  totalsBySpace,
  presenceOf,
  people,
  now,
  scope,
  onScope,
}: {
  me: string;
  user: User & { name: string };
  allSpaces: ReturnType<typeof useAllSpaces>;
  sessions: ReturnType<typeof useSessions>;
  totalsBySpace: ReturnType<typeof useTotalsMap>;
  presenceOf: ReturnType<typeof usePresenceOf>;
  people: ReturnType<typeof usePeople>;
  now: number;
  scope: PointsScope;
  onScope: (s: PointsScope) => void;
}) {
  const ws = weekStart(new Date(now));

  // Weekly ms per uid across all branches
  const everyoneRows = useMemo(() => {
    const uids = new Set<string>([me]);
    const mainCourse = new Map<string, { course: string; ms: number }>();
    const byUid = new Map<string, number>();

    for (const sp of allSpaces) {
      for (const uid of sp.members) uids.add(uid);
    }

    for (const s of sessions) {
      if (s.end < ws) continue;
      const dur = Math.max(0, s.end - Math.max(s.start, ws));
      byUid.set(s.uid, (byUid.get(s.uid) ?? 0) + dur);
    }

    for (const sp of allSpaces) {
      for (const uid of sp.members) {
        const p = presenceOf[sp.id]?.[uid];
        if (p && isSitting(p, now)) {
          const live = Math.max(0, now - Math.max(p.since, ws));
          byUid.set(uid, (byUid.get(uid) ?? 0) + live);
        }
        // Fallback if user has branch totals but no session timestamps this week
        const tot = totalsBySpace[sp.id]?.[uid] ?? 0;
        if (!byUid.has(uid) && tot > 0 && sp.createdAt >= ws) {
          byUid.set(uid, tot);
        }
        const spTot = totalsBySpace[sp.id]?.[uid] ?? 0;
        const prev = mainCourse.get(uid);
        if (!prev || spTot > prev.ms) mainCourse.set(uid, { course: sp.course, ms: spTot });
      }
    }

    return [...uids]
      .map((uid) => {
        const u = uid === me ? user : people[uid];
        const asleep = allSpaces.some((sp) => {
          const p = presenceOf[sp.id]?.[uid];
          return p && isSitting(p, now) && p.asleep;
        });
        const ms = byUid.get(uid) ?? 0;
        const pts = Math.floor(ms / 60_000);
        return {
          uid,
          name: uid === me ? "you" : (u?.name ?? "someone"),
          color: u?.color,
          hat: u?.hat,
          lower: u?.lower,
          asleep,
          course: uid === me ? "" : (mainCourse.get(uid)?.course ?? ""),
          pts,
        };
      })
      .sort((a, b) => b.pts - a.pts || (a.uid === me ? -1 : b.uid === me ? 1 : 0));
  }, [allSpaces, me, now, people, presenceOf, sessions, totalsBySpace, user, ws]);

  // Per-branch breakdown for `My branches`
  const branchRows = useMemo(() => {
    return allSpaces
      .map((sp) => {
        let ms = 0;
        for (const s of sessions) {
          if (s.spaceId === sp.id && s.uid === me && s.end >= ws) {
            ms += Math.max(0, s.end - Math.max(s.start, ws));
          }
        }
        const p = presenceOf[sp.id]?.[me];
        if (p && isSitting(p, now)) {
          ms += Math.max(0, now - Math.max(p.since, ws));
        }
        if (ms === 0 && sp.createdAt >= ws) {
          ms = totalsBySpace[sp.id]?.[me] ?? 0;
        }
        return {
          id: sp.id,
          title: spaceTitle(sp),
          min: Math.round(ms / 60_000),
        };
      })
      .sort((a, b) => b.min - a.min);
  }, [allSpaces, me, now, presenceOf, sessions, totalsBySpace, ws]);

  const myIndex = everyoneRows.findIndex((r) => r.uid === me);
  const above = myIndex > 0 ? everyoneRows[myIndex - 1] : null;
  const gapPts = above ? Math.max(1, above.pts - everyoneRows[myIndex].pts) : 0;

  return (
    <section className="points">
      <div className="points-head">
        <h2 className="hand sec-title">points this week</h2>
        <div className="points-scope" role="radiogroup" aria-label="Points scope">
          {(
            [
              { id: "branches", label: "My branches", w: 112 },
              { id: "everyone", label: "Everyone", w: 96 },
            ] as const
          ).map((t) => {
            const on = scope === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="radio"
                aria-checked={on}
                className={`chip chip-sm ${on ? "is-on" : ""}`}
                onClick={() => onScope(t.id)}
              >
                <Wobble
                  seedKey={`st-pts:${t.id}`}
                  fill={on ? "var(--ink)" : "#fff"}
                  stroke="var(--ink)"
                  strokeWidth={1.8}
                  estWidth={t.w}
                />
                <span className="chip-label">{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {scope === "everyone" ? (
        <>
          <ol className="points-rows">
            {everyoneRows.map((r) => (
              <li key={r.uid} className="points-row">
                <span className="mini-bird" aria-hidden>
                  <Bird
                    id={r.uid}
                    name={r.name}
                    color={r.color}
                    hat={r.hat}
                    lower={r.lower}
                    state={r.asleep ? "sleeping" : "awake"}
                  />
                </span>
                <span className="points-who">
                  <span className="points-name">{r.name}</span>
                  {r.course && <span className="points-sub">{r.course}</span>}
                </span>
                <span className="points-n">{r.pts.toLocaleString()}</span>
              </li>
            ))}
          </ol>
          <p className="points-foot hand">
            {everyoneRows.length <= 1
              ? "One point a minute. Bring someone onto a branch to race."
              : above
                ? `${gapPts} more ${gapPts === 1 ? "point" : "points"} to pass ${above.name}. That's ${gapPts} ${gapPts === 1 ? "minute" : "minutes"}.`
                : "Leading your branches this week. One point a minute."}
          </p>
        </>
      ) : (
        <>
          {branchRows.length === 0 ? (
            <p className="points-foot hand">No branches yet. Open a space to start logging time.</p>
          ) : (
            <>
              <ol className="points-rows">
                {branchRows.map((b) => (
                  <li key={b.id} className="points-row">
                    <span className="points-who">
                      <span className="points-name">{b.title}</span>
                    </span>
                    <span className="points-n">{formatDurationMin(b.min)}</span>
                  </li>
                ))}
              </ol>
              <p className="points-foot hand">Your time across branches this week. One point a minute.</p>
            </>
          )}
        </>
      )}
    </section>
  );
}
