"use client";

import { onDisconnect, onValue, ref, set, update } from "firebase/database";
import { Room, RoomEvent, Track, type LocalTrackPublication, type RemoteTrack } from "livekit-client";
import { fbAuth, fbDb } from "@/lib/firebase/app";
import { CLIENT } from "@/lib/store/live";
import { openMic } from "./recorder";
import type { Peer, VoiceRoom, VoiceState } from "./types";

/**
 * Talking on a branch, through LiveKit.
 *
 * Same idea as before: nobody "joins a call". Sitting with the page open means
 * you can hear; Talk turns your mic on. Who's sitting, who's talking and who's
 * asleep still lives in the database (calls/{space}/peers/{tab}), so Talk
 * knows whether anyone would hear you before anything connects.
 *
 * The audio goes through a LiveKit room (one per branch) instead of straight
 * between browsers, so campus Wi-Fi and phones on mobile data get through.
 *
 * LiveKit's free plan counts minutes per person connected, so nobody stays
 * connected while the branch is quiet: you join the room when you start
 * talking or when someone else does, and leave once it's been quiet for a bit.
 * A night of silent studying costs nothing.
 *
 * Tokens come from /api/voice, which checks you're a member of the branch.
 */

/** Stay on the line this long after the last voice, so a back-and-forth doesn't reconnect every sentence. */
const LINGER_MS = 20_000;
/** A hearer who still hasn't shown up on the line after this long is "unreachable". */
const PICKUP_MS = 8_000;

const identity = (uid: string, tab: string) => `${uid}:${tab}`;

async function token(spaceId: string): Promise<{ url: string; token: string }> {
  const user = fbAuth().currentUser;
  if (!user) throw new Error("signed out");
  const res = await fetch("/api/voice", {
    method: "POST",
    headers: { Authorization: `Bearer ${await user.getIdToken()}`, "Content-Type": "application/json" },
    body: JSON.stringify({ space: spaceId, tab: CLIENT }),
  });
  if (!res.ok) throw new Error(`voice token ${res.status}`);
  return res.json();
}

let shelf: HTMLDivElement | null = null;
function shelve(el: HTMLMediaElement) {
  if (!shelf) {
    shelf = document.createElement("div");
    shelf.hidden = true;
    shelf.setAttribute("aria-hidden", "true");
    document.body.append(shelf);
  }
  shelf.append(el);
}

