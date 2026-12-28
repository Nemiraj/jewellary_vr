import os from 'node:os';
import type { NextConfig } from 'next';

function getLocalNetworkHosts(): string[] {
  const hosts = new Set<string>(['localhost', '127.0.0.1']);
  const interfaces = os.networkInterfaces();
  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === 'IPv4' && !entry.internal) {
        hosts.add(entry.address);
      }
    }
  }
  return Array.from(hosts);
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Allow dev assets & HMR when opening the app from your LAN IP (e.g. phone testing)
  allowedDevOrigins: getLocalNetworkHosts(),
  headers: async () => [
    {
      source: '/(.*)',
      headers: [
        {
          key: 'Permissions-Policy',
          value: 'camera=(self), microphone=()',
        },
        {
          key: 'X-Content-Type-Options',
          value: 'nosniff',
        },
      ],
    },
    {
      source: '/mediapipe/wasm/:path*',
      headers: [
        {
          key: 'Cache-Control',
          value: 'public, max-age=31536000, immutable',
        },
      ],
    },
  ],
};

export default nextConfig;
