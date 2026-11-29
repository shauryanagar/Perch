export const MAX_BIRDS = 6;

export type Space = {
  id: string;
  code: string;
  course: string;
  task: string;
  due: string;
  dueAt?: number;
  finishedAt?: number;
  expiresAt?: number;
  spunFrom?: string;
  createdBy: string;
  createdAt: number;
  members: string[];
};

export type InviteSitter = {
  name: string;
  color?: string;
  asleep: boolean;
  since: number;
  lastSeen: number;
};

export type InvitePreview = {
  id: string;
  course: string;
  task: string;
  due: string;
  dueAt?: number;
  finishedAt?: number;
  host?: string;
  slots?: Record<string, boolean>;
  sitters?: Record<string, InviteSitter>;
};

export type Presence = {
  since: number | null;
  lastSeen: number;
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
  kind: "pdf" | "image" | "text" | "deck";
  blob: string;
  by: string;
  addedAt: number;
};

export const BOARD_W = 1600;
export const BOARD_H = 1000;
export const WORLD = { x0: -BOARD_W / 2, y0: -BOARD_H / 2, x1: BOARD_W * 1.5, y1: BOARD_H * 1.5 };

export type Stroke = {
  id: string;
  by: string;
  color: string;
  w: number;
  pts: number[]; // [x, y, widthFactor * 100, ...]
};

export type BoardItem =
  | { id: string; by: string; kind: "image"; blob: string; x: number; y: number; w: number; h: number; rot: number }
  | {
      id: string;
      by: string;
      kind: "text";
      text: string;
      html?: string;
      w?: number;
      color: string;
      x: number;
      y: number;
      size: number;
      offBoard?: boolean;
    };

export type Board = {
  strokes: Stroke[];
  items: BoardItem[];
  ghosts: Stroke[];
};

export const EMPTY_BOARD: Board = { strokes: [], items: [], ghosts: [] };

export type ChatMsg = {
  id: string;
  by: string;
  at: number;
  text?: string;
  voice?: { blob: string; secs: number };
};
