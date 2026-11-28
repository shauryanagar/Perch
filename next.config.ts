import os from "node:os";
import type { NextConfig } from "next";

/**
 * Testing on a phone: the dev server is reached at this Mac's Wi-Fi address
 * (e.g. 10.0.0.12), which Next blocks by default. Allow this machine's own
 * LAN addresses and its Bonjour name (something.local), nothing else.
 */
const lanHosts = Object.values(os.networkInterfaces())
  .flat()
  .filter((n): n is os.NetworkInterfaceInfo => !!n && n.family === "IPv4" && !n.internal)
  .map((n) => n.address);

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  reactStrictMode: true,
  images: { unoptimized: true },
  allowedDevOrigins: [...lanHosts, "*.local"],
  // sql.js (reading Anki decks, lib/deck/apkg.ts) has a Node path that asks for fs; the browser never takes it.
  turbopack: {
    resolveAlias: {
      fs: { browser: "./lib/empty.ts" },
    },
  },
};

export default nextConfig;
