import '@fontsource-variable/inter';
import '@paperstack/ui/globals.css';
import { ThemeScript } from '@paperstack/ui/components/theme-script';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'PaperStack',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The theme script sets classes on <html> before React loads, so React must not manage them.
    <html lang="en" suppressHydrationWarning>
      <head>
        <ThemeScript />
      </head>
      <body>{children}</body>
    </html>
  );
}
