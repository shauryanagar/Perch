"use client";

import { useMemo } from "react";
import qrcode from "qrcode-generator";

/**
 * The invite link as a QR in Perch ink: square modules with just the corners
 * softened, and eyes to match. Plain enough that any camera reads it at once.
 */
export function InviteQr({ value }: { value: string }) {
  const { n, body } = useMemo(() => {
    const qr = qrcode(0, "M");
    qr.addData(value);
    qr.make();
    const n = qr.getModuleCount();
    const inEye = (x: number, y: number) =>
      (x < 7 && y < 7) || (x >= n - 7 && y < 7) || (x < 7 && y >= n - 7);
    const on = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && qr.isDark(y, x) && !inEye(x, y);

    // A softly rounded square per module, bridged to dark neighbours so runs
    // stay solid and only their free ends show the rounding.
    const rr = 0.2;
    const m = 1 - 2 * rr;
    const rounded = (x: number, y: number) =>
      `M${x + rr} ${y}h${m}a${rr} ${rr} 0 0 1 ${rr} ${rr}v${m}a${rr} ${rr} 0 0 1 -${rr} ${rr}h-${m}a${rr} ${rr} 0 0 1 -${rr} -${rr}v-${m}a${rr} ${rr} 0 0 1 ${rr} -${rr}z`;
    let body = "";
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) {
        if (!on(x, y)) continue;
        body += rounded(x, y);
        if (on(x + 1, y)) body += `M${x + 0.5} ${y}h1v1h-1z`;
        if (on(x, y + 1)) body += `M${x} ${y + 0.5}h1v1h-1z`;
      }
    }
    return { n, body };
  }, [value]);

  const eye = (x: number, y: number) => (
    <g key={`${x},${y}`}>
      <rect x={x + 0.5} y={y + 0.5} width={6} height={6} rx={1.1} fill="none" stroke="var(--ink)" strokeWidth={1} />
      <rect x={x + 2} y={y + 2} width={3} height={3} rx={0.5} fill="var(--ink)" />
    </g>
  );

  return (
    <svg className="invite-qr" viewBox={`0 0 ${n} ${n}`} role="img" aria-label="QR code for the invite link">
      <path d={body} fill="var(--ink)" />
      {eye(0, 0)}
      {eye(n - 7, 0)}
      {eye(0, n - 7)}
    </svg>
  );
}
