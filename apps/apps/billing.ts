import type { Result, Sources } from './app.contract.d.ts';
import { appRequest, authSources } from './auth';

declare global {
  function goToBilling(url: string): void;
}

export const billingSources = {
  async loadBilling(_, store) {
    try {
      const billing = await appRequest<Omit<Result<'loadBilling'>, 'web' | 'ready'>>(
        { operation: 'status' },
        store,
        undefined,
        'billing',
      );
      return { ...billing, web: exactHost() === 'web', ready: true };
    } catch {
      return {
        mode: 'off',
        plan: 'free',
        liteActive: false,
        factoryActive: false,
        planId: '',
        managedOnWeb: false,
        currency: 'USD',
        liteAmount: 5,
        factoryAmount: 99,
        web: exactHost() === 'web',
        ready: true,
      };
    }
  },
  async startBilling([operation, offer], store) {
    const body = { operation, offer, requestId: crypto.randomUUID() };
    const submit = () => appRequest<{ url: string }>(body, store, undefined, 'billing');
    try {
      const res = await submit().catch(async error => {
        if (!(error instanceof Error) || error.message !== 'SIGN_IN_REQUIRED') throw error;
        if (!(await authSources.restoreSession([], store)).signedIn) throw error;
        return submit();
      });
      return { url: res.url, error: '' };
    } catch (error) {
      const code = error instanceof Error ? error.message : 'BILLING_UNAVAILABLE';
      return { url: '', error: code };
    }
  },
  openBilling([url]) {
    if (typeof goToBilling !== 'function') return { ok: false };
    try {
      goToBilling(url);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  },
} satisfies Pick<Sources, 'loadBilling' | 'startBilling' | 'openBilling'>;
