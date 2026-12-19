import type { MetadataRoute } from 'next';

// Installable from the browser (Add to Home Screen), so a saved journey is one tap away.
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Bealach',
    short_name: 'Bealach',
    description: 'Which train gets you there: live Irish Rail and DART departures that stop at your station.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#0c0c0b',
    theme_color: '#0c0c0b',
    icons: [
      { src: '/icon.svg', sizes: 'any', type: 'image/svg+xml' },
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
