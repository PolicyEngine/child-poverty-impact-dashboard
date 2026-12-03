import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import DistrictImpacts from '@/components/DistrictImpacts';
import { districtCongress, loadDistrictMembers } from '@/lib/districts';
import type { DistrictImpact } from '@/lib/modalApi';

function row(geoid: string, totalGain: number): DistrictImpact {
  return {
    geoid,
    district_number: parseInt(geoid.slice(2), 10),
    n_households: 900,
    households: 300_000,
    residents: 760_000,
    average_household_gain: 0,
    total_gain: totalGain,
    percent_gaining: 40,
    percent_losing: 1,
    child_baseline_rate: 0,
    child_reform_rate: 0,
    children_lifted: 0,
    child_population: 0,
  };
}

/** A one-district 119th file, standing in for public/data/geojson. */
const SHAPES_119 = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { STATEFP: '22', GEOID: '2205', DISTRICT_ID: 'LA-05' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[-92, 31], [-91, 31], [-91, 32], [-92, 32], [-92, 31]]],
      },
    },
  ],
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('districtCongress', () => {
  it('reads the backend tag, and treats untagged results as 119th', () => {
    expect(districtCongress(120)).toBe(120);
    expect(districtCongress(119)).toBe(119);
    expect(districtCongress(undefined)).toBe(119);
    expect(districtCongress(null)).toBe(119);
    expect(districtCongress(121)).toBe(119);
  });
});

describe('loadDistrictMembers', () => {
  it('gives the 119th Congress representatives from CPID’s own file', async () => {
    const members = await loadDistrictMembers(119);
    expect(members.byDistrict['AL-02']).toEqual({
      name: 'Shomari Figures',
      party: 'D',
      partyName: 'Democrat',
    });
    expect(members.note).toBe('Representatives: 119th Congress.');
  });

  it('gives the 120th Congress members-elect from ui-kit, with uncalled races empty', async () => {
    const members = await loadDistrictMembers(120);
    expect(members.byDistrict['AK-01']).toEqual({
      name: 'Nick Begich III',
      party: 'R',
      partyName: 'Republican',
    });
    expect(members.byDistrict['LA-05']).toEqual({ name: null, party: null, partyName: null });
    expect(members.note).toBe(
      'Representatives: 120th Congress members-elect, from race calls as of November 24, 2026.',
    );
  });
});

describe('DistrictImpacts', () => {
  it('draws 119th boundaries and representatives for a 119th result', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => SHAPES_119 }));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(
      <DistrictImpacts state="LA" districts={[row('2205', 7_600_000)]} year={2026} congress={119} />,
    );

    await waitFor(() => expect(container.querySelectorAll('svg path')).toHaveLength(1));
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/data/geojson/congressional_districts.geojson'),
    );
    expect(screen.getByText(/119th Congress boundaries/)).toBeTruthy();
    expect(screen.getByText(/Representatives: 119th Congress\./)).toBeTruthy();
    const table = screen.getByRole('table');
    await waitFor(() => expect(within(table).getByText(/Julia Letlow/)).toBeTruthy());
  });

  it('draws 120th boundaries and members-elect for a 120th result', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(
      <DistrictImpacts
        state="LA"
        districts={[row('2201', 7_600_000), row('2205', -760_000)]}
        year={2027}
        congress={120}
      />,
    );

    // Louisiana has six districts on the 120th map.
    await waitFor(() => expect(container.querySelectorAll('svg path')).toHaveLength(6));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText(/120th Congress boundaries/)).toBeTruthy();
    expect(screen.queryByText(/119th/)).toBeNull();
    const table = screen.getByRole('table');
    await waitFor(() => expect(within(table).getByText('Not yet called')).toBeTruthy());
    expect(screen.getByText(/120th Congress members-elect/)).toBeTruthy();
  });
});
