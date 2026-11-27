"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { SpacePage } from "@/components/space/SpacePage";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return (
    <Suspense>
      <SpacePage id={id} />
    </Suspense>
  );
}
