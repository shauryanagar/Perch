"use client";

import { Suspense } from "react";
import { NewSpace } from "@/components/space/NewSpace";

export default function Page() {
  return (
    <Suspense>
      <NewSpace />
    </Suspense>
  );
}
