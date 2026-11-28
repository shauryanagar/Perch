"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import type { EmoteId, HatId, LowerId } from "@/lib/bird3d/params";
import { useAllSpaces, useNow, usePresenceOf, useSessions, useSpaces, useTotalsMap } from "@/lib/store/spaces";
import { DEFAULT_DAILY_GOAL, useStudyStats, type UnlockBeat } from "@/lib/store/stats";
import { Bird } from "./Bird";
import { PillButton } from "./PillButton";
import { SkyBranch } from "./SkyBranch";
import { Wobble } from "./Wobble";
import { Confetti } from "./space/Confetti";

/**
 * Watches unlock milestones across live and historical data and presents
 * a single calm Perch celebration card + brief confetti burst when new
 * emotes, hats, or lowers are earned.
 */
export function UnlockWatcher() {
  const { user } = useAuth();
  const me = hasProfile(user) ? user.uid : undefined;
  const activeSpaces = useSpaces(me);
  const allSpaces = useAllSpaces(me);
  const activeIds = useMemo(() => activeSpaces.map((s) => s.id), [activeSpaces]);
  const allIds = useMemo(() => allSpaces.map((s) => s.id), [allSpaces]);
  const sessions = useSessions(allIds);
  const presenceOf = usePresenceOf(activeIds);
  const totalsBySpace = useTotalsMap(allIds);
  const now = useNow(30_000);
  const dailyGoal = user?.dailyGoalMinutes ?? DEFAULT_DAILY_GOAL;

  const stats = useStudyStats(me, allSpaces, sessions, totalsBySpace, presenceOf, now, dailyGoal);

  if (!hasProfile(user) || !stats.unseenBeats.length) return null;

  return (
    <UnlockPopup
      user={user}
      beats={stats.unseenBeats}
      onClose={() => stats.markUnlocksSeen(stats.unseenBeats.map((b) => b.id))}
    />
  );
}

function UnlockPopup({
  user,
  beats,
  onClose,
}: {
  user: { uid: string; name: string; color: string; hat?: HatId; lower?: LowerId; emote?: EmoteId };
  beats: UnlockBeat[];
  onClose: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [emoteTrigger, setEmoteTrigger] = useState<{ emote: EmoteId; key: number } | null>(null);

  // Pick the flashiest newly unlocked gear/emote to showcase on the bird.
  const showcaseBeat = [...beats].reverse().find((b) => b.emote) ?? beats[beats.length - 1];
  const showHat = [...beats].reverse().find((b) => b.hat)?.hat ?? user.hat ?? "none";
  const showLower = [...beats].reverse().find((b) => b.lower)?.lower ?? user.lower ?? "none";
  const showEmote: EmoteId = showcaseBeat?.emote ?? user.emote ?? "squee";
  const beatKey = beats.map((b) => b.id).join(",");

  useEffect(() => {
    const t = setTimeout(() => {
      setEmoteTrigger({ emote: showEmote, key: performance.now() });
    }, 260);
    return () => clearTimeout(t);
  }, [beatKey, showEmote]);

  const onStats = pathname === "/stats";
  const isRetro = beats.length > 1;

  return (
    <>
      <div className="unlock-scrim" role="dialog" aria-modal="true" aria-label="New bird unlock">
        <div className="unlock-card">
          <Wobble
            seedKey={`unlock-card:${beatKey}`}
            fill="var(--paper)"
            stroke="var(--ink)"
            strokeWidth={2}
            roughness={1.6}
            radius={26}
            estWidth={380}
          />
          <div className="unlock-card-in">
            <div className="unlock-stage">
              <Wobble
                seedKey={`unlock-stage:${beatKey}`}
                stroke="var(--ink-soft)"
                strokeWidth={1.3}
                roughness={1.3}
                radius={18}
                tilt={0}
                estWidth={330}
              />
              <SkyBranch seedKey="unlock:branch" className="unlock-branch">
                {(seat) => (
                  <div className="unlock-bird" style={seat(0.5)}>
                    <Bird
                      id={user.uid}
                      name={user.name}
                      color={user.color}
                      hat={showHat}
                      lower={showLower}
                      emote={showEmote}
                      remoteEmote={emoteTrigger}
                    />
                  </div>
                )}
              </SkyBranch>
            </div>

            <p className="hand unlock-eyebrow">{isRetro ? "from your branches so far" : "unlocked"}</p>

            {beats.length === 1 ? (
              <>
                <h2 className="unlock-title">{beats[0].title}</h2>
                <p className="unlock-reason">{beats[0].reason}.</p>
              </>
            ) : (
              <>
                <h2 className="unlock-title">{beats.length} new bird unlocks</h2>
                <ul className="unlock-list">
                  {beats.map((b) => (
                    <li key={b.id}>
                      <strong>{b.title}</strong>, {b.reason.toLowerCase()}
                    </li>
                  ))}
                </ul>
              </>
            )}

            <div className="unlock-actions">
              <PillButton
                seedKey="unlock:cta"
                estWidth={180}
                onClick={() => {
                  onClose();
                  if (!onStats) router.push("/stats");
                }}
              >
                {onStats ? "Nice" : "Try it on"}
              </PillButton>
              {!onStats && (
                <button type="button" className="unlock-later hand" onClick={onClose}>
                  later
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
      <Confetti seedKey={`unlock:${beatKey}`} />
    </>
  );
}
