"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/lib/auth/context";
import { hasProfile } from "@/lib/auth/types";
import { LibraryScreen } from "@/components/LibraryScreen";

export default function LibraryPage() {
  const { ready, user, signOut } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (ready && !hasProfile(user)) router.replace("/");
  }, [ready, user, router]);

  if (!hasProfile(user)) return null;

  return <LibraryScreen user={user} onSignOut={signOut} />;
}
