"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { AuthError, type User } from "@/lib/auth/types";
import type { BirdHandle } from "@/lib/bird3d/stage";
import { BRANCH_H, BRANCH_VB_W, branchGeometry } from "@/lib/branch";
import { TAIL_COLORS } from "@/lib/colors";
import { rng } from "@/lib/random";
import { useSeed } from "@/lib/seed";
import { Bird } from "@/components/Bird";
import { PillButton } from "@/components/PillButton";
import { TextField } from "@/components/TextField";
import { Wobble } from "@/components/Wobble";

const isReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function GeneralOnboarding({ user }: { user: User }) {
  const auth = useAuth();
  const router = useRouter();

  const [name, setName] = useState(() => user.name ?? "");
  const [nameError, setNameError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const tailSeed = useSeed(`tail:${user.uid}`);
  const [color, setColor] = useState<string>(() => {
    if (user.color) return user.color;
    const idx = Math.floor(rng(tailSeed).next() * TAIL_COLORS.length);
    return TAIL_COLORS[idx]?.hex ?? TAIL_COLORS[0].hex;
  });

  useEffect(() => {
    import("@/lib/bird3d/stage");
  }, []);

  const seedB1 = useSeed("onb:branch:1");
  const geoB1 = useMemo(() => branchGeometry(seedB1), [seedB1]);

  const skyRef = useRef<HTMLDivElement>(null);
  const seatRef = useRef<HTMLDivElement>(null);
  const birdWrapRef = useRef<HTMLDivElement>(null);
  const birdHandle = useRef<BirdHandle | null>(null);
  const [birdReady, setBirdReady] = useState(false);
  const [birdShown, setBirdShown] = useState(false);
  const [birdPos, setBirdPos] = useState<{ x: number; y: number } | null>(null);
  const didEnter = useRef(false);

  const onBirdHandle = useCallback((h: BirdHandle | null) => {
    birdHandle.current = h;
    if (h) setBirdReady(true);
  }, []);

  const measureAnchor = useCallback((): { x: number; y: number } | null => {
    const sky = skyRef.current;
    const anchor = seatRef.current;
    if (!sky || !anchor) return null;
    const sr = sky.getBoundingClientRect();
    const ar = anchor.getBoundingClientRect();
    return { x: ar.left - sr.left, y: ar.bottom - sr.top };
  }, []);

  useLayoutEffect(() => {
    let raf = 0;
    const sync = () => {
      const pt = measureAnchor();
      if (pt) setBirdPos(pt);
    };
    const syncAfterLayout = () => {
      sync();
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(sync);
    };
    sync();
    const ro = new ResizeObserver(syncAfterLayout);
    if (skyRef.current) ro.observe(skyRef.current);
    if (seatRef.current?.parentElement) ro.observe(seatRef.current.parentElement);
    window.addEventListener("resize", syncAfterLayout);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      window.removeEventListener("resize", syncAfterLayout);
    };
  }, [measureAnchor]);

  const [gaveUpWebgl, setGaveUpWebgl] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGaveUpWebgl(true), 2200);
    return () => clearTimeout(t);
  }, []);

  // Fly in from above onto geo.topAt(0.5), spring squash, hold briefly, snap head toward viewer & blink
  useEffect(() => {
    if (didEnter.current) return;
    if (!birdReady && !gaveUpWebgl) return;
    const pt = measureAnchor();
    const wrap = birdWrapRef.current;
    if (!pt || !wrap) return;

    didEnter.current = true;
    setBirdPos(pt);
    setBirdShown(true);

    if (isReducedMotion() || !birdReady) {
      birdHandle.current?.look("viewer", { blink: true });
      return;
    }

    const startDy = -Math.max(260, window.innerHeight * 0.52);
    const frames: Keyframe[] = [];
    const N = 24;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      // Smooth cubic ease-out drop with gentle deceleration into the branch.
      const ease = 1 - Math.pow(1 - t, 2.7);
      const y = startDy * (1 - ease);
      const rot = -4 * (1 - t) + 2.2 * Math.sin(Math.PI * t) * (1 - t);
      frames.push({
        transform: `translate3d(0px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(2)}deg)`,
        offset: t,
      });
    }

    let anim: Animation | null = null;
    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    // Wait one rAF so React commits `.is-shown` and WebGL flushes frame 0 before starting WAAPI.
    const startRaf = requestAnimationFrame(() => {
      birdHandle.current?.flap(0.88);
      anim = wrap.animate(frames, { duration: 780, easing: "linear", fill: "backwards" });
      anim.onfinish = () => {
        birdHandle.current?.touchdown();
        holdTimer = setTimeout(() => {
          birdHandle.current?.look("viewer", { blink: true });
        }, 460);
      };
    });
    return () => {
      cancelAnimationFrame(startRaf);
      anim?.cancel();
      if (holdTimer) clearTimeout(holdTimer);
    };
  }, [birdReady, gaveUpWebgl, measureAnchor]);

  const fallbackName = () => {
    const trimmed = name.trim();
    if (trimmed) return trimmed;
    if (user.name?.trim()) return user.name.trim();
    const localPart = user.email.split("@")[0]?.replace(/[^a-zA-Z0-9 _-]/g, " ").trim();
    return (localPart || "percher").slice(0, 24);
  };

  const handleSkip = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!user.name || !user.color) {
        await auth.saveProfile({ name: fallbackName(), color });
      }
      await auth.updatePrefs({ onboardingCompleted: true });
      router.replace("/study");
    } catch (err) {
      if (err instanceof AuthError && err.code === "offline") {
        setNameError("You're offline. Check your connection and try again?");
      }
      setBusy(false);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const trimmed = name.trim();
    if (!trimmed) return setNameError("Your friends need something to call you.");
    setBusy(true);
    try {
      await auth.saveProfile({ name: trimmed, color });
      await auth.updatePrefs({ onboardingCompleted: true });
      router.replace("/study");
    } catch (err) {
      const code = err instanceof AuthError ? err.code : null;
      setNameError(code === "offline" ? "You're offline. Check your connection and try again?" : "Something went sideways. Try again?");
      setBusy(false);
    }
  };

  const seatStyle: React.CSSProperties = {
    position: "absolute",
    left: "50%",
    bottom: `${BRANCH_H - geoB1.topAt(0.5) - 1.5}px`,
  };

  return (
    <main className="onb4-viewport">
      <button type="button" className="onb4-skip" onClick={handleSkip} disabled={busy}>
        skip
      </button>

      <div ref={skyRef} className="onb4-sky">
        <section className="onb4-band">
          <div className="onb4-col onb4-top-copy">
            <h1 className="hand onb4-h1">everyone on perch is a bird</h1>
            <p className="onb4-subline">Here&apos;s yours.</p>
            <p className="onb4-body">It sits down whenever you study, so your friends can see you&apos;re here.</p>
          </div>

          <div className="onb4-branch-wrap">
            <div className="sky-branch onb4-branch" style={{ height: BRANCH_H }}>
              <svg className="branch-svg" viewBox={`0 0 ${BRANCH_VB_W} ${BRANCH_H}`} preserveAspectRatio="none" height={BRANCH_H} aria-hidden>
                <path d={geoB1.bark} fill="var(--bark)" />
                <path d={geoB1.snow} fill="var(--snow)" />
              </svg>
              <div className="perchers">
                <div ref={seatRef} className="onb4-anchor" style={seatStyle} />
                <span className="hand onb4-pat-hint" aria-hidden>
                  tap to pat
                </span>
              </div>
            </div>
          </div>

          <form className="onb4-col onb4-form-1" onSubmit={submit} noValidate>
            <label htmlFor="onb4-name" className="hand onb4-label">
              what do your friends call you?
            </label>
            <TextField
              id="onb4-name"
              seedKey="onb4:field:name"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setNameError(null);
              }}
              placeholder="Your name"
              maxLength={24}
              aria-describedby="onb4-name-hint"
              aria-invalid={!!nameError}
              autoComplete="given-name"
              autoCapitalize="words"
              enterKeyHint="go"
            />
            <p id="onb4-name-hint" className={`onb-hint is-error ${nameError ? "" : "is-empty"}`} aria-live="polite">
              {nameError ?? ""}
            </p>
            <p id="onb4-tail-label" className="hand onb4-label onb4-tail-label">
              tail colour
            </p>
            <div className="swatches onb4-swatches" role="radiogroup" aria-labelledby="onb4-tail-label">
              {TAIL_COLORS.map((c) => (
                <label key={c.hex} className="swatch">
                  <input
                    type="radio"
                    name="tail"
                    value={c.hex}
                    checked={color === c.hex}
                    onChange={() => setColor(c.hex)}
                    className="sr-only"
                  />
                  {color === c.hex && (
                    <span className="swatch-ring">
                      <Wobble seedKey={`onb4:swatch-ring:${c.name}`} fill="#fff" stroke="var(--ink)" strokeWidth={2.5} estWidth={60} />
                    </span>
                  )}
                  <Wobble seedKey={`onb4:swatch:${c.name}`} fill={c.hex} estWidth={48} />
                  <span className="sr-only">{c.name}</span>
                </label>
              ))}
            </div>
            <PillButton seedKey="onb4:keep-going" estWidth={420} size="lg" className="onb4-cta" disabled={busy}>
              keep going
            </PillButton>
          </form>
        </section>

        {birdPos && (
          <div
            ref={birdWrapRef}
            className={`onb4-bird-anchor ${birdShown ? "is-shown" : ""}`}
            style={{ left: `${birdPos.x}px`, top: `${birdPos.y}px` }}
          >
            <div className="onb4-bird-box">
              <Bird
                id={user.uid}
                name={name.trim() || user.name || "your bird"}
                color={color}
                onPat={() => birdHandle.current?.pat(0, 0, true)}
                onHandle={onBirdHandle}
              />
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
