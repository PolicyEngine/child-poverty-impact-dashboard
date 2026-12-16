import { redirect } from 'next/navigation';

// Old links to /compare land on the report wizard, which covers one state per
// report.
export default function Page() {
  redirect('/report');
}
