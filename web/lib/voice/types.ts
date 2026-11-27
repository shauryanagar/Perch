export type VoiceState = {
  /** Other people who'd hear you if you talked right now. */
  hearers: string[];
  /** Other people talking right now. */
  talkers: string[];
  talking: boolean;
  /** The browser won't play sound until you've tapped something on the page. */
  blocked: boolean;
  /** People you're talking to who never picked up. */
  unreachable: string[];
  /** You, in another tab, on this branch. (Hears nothing from this tab: it's you.) */
  selfElsewhere: boolean;
  /** Couldn't get onto the call line at all (your network, or the line's down). */
  lineDown: boolean;
};

export type VoiceRoom = {
  talk: () => Promise<void>;
  hush: () => void;
  /** Asleep birds don't hear (and aren't counted as someone who can). */
  setDeaf: (deaf: boolean) => void;
  /** Call from a tap, when `blocked`. */
  unblock: () => void;
  leave: () => void;
};

/** Who's on the branch's call list (calls/{space}/peers/{tab}). Both ways of talking share it. */
export type Peer = { uid: string; talking?: boolean; deaf?: boolean };
