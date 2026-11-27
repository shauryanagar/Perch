"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { StudyScreen } from "@/components/StudyScreen";

export default function StudyPage() {
  const { ready, user, signOut } = useAuth();
  const router = useRouter();

  // Not signed in, or never named their bird: back to the branch at the start.
  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);

  if (!hasProfile(user)) return null;

  return <StudyScreen user={user} onSignOut={signOut} />;
}
