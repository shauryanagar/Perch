"use client";

import { useParams } from "next/navigation";
import { FriendLink } from "@/components/space/FriendLink";

export default function Page() {
  const { code } = useParams<{ code: string }>();
  return <FriendLink code={code} />;
}
