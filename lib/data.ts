import type { BirdState } from "@/components/Bird";
import type { HatId, LowerId } from "@/lib/bird3d/params";

export type Sitter = {
  id: string;
  name: string;
  x: number;
  xNarrow?: number;
  state: BirdState;
  color: string;
  hat?: HatId;
  lower?: LowerId;
};

export type BranchView = {
  id: string;
  title: string;
  due: string;
  sitters: Sitter[];
  openSeatX?: number;
  status: string;
  statusWide?: string;
  live: boolean;
  canPerch?: boolean;
  href: string;
};
