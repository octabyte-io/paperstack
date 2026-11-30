import path from 'node:path';
import type { NextConfig } from 'next';

/**
 * Every page's own Content-Security-Policy (ADR 0108): no other site may frame the web app, and it
 * frames only its own address (plugin screens). It doesn't limit the app's own scripts.
 */
const webPolicy = "frame-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'";

// No rewrites and no `env`: the api address is a runtime setting read by the forwarding handler.
const nextConfig: NextConfig = {
  output: 'standalone',
  transpilePackages: [
    '@paperstack/core-license',
    '@paperstack/third-party-notices',
    '@paperstack/ui',
  ],
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  headers: () =>
    Promise.resolve([
      // Not under /api, whose answers carry the api's own headers (the plugin frame page among them).
      {
        source: '/:path((?!api(?:/|$)).*)',
        headers: [{ key: 'Content-Security-Policy', value: webPolicy }],
      },
      // The verify and set-new-password pages are opened from an email: where the user came from
      // stays with them.
      { source: '/verify-email', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
      { source: '/reset-password', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }] },
    ]),
};

export default nextConfig;
