import { createRequire } from 'node:module';
import { expect, it } from 'vitest';

const nextConfig = createRequire(import.meta.url)('../next.config.js');
const publicUrl = 'https://www.policyengine.org/us/child-poverty-impact-dashboard';
const directVisit = [
  {
    type: 'header',
    key: 'x-forwarded-host',
    value: 'child-poverty-impact-dashboard-sigma\\.vercel\\.app',
  },
];

it('appends permanent direct-host redirects after the legacy redirects', async () => {
  expect(await nextConfig.redirects()).toEqual([
    ...['/', '/report', '/report/results', '/about', '/analyze', '/compare'].map(
      (source) => expect.objectContaining({ source, basePath: false, permanent: false }),
    ),
    {
      source: '/',
      basePath: false,
      has: directVisit,
      destination: publicUrl,
      permanent: true,
    },
    {
      source: '/',
      has: directVisit,
      destination: publicUrl,
      permanent: true,
    },
    {
      source: '/:path*',
      has: directVisit,
      destination: `${publicUrl}/:path*`,
      permanent: true,
    },
  ]);
});
