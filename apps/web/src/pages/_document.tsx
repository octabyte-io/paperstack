import { ThemeScript } from '@paperstack/ui/components/theme-script';
import { Head, Html, Main, NextScript } from 'next/document';

export default function Document() {
  return (
    // The theme script sets classes on <html> before React loads, so React must not manage them.
    <Html lang="en" suppressHydrationWarning>
      <Head>
        <ThemeScript />
      </Head>
      <body>
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
