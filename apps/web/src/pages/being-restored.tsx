import type { GetServerSideProps } from 'next';
import Head from 'next/head';
import { BeingRestored } from '@/components/being-restored';

// The page gate rewrites here (URL kept) while the api says PaperStack is being restored. A Pages
// Router page, as only there can a page answer a status of its own: HTTP 503, not 200.
export const getServerSideProps: GetServerSideProps = ({ res }) => {
  res.statusCode = 503;
  res.setHeader('cache-control', 'no-store');
  res.setHeader('retry-after', '30');
  return Promise.resolve({ props: {} });
};

export default function BeingRestoredPage() {
  return (
    <>
      <Head>
        <title>Being restored · PaperStack</title>
      </Head>
      <BeingRestored />
    </>
  );
}
