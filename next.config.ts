import type { NextConfig } from 'next';

const config: NextConfig = {
  poweredByHeader: false,
  // Read with fs at runtime (too big to import), so tell the tracer to ship it.
  outputFileTracingIncludes: {
    '/api/stop': ['./data/stops.json'],
    '/api/stops': ['./data/stops.json'],
    '/api/league': ['./data/stops.json'],
    '/api/reliability': ['./data/stops.json'],
  },
  async headers() {
    return [
      {
        // Versioned path (see scripts/copy-maplibre.mjs), so safe to cache forever.
        source: '/maplibre/:path*',
        headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }],
      },
    ];
  },
};

export default config;
