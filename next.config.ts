import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Build failures are the point. Never ship a build that skipped these.
  typescript: { ignoreBuildErrors: false },
  eslint: { ignoreDuringBuilds: false },
  // Prisma must not be bundled into the server runtime; it loads native engines.
  serverExternalPackages: ['@prisma/client'],
};

export default nextConfig;
