export type VoiceState = {
  hearers: string[];
  talkers: string[];
  talking: boolean;
  blocked: boolean;
  unreachable: string[];
  selfElsewhere: boolean;
  lineDown: boolean;
};

export type VoiceRoom = {
  talk: () => Promise<void>;
  hush: () => void;
  setDeaf: (deaf: boolean) => void;
  unblock: () => void;
  leave: () => void;
};

export type Peer = { uid: string; talking?: boolean; deaf?: boolean };
