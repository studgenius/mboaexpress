// Public emergency contacts per country, shown in Safety and Help & support.
// Only numbers confirmed by official or government travel sources are listed;
// "source" says where each came from so they can be re-checked before launch
// in a new country. Add a country by adding its ISO code here.

export interface EmergencyContact {
  id: string;
  label: string;
  number: string;      // what people dial
  dial: string;        // for tel: links
  note?: string;
  kind: 'police' | 'gendarmerie' | 'fire' | 'medical' | 'local';
  source: string;
}

export const EMERGENCY_CONTACTS: Record<string, { country: string; contacts: EmergencyContact[]; medicalNote?: string }> = {
  CM: {
    country: 'Cameroon',
    contacts: [
      { id: 'police', label: 'Police (Police Secours)', number: '117', dial: '117', note: '17 from a landline', kind: 'police',
        source: 'Belgian Foreign Affairs, travel advice for Cameroon' },
      { id: 'gendarmerie', label: 'Gendarmerie', number: '113', dial: '113', note: '13 from a landline', kind: 'gendarmerie',
        source: 'Belgian Foreign Affairs, travel advice for Cameroon' },
      { id: 'fire', label: 'Fire brigade (Sapeurs-pompiers)', number: '118', dial: '118', kind: 'fire',
        source: 'Cameroon Tribune, Corps national de sapeurs-pompiers' },
      { id: 'medical-yaounde', label: 'Medical emergency (Yaoundé)', number: '112', dial: '112', note: 'Yaoundé only', kind: 'medical',
        source: 'U.S. Department of State, Cameroon travel information' },
      { id: 'douala-security', label: 'Douala security line', number: '+237 233 43 65 72', dial: '+237233436572', note: 'Douala', kind: 'local',
        source: 'Belgian Foreign Affairs, travel advice for Cameroon' },
    ],
    medicalNote: 'Ambulance numbers differ between cities. If you cannot get through, go to the nearest hospital or ask the police (117) for help.',
  },
};

/** A country's verified list; for a newer country, the numbers its admin
 *  entered in Countries & rollout (`custom`), else none. */
export function contactsFor(countryCode: string | null | undefined, custom?: { label: string; number: string }[], countryName?: string) {
  const code = (countryCode ?? 'CM').toUpperCase();
  if (EMERGENCY_CONTACTS[code]) return EMERGENCY_CONTACTS[code];
  if (custom?.length) {
    return {
      country: countryName ?? code,
      contacts: custom.map((c, i): EmergencyContact => ({
        id: `custom-${i}`, label: c.label, number: c.number, dial: c.number.replace(/[^\d+]/g, ''),
        kind: /police/i.test(c.label) ? 'police' : /gendarm/i.test(c.label) ? 'gendarmerie' : /fire|pompier/i.test(c.label) ? 'fire' : /ambul|medic|samu|sant/i.test(c.label) ? 'medical' : 'local',
        source: 'Entered by an administrator (Countries & rollout)',
      })),
    };
  }
  // Never another country's numbers.
  return { country: countryName ?? code, contacts: [], medicalNote: 'Call the emergency services of this country, or go to the nearest hospital or police station.' };
}
