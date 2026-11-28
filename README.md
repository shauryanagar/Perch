![Perch](./public/banner.gif)

# Perch

Whenever you're studying for a midterm, final, or any big exam, it's easy to fall into the trap of working solo, which often leads to loneliness, burnout, and worse grades.

**Perch** is a collaborative study app built for the moments when you need to get work done, but still want company. Every user gets a super cute bird (^.^) they can customize as they build their study habits. The real magic of Perch, though, unlocks when you share it with friends. By combining voice and text chat, shared leaderboards, documents, a whiteboard, and a common space for exchanging notes, it brings back the joy of studying together.

## Local Setup

```bash
cp .env.example .env.local   # add your Firebase project config
npm install && npm run dev
```

Open `http://localhost:3000`.

### Testing as two people locally

Sign-in is scoped per browser tab. Open a second tab (it starts as whoever signed in last), sign that tab out, and sign in as someone else. Create a space in one tab and open its invite link in the other.

### Testing on a phone

Run `npm run dev:phone` and open `https://<your-mac's-LAN-IP>:3000` (microphone access requires HTTPS).

## Backend & Environment

Perch uses **Firebase Authentication** (Email/Password and optionally Google) and **Firebase Realtime Database**. Create a Firebase project, copy its web app config into `.env.local` (see `.env.example`), and deploy `database.rules.json` to configure read/write permissions:

```bash
npx firebase-tools use <your-firebase-project-id>
npx firebase-tools deploy --only database   # after changing database.rules.json
```

For production deployments (e.g., Vercel), set the same `NEXT_PUBLIC_FIREBASE_*` variables in your host's environment settings.

### Voice (Talk)

Talk works out of the box between browsers on the same network via WebRTC P2P, and supports two optional upgrades for stricter networks (campus Wi-Fi, mobile data):

- **LiveKit SFU (recommended for cross-device Talk):** Create a free project at [cloud.livekit.io](https://cloud.livekit.io) and set `LIVEKIT_URL` (`wss://….livekit.cloud`), `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`. Once configured, `GET /api/voice` returns `{"livekit":true}`.
- **TURN relay fallback:** Set either Cloudflare (`CF_TURN_KEY_ID` + `CF_TURN_API_TOKEN`) or Metered (`METERED_DOMAIN` + `METERED_API_KEY`) credentials for `GET /api/turn`.

## Where Things Live

| Path | Purpose |
|---|---|
| `components/onboarding/Onboarding.tsx` | Email, password, bird landing animation, name, and tail colour setup. |
| `lib/flight.ts` | Precomputed landing arc and dotted trail. |
| `lib/auth/types.ts`, `firebase.ts`, `context.tsx` | `AuthBackend` interface, Firebase implementation, and `useAuth()`. |
| `lib/firebase/app.ts`, `server.ts` | Client Firebase initialization (Auth + Realtime Database) and server-side token/membership verification. |
| `components/TextField.tsx`, `Card.tsx`, `SkyBranch.tsx` | Hand-drawn input, branch card, and full-bleed branch scene. |
| `components/space/NewSpace.tsx`, `Invite.tsx`, `FriendLink.tsx` | Space creation, invite links/QR, and friend join flow. |
| `components/space/SpacePage.tsx` | Main study space lifecycle (`SessionOver.tsx` when finished). |
| `components/space/Whiteboard.tsx`, `lib/board/ink.ts` | Shared whiteboard: marker ink, erasing with ghosts, typing, taped photos, and live strokes. |
| `components/space/Reader.tsx` | Document viewer for hung-up PDFs/photos/notes, PDF markup (`lib/store/marks.ts`), and board snips (`pdf.js` loads on demand). |
| `components/space/HungUp.tsx`, `Points.tsx` | Shared files on a string and study-time points on the branch. |
| `components/space/Heartbeat.tsx` | Presence heartbeat across the app; nods your bird off when idle or away. |
| `components/space/Talk.tsx`, `Chat.tsx` | Voice and text chat. |
| `lib/voice/` | `call.ts` (LiveKit or P2P), `livekit.ts`, `p2p.ts`, `recorder.ts` (voice notes), `useVoice.ts`, and token route `app/api/voice/route.ts`. |
| `lib/store/` | Data layer (`live.ts`, `spaces.ts`, `board.ts`, `blobs.ts`, `chat.ts`, `views.ts`). Database schema is documented at the top of `types.ts`. |
