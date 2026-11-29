"use client";

import { createContext, useContext } from "react";



const SeedContext = createContext("perch");

export function SeedProvider({ seed, children }: { seed: string; children: React.ReactNode }) {
  return <SeedContext.Provider value={seed}>{children}</SeedContext.Provider>;
}

export function useSeed(key: string) {
  return `${useContext(SeedContext)}:${key}`;
}
