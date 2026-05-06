import type { Metadata } from 'next';
import { EB_Garamond, Work_Sans, Special_Elite } from 'next/font/google';
import './globals.css';

const ebGaramond = EB_Garamond({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  style: ['normal', 'italic'],
  variable: '--font-serif',
});

const workSans = Work_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  variable: '--font-label',
});

const specialElite = Special_Elite({
  subsets: ['latin'],
  weight: '400',
  variable: '--font-typewriter',
});

export const metadata: Metadata = {
  title: 'pneuma',
  description: 'send a note to a thermal printer, from anywhere in the world',
  icons: {
    icon: '/favicon.png',
  },
  openGraph: {
    title: 'pneuma',
    description: 'send a note to a thermal printer, from anywhere in the world',
    url: 'https://pneuma.mhdempsey.xyz',
    siteName: 'pneuma',
    images: [
      {
        url: 'https://pneuma.mhdempsey.xyz/og.png',
        width: 1200,
        height: 630,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'pneuma',
    description: 'send a note to a thermal printer, from anywhere in the world',
    images: ['https://pneuma.mhdempsey.xyz/og.png'],
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${ebGaramond.variable} ${workSans.variable} ${specialElite.variable}`}>
      <body>{children}</body>
    </html>
  );
}
