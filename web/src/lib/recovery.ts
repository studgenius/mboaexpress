// "Forgot your password?": the link of the email signs the person in for one thing only,
// choosing a new password. Read before the sign-in library cleans the address.
const KEY = 'mbx:new-password';
const back = new URLSearchParams(window.location.hash.replace(/^#/, ''));
const asked = new URLSearchParams(window.location.search);

/** The link was too old or already used. */
export const linkExpired = Boolean(back.get('error_code') || asked.get('error_code')) && /otp_expired|access_denied/.test(`${back.get('error_code') ?? asked.get('error_code')} ${back.get('error') ?? asked.get('error')}`);
if (back.get('type') === 'recovery' && back.get('access_token')) { try { localStorage.setItem(KEY, String(Date.now())); } catch { /* storage unavailable: the event below still opens the page */ } }
if (linkExpired) window.history.replaceState(null, '', window.location.pathname);

/** Still to choose, also after closing the page: the app does not open before. */
export const mustChoose = (): boolean => { try { return Boolean(localStorage.getItem(KEY)); } catch { return false; } };
export const chosen = () => { try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ } };
