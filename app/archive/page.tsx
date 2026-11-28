"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { ArchiveScreen } from "@/components/ArchiveScreen";

export default function ArchivePage() {
  const { ready, user, signOut } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);

  if (!hasProfile(user)) return null;

  return <ArchiveScreen user={user} onSignOut={signOut} />;
}
