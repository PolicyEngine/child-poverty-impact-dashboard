import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  runEconomyOnModal,
  runHouseholdSweepOnModal,
  type HouseholdSweepPayload,
} from '@/lib/modalApi';

const RESULT = { state: 'CA' };
const MINUTE = 60_000;
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const computing = () => reply({ status: 'computing' });
const done = () => reply({ status: 'ok', result: RESULT });
const dropped = () => {
  throw new TypeError('Failed to fetch');
};

/** Start a report whose status checks give these answers in turn, then repeat
 *  the last one. */
function run(
  checks: Array<() => Response>,
  start: () => Promise<unknown> = () => runEconomyOnModal({}, 2026, 'CA'),
) {
  let i = 0;
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/start')
      ? reply({ job_id: 'job' })
      : checks[Math.min(i++, checks.length - 1)](),
  );
  vi.stubGlobal('fetch', fetch);
  const report = start().then(
    (value) => ({ value }),
    (error: Error) => ({ error: error.message }),
  );
  return { report, checks: () => fetch.mock.calls.length - 1 };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv('NEXT_PUBLIC_MODAL_CPID_URL', 'https://backend.test');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('waiting for a report', () => {
  it.each([
    ['a dropped connection', dropped],
    ['a server error', () => reply({ detail: 'busy' }, 503)],
    ['a rate limit', () => reply({ detail: 'slow down' }, 429)],
    ['a request timeout', () => reply({ detail: 'too slow' }, 408)],
  ])('survives four minutes of %s', async (_, failure) => {
    const failures = Array.from({ length: 24 }, () => failure);
    const { report } = run([computing, ...failures, computing, done]);
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(await report).toEqual({ value: RESULT });
  });

  it('counts failures in a row, so scattered ones never add up', async () => {
    const checks = Array.from({ length: 60 }, () => [dropped, computing]).flat();
    const { report } = run([...checks, done]);
    await vi.advanceTimersByTimeAsync(21 * MINUTE);
    expect(await report).toEqual({ value: RESULT });
  });

  it.each([
    ['a statewide report', 30, undefined],
    [
      'a household',
      6,
      () => runHouseholdSweepOnModal({} as HouseholdSweepPayload),
    ],
  ])('gives up on %s after %i failures in a row', async (_, limit, start) => {
    const { report, checks } = run([dropped], start);
    await vi.advanceTimersByTimeAsync(10 * MINUTE);
    expect(await report).toEqual({ error: 'Failed to fetch' });
    expect(checks()).toBe(limit);
  });

  it.each([
    ['an expired result', () => reply({ detail: 'Result expired.' }, 410), 'Modal endpoint 410: Result expired.'],
    ['a refusal in plain text', () => new Response('No such page', { status: 404 }), 'Modal endpoint 404: No such page'],
    ['a failed report', () => reply({ status: 'error', message: 'boom' }), 'boom'],
  ])('stops at once on %s', async (_, answer, error) => {
    const { report, checks } = run([answer]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await report).toEqual({ error });
    expect(checks()).toBe(1);
  });

  it('stops when the caller aborts, between checks or during one', async () => {
    const between = new AbortController();
    const first = run([computing], () => runEconomyOnModal({}, 2026, 'CA', between.signal));
    await vi.advanceTimersByTimeAsync(15_000);
    between.abort();
    expect(await first.report).toEqual({ error: 'Aborted' });
    expect(first.checks()).toBe(2);

    const during = new AbortController();
    const second = run(
      [() => { during.abort(); return dropped(); }],
      () => runEconomyOnModal({}, 2026, 'CA', during.signal),
    );
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(await second.report).toEqual({ error: 'Failed to fetch' });
    expect(second.checks()).toBe(1);
  });
});
