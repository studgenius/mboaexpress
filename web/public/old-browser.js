// Old or "lite" browsers (Opera Mini, UC Browser lite, very old Android) cannot run the app:
// tell people what to do instead of showing a blank page. Kept in plain ES5 on purpose.
(function () {
  // The colours of the last visit, before anything is painted; lib/theme.ts checks them right after.
  try { if (localStorage.getItem('mbx:night') === '1') document.documentElement.className += ' dark'; } catch (e) { /* storage unavailable */ }
  var shown = false;
  function notice() {
    if (shown) return; shown = true;
    var root = document.getElementById('root');
    if (!root || root.children.length) return;
    root.innerHTML = '<div style="font-family:system-ui,Arial,sans-serif;max-width:440px;margin:48px auto;padding:0 20px;color:#0F172A;line-height:1.5">'
      + '<h1 style="font-size:20px;margin:0 0 12px">MboaExpress</h1>'
      + '<p>Ce navigateur est trop ancien pour l’application. Ouvrez ce lien dans Chrome, Firefox, Samsung Internet ou Safari (à jour), ou mettez votre navigateur à jour.</p>'
      + '<p style="color:#475569">This browser is too old for the app. Open this link in an up-to-date Chrome, Firefox, Samsung Internet or Safari.</p>'
      + '</div>';
  }
  var modern = 'noModule' in document.createElement('script') && typeof window.fetch === 'function'
    && typeof window.Promise === 'function' && typeof window.URLSearchParams === 'function';
  if (!modern) { notice(); return; }
  // A modern-looking browser that still cannot parse the app reports a SyntaxError.
  window.addEventListener('error', function (e) {
    if (e && e.message && /SyntaxError|Unexpected token|Unexpected identifier/i.test(e.message)) notice();
  });
})();
