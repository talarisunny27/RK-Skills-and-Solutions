// app/layout.tsx
import type { Metadata } from 'next';
import './globals.css';
import { getClerkPublicConfig } from './lib/env';
import { Providers } from './providers';
import SyncUser from './components/SyncUser';
import CollegeOnboarding from './components/CollegeOnboarding';

// DM Sans is self-hosted from public/fonts (see the @font-face rules in globals.css) rather than
// fetched from Google Fonts at build time: Google sometimes answers with font URLs that have no
// file extension, which crashes the next/font/google loader in Next 15.2 and fails the build.

export const metadata: Metadata = {
  title: 'RK Skills & Solutions — Campus Placement Leaders',
  description: 'Industry-Aligned CRT & Technical Skills Training',
  icons: {
    icon: "/team/logo.webp",
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const clerkConfig = getClerkPublicConfig();

  return (
    <html lang="en">
      <head>
        <meta name="theme-color" content="#060913" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="preload" href="/fonts/dm-sans-latin.woff2" as="font" type="font/woff2" crossOrigin="" />
      </head>
      <body className="antialiased bg-[#060913] text-[#EAF2FF] min-h-screen">
        <Providers clerkConfig={clerkConfig}>
          <SyncUser />
          <CollegeOnboarding />
          {children}
        </Providers>
      </body>
    </html>
  );
}
