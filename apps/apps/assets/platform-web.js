// Sync root --accent custom property with app.forma for diagnostics and accessibility tools.
(() => {
  const syncAccent = () => {
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.style.setProperty('--accent', dark ? '#C5482E' : '#C84B31');
  };
  syncAccent();
  if (window.matchMedia) {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', syncAccent);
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
