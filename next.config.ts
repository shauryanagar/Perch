import os from "node:os";
import type { NextConfig } from "next";

// Allow LAN and *.local origins when testing on mobile devices.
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
  // sql.js imports fs in its Node branch, unused in the browser.
  turbopack: {
    resolveAlias: {
      fs: { browser: "./lib/empty.ts" },
    },
  },
};

export default nextConfig;
