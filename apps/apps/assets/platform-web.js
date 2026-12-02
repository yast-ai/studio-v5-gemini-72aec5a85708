// Sync root theme custom properties with app.forma for diagnostics, sidebar harmony, and accessibility tools.
(() => {
  const syncTheme = () => {
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const s = document.documentElement.style;
    s.setProperty('--accent', dark ? '#C5482E' : '#C84B31');
    s.setProperty('--exact-background', dark ? '#151413' : '#FAF8F4');
    s.setProperty('--exact-secondary-background', dark ? '#1F1D1B' : '#F2EFE9');
    s.setProperty('--exact-apple-secondary-background', dark ? '#1F1D1B' : '#F2EFE9');
    s.setProperty('--exact-separator', dark ? '#2F2C28' : '#E3DDD4');
  };
  syncTheme();
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', syncTheme);
  }
})();

// Sign-in callbacks and payment redirects run only in the top-level web app.
if (window.top === window.self) {
  globalThis.exactPlatformWeb = true;
  globalThis.goToBilling = (url) => {
    if (window.location.pathname !== '/dashboard/billing' && window.location.pathname !== '/pricing' && window.location.pathname !== '/plan') return;
    const target = new URL(url);
    if (target.protocol !== 'https:') throw new Error('Invalid billing URL');
    window.location.assign(target.href);
  };
  globalThis.submitMcpConsent = (request, decision, userCode) => {
    const form = document.createElement('form');
    form.method = 'post';
    form.action = '/api/mcp/consent';
    for (const [name, value] of Object.entries({ request, decision, userCode })) {
      const field = document.createElement('input');
      field.type = 'hidden';
      field.name = name;
      field.value = value;
      form.append(field);
    }
    document.body.append(form);
    form.requestSubmit();
  };
}
