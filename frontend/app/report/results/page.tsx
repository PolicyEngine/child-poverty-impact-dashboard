import type { Metadata } from 'next';
import ReportResultsPage from './ResultsClient';
import { SHARE_PARAM, SHORT_PARAM, decodeReportConfig } from '@/lib/share-link';
import { upgradeReport } from '@/lib/older-reports';
import { moveReportOutOfQuery } from '@/lib/report-address';
import { reportName, type TitledReport } from '@/lib/report-title';

const DEFAULT_TITLE = 'Report Results';
const DEFAULT_DESCRIPTION =
  'View your child poverty impact report results including poverty reduction, fiscal costs, and distributional analysis from PolicyEngine microsimulation.';

/** Short links and older deep links put the report in the ? part, so they can
 *  unfurl with the actual reform and state instead of a generic page title. */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const params = await searchParams;
  const raw = params[SHARE_PARAM];
  const encoded = typeof raw === 'string' ? raw : undefined;
  let config = encoded ? decodeReportConfig<TitledReport>(encoded) : null;

  // Short share ids (?r=123) resolve through the backend's share store —
  // best-effort, so an unreachable store just yields the generic title.
  const shortRaw = params[SHORT_PARAM];
  const shortId = typeof shortRaw === 'string' ? shortRaw : undefined;
  if (!config && shortId && /^\w{1,20}$/.test(shortId) && process.env.NEXT_PUBLIC_MODAL_CPID_URL) {
    try {
      const resp = await fetch(
        `${process.env.NEXT_PUBLIC_MODAL_CPID_URL}/share/${encodeURIComponent(shortId)}`,
        { next: { revalidate: 3600 } },
      );
      if (resp.ok) {
        config = ((await resp.json()) as { config: TitledReport }).config;
      }
    } catch {
      // generic title fallback
    }
  }

  const name = config && reportName(upgradeReport(config));
  const title = name ? `${name.where}: ${name.reforms}` : DEFAULT_TITLE;
  const description = name
    ? `Child poverty impact of ${name.reforms} in ${name.where} — poverty reduction, fiscal cost, and distributional effects from PolicyEngine microsimulation.`
    : DEFAULT_DESCRIPTION;

  return {
    title,
    description,
    openGraph: { title, description },
    twitter: { card: 'summary', title, description },
    robots: {
      index: false,
      follow: true,
    },
  };
}

export default function Page() {
  return (
    <>
      {/* Before Analytics starts, and before the page reads the address. */}
      <script dangerouslySetInnerHTML={{ __html: `(${moveReportOutOfQuery})()` }} />
      <ReportResultsPage />
    </>
  );
}
