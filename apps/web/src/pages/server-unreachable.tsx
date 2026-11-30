import type { GetServerSideProps } from 'next';
import Head from 'next/head';
import { ServerUnreachable } from '@/components/server-unreachable';

// The setup gate rewrites here (URL kept) when it can't reach the api. It is a Pages Router page
// because only there can a page answer a status of its own: HTTP 503, not 200.
export const getServerSideProps: GetServerSideProps = ({ res }) => {
  res.statusCode = 503;
  res.setHeader('cache-control', 'no-store');
  return Promise.resolve({ props: {} });
};

export default function ServerUnreachablePage() {
  return (
    <>
      <Head>
        <title>Server unreachable · PaperStack</title>
      </Head>
      <ServerUnreachable />
    </>
  );
}
