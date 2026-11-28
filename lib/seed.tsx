"use client";

import { createContext, useContext } from "react";



const SeedContext = createContext("perch");

/** Provides the viewer's personal seed (set by middleware as a cookie). */
export function SeedProvider({ seed, children }: { seed: string; children: React.ReactNode }) {
  return <SeedContext.Provider value={seed}>{children}</SeedContext.Provider>;
}

/** Seed for a specific element, unique to this viewer. */
export function useSeed(key: string) {
  return `${useContext(SeedContext)}:${key}`;
}
