import type { Metadata, Viewport } from 'next';
import { THEME_KEY } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'Bealach: which train gets you there',
  description:
    'Live Irish Rail, DART and commuter departures that actually stop at your station, with arrival times, plus every train on a live map. Free and open source.',
  icons: { icon: '/icon.svg' },
  // Opened from the home screen, it runs full screen like an app.
  appleWebApp: { capable: true, title: 'Bealach', statusBarStyle: 'default' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f5f7' },
    { media: '(prefers-color-scheme: dark)', color: '#000000' },
  ],
  // The map handles pinch zoom itself.
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // The inline script sets data-theme before hydration, so React is told not to mind.
    <html lang="en-IE" suppressHydrationWarning>
      <head>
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
