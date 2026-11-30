import '@fontsource-variable/inter';
import '@paperstack/ui/globals.css';
import type { AppProps } from 'next/app';

// The Pages Router serves only the server-unreachable and being-restored pages (see there), which
// answer 503; everything else is the App Router.
export default function App({ Component, pageProps }: AppProps) {
  return <Component {...pageProps} />;
}
