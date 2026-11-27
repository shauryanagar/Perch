"use client";

/**
 * Recording a voice note. Small on purpose: speech at 24 kbps is about
 * 180 KB a minute, which a school's Wi-Fi sends without noticing.
 */

export type Recording = {
  /** Finish and hand back the note. Null if nothing was caught. */
  stop: () => Promise<{ blob: Blob; secs: number } | null>;
  /** Throw it away. */
  cancel: () => void;
};

/**
 * AAC in mp4 first: every browser can play it back, Safari included. Firefox
 * can't record it, so it falls back to webm (which recent Safari also plays).
 */
const TYPES = ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/webm;codecs=opus", "audio/webm"];

export const canUseMic = () =>
  typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

export const openMic = () =>
  navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

export async function record(): Promise<Recording> {
  const stream = await openMic();
  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), audioBitsPerSecond: 24_000 });
  const parts: Blob[] = [];
  const began = performance.now();
  rec.ondataavailable = (e) => e.data.size && parts.push(e.data);
  // In slices, so a recorder that stops oddly (Safari) still hands back what it heard.
  rec.start(1000);

  const release = () => stream.getTracks().forEach((t) => t.stop());
  let over = false;

  return {
    stop: () =>
      new Promise((resolve) => {
        if (over) return resolve(null);
        over = true;
        const secs = (performance.now() - began) / 1000;
        rec.onstop = () => {
          release();
          const blob = new Blob(parts, { type: rec.mimeType || mimeType || "audio/webm" });
          resolve(blob.size ? { blob, secs } : null);
        };
        rec.stop();
      }),
    cancel: () => {
      if (over) return;
      over = true;
      rec.onstop = release;
      rec.stop();
    },
  };
}
