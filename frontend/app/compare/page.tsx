import type { Metadata } from 'next';
import { redirect } from 'next/navigation';

export const metadata: Metadata = {
  alternates: {
    canonical: '/report',
  },
};

// Old links to /compare land on the report wizard, which covers one state per
// report.
export default function Page() {
  redirect('/report');
}
