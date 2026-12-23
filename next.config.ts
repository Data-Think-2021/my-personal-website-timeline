import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  images: { unoptimized: true },
  async rewrites() {
    return [
      { source: "/linkedin_app", destination: "/linkedin_app/index.html" },
      { source: "/linkedin_app/", destination: "/linkedin_app/index.html" },
    ];
  },
};

export default nextConfig;
