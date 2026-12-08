// Club colours, three-letter codes and crests for the match badges. Crests are served from the app's own domain
// (public/crests/<CODE>.png); a club without one gets a badge drawn from its colours and code.
import { Platform } from 'react-native';

export type Club = { code: string; primary: string; secondary: string };

const CLUBS: Record<string, Club> = {
  'Arsenal': { code: 'ARS', primary: '#DB0007', secondary: '#F2F2F0' },
  'Aston Villa': { code: 'AVL', primary: '#670E36', secondary: '#95BFE5' },
  'Bournemouth': { code: 'BOU', primary: '#C8102E', secondary: '#1A1A1A' },
  'Brentford': { code: 'BRE', primary: '#E30613', secondary: '#F2F2F0' },
  'Brighton': { code: 'BHA', primary: '#0057B8', secondary: '#F2F2F0' },
  'Burnley': { code: 'BUR', primary: '#6C1D45', secondary: '#99D6EA' },
  'Chelsea': { code: 'CHE', primary: '#034694', secondary: '#F2F2F0' },
  'Coventry': { code: 'COV', primary: '#6CABDD', secondary: '#1A1A1A' },
  'Crystal Palace': { code: 'CRY', primary: '#1B458F', secondary: '#C4122E' },
  'Everton': { code: 'EVE', primary: '#003399', secondary: '#F2F2F0' },
  'Fulham': { code: 'FUL', primary: '#F2F2F0', secondary: '#1A1A1A' },
  'Hull City': { code: 'HUL', primary: '#F5A12D', secondary: '#1A1A1A' },
  'Ipswich': { code: 'IPS', primary: '#3A64A3', secondary: '#F2F2F0' },
  'Leeds': { code: 'LEE', primary: '#F2F2F0', secondary: '#1D428A' },
  'Leicester': { code: 'LEI', primary: '#003090', secondary: '#FDBE11' },
  'Liverpool': { code: 'LIV', primary: '#C8102E', secondary: '#00B2A9' },
  'Manchester City': { code: 'MCI', primary: '#6CABDD', secondary: '#1C2C5B' },
  'Man City': { code: 'MCI', primary: '#6CABDD', secondary: '#1C2C5B' },
  'Manchester Utd': { code: 'MUN', primary: '#DA291C', secondary: '#FBE122' },
  'Newcastle': { code: 'NEW', primary: '#241F20', secondary: '#F2F2F0' },
  'Nottingham Forest': { code: 'NFO', primary: '#DD0000', secondary: '#F2F2F0' },
  'Southampton': { code: 'SOU', primary: '#D71920', secondary: '#F2F2F0' },
  'Sunderland': { code: 'SUN', primary: '#EB172B', secondary: '#F2F2F0' },
  'Tottenham': { code: 'TOT', primary: '#F2F2F0', secondary: '#132257' },
  'West Ham': { code: 'WHU', primary: '#7A263A', secondary: '#1BB1E7' },
  'Wolverhampton': { code: 'WOL', primary: '#FDB913', secondary: '#231F20' },
  'Wolves': { code: 'WOL', primary: '#FDB913', secondary: '#231F20' },
};

/** A club's badge colours; unknown clubs get a stable colour from their name. */
export function clubOf(name: string): Club {
  const hit = CLUBS[name] ?? Object.entries(CLUBS).find(([k]) => name.startsWith(k))?.[1];
  if (hit) return hit;
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) % 360;
  return { code: name.replace(/[^A-Za-z]/g, '').slice(0, 3).toUpperCase() || '???', primary: `hsl(${h}, 55%, 42%)`, secondary: '#F2F2F0' };
}

/** Readable text on a club colour. */
export function inkOn(hex: string) {
  if (!hex.startsWith('#') || hex.length < 7) return '#F2F2F0';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.6 ? '#121218' : '#F2F2F0';
}

const CRESTS = new Set(['ARS', 'AVL', 'BHA', 'BOU', 'BRE', 'BUR', 'CHE', 'COV', 'CRY', 'EVE', 'FUL', 'HUL', 'IPS', 'LEE', 'LEI', 'LIV', 'MCI', 'MUN', 'NEW', 'NFO', 'SOU', 'SUN', 'TOT', 'WHU', 'WOL']);
const BASE = Platform.OS === 'web' && typeof window !== 'undefined' ? window.location.origin : 'https://app.ilowa.app';
/** The club's crest, from our own domain, or null if we don't have it. */
export const crestOf = (name: string) => { const code = clubOf(name).code; return CRESTS.has(code) ? `${BASE}/crests/${code}.png` : null; };
