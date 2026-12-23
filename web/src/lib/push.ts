// Phone notifications (Web Push): switched on by the person, per phone.
import { supabase } from '@/lib/supabase';

export type PushState = 'unsupported' | 'install' | 'blocked' | 'off' | 'on';

const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const installed = () => window.matchMedia?.('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

async function current(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

export async function pushState(): Promise<PushState> {
  // On iPhone, notifications exist only once the app is on the Home Screen.
  if (!supported()) return isIos() && !installed() ? 'install' : 'unsupported';
  if (Notification.permission === 'denied') return 'blocked';
  return (await current()) && Notification.permission === 'granted' ? 'on' : 'off';
}

const toBytes = (s: string) => {
  const raw = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
};

async function save(sub: PushSubscription) {
  const j = sub.toJSON();
  const { error } = await supabase.rpc('save_push_subscription', { p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth });
  if (error) throw new Error('This browser is not supported for notifications. Try Chrome, Firefox, Edge or Safari.');
}

/** Must be called from a tap: browsers refuse to ask otherwise. */
export async function enablePush(): Promise<void> {
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications were not allowed. You can change this in your phone or browser settings.');
  const { data: key } = await supabase.rpc('push_public_key');
  if (!key) throw new Error('Notifications are not ready yet. Try again in a minute.');
  const reg = await navigator.serviceWorker.getRegistration();
  if (!reg) throw new Error('Notifications work on the published site. Reload the page and try again.');
  const old = await reg.pushManager.getSubscription();
  await save(old ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(key as string) }));
}

/** Switch off on this phone, also at sign-out so the next user gets nothing. */
export async function disablePush(): Promise<void> {
  try {
    const sub = await current();
    if (!sub) return;
    await supabase.rpc('remove_push_subscription', { p_endpoint: sub.endpoint });
    await sub.unsubscribe();
  } catch { /* the server forgets a dead subscription on its own */ }
}
