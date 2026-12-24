# Child Poverty Impact Dashboard

A specialized analytical interface for modeling and comparing policy reforms across all 50 US states and DC, with focus on child poverty reduction.

## Features

### Policy Reforms

Custom federal credits start at current law for 2026, 2027 or 2028. The
dashboard sends only changed parameters. A state match based on the current
federal credit follows the change, subject to the state's own rules. A match
based on an earlier year's schedule can stay the same. The
[federal credit reference](frontend/FEDERAL_CREDITS.md) lists every control,
its PolicyEngine parameter and its default for each year.

- **Custom federal CTC** replaces either CTC preset (the 2021 expansion or
  the American Family Act). Set the annual amount per child, oldest eligible
  age, earnings threshold, phase-in rate, refundable maximum, phase-out
  thresholds by filing status and phase-out rate. Full refundability removes
  the earnings test and refund cap. The base credit has one child amount.
  The model's separate under-six amount requires the 2021 phase-out rules.
- **Custom federal EITC** replaces the Tax Cuts for Workers Act and Working
  Parents Tax Relief Act presets, which can also be used together. Set the
  maximum, phase-in rate, phase-out start and phase-out rate separately for
  zero, one, two or three or more qualifying children. Joint filers keep
  their current-law addition to the phase-out start. The age limits apply
  to workers without qualifying children, including students.
- **Restore 2021 expanded CTC** (federal): $3,600 for children under 6,
  $3,000 for ages 6–17, fully refundable, with the ARPA phase-out
  structure (`gov.irs.credits.ctc.amount.arpa`,
  `…refundable.fully_refundable`, `…phase_out.arpa.in_effect`).
- **Child allowance** (federal, available in every state): annual cash
  payment per child across three composable age tiers — under 1, ages 1–5,
  and ages 6 up to an adjustable cutoff (under 18 or under 19) — via the
  ubi_center basic income (`gov.contrib.ubi_center.basic_income`). Set the
  three amounts equal for a flat allowance, or any tier to $0 to drop it.
  An optional **AGI phase-out** (toggle + rate + thresholds by filing
  status, via `…basic_income.phase_out`) income-tests it into a CTC-style
  credit — so states with no CTC can use this rather than a bespoke one.
- **Universal basic income** (available in every state): annual cash payment
  to every person, adults without children included, via the same ubi_center
  basic income. Three amounts: under 18, ages 18-64, and 65 and over, plus the
  same optional AGI phase-out. It can't be combined with the child allowance,
  because both set the same parameters. Poverty results still cover children.
- **State EITC** (40 states + DC): adjustable match rate as a percentage
  of the federal EITC; creates, expands, or converts-to-refundable
  depending on the state's current law.
- **State CTC** controls vary by state. When the selected state has a
  Child Tax Credit, its existing parameters — credit amount, age limit,
  and phase-out (threshold(s)/rate) — appear as typed input boxes so the
  credit can be modified. Only parameters you change from current law are
  sent, so an unmodified selection is a no-op.
  - **OK** uses the larger of its federal CTC and dependent care credit
    matches. **IL** bases its credit on the state EITC.
  - **CA** (young children), **GA**, **MD**, **MN**, **OR**, **UT** and **VT**
    have flat amounts.
  - Income-bracketed amount (per-tier inputs): **CO**, **NE**, **NJ**, **NM**.
  - **NY** (Empire State Child Credit): by-age amounts + phase-out by
    filing status. Its 2025–2027 structure reverts after 2027, so for
    analysis years 2028+ there's an **"extend"** toggle — on keeps the
    age-based credit, off reverts to the regular 33%-of-federal credit.

  States with no current-law CTC can use the federal child allowance above
  instead. DC and Idaho have options to restore expired or repealed credits.

**Fully wired**: SNAP reforms (gross income limit, net income test,
minimum benefit, earned-income deduction) are live, adjustable levers.

