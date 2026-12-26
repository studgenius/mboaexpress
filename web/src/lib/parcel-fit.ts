// Which vehicle takes this parcel. The same rule as parcel_fits() in the database, which has
// the last word. Sizes in centimetres, weight of everything together in kilos.
export interface Parcel { item: string; l: number; w: number; h: number; kg: number; n: number; fragile: boolean }
export type ParcelVehicle = 'moto' | 'car';
interface Room { size: [number, number, number]; kg: number; n: number; litres: number }
export const ROOM: Record<ParcelVehicle, Room> = { moto: { size: [50, 45, 45], kg: 20, n: 2, litres: 90 }, car: { size: [110, 80, 50], kg: 100, n: 6, litres: 400 } };

export type Why = 'long' | 'heavy' | 'many' | 'room';
/** Nothing when it fits, else the first thing in the way. */
export function whyNot(p: Parcel, v: ParcelVehicle): Why | null {
  const r = ROOM[v], s = [p.l, p.w, p.h].sort((a, b) => b - a), m = [...r.size].sort((a, b) => b - a);
  if (s.some((x, i) => x > m[i])) return 'long';
  if (p.kg > r.kg) return 'heavy';
  if (p.n > r.n) return 'many';
  return (p.l * p.w * p.h * p.n) / 1000 > r.litres ? 'room' : null;
}
export const parcelOk = (p: Parcel) => [p.l, p.w, p.h].every((x) => Number.isInteger(x) && x >= 1 && x <= 400) && p.kg > 0 && p.kg <= 1000 && p.n >= 1 && p.n <= 20;

export type Advice = { pick: ParcelVehicle | 'truck'; because: 'fits' | 'fragile' | Why };
/** The moto is cheaper and faster: chosen whenever it is safe for the parcel. */
export function advise(p: Parcel): Advice {
  const moto = whyNot(p, 'moto');
  if (!moto) return p.fragile && ((p.l * p.w * p.h * p.n) / 1000 > 15 || p.kg > 5) ? { pick: 'car', because: 'fragile' } : { pick: 'moto', because: 'fits' };
  const car = whyNot(p, 'car');
  return car ? { pick: 'truck', because: car } : { pick: 'car', because: moto };
}

/** What people send here, with a usual size to start from. Everything can be corrected. */
export const USUAL: { item: string; l: number; w: number; h: number; kg: number; fragile?: boolean }[] = [
  { item: 'Documents', l: 32, w: 24, h: 2, kg: 0.5 },
  { item: 'Clothes, wax cloth', l: 40, w: 30, h: 15, kg: 3 },
  { item: 'Phone, computer', l: 40, w: 30, h: 10, kg: 3, fragile: true },
  { item: 'Meal, cooler box', l: 35, w: 25, h: 25, kg: 5, fragile: true },
  { item: 'Cake', l: 40, w: 40, h: 25, kg: 3, fragile: true },
  { item: 'Bag of rice, 50 kg', l: 85, w: 50, h: 20, kg: 50 },
  { item: 'Plantain bunch', l: 80, w: 35, h: 35, kg: 20 },
  { item: 'Crate of tomatoes', l: 60, w: 40, h: 30, kg: 25, fragile: true },
  { item: 'Case of drinks', l: 40, w: 30, h: 30, kg: 18, fragile: true },
  { item: 'Television', l: 105, w: 65, h: 15, kg: 12, fragile: true },
  { item: 'Mattress', l: 190, w: 140, h: 20, kg: 20 },
];
