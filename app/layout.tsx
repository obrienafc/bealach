import type { Metadata, Viewport } from 'next';
import { THEME_KEY } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'Bealach: which train gets you there',
  description:
    'Live Irish Rail, DART and commuter departures that actually stop at your station, with arrival times, plus every train on a live map. Free and open source.',
  // Setting icons here turns off Next's app/apple-icon.png convention, so the
  // Apple touch icon is listed too. Safari uses it for Add to Home Screen and
  // Add to Dock, and ignores SVG icons. The 512 px one is for the Mac's Dock.
  icons: {
    icon: '/icon.svg',
    apple: [
      { url: '/apple-touch-icon.png', sizes: '180x180' },
      { url: '/icons/icon-512.png', sizes: '512x512' },
    ],
  },
  // Opened from the home screen, it runs full screen like an app.
  appleWebApp: { capable: true, title: 'Bealach', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f6f3ef' },
    { media: '(prefers-color-scheme: dark)', color: '#0c0c0b' },
  ],
  // The map handles pinch zoom itself.
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The inline script sets data-theme before hydration, so React is told not to mind.
    <html lang="en-IE" suppressHydrationWarning>
      <head>
        {/* Schibsted Grotesk, as on patrickob.me, from Patrick's own font host. */}
        <link rel="preconnect" href="https://glyphyard.patrickob.tech" crossOrigin="" />
        <link rel="stylesheet" href="https://glyphyard.patrickob.tech/css2?family=Schibsted+Grotesk:wght@400..700&display=swap" />
        <script
          dangerouslySetInnerHTML={{
            __html: `try{var t=localStorage.getItem('${THEME_KEY}');if(t==='light'||t==='dark')document.documentElement.dataset.theme=t}catch(e){}`,
          }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
