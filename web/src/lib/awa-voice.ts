// The recorded voices of Awa and Bato: one short sound file per scene and language, made once
// (see voice/README.md) and downloaded only when the voice is on.
import { guideName, type GuideName } from './guide';
/** Whose voice is recorded: without one, the tour has no voice button. */
const DONE: Record<GuideName, boolean> = { awa: true, bato: false };
export const recorded = (who: GuideName = guideName()): boolean => DONE[who];
/** The name of a recording comes from its words: changed words never play an old recording. */
export function clipId(words: string): string {
  let h = 0x811c9dc5;
  for (const b of new TextEncoder().encode(words)) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h.toString(16).padStart(8, '0');
}
export const spoken = (title: string, text: string) => `${title.replace(/[.!?\s]+$/, '')}${/[!?]\s*$/.test(title) ? ' !' : '.'} ${text}`;

const kept = new Map<string, Promise<string | null>>();
/** The recording as a local address, or null when there is none (or no network). */
export function clip(words: string, lang: string, who: GuideName = guideName()): Promise<string | null> {
  const url = `/voice/${who === 'bato' ? 'bato/' : ''}${lang}/${clipId(words)}.mp3`;
  let p = kept.get(url);
  if (!p) {
    p = fetch(url).then(async (r) => (r.ok && /audio/.test(r.headers.get('content-type') ?? '') ? URL.createObjectURL(await r.blob()) : null)).catch(() => null);
    kept.set(url, p);
    // Not kept when it failed: the network may come back.
    void p.then((u) => { if (!u) kept.delete(url); });
  }
  return p;
}

let el: HTMLAudioElement | null = null;
export const player = () => (el ??= new Audio());
/** Phones allow sound only from a tap. Called from one, this opens the player for the whole tour. */
export function openPlayer() {
  const a = player();
  a.onended = null; a.onerror = null;
  // A twentieth of a second of silence (8-bit sound, 8 kHz).
  const n = 400, b = new DataView(new ArrayBuffer(44 + n));
  const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) b.setUint8(at + i, s.charCodeAt(i)); };
  put(0, 'RIFF'); b.setUint32(4, 36 + n, true); put(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 8000, true); b.setUint16(32, 1, true); b.setUint16(34, 8, true); put(36, 'data'); b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128);
  a.src = URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  a.play().catch(() => null);
}
const VOICE = 'mbx:awa-voice';
export const voiceOn = () => { try { return recorded() && localStorage.getItem(VOICE) === '1'; } catch { return false; } };
export const keepVoice = (on: boolean) => { try { localStorage.setItem(VOICE, on ? '1' : '0'); } catch { /* private mode */ } };
