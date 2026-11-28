"use client";

import { onChildAdded, onDisconnect, onValue, push, ref, set, update } from "firebase/database";
import { fbAuth, fbDb } from "@/lib/firebase/app";
import { CLIENT } from "@/lib/store/live";
import { openMic } from "./recorder";
import type { Peer, VoiceRoom, VoiceState } from "./types";

/**
 * Talking on a branch, peer to peer. The fallback for when LiveKit isn't
 * set up (see ./call.ts); it's what Talk was before.
 *
 * Sitting in a space with the page open means you can hear. Nobody "joins a
 * call": like a real table, when someone talks, whoever's sitting there (and
 * awake) hears it. Talk turns your mic on; that's the only switch.
 *
 * How: every sitter keeps a note at calls/{space}/peers/{tab} saying who they
 * are and whether they're talking. Whoever talks opens one small one-way
 * WebRTC connection to each listener and sends their voice straight to them,
 * peer to peer. The database only carries the handshakes
 * (calls/{space}/sig/{tab}), never audio. One connection per talker per
 * listener means there's nothing to renegotiate when a second person starts
 * talking, and six birds is the most a branch holds, so it stays small.
 *
 * Costs nothing while nobody is talking: one listener on the peers list.
 *
 * Networks that block direct connections need a relay (TURN). Relay servers
 * come from /api/turn, which only has some once a provider is configured.
 * A connection that fails is tried once more, then the talker is told who
 * they can't reach.
 */

let ice: Promise<RTCConfiguration> | null = null;
function iceConfig(): Promise<RTCConfiguration> {
  return (ice ??= (async () => {
    const user = fbAuth().currentUser;
    const headers: Record<string, string> = {};
    if (user) headers.Authorization = `Bearer ${await user.getIdToken()}`;
    const r = await fetch("/api/turn", { headers });
    if (!r.ok) throw new Error(`turn ${r.status}`);
    const j = (await r.json()) as { iceServers?: RTCIceServer[] };
    if (!Array.isArray(j.iceServers)) throw new Error("bad turn payload");
    return { iceServers: j.iceServers };
  })().catch(() => {
    ice = null; // try again next time
    return { iceServers: [{ urls: "stun:stun.l.google.com:19302" }] };
  }));
}

/**
 * Voices play through <audio> elements kept in the page (Safari won't play
 * detached ones reliably). Browsers refuse to start sound on a page nobody has
 * touched; anything refused is retried on the next tap or key, anywhere.
 */
let shelf: HTMLDivElement | null = null;
const refused = new Set<HTMLAudioElement>();
function audioEl() {
  if (!shelf) {
    shelf = document.createElement("div");
    shelf.hidden = true;
    shelf.setAttribute("aria-hidden", "true");
    document.body.append(shelf);
    const retry = () => refused.forEach((a) => a.play().then(() => refused.delete(a), () => {}));
    window.addEventListener("pointerdown", retry, true);
    window.addEventListener("keydown", retry, true);
  }
  const a = document.createElement("audio");
  a.autoplay = true;
  a.setAttribute("playsinline", "");
  shelf.append(a);
  return a;
}


type Signal = { from: string; pc: string; kind: "offer" | "answer" | "ice" | "bye"; data?: string };

