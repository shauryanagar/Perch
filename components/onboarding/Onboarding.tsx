"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { AuthError, hasCompletedOnboarding, hasProfile } from "@/lib/auth/types";
import { TAIL_COLORS } from "@/lib/colors";
import { dotsAlong, flightEase, flightPath, flightTimeAt, type Pt } from "@/lib/flight";
import type { BirdHandle } from "@/lib/bird3d/stage";
import { birdParams } from "@/lib/bird3d/params";
import { useSeed } from "@/lib/seed";
import { Bird } from "@/components/Bird";
import { Card } from "@/components/Card";
import { PillButton } from "@/components/PillButton";
import { SkyBranch } from "@/components/SkyBranch";
import { TextField } from "@/components/TextField";
import { Wobble } from "@/components/Wobble";
import { GeneralOnboarding } from "./GeneralOnboarding";

/**
 * Sign in / sign up, the bird landing, and naming it: one scene on one branch.
 *
 * Visitors arriving via a friend link or QR code (?next=/s/... or ?next=/space/...)
 * take the fast branch-join path directly to their friend's branch.
 * General users who sign up directly enter the 4-beat onboarding flow.
 */

type Step = "email" | "password" | "create" | "intro" | "name" | "beats";

const FLIGHT_MS = 1500;
const TRAIL_MS = 450; // the dotted path draws in first, then the bird follows it
const FLIGHT_DELAY = 300;

/** Where your bird sits: centred over the form (phone/tablet), or left of the card (desktop). */
const SEAT_NARROW = 0.47;
const SEAT_WIDE = 0.27;

/** Loose on purpose: the real check is whether Firebase will take it. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Perch started at Waterloo. Anyone's welcome; geese get a nod. */
const isGoose = (email: string) => /@(?:[a-z0-9-]+\.)*uwaterloo\.ca$/.test(email);

