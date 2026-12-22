import type { Location } from '../models/sun.js';

export interface Site extends Location {
  id: string;
}

export const TOWNS: readonly Site[] = [
  { id: 'ulm', latitude: 48.4, longitude: 9.99 },
  { id: 'aachen', latitude: 50.78, longitude: 6.08 },
  { id: 'kiel', latitude: 54.32, longitude: 10.14 },
  { id: 'leipzig', latitude: 51.34, longitude: 12.37 },
  { id: 'freiburg', latitude: 47.99, longitude: 7.84 },
  { id: 'bremen', latitude: 53.08, longitude: 8.8 },
  { id: 'kassel', latitude: 51.31, longitude: 9.48 },
  { id: 'erfurt', latitude: 50.98, longitude: 11.03 },
  { id: 'rostock', latitude: 54.09, longitude: 12.14 },
  { id: 'passau', latitude: 48.57, longitude: 13.43 },
];

export const DEFAULT_SITES = TOWNS.slice(0, 5);

/** Any number of sites. After the last town a second one starts there: `ulm-2`. */
export function sitesNamed(count: number): Site[] {
  return Array.from({ length: count }, (_, index) => {
    const town = TOWNS[index % TOWNS.length]!;
    const round = Math.floor(index / TOWNS.length) + 1;
    return round === 1 ? town : { ...town, id: `${town.id}-${round}` };
  });
}