export function joinP2P(spaceId: string, me: string, deaf: boolean, onState: (s: VoiceState) => void): VoiceRoom {
  const db = fbDb();
  const base = `calls/${spaceId}`;
  const meRef = ref(db, `${base}/peers/${CLIENT}`);
  const inbox = ref(db, `${base}/sig/${CLIENT}`);

  let peers: Record<string, Peer> = {};
  let stream: MediaStream | null = null;
  let talking = false;
  let blocked = false;
  let gone = false;
  let n = 0;

  /** My voice going out: listener tab → connection. */
  const out = new Map<string, { id: string; pc: RTCPeerConnection }>();
  /** Listener tab → how many times its connection has failed while I've been talking. */
  const fails = new Map<string, number>();
  /** Voices coming in: connection id → who and what plays it. */
  const inc = new Map<string, { from: string; pc: RTCPeerConnection; audio: HTMLAudioElement; early: RTCIceCandidateInit[] }>();

  const others = () => Object.entries(peers).filter(([cid, p]) => cid !== CLIENT && p.uid !== me);
  const targets = () => others().filter(([, p]) => !p.deaf);
  const uniq = (uids: string[]) => [...new Set(uids)];

  const emit = () =>
    !gone &&
    onState({
      hearers: uniq(targets().map(([, p]) => p.uid)),
      talkers: uniq(others().filter(([, p]) => p.talking).map(([, p]) => p.uid)),
      talking,
      blocked,
      unreachable: uniq([...fails].filter(([cid, n]) => n >= 2 && peers[cid]).map(([cid]) => peers[cid].uid)),
      selfElsewhere: Object.entries(peers).some(([cid, p]) => cid !== CLIENT && p.uid === me),
      lineDown: false,
    });

  const send = (to: string, s: Omit<Signal, "from">) => {
    set(push(ref(db, `${base}/sig/${to}`)), { ...s, from: CLIENT }).catch(() => {});
  };

  // ── me, on the list ──
  // Re-done every time the connection comes back: a Wi-Fi blip takes you off the list.
  const offConn = onValue(ref(db, ".info/connected"), (snap) => {
    if (!snap.val() || gone) return;
    onDisconnect(meRef).remove();
    onDisconnect(inbox).remove();
    set(meRef, { uid: me, talking, deaf }).catch(() => {});
  });

  // ── talking ──
  const connect = async (to: string) => {
    if (!stream || out.has(to) || (fails.get(to) ?? 0) >= 2) return;
    const id = `${CLIENT}-${n++}`;
    // Hold the slot while the relay list loads, so two quick reconciles don't open two connections.
    const slot = { id, pc: null as unknown as RTCPeerConnection };
    out.set(to, slot);
    const config = await iceConfig();
    if (out.get(to) !== slot || !stream) return;
    const pc = new RTCPeerConnection(config);
    slot.pc = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream!));
    pc.onicecandidate = (e) => e.candidate && send(to, { pc: id, kind: "ice", data: JSON.stringify(e.candidate) });
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") {
        if (fails.delete(to)) emit();
      } else if (pc.connectionState === "failed" && out.get(to) === slot) {
        // Once more from scratch (fresh candidates, maybe a relay this time), then give up and say so.
        fails.set(to, (fails.get(to) ?? 0) + 1);
        drop(to);
        emit();
        reconcile();
      }
    };
    try {
      await pc.setLocalDescription(await pc.createOffer());
      send(to, { pc: id, kind: "offer", data: JSON.stringify(pc.localDescription) });
    } catch {
      drop(to);
    }
  };

  const drop = (to: string) => {
    const c = out.get(to);
    if (!c) return;
    out.delete(to);
    c.pc?.close();
    if (peers[to]) send(to, { pc: c.id, kind: "bye" });
  };

  /** Keep one connection to everyone who can hear, and none to anyone who can't. */
  const reconcile = () => {
    if (!talking) return;
    const want = new Set(targets().map(([cid]) => cid));
    for (const to of [...out.keys()]) if (!want.has(to)) drop(to);
    for (const to of want) connect(to);
  };

  // ── listening ──
  const closeIn = (id: string) => {
    const c = inc.get(id);
    if (!c) return;
    inc.delete(id);
    c.pc.close();
    c.audio.srcObject = null;
    refused.delete(c.audio);
    c.audio.remove();
  };

  const play = (audio: HTMLAudioElement) =>
    audio.play().then(
      () => {
        if (!blocked || [...inc.values()].some((c) => refused.has(c.audio))) return;
        blocked = false;
        emit();
      },
      () => {
        refused.add(audio);
        if (blocked) return;
        blocked = true;
        emit();
        // The page-wide retry may get it going; check back.
        const t = setInterval(() => {
          if (gone || !refused.has(audio)) {
            clearInterval(t);
            if (blocked && ![...inc.values()].some((c) => refused.has(c.audio))) {
              blocked = false;
              emit();
            }
          }
        }, 500);
      },
    );

  const handle = async (m: Signal) => {
    if (typeof m.from !== "string" || typeof m.pc !== "string") return;
    if (m.kind === "offer") {
      if (typeof m.data !== "string" || inc.has(m.pc)) return;
      const desc = JSON.parse(m.data) as RTCSessionDescriptionInit;
      if (!desc || typeof desc !== "object" || typeof desc.type !== "string") return;
      // A talker reconnecting replaces their old connection.
      for (const [id, c] of inc) if (c.from === m.from) closeIn(id);
      const pc = new RTCPeerConnection(await iceConfig());
      const audio = audioEl();
      audio.muted = deaf;
      const c = { from: m.from, pc, audio, early: [] as RTCIceCandidateInit[] };
      inc.set(m.pc, c);
      pc.ontrack = (e) => {
        audio.srcObject = e.streams[0] ?? new MediaStream([e.track]);
        play(audio);
      };
      pc.onicecandidate = (e) => e.candidate && send(m.from, { pc: m.pc, kind: "ice", data: JSON.stringify(e.candidate) });
      pc.onconnectionstatechange = () => pc.connectionState === "failed" && closeIn(m.pc);
      await pc.setRemoteDescription(desc);
      await pc.setLocalDescription(await pc.createAnswer());
      send(m.from, { pc: m.pc, kind: "answer", data: JSON.stringify(pc.localDescription) });
      for (const cand of c.early.splice(0)) await pc.addIceCandidate(cand).catch(() => {});
    } else if (m.kind === "answer") {
      const c = out.get(m.from);
      if (c?.pc && c.id === m.pc && typeof m.data === "string" && !c.pc.currentRemoteDescription) {
        const desc = JSON.parse(m.data) as RTCSessionDescriptionInit;
        if (desc && typeof desc === "object" && typeof desc.type === "string") await c.pc.setRemoteDescription(desc);
      }
    } else if (m.kind === "ice") {
      if (typeof m.data !== "string") return;
      const cand = JSON.parse(m.data) as RTCIceCandidateInit;
      if (!cand || typeof cand !== "object") return;
      const mine = out.get(m.from);
      if (mine?.pc && mine.id === m.pc) return void (await mine.pc.addIceCandidate(cand).catch(() => {}));
      const c = inc.get(m.pc);
      if (!c) return;
      if (c.pc.remoteDescription) await c.pc.addIceCandidate(cand).catch(() => {});
      else c.early.push(cand);
    } else if (m.kind === "bye") {
      closeIn(m.pc);
    }
  };

  // Handshake steps must be taken in the order they were sent.
  let line: Promise<void> = Promise.resolve();
  const offInbox = onChildAdded(
    inbox,
    (snap) => {
      const m = snap.val() as Signal | null;
      set(snap.ref, null).catch(() => {});
      if (!m || gone) return;
      line = line.then(() => handle(m)).catch(() => {});
    },
    () => {},
  );

  const offPeers = onValue(
    ref(db, `${base}/peers`),
    (snap) => {
      peers = (snap.val() as Record<string, Peer> | null) ?? {};
      // A talker who vanished (closed the lid) takes their voice with them.
      for (const [id, c] of inc) if (!peers[c.from]?.talking) closeIn(id);
      reconcile();
      emit();
    },
    () => {},
  );

  return {
    async talk() {
      if (talking || gone) return;
      const s = await openMic();
      if (gone) return s.getTracks().forEach((t) => t.stop());
      stream = s;
      talking = true;
      fails.clear();
      update(meRef, { talking: true }).catch(() => {});
      reconcile();
      emit();
    },
    hush() {
      if (!talking) return;
      talking = false;
      for (const to of [...out.keys()]) drop(to);
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      if (!gone) update(meRef, { talking: false }).catch(() => {});
      emit();
    },
    setDeaf(d) {
      if (d === deaf || gone) return;
      deaf = d;
      for (const c of inc.values()) c.audio.muted = d;
      update(meRef, { deaf: d }).catch(() => {});
    },
    unblock() {
      blocked = false;
      for (const c of inc.values()) play(c.audio);
    },
    leave() {
      if (gone) return;
      this.hush();
      gone = true;
      offConn();
      offInbox();
      offPeers();
      for (const id of [...inc.keys()]) closeIn(id);
      set(meRef, null).catch(() => {});
      set(inbox, null).catch(() => {});
      onDisconnect(meRef).cancel().catch(() => {});
      onDisconnect(inbox).cancel().catch(() => {});
    },
  };
}
