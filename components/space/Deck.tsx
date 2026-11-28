"use client";

import { useEffect, useMemo, useState } from "react";
import { cleanHtml } from "@/lib/deck/html";
import { readDeck, type Card, type Deck as DeckData } from "@/lib/deck/pack";
import { easy, fresh, hard, loadCram, saveCram, wereHard, type Cram } from "@/lib/deck/cram";
import { PillButton } from "@/components/PillButton";

/**
 * A hung-up Anki deck, inside the reader. Cram goes through it one card at a
 * time (Easy puts it down, Hard brings it back soon). "All cards" is the
 * whole deck on one page, fronts and backs.
 */
export function DeckPage({ spaceId, fileId, blob, mode }: { spaceId: string; fileId: string; blob: Blob; mode: "cram" | "list" }) {
  const [deck, setDeck] = useState<DeckData | null>(null);
  const [bad, setBad] = useState(false);

  useEffect(() => {
    readDeck(blob).then((d) => (d ? setDeck(d) : setBad(true)));
  }, [blob]);

  if (bad) return <p className="reader-missing">Couldn&apos;t read these cards.</p>;
  if (!deck) return <p className="hand reader-loading">shuffling…</p>;
  return mode === "cram" ? <CramView spaceId={spaceId} fileId={fileId} deck={deck} /> : <ListView deck={deck} />;
}

function useFaces(card: Card | undefined, media: Record<string, string>) {
  return useMemo(
    () =>
      card
        ? {
            q: cleanHtml(card.q, media),
            a: cleanHtml(card.a, media),
            f: !!card.f,
          }
        : null,
    [card, media],
  );
}

function CramView({ spaceId, fileId, deck }: { spaceId: string; fileId: string; deck: DeckData }) {
  const n = deck.cards.length;
  const [cram, setCram] = useState<Cram>(() => loadCram(spaceId, fileId, n));
  const [flipped, setFlipped] = useState(false);
  const faces = useFaces(deck.cards[cram.left[0]], deck.media);

  const go = (next: Cram) => {
    setCram(next);
    saveCram(spaceId, fileId, next);
    setFlipped(false);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement)?.closest?.("input, textarea, [contenteditable]")) return;
      if (!cram.left.length) return;
      if (!flipped && (e.key === " " || e.key === "Enter")) {
        e.preventDefault();
        setFlipped(true);
      } else if (flipped && (e.key === "1" || e.key.toLowerCase() === "h")) go(hard(cram));
      else if (flipped && (e.key === "2" || e.key.toLowerCase() === "e" || e.key === " ")) {
        e.preventDefault();
        go(easy(cram));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const all = () =>
    go(
      fresh(
        Array.from({ length: n }, (_, i) => i),
        n,
      ),
    );

  if (!cram.left.length) {
    const tricky = wereHard(cram);
    return (
      <div className="deck-cram">
        <div className="deck-done">
          <p className="deck-done-big">That&apos;s the lot.</p>
          <p className="hand deck-done-sub">
            {cram.done.length === n ? `all ${n} easy now` : `${cram.done.length} easy now`}
            {tricky.length ? `, ${tricky.length} took a few goes` : ", first time round"}
          </p>
          <div className="deck-done-btns">
            {tricky.length > 0 && (
              <PillButton seedKey={`deck:${fileId}:tricky`} estWidth={260} onClick={() => go(fresh(tricky, n))}>
                Just the {tricky.length === 1 ? "hard one" : `${tricky.length} hard ones`}
              </PillButton>
            )}
            <PillButton seedKey={`deck:${fileId}:again`} tone={tricky.length ? "outline" : "ink"} estWidth={180} onClick={all}>
              All of them again
            </PillButton>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="deck-cram">
      <p className="hand deck-count" aria-live="polite">
        {cram.left.length} to go
        {cram.done.length ? `, ${cram.done.length} down` : ""}
      </p>
      <div className="deck-progress" aria-hidden>
        <span
          style={{
            transform: `scaleX(${cram.done.length / Math.max(1, cram.done.length + cram.left.length)})`,
          }}
        />
      </div>

      <div
        className={`deck-card ${flipped ? "is-flipped" : ""}`}
        role={flipped ? undefined : "button"}
        tabIndex={flipped ? -1 : 0}
        aria-label={flipped ? undefined : "Show the answer"}
        onClick={() => !flipped && setFlipped(true)}
      >
        {faces && (!flipped || faces.f) && <div className="deck-face" dangerouslySetInnerHTML={{ __html: faces.q }} />}
        {faces && flipped && (
          <>
            {faces.f && <hr className="deck-rule" />}
            <div className="deck-face" dangerouslySetInnerHTML={{ __html: faces.a }} />
          </>
        )}
      </div>

      <div className="deck-bar">
        <div className="deck-btns">
          {flipped ? (
            <>
              <PillButton seedKey={`deck:${fileId}:hard`} tone="outline" size="lg" estWidth={170} onClick={() => go(hard(cram))}>
                Hard
              </PillButton>
              <PillButton seedKey={`deck:${fileId}:easy`} size="lg" estWidth={170} onClick={() => go(easy(cram))}>
                Easy
              </PillButton>
            </>
          ) : (
            <PillButton seedKey={`deck:${fileId}:show`} size="lg" estWidth={240} onClick={() => setFlipped(true)}>
              Show answer
            </PillButton>
          )}
        </div>
        <p className="hand deck-hint">
          {flipped ? "hard comes back in a few cards. easy is done for today." : <span className="deck-keys">space to flip</span>}
          {(cram.done.length > 0 || Object.keys(cram.hard).length > 0) && (
            <button type="button" className="onb-link deck-restart" onClick={all}>
              Start over
            </button>
          )}
        </p>
      </div>
    </div>
  );
}

function ListView({ deck }: { deck: DeckData }) {
  const [shown, setShown] = useState(60);
  const cards = deck.cards.slice(0, shown);
  return (
    <div className="deck-list">
      <p className="hand deck-count">{deck.cards.length === 1 ? "1 card" : `${deck.cards.length} cards`}</p>
      <ol className="deck-rows">
        {cards.map((c, i) => (
          <ListRow key={i} card={c} media={deck.media} />
        ))}
      </ol>
      {shown < deck.cards.length && (
        <PillButton seedKey="deck:more" tone="outline" estWidth={160} onClick={() => setShown((s) => s + 120)}>
          Show more
        </PillButton>
      )}
    </div>
  );
}

function ListRow({ card, media }: { card: Card; media: Record<string, string> }) {
  const f = useFaces(card, media)!;
  return (
    <li className="deck-row">
      <div className="deck-row-q" dangerouslySetInnerHTML={{ __html: f.q }} />
      <div className="deck-row-a" dangerouslySetInnerHTML={{ __html: f.a }} />
    </li>
  );
}
