import type { Metadata } from 'next';
import Link from 'next/link';
import StateRates from '@/components/StateRates';

export const metadata: Metadata = {
  title: 'About & Methodology',
  description:
    'Learn about the methodology, data sources, and available policy reforms in the Child Poverty Impact Dashboard powered by PolicyEngine microsimulation.',
  alternates: {
    canonical: '/about',
  },
  openGraph: {
    title: 'About & Methodology | Child Poverty Impact Dashboard',
    description:
      'Learn about the methodology, data sources, and available policy reforms in the Child Poverty Impact Dashboard powered by PolicyEngine microsimulation.',
    url: '/about',
  },
};

/** National results on the October 17 and December 19, 2026 releases, both on
 * PolicyEngine US 2.147.3. A record of that update: later updates add their own. */
const JANUARY_2027_RESULTS = [
  ['Children, against the Census Bureau’s estimate', '11% too many', 'within 0.2%'],
  ['Child poverty, 2024', '12.4%', '10.5%'],
  ['Child poverty, 2026', '14.9%', '12.8%'],
  ['$1,000 per child, 2024: cost', '$80.7 billion', '$72.5 billion'],
  ['$1,000 per child, 2024: children lifted out of poverty', '1.5 million', '1.3 million'],
  ['$1,000 per child, 2024: cut in child poverty', '14.6%', '17.5%'],
  ['State child credits, median against official figures', '40% above', '15% above'],
  ['State EITCs, median against official figures', '8% above', '11% above'],
] as const;