const finePointer = () => typeof window !== "undefined" && window.matchMedia("(pointer: fine)").matches;
const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function Onboarding() {
  const auth = useAuth();
  const router = useRouter();
  // Came from a friend's link or QR code? Go back there once you're set up. Only same-site paths.
  const nextParam = useSearchParams().get("next");
  const isInviteFlow = !!(nextParam && nextParam.startsWith("/") && !nextParam.startsWith("//"));
  const next = isInviteFlow ? nextParam! : "/study";

  // Where to start depends on the saved session, so wait for it.
  const [step, setStep] = useState<Step | null>(null);
  useEffect(() => {
    if (!auth.ready || step) return;
    if (isInviteFlow) {
      if (hasProfile(auth.user)) router.replace(next);
      else setStep(auth.user ? "intro" : "email");
      return;
    }
    if (hasCompletedOnboarding(auth.user)) router.replace(next);
    else setStep(auth.user ? "beats" : "email");
  }, [auth.ready, auth.user, step, router, next, isInviteFlow]);

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(() => TAIL_COLORS[Math.floor(Math.random() * TAIL_COLORS.length)].hex);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(0);

  useEffect(() => {
    if (resetCooldown <= 0) return;
    const t = setTimeout(() => setResetCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => clearTimeout(t);
  }, [resetCooldown]);

  const go = (s: Step) => {
    setError(null);
    setNote(null);
    setResetSent(false);
    setResetCooldown(0);
    setStep(s);
  };

  // ── email ──
  const onEmailChange = (v: string) => {
    setEmail(v.trim().toLowerCase());
    setError(null);
  };

  const submitEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email) return setError("Your email, so you can find your way back.");
    if (!EMAIL.test(email)) return setError("That doesn't look like an email.");
    setBusy(true);
    try {
      go((await auth.exists(email)) ? "password" : "create");
    } finally {
      setBusy(false);
    }
  };

  const submitGoogle = async () => {
    setError(null);
    setBusy(true);
    try {
      const u = await auth.signInWithGoogle();
      if (isInviteFlow) {
        if (hasProfile(u)) router.replace(next);
        else go("intro");
      } else {
        if (hasCompletedOnboarding(u)) router.replace(next);
        else go("beats");
      }
    } catch (err) {
      const code = err instanceof AuthError ? err.code : null;
      if (code === "popup-closed") return;
      setError(
        code === "popup-blocked"
          ? "Your browser blocked the pop-up. Allow pop-ups and try again?"
          : code === "google-disabled"
            ? "Google sign-in isn't enabled in Firebase yet."
            : code === "unauthorized-domain"
              ? "This domain isn't authorized for Google sign-in."
              : code === "different-credential"
                ? "You've been here before with a password. Enter your email above."
                : "Something went sideways. Try again?",
      );
    } finally {
      setBusy(false);
    }
  };

  // ── password / create ──
  const submitPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password) return setError(step === "create" ? "Pick something, at least 8 characters." : "That's empty.");
    setBusy(true);
    try {
      const u = step === "create" ? await auth.signUp(email, password) : await auth.signIn(email, password);
      setPassword("");
      if (isInviteFlow) {
        if (hasProfile(u)) router.replace(next);
        else go("intro");
      } else {
        if (hasCompletedOnboarding(u)) router.replace(next);
        else go("beats");
      }
    } catch (err) {
      const code = err instanceof AuthError ? err.code : null;
      // The "been here before?" marker can be missing (an address the database can't key). Firebase knows better.
      if (code === "email-taken") {
        setStep("password");
        return setError("You've been here before. Your password?");
      }
      setError(
        code === "wrong-password"
          ? "That's not it. Try again?"
          : code === "weak-password"
            ? "At least 8 characters, please."
            : "Something went sideways. Try again?",
      );
    } finally {
      setBusy(false);
    }
  };

  const back = () => {
    setPassword("");
    go("email");
  };

  const requestReset = async () => {
    if (busy || resetSending || resetCooldown > 0) return;
    setError(null);
    setNote(null);
    setResetSending(true);
    try {
      await auth.sendPasswordReset(email);
      setResetSent(true);
      setResetCooldown(60);
      setNote(`Sent a reset link to ${email}. Check spam if it takes a minute.`);
    } catch (err) {
      const code = err instanceof AuthError ? err.code : null;
      setNote(
        code === "no-account"
          ? "No account with that email. Go back to make one?"
          : code === "invalid-email"
            ? "That doesn't look like an email."
            : code === "too-many-requests"
              ? "Too many tries. Give it a minute before asking again."
              : "Couldn't send the link right now. Try again?",
      );
    } finally {
      setResetSending(false);
    }
  };

  // ── name ──
  const submitName = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = name.trim();
    if (!n) return setError("Your friends need something to call you.");
    setBusy(true);
    try {
      await auth.saveProfile({ name: n, color });
      await auth.updatePrefs({ onboardingCompleted: true }).catch(() => {});
      bird.current?.pat(0, 4);
      router.replace(next);
    } catch {
      setError("Something went sideways. Try again?");
      setBusy(false);
    }
  };

  // ── focus follows the step (only with a mouse: on phones it'd throw up the keyboard over the bird) ──
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = step === "email" ? emailRef : step === "password" || step === "create" ? passwordRef : step === "name" ? nameRef : null;
    if (!el) return;
    // Password is the exception: you just pressed Enter, so the keyboard is already up.
    if (!finePointer() && step !== "password" && step !== "create") return;
    const t = setTimeout(() => el.current?.focus({ preventScroll: true }), 200);
    return () => clearTimeout(t);
  }, [step]);

  // Load three.js while they type their password, so the bird is ready to fly.
  useEffect(() => {
    if (step === "password" || step === "create") import("@/lib/bird3d/stage");
  }, [step]);

  // ── the landing ──
  const mainRef = useRef<HTMLElement>(null);
  const seatRef = useRef<HTMLDivElement>(null);
  const flyerRef = useRef<HTMLDivElement>(null);
  const bird = useRef<BirdHandle | null>(null);
  const [birdReady, setBirdReady] = useState(false);
  const [flying, setFlying] = useState(false);
  const [landed, setLanded] = useState(false);
  const [trail, setTrail] = useState<{ x: number; y: number; inAt: number; outAt: number }[]>([]);
  const [trailBox, setTrailBox] = useState({ w: 0, h: 0 });

  // Each bird faces its own way (seeded). It should fly in head-first, so it
  // comes from whichever side it's facing. Same seed as <Bird> uses.
  const birdId = auth.user?.uid ?? "you";
  const birdSeed = useSeed(`bird:${birdId}`);
  const facingRight = useMemo(() => birdParams(birdSeed).yaw > 0, [birdSeed]);

  const onBirdHandle = useCallback((h: BirdHandle | null) => {
    bird.current = h;
    if (h) setBirdReady(true);
  }, []);

  // If WebGL is slow to wake up (or missing), don't hold the intro hostage.
  const [gaveUp, setGaveUp] = useState(false);
  useEffect(() => {
    if (step !== "intro") return;
    const t = setTimeout(() => setGaveUp(true), 2500);
    return () => clearTimeout(t);
  }, [step]);

  useEffect(() => {
    if (step !== "intro" || landed || flying) return;
    if (reducedMotion()) {
      setFlying(true);
      setLanded(true);
      return;
    }
    if (!birdReady) {
      if (gaveUp) setLanded(true);
      return;
    }

    const main = mainRef.current;
    const seat = seatRef.current;
    const flyer = flyerRef.current;
    if (!main || !seat || !flyer) return;

    window.scrollTo({ top: 0 });
    const m = main.getBoundingClientRect();
    const s = seat.getBoundingClientRect();
    const u = flyer.offsetHeight / 1.9; // one bird-body width, from the box size
    const end: Pt = { x: s.left - m.left, y: s.bottom - m.top };
    const offX = u * 1.4; // fully off-screen: the box is 2.7u wide, centred on the feet
    const start: Pt = {
      x: facingRight ? -offX : m.width + offX,
      y: Math.max(u * 1.4, end.y - window.innerHeight * 0.55),
    };
    const path = flightPath(start, end);

    const dots = dotsAlong(path, 13, 0.04).filter((d) => d.x > -10 && d.x < m.width + 10);
    setTrailBox({ w: m.width, h: m.height });
    setTrail(
      dots.map((d, i) => ({
        x: d.x,
        y: d.y,
        // Draw in from the far end toward the branch, then vanish as the bird passes.
        inAt: (i / Math.max(1, dots.length)) * TRAIL_MS,
        outAt: FLIGHT_DELAY + flightTimeAt(d.t) * FLIGHT_MS,
      })),
    );

    const N = 48;
    const frames: Keyframe[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const p = path(flightEase(t));
      // Leans into the glide, levels off to land.
      const lean = (facingRight ? 9 : -9) * Math.sin(Math.PI * Math.min(1, t * 1.15));
      frames.push({
        transform: `translate3d(${(p.x - end.x).toFixed(1)}px, ${(p.y - end.y).toFixed(1)}px, 0) rotate(${lean.toFixed(2)}deg)`,
        offset: t,
      });
    }
    setFlying(true);

    let anim: Animation | null = null;
    let takeoffTimer: ReturnType<typeof setTimeout> | null = null;
    let landedTimer: ReturnType<typeof setTimeout> | null = null;
    const flightS = FLIGHT_MS / 1000;
    // Wait one rAF so React commits the trail SVG and `.is-shown` before WAAPI frame 0 starts.
    const startRaf = requestAnimationFrame(() => {
      anim = flyer.animate(frames, { duration: FLIGHT_MS, delay: FLIGHT_DELAY, easing: "linear", fill: "backwards" });
      anim.ready.then(() => {
        takeoffTimer = setTimeout(() => bird.current?.flap(flightS + 0.45), FLIGHT_DELAY);
      });
      anim.onfinish = () => {
        bird.current?.land();
        // Let it do its little routine before the card asks for attention.
        landedTimer = setTimeout(() => setLanded(true), 1100);
      };
    });
    return () => {
      cancelAnimationFrame(startRaf);
      if (takeoffTimer) clearTimeout(takeoffTimer);
      if (landedTimer) clearTimeout(landedTimer);
      anim?.cancel();
    };
  }, [step, birdReady, gaveUp, landed, flying, facingRight]);

  useEffect(() => {
    if (!landed || !trail.length) return;
    const t = setTimeout(() => setTrail([]), 600);
    return () => clearTimeout(t);
  }, [landed, trail.length]);

  if (!step) return null;
  if (step === "beats" && auth.user) return <GeneralOnboarding user={auth.user} />;

  const isAuth = step === "email" || step === "password" || step === "create";
  const showBird = step === "intro" || step === "name";
  const tagline = step === "password" ? "oh, it's you again" : step === "create" ? "nice to meet you" : "studying is better together";

  return (
    <main ref={mainRef} className="onb" data-step={step}>
      {/* ── corner: back (password) / small logo (once the big one has gone) ── */}
      <div className="onb-bar">
        {(step === "password" || step === "create") && (
          <button type="button" className="onb-back" onClick={back} aria-label="Back to email">
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden>
              {/* Drawn, not an icon font: a single slightly uneven stroke. */}
              <path d="M15.2 4.6 L8.1 11.8 L15.6 19.3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
        {step === "name" && <span className="hand onb-logo-sm">perch</span>}
      </div>

      {/* ── above the branch ── */}
      <div className="onb-top">
        {/* On the way out, the big logo drifts off to the left as the bird arrives (see .onb-hello in CSS). */}
        <Layer on={isAuth} className="onb-hello">
          <div className="hand onb-logo">perch</div>
          <p className="onb-tag">{tagline}</p>
        </Layer>
        <Layer on={step === "intro"} className="onb-intro">
          <p className="hand onb-everyone">everyone on perch is a bird</p>
        </Layer>
        <Layer on={step === "name"} className="onb-yours">
          <h1 className="hand onb-title">this one&apos;s yours</h1>
          <p className="onb-sub">It sits down when you do.</p>
        </Layer>
      </div>

      {/* ── the forms: a card on the branch (desktop) or below it (tablet, phone) ── */}
      <div className="onb-forms">
        <Layer on={step === "email"}>
          <Card seedKey="email">
            <form onSubmit={submitEmail} noValidate>
              <label htmlFor="email" className="hand onb-label">
                your email
              </label>
              <TextField
                ref={emailRef}
                id="email"
                seedKey="field:email"
                type="email"
                value={email}
                onChange={(e) => onEmailChange(e.target.value)}
                placeholder="you@uwaterloo.ca"
                aria-describedby="email-hint"
                aria-invalid={!!error}
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
              />
              <p id="email-hint" className={`onb-hint ${error ? "is-error" : ""}`} aria-live="polite">
                {error ?? (isGoose(email) ? "Honk!" : "Any email works. Bonus points if it ends in uwaterloo.ca.")}
              </p>
              <PillButton seedKey="enter:email" estWidth={420} size="lg" className="onb-cta" disabled={busy}>
                Enter
              </PillButton>
              <div className="onb-or" aria-hidden>
                <span>or</span>
              </div>
              <PillButton
                type="button"
                seedKey="enter:google"
                tone="outline"
                estWidth={420}
                size="lg"
                className="onb-google"
                disabled={busy}
                onClick={submitGoogle}
              >
                Continue with Google
              </PillButton>
              <p className="onb-foot">(been here before? it asks for your password next)</p>
            </form>
          </Card>
        </Layer>

        <Layer on={step === "password" || step === "create"}>
          <Card seedKey="password">
            <form onSubmit={submitPassword} noValidate>
              <p className="onb-email">{email}</p>
              {/* Lets password managers save the full address with the password. */}
              <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
              <label htmlFor="password" className="hand onb-label">
                {step === "create" ? "pick a password" : "password"}
              </label>
              <TextField
                ref={passwordRef}
                id="password"
                seedKey="field:password"
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError(null);
                }}
                aria-describedby="password-hint"
                aria-invalid={!!error}
                autoComplete={step === "create" ? "new-password" : "current-password"}
                enterKeyHint="go"
              />
              <p id="password-hint" className={`onb-hint ${error ? "is-error" : ""} ${!error && step !== "create" ? "is-empty" : ""}`} aria-live="polite">
                {error ?? (step === "create" ? "At least 8 characters." : "")}
              </p>
              <PillButton seedKey="enter:password" estWidth={420} size="lg" className="onb-cta" disabled={busy}>
                Enter
              </PillButton>
              {step === "password" ? (
                <p className="onb-foot">
                  <button
                    type="button"
                    className="onb-link"
                    disabled={busy || resetSending || resetCooldown > 0}
                    onClick={requestReset}
                  >
                    {resetSending
                      ? "Sending…"
                      : resetCooldown > 0
                        ? `Send it again (${resetCooldown}s)`
                        : resetSent
                          ? "Send it again"
                          : "Forgot it? Email me a link"}
                  </button>
                  {note && (
                    <span className="onb-note" aria-live="polite">
                      {note}
                    </span>
                  )}
                </p>
              ) : (
                <p className="onb-foot">(new here, so this makes your account)</p>
              )}
            </form>
          </Card>
        </Layer>

        <Layer on={step === "intro" && landed}>
          <Card seedKey="here">
            <h2 className="onb-here">Here&apos;s yours.</h2>
            <p className="onb-here-copy">It sits down whenever you study, so your friends can see you&apos;re here.</p>
            <PillButton type="button" seedKey="enter:name-it" estWidth={420} size="lg" className="onb-cta" onClick={() => go("name")}>
              Name it
            </PillButton>
          </Card>
        </Layer>

        <Layer on={step === "name"}>
          <Card seedKey="name">
            <form onSubmit={submitName} noValidate>
              <label htmlFor="name" className="hand onb-label">
                what do your friends call you?
              </label>
              <TextField
                ref={nameRef}
                id="name"
                seedKey="field:name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(null);
                }}
                maxLength={24}
                aria-describedby="name-hint"
                aria-invalid={!!error}
                autoComplete="given-name"
                autoCapitalize="words"
                enterKeyHint="done"
              />
              <p id="name-hint" className={`onb-hint is-error ${error ? "" : "is-empty"}`} aria-live="polite">
                {error ?? ""}
              </p>
              <p id="tail-label" className="hand onb-label">
                tail colour
              </p>
              <div className="swatches" role="radiogroup" aria-labelledby="tail-label">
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
                        <Wobble seedKey={`swatch-ring:${c.name}`} fill="#fff" stroke="var(--ink)" strokeWidth={2.5} estWidth={60} />
                      </span>
                    )}
                    <Wobble seedKey={`swatch:${c.name}`} fill={c.hex} estWidth={48} />
                    <span className="sr-only">{c.name}</span>
                  </label>
                ))}
              </div>
              <PillButton seedKey="enter:thats-me" estWidth={420} size="lg" className="onb-cta" disabled={busy}>
                That&apos;s me
              </PillButton>
              <p className="onb-foot">Friends see this, not your email.</p>
            </form>
          </Card>
        </Layer>
      </div>

      {/* ── the branch, and your bird on it ── */}
      <SkyBranch seedKey="onboarding" className="onb-branch">
        {(seat) =>
          showBird && (
            <div
              ref={seatRef}
              className="onb-seat"
              // Feet on the bark at both seats; CSS picks narrow (centred) or wide (left of the card).
              style={
                {
                  "--seat-n-x": seat(SEAT_NARROW).left,
                  "--seat-n-b": seat(SEAT_NARROW).bottom,
                  "--seat-w-x": seat(SEAT_WIDE).left,
                  "--seat-w-b": seat(SEAT_WIDE).bottom,
                } as React.CSSProperties
              }
            >
              <div ref={flyerRef} className={`onb-flyer ${flying ? "is-shown" : ""}`}>
                <Bird id={birdId} name={name.trim() || "your bird"} color={color} onHandle={onBirdHandle} />
              </div>
            </div>
          )
        }
      </SkyBranch>

      {/* ── below the branch (desktop) ── */}
      <div className="onb-below">
        <Layer on={isAuth}>
          <p className="onb-oss">
            We&apos;re proudly{" "}
            <a href="https://github.com/shauryanagar/Perch" target="_blank" rel="noopener noreferrer">
              open source
            </a>{" "}
            🤗
          </p>
        </Layer>
        <Layer on={step === "name"}>
          <p className="hand onb-caption">
            Your friends see this bird on the branch whenever you&apos;re studying. That&apos;s the whole idea.
          </p>
        </Layer>
      </div>

      {trail.length > 0 && (
        <svg className="onb-trail" width={trailBox.w} height={trailBox.h} aria-hidden>
          {trail.map((d, i) => (
            <circle
              key={i}
              cx={d.x}
              cy={d.y}
              r={2.1}
              style={{ animationDelay: `${d.inAt.toFixed(0)}ms, ${d.outAt.toFixed(0)}ms` }}
            />
          ))}
        </svg>
      )}
    </main>
  );
}

/** Steps cross-fade in the same grid cell, so the cell (and the branch below it) never jumps. */
function Layer({ on, className = "", children }: { on: boolean; className?: string; children: React.ReactNode }) {
  return (
    <div className={`layer ${className}`} data-on={on} inert={!on}>
      {children}
    </div>
  );
}
