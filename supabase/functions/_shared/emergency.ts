// Emergency numbers of the country this database belongs to. Never those of
// another country: without a list, no number is given.
export interface HelpNumber { label: string; number: string }
export const CAMEROON: HelpNumber[] = [{ label: 'Police', number: '117' }, { label: 'Gendarmerie', number: '113' }];
const FR: Record<string, string> = { Police: 'police', Gendarmerie: 'gendarmerie', 'Fire brigade': 'pompiers', Fire: 'pompiers', Ambulance: 'ambulance' };
export const helpNumbers = (x: unknown): HelpNumber[] => (Array.isArray(x) ? x.filter((e) => e && typeof e.label === 'string' && /^\+?[\d ]{2,15}$/.test(e.number)) : []);
/** "police 117, gendarmerie 113": at most two, the police first. */
export function helpLine(list: HelpNumber[], fr = false): string {
  const rank = (e: HelpNumber) => (/police|emergenc/i.test(e.label) ? 0 : /gendarm/i.test(e.label) ? 1 : /ambul|medic/i.test(e.label) ? 2 : 3);
  return [...list].sort((a, b) => rank(a) - rank(b)).slice(0, 2).map((e) => `${fr ? FR[e.label] ?? e.label.toLowerCase() : e.label.toLowerCase()} ${e.number}`).join(', ');
}
export const policeNumber = (list: HelpNumber[]) => (list.find((e) => /police/i.test(e.label)) ?? list.find((e) => /emergenc/i.test(e.label)))?.number ?? '';
