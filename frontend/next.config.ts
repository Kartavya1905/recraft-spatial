import type { NextConfig } from "next";

const API = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8600";
const apiOrigin = new URL(API).origin;
const dev = process.env.NODE_ENV !== "production";

// Strict-by-default CSP. 'unsafe-inline' scripts are needed for Next's inline bootstrap without nonces;
// blob: is needed for the in-browser GLB export that <model-viewer> loads for AR.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' blob: data: ${apiOrigin}`,
  `connect-src 'self' blob: data: ${apiOrigin}${dev ? " ws:" : ""}`,
  "font-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(self), xr-spatial-tracking=(self), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
