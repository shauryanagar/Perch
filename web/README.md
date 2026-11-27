# perch

```bash
npm install && npm run dev
```

Live at https://perch-drab.vercel.app. Deploy with `vercel deploy --prod` from this folder.

## Backend

Firebase project `perch-study-7128`: Auth (email + password) and the Realtime Database. The config is in `lib/firebase/app.ts`, and `database.rules.json` decides who can read and write what:

```bash
npx firebase-tools deploy --only database   # after changing the rules
```

Local dev talks to the same database as the live site. Any email can sign up, and no email is sent.

To try it as two people on one machine: sign-in is per tab. Open a second tab (it starts as whoever signed in last), sign that tab out, and sign in as someone else. Make a space in one, open its invite link in the other.

**Talk across devices needs LiveKit.** Make a free project at cloud.livekit.io (no card needed), then under Settings → API keys copy the URL, key and secret into the Vercel project's environment variables as `LIVEKIT_URL` (`wss://….livekit.cloud`), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`, and redeploy. Until then, Talk falls back to direct browser-to-browser calls, which campus Wi-Fi and mobile data often block. (`/api/voice` answers `{"livekit":true}` once it's set.)

To test on a phone, run `npm run dev:phone` and open `https://<your-mac's-LAN-IP>:3000`. The mic only works over https.

## Where things live

| | |
|---|---|
| `components/onboarding/Onboarding.tsx` | Email → password / pick a password → bird lands → name + tail colour. One scene: the branch never moves between steps. |
| `lib/flight.ts` | The landing arc and the dotted trail (precomputed, nothing per-frame). |
| `lib/auth/types.ts`, `firebase.ts`, `context.tsx` | The `AuthBackend` interface, the Firebase one that fills it in, and `useAuth()`. |
| `lib/firebase/app.ts` | Project config. Only Auth and the Realtime Database are loaded. |
| `components/TextField.tsx`, `Card.tsx`, `SkyBranch.tsx` | Hand-drawn input, the card that sits on the branch, a lone full-bleed branch. |
| `components/space/NewSpace.tsx`, `Invite.tsx`, `FriendLink.tsx` | What's due? → invite → what a friend sees from the link. |
| `components/space/SpacePage.tsx` | One space: before you sit / sitting / "that's a night" (`SessionOver.tsx`). |
| `components/space/Whiteboard.tsx`, `lib/board/ink.ts` | The shared board: marker ink, rub out (with ghosts), typing, taped photos, live strokes between tabs. |
| `components/space/Reader.tsx` | Read hung-up PDFs/photos/notes; mark up PDFs (`lib/store/marks.ts`); snip a bit onto the board. pdf.js loads only when you open a PDF. |
| `components/space/HungUp.tsx`, `Points.tsx` | Files on a string; one point a minute on the branch. |
| `components/space/Heartbeat.tsx` | Keeps you sitting while you move around the app; nods your bird off when you're idle or away. |
| `components/space/Talk.tsx`, `Chat.tsx` | Talk and Chat (mockups 6 and 7). |
| `lib/voice/` | `call.ts` (picks LiveKit or P2P), `livekit.ts`, `p2p.ts`, `recorder.ts` (voice notes), `useVoice.ts` (the one Talk switch). Tokens: `app/api/voice/route.ts`. |
| `lib/store/` | The data layer: `live.ts` (live cache), `spaces.ts`, `board.ts`, `blobs.ts`, `chat.ts`, `views.ts`. The database layout is at the top of `types.ts`. |
