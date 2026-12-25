import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runEconomyOnModal } from '@/lib/modalApi';

const RESULT = { state: 'CA' };
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });
const computing = () => reply({ status: 'computing' });
const done = () => reply({ status: 'ok', result: RESULT });
const dropped = () => {
  throw new TypeError('Failed to fetch');
};

/** Start a report whose status checks give these answers in turn, then repeat
 *  the last one. */
function run(checks: Array<() => Response>) {
  let i = 0;
  const fetch = vi.fn(async (url: string) =>
    url.endsWith('/economy/start')
      ? reply({ job_id: 'job' })
      : checks[Math.min(i++, checks.length - 1)](),
  );
  vi.stubGlobal('fetch', fetch);
  const report = runEconomyOnModal({}, 2026, 'CA').then(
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
  ])('survives %s', async (_, failure) => {
    const { report } = run([computing, failure, failure, computing, done]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await report).toEqual({ value: RESULT });
  });

  it('counts failures in a row, so scattered ones never add up', async () => {
    const checks = Array.from({ length: 20 }, () => [dropped, computing]).flat();
    const { report } = run([...checks, done]);
    await vi.advanceTimersByTimeAsync(500_000);
    expect(await report).toEqual({ value: RESULT });
  });

  it('gives up after six failures in a row', async () => {
    const { report, checks } = run([dropped]);
    await vi.advanceTimersByTimeAsync(200_000);
    expect(await report).toEqual({ error: 'Failed to fetch' });
    expect(checks()).toBe(6);
  });

  it.each([
    ['an expired result', () => reply({ detail: 'Result expired.' }, 410), 'Modal endpoint 410: Result expired.'],
    ['a failed report', () => reply({ status: 'error', message: 'boom' }), 'boom'],
  ])('stops at once on %s', async (_, answer, error) => {
    const { report, checks } = run([answer]);
    await vi.advanceTimersByTimeAsync(0);
    expect(await report).toEqual({ error });
    expect(checks()).toBe(1);
  });
});
