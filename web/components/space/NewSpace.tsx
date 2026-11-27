"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { dueChoices, fromIso, isoDay } from "@/lib/dates";
import { createSpace } from "@/lib/store/spaces";
import { BackButton } from "@/components/BackButton";
import { Bird } from "@/components/Bird";
import { Chip } from "@/components/Chip";
import { PillButton } from "@/components/PillButton";
import { SkyBranch } from "@/components/SkyBranch";
import { TextField } from "@/components/TextField";

/** "what's due?" (mockup 3). One space for one deadline. */
export function NewSpace() {
  const { ready, user } = useAuth();
  const router = useRouter();
  const [course, setCourse] = useState("");
  const [task, setTask] = useState("");
  const [due, setDue] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const choices = useMemo(() => dueChoices(), []);

  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);
  if (!ready || !hasProfile(user)) return null;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!course.trim()) return setError("Which course?");
    if (!task.trim()) return setError("And what's due, exactly?");
    if (!due) return setError("When's it due? Even roughly.");
    const s = createSpace({ course, task, due }, user.uid);
    router.replace(`/space/${s.id}/invite?new=1`);
  };

  const pickedLabel = picked
    ? fromIso(picked).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
    : "Pick a day";

  return (
    <main className="flow">
      <BackButton onClick={() => router.push("/study")} label="Back to your spaces" className="flow-back" />
      <form className="flow-col newsp" onSubmit={submit} noValidate>
        <h1 className="hand flow-title">what&apos;s due?</h1>
        <p className="flow-sub">One space for one deadline. Up to six of you.</p>

        <div className="newsp-row">
          <div className="newsp-course">
            <label htmlFor="course" className="hand onb-label">
              course
            </label>
            <TextField
              id="course"
              seedKey="field:course"
              value={course}
              placeholder="MATH 137"
              onChange={(e) => {
                setCourse(e.target.value);
                setError(null);
              }}
              autoCapitalize="characters"
              autoComplete="off"
              maxLength={16}
            />
          </div>
          <div className="newsp-task">
            <label htmlFor="task" className="hand onb-label">
              what is it?
            </label>
            <TextField
              id="task"
              seedKey="field:task"
              value={task}
              placeholder="Assignment 9"
              onChange={(e) => {
                setTask(e.target.value);
                setError(null);
              }}
              autoComplete="off"
              maxLength={32}
            />
          </div>
        </div>

        <p id="due-label" className="hand onb-label newsp-due-label">
          when&apos;s it due?
        </p>
        <div className="newsp-chips" role="radiogroup" aria-labelledby="due-label">
          {choices.map((c) => (
            <Chip
              key={c.iso}
              seedKey={`due:${c.label}`}
              on={due === c.iso && !picked}
              role="radio"
              aria-checked={due === c.iso && !picked}
              onClick={() => {
                setDue(c.iso);
                setPicked(null);
                setError(null);
              }}
            >
              {c.label}
            </Chip>
          ))}
          <span className="newsp-pick">
            <Chip
              seedKey="due:pick"
              on={!!picked}
              role="radio"
              aria-checked={!!picked}
              onClick={() => {
                const el = dateRef.current;
                if (!el) return;
                try {
                  el.showPicker();
                } catch {
                  el.focus();
                  el.click();
                }
              }}
            >
              {pickedLabel}
            </Chip>
            <input
              ref={dateRef}
              type="date"
              className="newsp-date"
              min={isoDay(new Date())}
              aria-label="Pick a due date"
              tabIndex={-1}
              onChange={(e) => {
                if (!e.target.value) return;
                setPicked(e.target.value);
                setDue(e.target.value);
                setError(null);
              }}
            />
          </span>
        </div>

        <p className={`onb-hint is-error ${error ? "" : "is-empty"}`} aria-live="polite">
          {error ?? ""}
        </p>

        <div className="newsp-perch" aria-hidden>
          <SkyBranch seedKey="new-space">
            {(seat) => (
              <div className="newsp-bird" style={seat(0.14)}>
                <Bird id={user.uid} name={user.name} color={user.color} />
              </div>
            )}
          </SkyBranch>
        </div>

        <PillButton seedKey="new:next" estWidth={780} size="lg" className="onb-cta newsp-next">
          Next: bring someone
        </PillButton>
      </form>
    </main>
  );
}
