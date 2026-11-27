"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { dueChoices, fromIso, isoDay } from "@/lib/dates";
import { createSpace, incrementTask, spaceTitle, usePeople, useSpace } from "@/lib/store/spaces";
import { BackButton } from "@/components/BackButton";
import { Bird } from "@/components/Bird";
import { Chip } from "@/components/Chip";
import { PillButton } from "@/components/PillButton";
import { SkyBranch } from "@/components/SkyBranch";
import { TextField } from "@/components/TextField";

/** "what's due?" (mockup 3). One space for one deadline. Also handles spin-offs from a finished branch. */
export function NewSpace() {
  const { ready, user } = useAuth();
  const router = useRouter();
  const params = useSearchParams();
  const fromId = params.get("from") ?? undefined;
  const source = useSpace(fromId);
  const people = usePeople();

  const [course, setCourse] = useState("");
  const [task, setTask] = useState("");
  const [due, setDue] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [invited, setInvited] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const dateRef = useRef<HTMLInputElement>(null);
  const prefilled = useRef<string | null>(null);
  const choices = useMemo(() => dueChoices(), []);

  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);

  useEffect(() => {
    if (!source || !user || prefilled.current === source.id) return;
    prefilled.current = source.id;
    setCourse(source.course);
    setTask(incrementTask(source.task));
    setInvited(source.members.filter((uid) => uid !== user.uid));
  }, [source, user]);

  if (!ready || !hasProfile(user)) return null;

  const others = source ? source.members.filter((uid) => uid !== user.uid) : [];
  const toggleMember = (uid: string) => {
    setInvited((prev) => (prev.includes(uid) ? prev.filter((x) => x !== uid) : [...prev, uid]));
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!course.trim()) return setError("Which course?");
    if (!task.trim()) return setError("And what's due, exactly?");
    if (!due) return setError("When's it due? Even roughly.");
    const s = createSpace(
      {
        course,
        task,
        due,
        members: fromId ? invited : undefined,
        spunFrom: source?.id,
      },
      user.uid,
    );
    router.replace(fromId ? `/space/${s.id}` : `/space/${s.id}/invite?new=1`);
  };

  const pickedLabel = picked
    ? fromIso(picked).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })
    : "Pick a day";

  const previewBirds = [user.uid, ...invited].slice(0, 6);

  return (
    <main className="flow">
      <BackButton
        onClick={() => router.push(fromId ? `/space/${fromId}` : "/study")}
        label={fromId ? "Back to the finished branch" : "Back to your spaces"}
        className="flow-back"
      />
      <form className="flow-col newsp" onSubmit={submit} noValidate>
        <h1 className="hand flow-title">{fromId ? "spin off a branch" : "what's due?"}</h1>
        <p className="flow-sub">
          {source ? `Starting fresh from ${spaceTitle(source)}. Up to six of you.` : "One space for one deadline. Up to six of you."}
        </p>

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
            <Chip seedKey="due:pick" on={!!picked} tabIndex={-1} aria-hidden>
              {pickedLabel}
            </Chip>
            <input
              ref={dateRef}
              type="date"
              className="newsp-date"
              value={picked ?? ""}
              min={isoDay(new Date())}
              aria-label={picked ? `Due date: ${pickedLabel}` : "Pick a day"}
              onClick={(e) => {
                // Direct tap opens native iOS/mobile pickers; desktop non-webkit browsers also benefit from showPicker().
                if (!window.matchMedia("(pointer: coarse)").matches) {
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    /* indicator click already opens it */
                  }
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  try {
                    e.currentTarget.showPicker?.();
                  } catch {
                    e.currentTarget.click();
                  }
                }
              }}
              onChange={(e) => {
                if (!e.target.value) return;
                setPicked(e.target.value);
                setDue(e.target.value);
                setError(null);
              }}
            />
          </span>
        </div>

        {others.length > 0 && (
          <div className="newsp-who">
            <p id="who-label" className="hand onb-label newsp-due-label">
              who&apos;s coming along?
            </p>
            <div className="newsp-chips" role="group" aria-labelledby="who-label">
              {others.map((uid) => {
                const name = people[uid]?.name ?? "someone";
                const on = invited.includes(uid);
                return (
                  <Chip key={uid} seedKey={`spinoff:who:${uid}`} on={on} aria-pressed={on} onClick={() => toggleMember(uid)}>
                    {name}
                  </Chip>
                );
              })}
            </div>
          </div>
        )}

        <p className={`onb-hint is-error ${error ? "" : "is-empty"}`} aria-live="polite">
          {error ?? ""}
        </p>

        <div className="newsp-perch" aria-hidden>
          <SkyBranch seedKey="new-space">
            {(seat) =>
              previewBirds.map((uid, i) => {
                const isMe = uid === user.uid;
                return (
                  <div key={uid} className="newsp-bird" style={seat(0.14 + i * 0.13)}>
                    <Bird
                      id={uid}
                      name={isMe ? user.name : (people[uid]?.name ?? "someone")}
                      color={isMe ? user.color : people[uid]?.color}
                    />
                  </div>
                );
              })
            }
          </SkyBranch>
        </div>

        <PillButton seedKey="new:next" estWidth={780} size="lg" className="onb-cta newsp-next">
          {fromId ? "Open the branch" : "Next: bring someone"}
        </PillButton>
      </form>
    </main>
  );
}
