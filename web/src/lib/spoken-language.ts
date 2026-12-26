// Which language someone writes in, from the small words only. The help articles exist in
// French and English: Pidgin is answered in English, Creole in French. With the AI, the
// assistant answers in the person's own language.
export type AnswerLang = 'fr' | 'en';
const set = (s: string) => new Set(s.split(' '));
const FR = set('le la les un une des du de est sont je tu il elle nous vous mon ma mes ton ta votre vos notre pas ne que qui quoi quel quelle comment pourquoi combien ou quand dans pour avec sur au aux ce cette et mais puis peux peut veux faut bonjour bonsoir salut merci svp oui non j l d n c qu chauffeur colis prix voiture argent course');
const EN = set('the is are was i you he she we they my your our not what which how why much where when in for with do does did can could it this that and but of to from have has want need please hello hi thanks yes ride driver parcel price money trip lost left');
const PIDGIN = set('dey wetin abeg una wey weh sabi wahala comot moni di dem fit pikin tif masa');
const CREOLE = set('mwen mwin kijan kouman konben nou ki kote gen tanpri mesi bonjou pou kisa pwoblem lajan machin poukisa');
/** null: too short to tell ("ok", a name). */
export function writtenIn(text: string): AnswerLang | null {
  const accents = (text.match(/[éèêàçùœîôû]/gi) ?? []).length;
  const w = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').match(/[a-z]+/g) ?? [];
  const n = (s: Set<string>) => w.filter((x) => s.has(x)).length;
  const fr = n(FR) + n(CREOLE) * 1.5 + (accents ? .5 : 0), en = n(EN) + n(PIDGIN) * 1.5;
  return fr === en ? null : fr > en ? 'fr' : 'en';
}
