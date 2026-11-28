"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasCompletedOnboarding } from "@/lib/auth/types";
import { StudyScreen } from "@/components/StudyScreen";

export default function StudyPage() {
  const { ready, user, signOut } = useAuth();
  const router = useRouter();

  // Not signed in, or still in general onboarding: back to the onboarding sky.
  useEffect(() => {
    if (ready && !hasCompletedOnboarding(user)) router.replace("/");
  }, [ready, user, router]);

  if (!hasCompletedOnboarding(user)) return null;

  return <StudyScreen user={user} onSignOut={signOut} />;
}
