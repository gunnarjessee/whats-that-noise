import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactCompiler: true,
  // Enable static export for static site generation
  output: 'export',
};

export default nextConfig;
