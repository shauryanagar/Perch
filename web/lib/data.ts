import type { BirdState } from "@/components/Bird";
import type { HatId, LowerId } from "@/lib/bird3d/params";

export type Sitter = {
  id: string;
  name: string;
  /** Position along the branch, 0–1. */
  x: number;
  /** Optional position on phones, where fractions crowd together. */
  xNarrow?: number;
  state: BirdState;
  /** Identity colour, shown on the bird's tail. */
  color: string;
  hat?: HatId;
  lower?: LowerId;
};

/** What one branch on the study tab needs to draw (built from a Space + presence). */
export type BranchView = {
  id: string;
  title: string;
  due: string;
  sitters: Sitter[];
  /** Where an open seat is shown, if any. */
  openSeatX?: number;
  status: string;
  /** Extra status only shown on wider screens. */
  statusWide?: string;
  live: boolean;
  canPerch?: boolean;
  /** The space page. */
  href: string;
};
