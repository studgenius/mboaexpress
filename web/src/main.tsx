import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { prepareLanguage } from './i18n';
import { isNative, setupNative } from './lib/native';
import { startTheme } from './lib/theme';
import { watchFaults } from './lib/faults';
import { keepInviteFromLink } from './lib/invites';

setupNative();
startTheme();
watchFaults();
keepInviteFromLink();
// Safari on iPhone ignores the page setting: two fingers must not enlarge the page there either.
document.addEventListener('gesturestart', (e) => e.preventDefault());

void prepareLanguage().then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
));

// Installable app + offline shell (production builds only).
// The store app carries its own files.
if (import.meta.env.PROD && !isNative() && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((error) => console.warn('Service worker not registered', error));
  });
}