export default function AboutPage() {
  return (
    <article className="max-w-4xl mx-auto space-y-8">
      <div>
        <Link
          href="/"
          className="text-pe-gray-500 hover:text-pe-teal-600 text-sm mb-2 inline-flex items-center gap-1"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
          Back to Home
        </Link>
      </div>
      <div className="text-center">
        <h1 className="text-3xl font-bold text-gray-900 mb-2">About the Dashboard</h1>
        <p className="text-gray-600">
          Understanding the methodology and data behind our policy analysis
        </p>
      </div>

      <section className="card" aria-labelledby="overview-heading">
        <h2 id="overview-heading" className="section-title">Overview</h2>
        <p className="text-gray-700 leading-relaxed">
          The Child Poverty Impact Dashboard lets you model policy reforms in any of the 50 US
          states or the District of Columbia. Each report you build covers one state. The
          dashboard uses PolicyEngine&apos;s open-source
          microsimulation model to estimate the effects of various policy changes on child
          poverty rates, fiscal costs, and income distribution.
        </p>
      </section>

      <section className="card" aria-labelledby="reforms-heading">
        <h2 id="reforms-heading" className="section-title">Available Policy Reforms</h2>
        <div className="space-y-4">
          <div>
            <h3 className="font-semibold text-gray-800">Federal Child Tax Credit (CTC)</h3>
            <p className="text-gray-600">
              Choose the 2021 expanded CTC, the American Family Act or a custom federal CTC.
              Start with the selected year’s credit and change the amount per child, top age,
              earnings threshold, phase-in rate, refundable maximum, phase-out thresholds by
              filing status and phase-out rate. Full refundability removes the earnings test.
              State matches tied to the current federal CTC follow these changes.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">Federal Earned Income Tax Credit (EITC)</h3>
            <p className="text-gray-600">
              Choose the Tax Cuts for Workers Act for workers without qualifying children,
              the Working Parents Tax Relief Act for parents of children under 4, or both.
              A custom federal EITC replaces these presets. Adjust the maximum, phase-in rate,
              phase-out start and phase-out rate by number of qualifying children, plus the
              minimum and maximum ages for workers without qualifying children. State matches
              tied to the current federal EITC follow these changes.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">SNAP Modifications</h3>
            <p className="text-gray-600">
              Raise the gross income limit, remove the federal net income test, and
              change the minimum benefit and the earned-income deduction.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">Child Allowance</h3>
            <p className="text-gray-600">
              Create child allowance programs with various amounts, age eligibility,
              and optional income phaseouts.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">Universal Basic Income</h3>
            <p className="text-gray-600">
              Pay every person, including adults without children. Set separate amounts for
              people under 18, ages 18 to 64, and 65 and older, with an optional income
              phaseout. You can&apos;t combine it with the child allowance. Poverty results
              still cover children only.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">State CTCs</h3>
            <p className="text-gray-600">
              Adjust the existing Child Tax Credits in 15 states, restore DC&apos;s
              repealed credit, or revive Idaho&apos;s expired credit. You can model
              Rhode Island&apos;s new credit
              starting in 2027. Each state&apos;s controls differ: they can include
              amounts, age limits, phase-outs, and refundability. To model a new payment
              for children in any state, use the child allowance. Arizona&apos;s credit for
              dependents is under Dependent Exemptions &amp; Credits.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">State EITCs</h3>
            <p className="text-gray-600">
              Adjust the existing Earned Income Tax Credits in 32 states and DC (match
              rates, refundability, structured credits like Washington&apos;s WFTC and
              Minnesota&apos;s Working Family Credit), or create a refundable credit in 10
              states: Alabama, Arizona, Arkansas, Georgia, Idaho, Kentucky, Mississippi,
              North Carolina, North Dakota, and West Virginia. There is no state EITC
              control for Alaska, Florida, Nevada, New Hampshire, South Dakota, Tennessee,
              Texas, and Wyoming.
            </p>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800">Dependent Exemptions & Credits</h3>
            <p className="text-gray-600">
              Adjust or eliminate the dependent exemptions, deductions, and credits in
              30 states (including amounts that step down as income rises) and, in most of
              them, target the change by the dependent&apos;s age. In North Carolina and Utah, the only option is to eliminate
              them. In Maryland and Ohio, the same exemption also covers the taxpayer and
              spouse, so changing it can change theirs too. Maine&apos;s
              dependent exemption credit is its child tax credit and is under State CTCs.
              Idaho&apos;s grocery credit has its own controls.
            </p>
          </div>
        </div>
        <p className="text-gray-600 mt-4">
          PolicyEngine&apos;s{' '}
          <a
            href="https://www.policyengine.org/us/state-eitcs-ctcs"
            target="_blank"
            rel="noopener noreferrer"
            className="text-pe-teal-500 hover:underline"
          >
            state EITCs and CTCs map
          </a>{' '}
          estimates what existing state credits cost, and the report builder summarizes
          the programs in the state you pick.
        </p>
      </section>

      <section className="card" aria-labelledby="methodology-heading">
        <h2 id="methodology-heading" className="section-title">Methodology</h2>
        <div className="space-y-4 text-gray-700">
          <p>
            <strong>Data Source:</strong> The dashboard runs on the local-area arm of{' '}
            <a href="https://github.com/PolicyEngine/microcosm" className="text-pe-teal-500 hover:underline">Microcosm</a>,
            PolicyEngine&apos;s calibrated national microdata (
            <a href="https://huggingface.co/datasets/policyengine/populace-us" className="text-pe-teal-500 hover:underline">policyengine/populace-us</a>
            ): about 1.9 million households from two Census Bureau surveys, the Current
            Population Survey, which carries detailed program and tax information, and
            the 2024 American Community Survey, which adds many more households in each
            area. We weight them to match about 17,900 published totals: IRS tax
            statistics by state and county (including the federal Child Tax Credit and
            EITC), SNAP benefits and caseloads, Medicaid enrollment, people receiving
            Marketplace premium tax credits, Supplemental Security Income (SSI)
            recipients and federal payments, and Census Bureau counts of households and
            of people by state (including by age), county, and congressional district.
            One file covers all 50 states and DC, split into one file per state so each analysis
            simulates exactly the selected state&apos;s households. Both the dataset
            release and the PolicyEngine US model version are pinned per deployment
            (shown at the backend&apos;s health endpoint) and bumped deliberately.
          </p>
          <p>
            <strong>Microsimulation:</strong>{' '}PolicyEngine&apos;s open-source tax-benefit
            model computes federal and state taxes and benefit programs for every
            household under current law and under your reform. The overall impacts are
            the differences between those two simulations for the analysis year. The Impact
            by provision table scores reforms in groups, in a fixed order, so each
            group&apos;s cost depends on the groups scored before it.
          </p>
          <p>
            <strong>Poverty Measurement:</strong>{' '}We use the Supplemental Poverty Measure
            (SPM), which accounts for geographic cost-of-living differences, taxes, and
            the value of government benefits. Statewide results use the threshold for each
            household&apos;s county; the Household tab uses the national threshold,
            because it doesn&apos;t ask for a county. State child-SPM rates can differ
            substantially from the Census Bureau&apos;s published state figures, in either
            direction; see Validation below.
          </p>
          <p>
            <strong>Fiscal Cost:</strong> The cost is the change in federal income tax,
            state income tax, and benefit spending between current law and your reform.
            The State total includes the child allowance and the universal basic income,
            and the Federal total includes other benefit changes. The cost tables leave out rows where neither the federal
            nor the state change exceeds $1 million.
          </p>
        </div>
      </section>

      <section className="card" aria-labelledby="validation-heading">
        <h2 id="validation-heading" className="section-title scroll-mt-24">Validation</h2>
        <div className="space-y-4 text-gray-700">
          <p>
            The weighted dataset lands within 10% of its target for 98% of the published totals we
            weight it to. In our audit, each state&apos;s total population and its
            number of children are within 0.2% of the Census Bureau&apos;s July 2024
            estimates. Each release is also scored against benchmarks it was{' '}
            <em>not</em>{' '}calibrated to, published on PolicyEngine&apos;s calibration
            dashboard.
          </p>
          <p>
            <strong>State child poverty:</strong>{' '}we compare each state&apos;s simulated
            child SPM rate with the{' '}
            <a
              href="https://www.census.gov/library/publications/2026/demo/p60-290.html"
              target="_blank"
              rel="noopener noreferrer"
              className="underline"
            >
              2023–25 average that the Census Bureau publishes
            </a>{' '}
            for that state from the Current Population Survey. We don&apos;t fit our data to
            poverty rates, and the two are measured differently. Both estimates calculate
            taxes. For benefits such as SNAP, the Census Bureau relies mainly on what
            families report to its survey, while we calculate them from program rules
            and weight families to match published totals. For 2024, the middle of those
            years, we estimate that 10.5% of children nationally are in SPM poverty,
            against 13.5% in the Census Bureau&apos;s figures. Most of that gap comes from
            our weights: with the Census Bureau&apos;s own household weights, the same data
            would show higher rates nationally and in most states, including California and
            New York, and a lower one in Georgia. The reason is how we fit the data:
            matching official totals, mainly for tax credits and age groups, moved weight
            away from poor families. So our rates are probably too low in many states. The
            table shows every state.
          </p>
          <StateRates />
          <p>
            <strong>Percentage cuts in child poverty:</strong>{' '}where our starting rate is
            too low, the percentage cut in child poverty is probably too large. For a flat
            $1,000 per child in 2024, our data shows a 17.5% cut nationally. When we add the
            same payment to incomes in the Census Bureau&apos;s 2023–25 survey, the cut is
            about 14%. The payment lifts about the same number of children out of poverty
            nationally, 1.3 million against 1.4 million, but our number for a single state
            can be well off in either direction.
          </p>
          <p>
            <strong>State credit costs (2026 vs official outlays):</strong>{' '}state EITC
            totals land at a median 11% above official figures (20 of 28 states within
            ±25%). State CTC totals vary more: 7 of 14 land within ±25% of official
            outlays, with a median of 15% above. The model counts every eligible family
            as claiming refundable child credits, while fewer filers with little or no
            tax liability claim them in practice. Some credits also shrink in 2026,
            such as Colorado&apos;s, and several benchmarks predate recent program
            restructures.
          </p>
          <h3 className="font-semibold text-gray-800">Changelog</h3>
          <p>
            <strong>Data update (January 4, 2027):</strong>{' '}the dashboard moved from
            the October 17 to the December 19, 2026 release of the same dataset.
            PolicyEngine US stays at 2.147.3. The new release is also weighted to the Census
            Bureau&apos;s population estimates by age in each state. The October release
            counted too many children, 22% more than the Census Bureau estimates in New York,
            so it overstated what a credit for every child would cost. The new release&apos;s
            Current Population Survey incomes come from 2023 to 2025, where the October
            release&apos;s came from 2022 to 2024. Neither release adjusts them to 2024.
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="text-left text-gray-600 mb-2">
                Main results before and after the January 4, 2027 update. The $1,000 per child
                is a flat payment added to each family&apos;s income, with no other change.
              </caption>
              <thead>
                <tr className="border-b border-gray-200 text-left">
                  <th scope="col" className="py-2 pr-4">Result</th>
                  <th scope="col" className="py-2 pr-4 text-right">Before</th>
                  <th scope="col" className="py-2 text-right">After</th>
                </tr>
              </thead>
              <tbody>
                {JANUARY_2027_RESULTS.map(([result, before, after]) => (
                  <tr key={result} className="border-b border-gray-100">
                    <th scope="row" className="py-1 pr-4 font-normal text-left">{result}</th>
                    <td className="py-1 pr-4 text-right">{before}</td>
                    <td className="py-1 text-right">{after}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p>
            These changes reflect new data and weights, not a fall in poverty. Our 2024
            poverty rate moved further from the Census Bureau&apos;s 13.5%. In 41 of 51
            states, counting the District of Columbia, the 2026 rate moved by more than a
            percentage point (see the table above), though in most of them the change is
            within sampling error. The typical state&apos;s 90% sampling margin is now about
            ±1.7 percentage points, down from ±5.0. It covers sampling only, not errors from
            the weights. Saved links now show results from the new release, so figures
            quoted before the update can differ.
          </p>
          <p>
            <strong>Data and model update (mid-December 2026):</strong> the dashboard
            moved to the October 2026 release of the same dataset and to PolicyEngine
            US 2.147.3. The updated model projects child poverty rising from 2024 to
            2026, where the earlier version held it flat, so 2026 baseline child
            poverty is higher (14.9% nationally, up from 13.1%). Results from before
            the update are not comparable.
          </p>
          <p>
            <strong>Dataset transition (August 2026):</strong> the dashboard moved from
            an earlier 57,000-household file to a 1.6-million-household dataset
            with exactly-calibrated federal credit surfaces. Reform impacts
            changed with the recalibration, generally toward smaller, better-anchored
            poverty effects (the earlier file concentrated credit-responsive households
            too heavily), so results predating the switch are not comparable.
          </p>
        </div>
      </section>

      <section className="card" aria-labelledby="metrics-heading">
        <h2 id="metrics-heading" className="section-title">Key Metrics</h2>
        <div className="grid md:grid-cols-2 gap-6">
          <div>
            <h3 className="font-semibold text-gray-800 mb-2">Poverty Impact</h3>
            <ul className="list-disc list-inside text-gray-600 space-y-1">
              <li>Child poverty rate (ages 0-17)</li>
              <li>Young child poverty rate (ages 0-3)</li>
              <li>Deep child poverty rate (below 50% of poverty line)</li>
              <li>Net number of children lifted out of poverty</li>
            </ul>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800 mb-2">Fiscal Metrics</h3>
            <ul className="list-disc list-inside text-gray-600 space-y-1">
              <li>Total annual cost</li>
              <li>Federal vs. state cost breakdown</li>
              <li>Cost by provision or program</li>
            </ul>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800 mb-2">Distribution</h3>
            <ul className="list-disc list-inside text-gray-600 space-y-1">
              <li>Average household gain by income decile</li>
              <li>Average household gain for all residents and for the bottom 50%</li>
              <li>Percent of residents gaining/losing</li>
            </ul>
          </div>
          <div>
            <h3 className="font-semibold text-gray-800 mb-2">State and District Detail</h3>
            <ul className="list-disc list-inside text-gray-600 space-y-1">
              <li>Statewide impacts for the state you choose</li>
              <li>
                Congressional-district impacts (119th Congress boundaries and
                representatives; average net income change per resident and share
                gaining, without district child poverty)
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section className="card" aria-labelledby="limitations-heading">
        <h2 id="limitations-heading" className="section-title">Limitations</h2>
        <ul className="list-disc list-inside text-gray-600 space-y-2">
          <li>
            <strong>Static Analysis:</strong> The model does not account for behavioral
            responses to policy changes (e.g., changes in labor supply).
          </li>
          <li>
            <strong>Administrative Costs:</strong> Fiscal estimates do not include
            administrative costs of implementing new programs.
          </li>
          <li>
            <strong>Take-up Rates:</strong> Most state child credits have no take-up
            rate in the model, so it counts every eligible family as claiming them.
            Fewer filers with little or no tax liability claim them in practice (see
            Validation), so the model can overstate what these credits cost and pay.
          </li>
          <li>
            <strong>SSI:</strong>{' '}We weight the dataset to match SSI recipients and
            federal payments in each state, but not recipients&apos; ages. Before final
            weighting, it held about half as many children on SSI as the Social
            Security Administration counts, so treat deep-poverty results and reforms
            interacting with SSI with caution.
          </li>
          <li>
            <strong>Family Income and Property Tax:</strong>{' '}The dataset assigns
            some families&apos; income to a child or other dependent by mistake, which
            can change the credits we calculate for them. It records no property tax for
            many homeowners, so property tax credits can come out too small.
          </li>
          <li>
            <strong>Family Types and Tax-Record Incomes:</strong>{' '}In the dataset, about
            42% of children live in homes without a married couple, against about 33% in
            the Census Bureau&apos;s American Community Survey. Fewer children live in
            families with four or more children than the Census Bureau counts. Results are
            less certain for families that size and for credits that depend on marriage.
            Some incomes come from a sample of 2015 tax returns that has been raised only
            to 2021 levels, so they are probably too low.
          </li>
          <li>
            <strong>State-Level Precision:</strong> We compare state poverty{' '}
            <em>levels</em>{' '}with Census&apos;s estimates and don&apos;t fit our data to
            them (see Validation). Small states carry additional sampling noise, and in
            some of them one sampled household can account for most of a reform&apos;s
            poverty impact.
          </li>
        </ul>
      </section>

      <section className="card" aria-labelledby="credits-heading">
        <h2 id="credits-heading" className="section-title">Credits</h2>
        <p className="text-gray-700">
          This dashboard is built by <a href="https://policyengine.org" className="text-pe-teal-500 hover:underline">PolicyEngine</a>,
          a nonprofit organization that builds open-source tools to analyze public policy.
          The underlying microsimulation model, PolicyEngine US, is available on{' '}
          <a href="https://github.com/PolicyEngine/policyengine-us" className="text-pe-teal-500 hover:underline">GitHub</a>.
        </p>
      </section>
    </article>
  );
}
