import type { ReformOption } from './household-types';
import { optionsByCategory } from './reform-coverage';
import { buildReformDict } from './reforms';
import { ageLimitSummary, type StateReformOptions } from './state-programs';

// $ goes in front of the amount ($600, not 600$); other units suffix (50%).
// Always in US format, so that a report reads the same in every browser.
const fmtValue = (val: number, unit: string) =>
  unit === '$' ? `$${val.toLocaleString('en-US')}` : `${val}${unit}`;

/** A reform's name and the values set for it, as a report shows them, e.g.
 *  "Alabama EITC: Match rate 0% → 20%". Null when nothing changes. */
export function reformLabel(
  id: string,
  opt: Omit<ReformOption, 'category' | 'customizable_params'> | undefined,
  pv: Record<string, number> | undefined,
): string | null {
  const name = opt?.name ?? id;
  // Companion age params (set or defaulted) that get folded into other
  // labels below so the chip names the actual age band.
  const paramValue = (pname: string): number | undefined =>
    pv?.[pname] ??
    opt?.adjustable_params?.find((a) => a.name === pname)?.default_value;
  // Created programs (child allowance) apply their defaults even when
  // the user never touches a slider, so the chip shows those defaults
  // too; existing-program reforms only show params the user set.
  const effectiveValue = (pname: string): number | undefined =>
    pv?.[pname] ??
    (opt?.creates_program
      ? opt?.adjustable_params?.find((a) => a.name === pname)
          ?.default_value
      : undefined);
  const params = (opt?.adjustable_params ?? [])
    .map((p) => {
      // Reform-only params (e.g. UT's refundable portion) apply their
      // default whenever their gating toggle is on, so the chip shows
      // the amount even when the slider was never touched — the
      // depends_on check below still hides them while the toggle is off.
      const cur =
        effectiveValue(p.name) ??
        (p.reform_only ? p.default_value : undefined);
      if (cur === undefined) return null;
      // A param gated on a toggle only shows when that toggle is
      // effectively on (or off, for depends_on_off) — e.g. phase-out
      // thresholds stay hidden while the phase-out toggle is off.
      if (p.depends_on && !effectiveValue(p.depends_on)) return null;
      if (p.depends_on_off && effectiveValue(p.depends_on_off)) {
        return null;
      }
      // Folded into "Applies only to dependents under N" / "Only
      // dependents under N" / "Ages 6–N" below.
      if (p.name === 'age_limit_age' || p.name === 'cutoff_age') {
        return null;
      }
      // Toggles (e.g. "Eliminate exemption", "Remove net income test")
      // read as their label when switched on, and are dropped when off —
      // so an eliminated dependent exemption shows the action, not a value.
      if (p.control === 'toggle') {
        if (!cur) return null;
        if (p.name === 'age_limit_enabled') {
          const age = paramValue('age_limit_age');
          return age !== undefined ? ageLimitSummary(p.label, age, id) : p.label;
        }
        return p.label;
      }
      // Show the change from current law when the user moved it
      // (e.g. "Match rate 40% → 50%"), otherwise just the value.
      // Created programs (child allowance) and reform-only params
      // (e.g. UT's refundable portion) have no current law to change
      // FROM — their defaults are just editor suggestions — so always
      // show the entered value alone.
      const value =
        !opt?.creates_program && !p.reform_only && cur !== p.default_value
          ? `${fmtValue(p.default_value, p.unit)} → ${fmtValue(cur, p.unit)}`
          : fmtValue(cur, p.unit);
      // The oldest child-allowance band runs from 6 up to (not
      // including) the cutoff age — name the actual band, e.g.
      // "Ages 6–17" for a cutoff of 18.
      if (p.name === 'older_child_amount') {
        const cutoff = paramValue('cutoff_age');
        const label =
          cutoff !== undefined ? `Ages 6–${cutoff - 1}` : p.label;
        return `${label} ${value}`;
      }
      return `${p.label} ${value}`;
    })
    .filter(Boolean);
  if (params.length) return `${name}: ${params.join(', ')}`;
  // A configurable option with every value still at current law is a
  // no-op — the builders emit nothing for it, so it gets no chip.
  // Presets without adjustable params (federal bills) and created
  // programs are real reforms on selection and keep their chip.
  const isNoOp =
    !opt?.creates_program &&
    opt?.is_configurable &&
    (opt?.adjustable_params?.length ?? 0) > 0;
  return isNoOp ? null : name;
}

/** The values that change what the model gets, alone or with the reform's
 *  other values. Older reports also saved values at current law. */
function valuesSent(
  id: string,
  values: Record<string, number>,
  year: number,
  states: string[],
): Record<string, number> {
  const same = (a: Record<string, number>, b: Record<string, number>) =>
    states.every((state) => {
      const [x, y] = [a, b].map((v) => buildReformDict([id], { [id]: v }, year, state));
      return JSON.stringify(x) === JSON.stringify(y);
    });
  return Object.fromEntries(
    Object.entries(values).filter(([name, value]) => {
      const { [name]: _, ...others } = values;
      return !same(values, others) || !same({ [name]: value }, {});
    }),
  );
}

/** A report's summary: a line for each reform that changes something, in the
 *  order the site saves them. `options` starts with those of the report's own
 *  state and year. The others describe what these no longer offer. */
export function reformLabels(
  ids: string[],
  options: StateReformOptions[],
  values: Record<string, Record<string, number>>,
  year: number,
  states: string[],
): string[] {
  const all = options.flatMap((o) => optionsByCategory(o).flat());
  return [...ids]
    .sort()
    .map((id) => {
      const cards = all.filter((o) => o.id === id);
      if (!cards.length) return id;
      const sent = valuesSent(id, values[id] ?? {}, year, states);
      return cards.map((card) => reformLabel(id, card, sent)).find((label) => label !== null);
    })
    .filter((label): label is string => label !== undefined);
}
