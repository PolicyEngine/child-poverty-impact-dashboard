/** Dump every state's wizard display — the Current Programs summary and
 *  every reform option card with its labels, defaults, and descriptions —
 *  into one markdown doc for the state-by-state pre-launch review.
 *
 *  Run: npm run state-options   (writes docs/state-options-audit.md)
 */
import * as fs from 'fs';
import * as path from 'path';
import {
  allStateCodes,
  getStateProgramsSummary,
  getReformOptionsForState,
  eitcStructured,
  eitcIsAdjustmentFactor,
} from '../lib/state-programs';

const YEAR = 2026;
const lines: string[] = [
  '# State-by-state wizard display audit',
  '',
  `Generated from the option registries at analysis year ${YEAR}. Each`,
  'section shows exactly what the wizard presents for that state: the',
  'Current Programs summary line(s), then every option card with its',
  'adjustable parameters (label, current-law default, range, unit) and',
  'descriptions. Review order: summary accuracy first, then card names,',
  'then parameter defaults vs the actual statute.',
  '',
];

const pct = (v: number | undefined) =>
  v == null ? '?' : `${(v * 100).toFixed(0)}%`;

type StateOptions = NonNullable<ReturnType<typeof getReformOptionsForState>>;
type OptionGroup = keyof Pick<
  StateOptions,
  | 'ctc_options'
  | 'eitc_options'
  | 'dependent_exemption_options'
  | 'grocery_credit_options'
  | 'snap_options'
  | 'child_allowance_options'
  | 'basic_income_options'
  | 'federal_options'
>;

// Every tab in the wizard.
const GROUPS: Array<[string, OptionGroup]> = [
  ['State CTC options', 'ctc_options'],
  ['State EITC options', 'eitc_options'],
  ['Dependent exemption options', 'dependent_exemption_options'],
  ['Grocery credit options', 'grocery_credit_options'],
  ['SNAP options', 'snap_options'],
  ['Child allowance options', 'child_allowance_options'],
  ['Basic income options', 'basic_income_options'],
  ['Federal options', 'federal_options'],
];

const allOptions = allStateCodes()
  .map((code) => getReformOptionsForState(code, YEAR))
  .filter((o): o is StateOptions => o != null);

/** Whether a tab shows the same cards in every state, so one copy will do. */
const sameEverywhere = (key: OptionGroup) =>
  new Set(allOptions.map((o) => JSON.stringify(o[key]))).size === 1;

function writeOptions(title: string, opts: StateOptions[OptionGroup]) {
  if (!opts.length) return;
  lines.push(`**${title}:**`);
  for (const opt of opts) {
    const flags = [
      opt.creates_program ? 'CREATES PROGRAM' : '',
      opt.in_development ? 'IN DEVELOPMENT (greyed)' : '',
    ]
      .filter(Boolean)
      .join(', ');
    lines.push(`- **${opt.name}**${flags ? ` [${flags}]` : ''}`);
    if (opt.description) lines.push(`  - _${opt.description}_`);
    for (const p of opt.adjustable_params ?? []) {
      lines.push(
        `  - ${p.label} (${p.name}): default ${p.default_value}${p.unit || ''}, range ${p.min_value}-${p.max_value}${p.unit || ''}${p.depends_on ? `, shown when ${p.depends_on}` : ''}`,
      );
      if (p.description) lines.push(`    - _${p.description}_`);
    }
  }
  lines.push('');
}

lines.push('## Every state', '', 'These cards are the same in all of them.', '');
for (const [title, key] of GROUPS) {
  if (sameEverywhere(key)) writeOptions(title, allOptions[0][key]);
}

for (const code of allStateCodes().sort()) {
  const s = getStateProgramsSummary(code);
  const o = getReformOptionsForState(code, YEAR);
  if (!s || !o) continue;
  lines.push(`## ${s.state_name} (${code})`, '');
  lines.push(`**Income tax:** ${s.has_income_tax ? 'yes' : 'no'}`);

  // Current Programs panel, as displayed.
  const ctcLine = s.has_state_ctc
    ? `${s.ctc_name} - $${s.ctc_max_amount}`
    : `None${s.ctc_note ? ` (note: ${s.ctc_note})` : ''}`;
  const eitcLine = s.has_state_eitc
    ? `${s.eitc_name}${
        eitcIsAdjustmentFactor(code)
          ? ` - own schedule, ${pct(s.eitc_match_rate)} adjustment factor`
          : eitcStructured(code)
          ? ' (structured; name only)'
          : ` - ${pct(s.eitc_match_rate)} match`
      }`
    : 'None';
  lines.push(`**Current Programs panel:**`);
  lines.push(`- State CTC: ${ctcLine}`);
  lines.push(`- State EITC: ${eitcLine}`);
  lines.push(`- CDCC: ${s.has_cdcc ? 'yes' : 'no'} | Dependent exemption: ${s.has_dependent_exemption ? 'yes' : 'no'}`);
  lines.push('');

  for (const [title, key] of GROUPS) {
    if (!sameEverywhere(key)) writeOptions(title, o[key]);
  }
}

const out = path.join(__dirname, '..', '..', 'docs', 'state-options-audit.md');
fs.writeFileSync(out, lines.join('\n') + '\n');
console.log(`wrote ${out} (${lines.length} lines, ${allStateCodes().length} states)`);