### Results Display
- Fiscal costs (federal and state)
- Child poverty impact (overall and ages 0-3)
- Distributional effects by income decile
- State-by-state comparisons

## Architecture

```
child-poverty-impact-dashboard/
├── frontend/                 # Next.js + ui-kit (Vercel)
│   ├── app/                 # App-router pages
│   ├── components/          # React components (wizard, header, charts)
│   ├── data/                # Static state programs + EITC reform JSON
│   └── lib/                 # API clients + state-programs registry
├── scripts/
│   └── modal_cpid_endpoint.py  # Modal-hosted compute backend
└── tests/                   # Python checks against the pinned policyengine-us
```

The production frontend on Vercel has no Python runtime — heavy
microsimulation work goes to **Modal** via the spawn-and-poll endpoint
in `scripts/modal_cpid_endpoint.py`. Static lookups (state programs,
reform options, EITC paths) live as JSON in `frontend/data/` so the
wizard can render reform options without any backend hop.

## Deploying the Modal backend

```bash
modal deploy scripts/modal_cpid_endpoint.py
```

Modal prints a persistent URL. Set it as `NEXT_PUBLIC_MODAL_CPID_URL`
on the Vercel project (Production + Preview) and in
`frontend/.env.local` for dev. The frontend has no other backend: without
the variable, statewide and household results report an error.

The Modal image pins `policyengine-us==2.147.3` (with
`policyengine-core==3.49.19` and `spm-calculator==1.1.0`) for
reproducibility. Bump the versions in `scripts/modal_cpid_endpoint.py`,
`pyproject.toml` and `.github/workflows/ci.yml` together, bump
`CPID_BUILD_REV`, and redeploy when we want to refresh. Later
policyengine-us releases add Medicaid medically needy work that makes
statewide reports up to twice as slow, so re-time a California report
before bumping past 2.147.3.

Each report compares the reform with a current-law baseline that is the
same for every report in a state and year. The backend stores those
baselines on the `cpid-baseline-cache` Modal Volume, keyed by
`CPID_BUILD_REV`, and builds only the reform simulation per report. A
missing entry is computed on first use. Before a deploy that bumps
`CPID_BUILD_REV`, fill the cache from the commit you are about to deploy.
This runs in a temporary app, so it also tries the image and the slices
without touching the live site:

```bash
modal run scripts/modal_cpid_endpoint.py::warm_baselines --years 2026,2027,2028
```

CI checks everything against the pinned version, so it stays green while
PolicyEngine's model moves on. The weekly "policyengine-us drift" workflow
(`.github/workflows/pe-us-drift.yml`) runs the same current-law checks
against the latest release and keeps one issue, labeled
`policyengine-us drift`, listing every value CPID shows as current law
that the latest release changed, and any parameter path it no longer has.
That issue is the cue to bump the pin.

## Installation

### Quick Start (Recommended)
```bash
make install    # Install all dependencies
make dev        # Start the frontend
```

### Manual Installation

#### Python (tests and scripts)
```bash
uv venv
source .venv/bin/activate
uv pip install -e ".[dev]"
```

#### Frontend
```bash
cd frontend
bun install
```

### Available Make Commands
```bash
make install          # Install all dependencies (Python + frontend)
make install-python   # Install the Python environment only
make install-frontend # Install frontend only
make dev              # Run the frontend (port 3000)
make test             # Run the Python tests
make format           # Format code
make clean            # Remove all build artifacts
```

## Development

### Running Tests
```bash
make test
```

### Running the Frontend
```bash
make dev
```

Statewide and household results come from the Modal backend, so set
`NEXT_PUBLIC_MODAL_CPID_URL` in `frontend/.env.local` first (see above).

## Data Sources

- PolicyEngine US microsimulation model
- Current Population Survey (CPS) data
- State-specific tax and benefit parameters

## License

MIT License - see LICENSE file for details.
