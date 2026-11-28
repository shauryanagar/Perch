/**
 * Data shapes, and where each lives in the Realtime Database.
 * Who may read or write each one is in database.rules.json.
 *
 *   users/{uid}                    name, tail colour, bird prefs (anyone with the uid can read)
 *   emails/{email}                 true                         ("been here before?")
 *   codes/{code}                   space id                     (the invite link)
 *   spaces/{id}                    Space, members as {uid: joinedAt}
 *   userSpaces/{uid}/{spaceId}     true                         (your list of branches)
 *   presence/{spaceId}/{uid}       Presence
 *   totals/{spaceId}/{uid}         ms on the branch (points)
 *   sessions/{spaceId}/{id}        Sitting                      (week dots, "nobody since Monday")
 *   studyStats/{uid}/...           StudyLog, DailyRollup        (retroactive & ongoing stats)
 *   files/{spaceId}/{id}           HungFile
 *   boards/{spaceId}/{kind}/{id}   one stroke / item / ghost    (lib/store/board.ts)
 *   blobs/{spaceId}/{id}           a file, photo or voice note  (lib/store/blobs.ts)
 *   chat/{spaceId}/{id}            ChatMsg
 *   chatRead/{spaceId}/{uid}       when you last had the chat open
 *   live/{spaceId}/{kind}          messages nobody keeps: ink mid-stroke, "Maya is typing"
 *   calls/{spaceId}                who can hear, and the handshakes for talking (lib/voice/call.ts)
 *
 * Everything from presence down is only for people on that branch.
 */

export const MAX_BIRDS = 6;

export type Space = {
  id: string;
  /** Short, readable code for the invite link: /s/math137-a9-k3 */
  code: string;
  course: string;
  task: string;
  /** Due date, YYYY-MM-DD (local). */
  due: string;
  /** Timestamp (ms) when the due date ends and the branch automatically finishes. */
  dueAt?: number;
  /** Timestamp (ms) when the branch finished (defaults to dueAt). */
  finishedAt?: number;
  /** Timestamp (ms) when the branch clears (>= finishedAt + 30 days). */
  expiresAt?: number;
  /** Source space id if spun off from a finished branch. */
  spunFrom?: string;
  createdBy: string;
  createdAt: number;
  members: string[];
};

export type Presence = {
  /** When they sat down, or null if they're not sitting. */
  since: number | null;
  /** Last heartbeat. A sitter who stops beating (closed the lid) counts as gone. */
  lastSeen: number;
  /** Tab hidden or no input for a while: their bird nods off. */
  asleep: boolean;
};

export type Sitting = {
  id: string;
  uid: string;
  spaceId: string;
  start: number;
  end: number;
};

export type HungFile = {
  id: string;
  name: string;
  /** "deck": Anki flashcards, packed down to JSON when hung up (lib/deck/pack.ts). */
  kind: "pdf" | "image" | "text" | "deck";
  /** Id of the file itself (lib/store/blobs.ts). */
  blob: string;
  by: string;
  addedAt: number;
};

/** Whiteboard coordinates are fixed (W×H) and scaled to fit, so everyone sees the same layout. */
export const BOARD_W = 1600;
export const BOARD_H = 1000;
/**
 * The whole board is twice the home view each way, with the home view in the
 * middle (so drawings made before zoom existed stay where they were).
 */
export const WORLD = { x0: -BOARD_W / 2, y0: -BOARD_H / 2, x1: BOARD_W * 1.5, y1: BOARD_H * 1.5 };

export type Stroke = {
  id: string;
  by: string;
  color: string;
  /** Base marker width, board units. */
  w: number;
  /** Flat [x, y, width-factor×100, …] in board units, rounded. */
  pts: number[];
};

export type BoardItem =
  | { id: string; by: string; kind: "image"; blob: string; x: number; y: number; w: number; h: number; rot: number }
  | {
      id: string;
      by: string;
      kind: "text";
      /** Plain words (previews, search, older boxes). */
      text: string;
      /** Formatted version (see lib/board/richtext.ts). Older boxes don't have one. */
      html?: string;
      /** Wrap width in board units. Older boxes size to their words. */
      w?: number;
      color: string;
      x: number;
      y: number;
      size: number;
      /** Taken off the board but kept in the doc. (Deleting it in the doc deletes it for good.) */
      offBoard?: boolean;
    };

export type Board = {
  strokes: Stroke[];
  items: BoardItem[];
  /** What a real whiteboard keeps after you rub it out: the faintest ghost of old ink. */
  ghosts: Stroke[];
};

export const EMPTY_BOARD: Board = { strokes: [], items: [], ghosts: [] };

/** One thing said in a space's chat: typed, or a voice note left for whoever lands next. */
export type ChatMsg = {
  id: string;
  by: string;
  at: number;
  text?: string;
  /** A voice note: the recording's blob id and how long it runs, in seconds. */
  voice?: { blob: string; secs: number };
};
