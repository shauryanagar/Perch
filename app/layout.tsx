import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import { Nunito, Patrick_Hand } from "next/font/google";
import { SeedProvider } from "@/lib/seed";
import { AuthProvider } from "@/lib/auth/context";
import { Heartbeat } from "@/components/space/Heartbeat";
import { SEED_COOKIE } from "@/lib/seed-cookie";
import { Background } from "@/components/Background";
import { Snow } from "@/components/Snow";
import "./globals.css";

const nunito = Nunito({ subsets: ["latin"], weight: ["400", "600", "800"], variable: "--font-body" });
const hand = Patrick_Hand({ subsets: ["latin"], weight: "400", variable: "--font-hand" });

const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ??
  (process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : process.env.VERCEL_URL
      ? `https://${process.env.VERCEL_URL}`
      : "http://localhost:3000");

export const metadata: Metadata = {
  metadataBase: new URL(siteUrl),
  title: "perch",
  description: "Studying is better together.",
  openGraph: {
    title: "perch",
    description: "Studying is better together.",
    siteName: "perch",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "perch",
    description: "Studying is better together.",
  },
};

export const viewport: Viewport = {
  themeColor: "#b9c4d7",
  // Lets the bottom bar and onboarding pad for the iPhone home indicator / notch.
  viewportFit: "cover",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const seed = (await cookies()).get(SEED_COOKIE)?.value ?? "perch";

  return (
    <html lang="en" className={`${nunito.variable} ${hand.variable}`}>
      <body>
        <SeedProvider seed={seed}>
          <Background seed={seed} />
          <Snow />
          <AuthProvider>
            <Heartbeat />
            {children}
          </AuthProvider>
        </SeedProvider>
      </body>
    </html>
  );
}
