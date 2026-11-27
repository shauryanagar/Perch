"use client";

import { useEffect, useState } from "react";

/** Desktop layout (sidebar + right panel) starts at 1100px, same as the CSS. */
export function useWide(min = 1100) {
  const [wide, setWide] = useState(() => typeof window !== "undefined" && window.matchMedia(`(min-width: ${min}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width: ${min}px)`);
    const on = () => setWide(mq.matches);
    on();
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [min]);
  return wide;
}