export function joinLiveKit(spaceId: string, me: string, deaf: boolean, onState: (s: VoiceState) => void): VoiceRoom {
  const db = fbDb();
  const meRef = ref(db, `calls/${spaceId}/peers/${CLIENT}`);

  let peers: Record<string, Peer> = {};
  let stream: MediaStream | null = null;
  let pub: LocalTrackPublication | null = null;
  let talking = false;
  let talkingSince = 0;
  let lineDown = false;
  let gone = false;

  let room: Room | null = null;
  let connecting: Promise<Room | null> | null = null;
  let linger: ReturnType<typeof setTimeout> | null = null;
  let pickup: ReturnType<typeof setTimeout> | null = null;
  const els = new Set<HTMLMediaElement>();

  const others = () => Object.entries(peers).filter(([cid, p]) => cid !== CLIENT && p.uid !== me);
  const targets = () => others().filter(([, p]) => !p.deaf);
  const uniq = (uids: string[]) => [...new Set(uids)];

  const unreachable = () => {
    if (!talking || !room || Date.now() - talkingSince < PICKUP_MS) return [];
    const on = new Set([...room.remoteParticipants.keys()]);
    return uniq(targets().filter(([cid, p]) => !on.has(identity(p.uid, cid))).map(([, p]) => p.uid));
  };

  const emit = () =>
    !gone &&
    onState({
      hearers: uniq(targets().map(([, p]) => p.uid)),
      talkers: uniq(others().filter(([, p]) => p.talking).map(([, p]) => p.uid)),
      talking,
      blocked: !!room && !room.canPlaybackAudio,
      unreachable: unreachable(),
      selfElsewhere: Object.entries(peers).some(([cid, p]) => cid !== CLIENT && p.uid === me),
      lineDown,
    });

  /** On the line if I'm talking, or someone is and I can hear them. */
  const needed = () => talking || (!deaf && others().some(([, p]) => p.talking));

  const hangUp = () => {
    if (linger) clearTimeout(linger);
    linger = null;
    const r = room;
    room = null;
    pub = null;
    sending = null;
    r?.disconnect().catch(() => {});
    els.forEach((el) => el.remove());
    els.clear();
  };

  const connect = (): Promise<Room | null> => {
    if (room) return Promise.resolve(room);
    return (connecting ??= (async () => {
      try {
        const t = await token(spaceId);
        if (gone) return null;
        const r = new Room({ adaptiveStream: false, dynacast: false });
        r.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, p, who) => {
          if (track.kind !== Track.Kind.Audio) return;
          // Me, in another tab: don't play my own voice back at me.
          if (who.identity.startsWith(`${me}:`)) return void p.setSubscribed(false);
          const el = track.attach();
          el.muted = deaf;
          els.add(el);
          shelve(el);
        });
        r.on(RoomEvent.TrackUnsubscribed, (track) =>
          track.detach().forEach((el) => {
            els.delete(el);
            el.remove();
          }),
        );
        r.on(RoomEvent.AudioPlaybackStatusChanged, emit);
        r.on(RoomEvent.ParticipantConnected, emit);
        r.on(RoomEvent.ParticipantDisconnected, emit);
        r.on(RoomEvent.Disconnected, () => {
          if (room !== r) return;
          room = null;
          pub = null;
          sending = null;
          emit();
          // Dropped (a Wi-Fi blip): back on if it's still wanted. Republishing happens in sync.
          setTimeout(sync, 1500);
        });
        await r.connect(t.url, t.token, { autoSubscribe: true });
        if (gone) {
          r.disconnect().catch(() => {});
          return null;
        }
        room = r;
        lineDown = false;
        return r;
      } catch (err) {
        console.warn("perch: couldn't get on the call line", err);
        lineDown = true;
        return null;
      } finally {
        connecting = null;
        emit();
      }
    })());
  };

  /**
   * The mic track that's being sent, or is on its way. Pressing Talk syncs
   * twice in a row (once directly, once when my own "talking" note comes back
   * from the database); without this, both would try to send the same track
   * and LiveKit refuses the second, which used to read as "can't get through".
   */
  let sending: MediaStreamTrack | null = null;

  const publish = async () => {
    const r = await connect();
    const track = stream?.getAudioTracks()[0];
    if (!r || !talking || !track || room !== r || sending === track) return;
    sending = track;
    try {
      const p = await r.localParticipant.publishTrack(track, { source: Track.Source.Microphone, dtx: true, red: true });
      // Let go of Talk while it was still connecting? Take it straight back down.
      if (!talking || stream?.getAudioTracks()[0] !== track || room !== r) {
        r.localParticipant.unpublishTrack(track, true).catch(() => {});
        return;
      }
      pub = p;
      if (lineDown) {
        lineDown = false;
        emit();
      }
    } catch (err) {
      if (sending === track) sending = null;
      console.warn("perch: couldn't send your voice", err);
      lineDown = true;
      emit();
    }
  };

  /** Get on the line, or plan to get off it. */
  const sync = () => {
    if (gone) return;
    if (needed()) {
      if (linger) clearTimeout(linger);
      linger = null;
      if (talking) publish();
      else connect();
    } else if ((room || connecting) && !linger) {
      linger = setTimeout(() => {
        linger = null;
        if (!needed()) hangUp();
      }, LINGER_MS);
    }
  };

  // ── me, on the list (redone whenever the connection comes back) ──
  const offConn = onValue(ref(db, ".info/connected"), (snap) => {
    if (!snap.val() || gone) return;
    onDisconnect(meRef).remove();
    set(meRef, { uid: me, talking, deaf }).catch(() => {});
  });

  const offPeers = onValue(
    ref(db, `calls/${spaceId}/peers`),
    (snap) => {
      peers = (snap.val() as Record<string, Peer> | null) ?? {};
      sync();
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
      talkingSince = Date.now();
      lineDown = false;
      update(meRef, { talking: true }).catch(() => {});
      emit();
      if (pickup) clearTimeout(pickup);
      pickup = setTimeout(emit, PICKUP_MS + 50);
      sync();
    },
    hush() {
      if (!talking) return;
      talking = false;
      if (pickup) clearTimeout(pickup);
      const track = stream?.getAudioTracks()[0];
      if (pub && room && track) room.localParticipant.unpublishTrack(track, true).catch(() => {});
      pub = null;
      sending = null;
      stream?.getTracks().forEach((t) => t.stop());
      stream = null;
      if (!gone) update(meRef, { talking: false }).catch(() => {});
      sync();
      emit();
    },
    setDeaf(d) {
      if (d === deaf || gone) return;
      deaf = d;
      els.forEach((el) => (el.muted = d));
      update(meRef, { deaf: d }).catch(() => {});
      sync();
    },
    unblock() {
      room?.startAudio().then(emit, () => {});
    },
    leave() {
      if (gone) return;
      this.hush();
      gone = true;
      if (pickup) clearTimeout(pickup);
      offConn();
      offPeers();
      hangUp();
      set(meRef, null).catch(() => {});
      onDisconnect(meRef).cancel().catch(() => {});
    },
  };
}
