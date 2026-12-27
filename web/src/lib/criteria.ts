// What a driver is rated on. The average is the note, worked out by the server.
export type Criterion = 'punctual' | 'courtesy' | 'driving' | 'vehicle' | 'care';
export type Scores = Partial<Record<Criterion, number>>;
export const CRITERIA: Record<Criterion, string> = { punctual: 'On time', courtesy: 'Welcome', driving: 'Safe driving', vehicle: 'Clean vehicle', care: 'Care of the goods' };
export const RIDE_CRITERIA: Criterion[] = ['punctual', 'courtesy', 'driving', 'vehicle'];
export const ORDER_CRITERIA: Criterion[] = ['punctual', 'courtesy', 'care'];
export const average = (s: Scores): number => { const v = Object.values(s); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0; };
