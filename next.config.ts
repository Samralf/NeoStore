import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'Content-Security-Policy', value: "default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self' https://accounts.google.com https://oauth2.googleapis.com" },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  async headers() {
    // Only public shopping pages load the Google tag, after explicit consent.
    const csp = securityHeaders[0];
    const shopPolicy = {
      key: csp.key,
      value: csp.value.replace("script-src 'self' 'unsafe-inline';",
        "script-src 'self' 'unsafe-inline' https://www.googletagmanager.com;")
        + ' https://www.googletagmanager.com https://*.google-analytics.com https://*.analytics.google.com',
    };
    return [
      { source: '/:path*', headers: securityHeaders },
      ...['/', '/product/:id', '/privacy'].map(source => ({source,headers:[shopPolicy]})),
    ];
  },
};

export default nextConfig;
