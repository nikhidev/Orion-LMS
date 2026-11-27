export default {
  output: "standalone",
  devIndicators: false,
  distDir: process.env.NEXT_BUILD_DIR ?? ".next",
  async rewrites() {
    return [{ source: "/api/v1/:path*", destination: (process.env.ORION_API_URL ?? "http://127.0.0.1:43881") + "/api/v1/:path*" }];
  },
};
