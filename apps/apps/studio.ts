declare global {
  var localStorage: { getItem(key: string): string | null; setItem(key: string, value: string): void } | undefined;
}

import type { Result, Sources, Store } from './app.contract.d.ts';
import type { ConvexClient } from '@exact/convex';
import { makeFunctionReference } from 'convex/server';

const WORKSPACE_KEY = 'studio.workspace.token';

function generateHexToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function getOrCreateWorkspaceToken(store: Store): string {
  if (exactHost() === 'web' && typeof globalThis.localStorage !== 'undefined') {
    try {
      const existing = globalThis.localStorage.getItem(WORKSPACE_KEY);
      if (existing && /^[a-f0-9]{32,128}$/i.test(existing)) return existing;
      const fresh = generateHexToken();
      globalThis.localStorage.setItem(WORKSPACE_KEY, fresh);
      return fresh;
    } catch {
      // Fallback to Exact store if localStorage is blocked
    }
  }
  const stored = store.get(WORKSPACE_KEY);
  if (stored && /^[a-f0-9]{32,128}$/i.test(stored)) return stored;
  const fresh = generateHexToken();
  store.set(WORKSPACE_KEY, fresh);
  return fresh;
}

export const studioGrants = `secret.keep ${WORKSPACE_KEY}`;

const listCreationsRef = makeFunctionReference<'query', { workspaceToken?: string }, Result<'loadCreations'>['items']>('studio/creations:list');
const getCreationRef = makeFunctionReference<'query', { id: string; workspaceToken?: string }, Result<'loadCreation'>['item'] | null>('studio/creations:get');
const createCreationRef = makeFunctionReference<'mutation', { prompt: string; privateNote?: string; workspaceToken?: string }, { id: string }>('studio/creations:create');
const refineCreationRef = makeFunctionReference<'mutation', { id: string; instruction: string; workspaceToken?: string }, { ok: boolean }>('studio/creations:refine');
const saveNoteRef = makeFunctionReference<'mutation', { id: string; privateNote: string; workspaceToken?: string }, { ok: boolean }>('studio/creations:updatePrivateNote');
const undoCreationRef = makeFunctionReference<'mutation', { id: string; workspaceToken?: string }, { ok: boolean }>('studio/creations:undo');
const removeCreationRef = makeFunctionReference<'mutation', { id: string; workspaceToken?: string }, { ok: boolean }>('studio/creations:remove');
const submitPreviewRef = makeFunctionReference<'mutation', { id: string; guestName: string; choice?: string; amount?: number; note?: string; workspaceToken?: string }, Result<'submitPreview'>>('studio/creations:submitPreviewResponse');
const createShareRef = makeFunctionReference<'mutation', { id: string; workspaceToken?: string }, { slug: string; url: string }>('studio/creations:createShare');
const getShareRef = makeFunctionReference<'query', { slug: string }, Result<'loadShare'>['share'] | null>('studio/shares:getShareBySlug');
const submitShareRef = makeFunctionReference<'mutation', { slug: string; guestName: string; choice?: string; amount?: number; note?: string }, Result<'submitGuest'>>('studio/shares:submitShareResponse');

const emptySpec: Result<'loadCreation'>['item']['spec'] = {
  kind: 'booking',
  title: '',
  subtitle: '',
  when: '',
  capacity: 0,
  itemLabel: 'seat',
  actionLabel: 'Save my seat',
  options: [],
  unit: '',
  goal: 0,
};

const emptyDetail: Result<'loadCreation'>['item'] = {
  id: '',
  prompt: '',
  spec: emptySpec,
  privateNote: '',
  canUndo: false,
  latestShareSlug: '',
  latestShareUrl: '',
  responseCount: 0,
  remaining: 0,
  totalAmount: 0,
  tallies: [],
  responses: [],
  createdAt: 0,
  updatedAt: 0,
};

const emptyShare: Result<'loadShare'>['share'] = {
  slug: '',
  version: 1,
  createdAt: 0,
  spec: emptySpec,
  responseCount: 0,
  remaining: 0,
  totalAmount: 0,
  tallies: [],
  responses: [],
};

export function createStudioSources(client: ConvexClient) {
  return {
    hostInfo: () => ({ native: exactHost() !== 'web' }),

    loadCreations: ([rev], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      return client.query(rev, listCreationsRef, { workspaceToken }, items => ({
        ready: true,
        items: items ?? [],
      }));
    },

    loadCreation: ([id, rev], store) => {
      if (!id) return Promise.resolve({ ready: true, found: false, item: emptyDetail });
      const workspaceToken = getOrCreateWorkspaceToken(store);
      return client.query(rev, getCreationRef, { id, workspaceToken }, item => ({
        ready: true,
        found: item !== null,
        item: item ?? emptyDetail,
      }));
    },

    createApp: async ([prompt, privateNote], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      const res = await client.mutation(createCreationRef, {
        prompt,
        ...(privateNote ? { privateNote } : {}),
        workspaceToken,
      });
      return { id: res.id, error: '' };
    },

    refineApp: async ([id, instruction], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      const res = await client.mutation(refineCreationRef, { id, instruction, workspaceToken });
      return { ok: res.ok };
    },

    savePrivateNote: async ([id, privateNote], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      const res = await client.mutation(saveNoteRef, { id, privateNote, workspaceToken });
      return { ok: res.ok };
    },

    undoApp: async ([id], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      const res = await client.mutation(undoCreationRef, { id, workspaceToken });
      return { ok: res.ok };
    },

    deleteApp: async ([id], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      const res = await client.mutation(removeCreationRef, { id, workspaceToken });
      return { ok: res.ok };
    },

    submitPreview: async ([id, guestName, choice, amount, note], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      return client.mutation(submitPreviewRef, {
        id,
        guestName,
        choice,
        amount,
        note,
        workspaceToken,
      });
    },

    createShareLink: async ([id], store) => {
      const workspaceToken = getOrCreateWorkspaceToken(store);
      const res = await client.mutation(createShareRef, { id, workspaceToken });
      return { slug: res.slug, url: res.url, error: '' };
    },

    loadShare: ([slug, rev]) => {
      if (!slug) return Promise.resolve({ ready: true, found: false, share: emptyShare });
      return client.query(rev, getShareRef, { slug }, share => ({
        ready: true,
        found: share !== null,
        share: share ?? emptyShare,
      }));
    },

    submitGuest: async ([slug, guestName, choice, amount, note]) => {
      return client.mutation(submitShareRef, { slug, guestName, choice, amount, note });
    },
  } satisfies Pick<
    Sources,
    | 'hostInfo'
    | 'loadCreations'
    | 'loadCreation'
    | 'createApp'
    | 'refineApp'
    | 'savePrivateNote'
    | 'undoApp'
    | 'deleteApp'
    | 'submitPreview'
    | 'createShareLink'
    | 'loadShare'
    | 'submitGuest'
  >;
}
