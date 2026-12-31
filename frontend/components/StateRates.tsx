import rates from '@/data/state-child-poverty.json';
import { US_STATES } from '@/lib/household-types';

const byName = [...rates.states].sort((a, b) =>
  US_STATES[a.state].localeCompare(US_STATES[b.state]),
);

/** Our child poverty rates before and after the last data update, beside the
 * Census Bureau's. The data file names its sources; update both together. */
export default function StateRates() {
  return (
    <details>
      <summary className="cursor-pointer font-medium text-pe-teal-500">
        Child poverty rates by state, before and after the last update
      </summary>
      <div className="overflow-x-auto mt-3">
        <table className="w-full text-sm">
          <caption className="text-left text-gray-600 mb-2">
            Percent of children in poverty under the Supplemental Poverty Measure, current
            law, including children in group quarters. The national rates on this page leave
            those children out, which changes them by less than 0.1 points. The Census Bureau&apos;s figures average 2023 to 2025; the number after ±
            is their 90% margin of error.
          </caption>
          <thead>
            <tr className="border-b border-gray-200 text-left">
              <th scope="col" className="py-2 pr-2 sm:pr-4">State</th>
              <th scope="col" className="py-2 pr-2 sm:pr-4 text-right">Ours, 2024</th>
              <th scope="col" className="py-2 pr-2 sm:pr-4 text-right">Census Bureau, 2023–25</th>
              <th scope="col" className="py-2 pr-2 sm:pr-4 text-right">Ours, 2026</th>
              <th scope="col" className="py-2 text-right">Ours, 2026, before the update</th>
            </tr>
          </thead>
          <tbody>
            {byName.map((r) => (
              <tr key={r.state} className="border-b border-gray-100">
                <th scope="row" className="py-1 pr-2 sm:pr-4 font-normal text-left">{US_STATES[r.state]}</th>
                <td className="py-1 pr-2 sm:pr-4 text-right">{r.now2024.toFixed(1)}</td>
                <td className="py-1 pr-2 sm:pr-4 text-right">{r.census.toFixed(1)} ±{r.censusMargin.toFixed(1)}</td>
                <td className="py-1 pr-2 sm:pr-4 text-right">{r.now2026.toFixed(1)}</td>
                <td className="py-1 text-right">{r.before2026.toFixed(1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
