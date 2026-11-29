"use client";

const holds = new Set<string>();

export function stayAwake(key: string, on: boolean) {
  if (on) holds.add(key);
  else holds.delete(key);
}

export const keptAwake = () => holds.size > 0;
