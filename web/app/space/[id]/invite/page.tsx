"use client";

import { Suspense } from "react";
import { useParams } from "next/navigation";
import { Invite } from "@/components/space/Invite";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  return (
    <Suspense>
      <Invite id={id} />
    </Suspense>
  );
}
