/**
 * Which Congress's districts a result uses, and that Congress's boundaries
 * and members.
 *
 * The backend tags each result with `district_congress`. Results cached
 * before that tag existed are 119th-Congress results. The 119th boundaries
 * and representatives are CPID's own files (public/data/geojson, shared
 * with the EDAA dashboard, and data/cd-representatives.json), so reports
 * already run look as they did. The 120th boundaries and members-elect
 * come from @policyengine/ui-kit, whose 120th map redraws AL, CA, FL, LA,
 * NC, OH, TN, TX and UT and keeps every other state's districts.
 */

import {
  loadCongressionalDistrictMembers,
  loadCongressionalDistrictsGeo,
} from '@policyengine/ui-kit';
import { withBasePath } from '@/lib/base-path';
import representatives119 from '@/data/cd-representatives.json';

export type DistrictCongress = 119 | 120;

/** The Congress a result's districts belong to; untagged results are 119th. */
export function districtCongress(tag: number | null | undefined): DistrictCongress {
  return Number(tag) === 120 ? 120 : 119;
}

export interface DistrictMember {
  /** Null until the race is called (120th members-elect only). */
  name: string | null;
  /** Party letter, e.g. "D". */
  party: string | null;
  /** The party's own name, e.g. "Democratic–Farmer–Labor". */
  partyName: string | null;
}

export interface DistrictMembers {
  /** Keyed by DISTRICT_ID, e.g. "TX-35" (at-large districts are "-01"). */
  byDistrict: Record<string, DistrictMember>;
  /** Footnote naming the Congress and, for members-elect, the date of the race calls. */
  note: string;
}

const REPS_119 = representatives119 as Record<string, { name: string; party: string }>;

export async function loadDistrictMembers(congress: DistrictCongress): Promise<DistrictMembers> {
  if (congress === 119) {
    const byDistrict: Record<string, DistrictMember> = {};
    for (const [id, rep] of Object.entries(REPS_119)) {
      byDistrict[id] = { name: rep.name, party: rep.party.charAt(0), partyName: rep.party };
    }
    return { byDistrict, note: 'Representatives: 119th Congress.' };
  }
  const file = await loadCongressionalDistrictMembers(120);
  const byDistrict: Record<string, DistrictMember> = {};
  for (const [id, member] of Object.entries(file.districts)) {
    byDistrict[id] = { name: member.name, party: member.party, partyName: member.party_name };
  }
  const asOf = new Date(file.as_of).toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
  return {
    byDistrict,
    note: `Representatives: 120th Congress members-elect, from race calls as of ${asOf}.`,
  };
}

/** Every district of the given Congress, with STATEFP and GEOID properties. */
export async function loadDistrictShapes(
  congress: DistrictCongress,
): Promise<GeoJSON.FeatureCollection> {
  if (congress === 120) {
    return (await loadCongressionalDistrictsGeo(120)) as unknown as GeoJSON.FeatureCollection;
  }
  const res = await fetch(withBasePath('/data/geojson/congressional_districts.geojson'));
  if (!res.ok) throw new Error(`district boundaries: HTTP ${res.status}`);
  return res.json();
}
