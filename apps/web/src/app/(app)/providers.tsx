'use client';

import { MutationCache, QueryClient, onlineManager, type Mutation } from '@tanstack/react-query';
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { ReactQueryDevtools } from '@tanstack/react-query-devtools';
import { useEffect, useState } from 'react';
import { idbPersisterStorage } from '../../lib/offline-db';
import { registerOfflineMutationDefaults, OFFLINE_KEYS } from '../../lib/offline-mutations';
import { ensureFreshSession } from '../../lib/api';
import { useAuthStore } from '../../store/auth';
import { isAccountPausedError, isRetryableError } from '../../lib/network-error';
import { COMPANY_PLAN_KEY } from '../../lib/use-company-plan';
import { needsDefaultErrorToast } from '../../lib/mutation-errors';
import { apiMessage } from '../../lib/utils';
import { toast } from '../../components/ui/use-toast';
import { HOME_PATH } from '../../lib/home-path';

const OFFLINE_KEY_HEADS = new Set(Object.values(OFFLINE_KEYS).map((k) => k.join('|')));

/** Offline persistence is a technician-only feature — field crews lose signal,
 *  office/owner staff don't need their data cached on-device. We read the LIVE
 *  role from the auth store (its source of truth) rather than a value captured
 *  at mount, so a login that happens after mount is picked up. */
function currentUserIsTechnician(): boolean {
    return useAuthStore.getState().user?.role === 'TECHNICIAN';
}

// Non-technicians get this: the cache is never written to disk, so nothing is
// restored and there's no offline queue — normal online behaviour.
const noopStorage = {
    getItem: async () => null,
    setItem: async () => {},
    removeItem: async () => {},
};

/** Storage that resolves its backing store on EVERY call. This is what makes
 *  the persister decision reactive: if the user logs in as a technician after
 *  the provider mounted, the next setItem lands in IndexedDB; office users
 *  always hit the no-op store, so their data is never cached on-device. */
/** The cache is stored per user, so a second tech signing in on a shared phone
 *  never restores (or replays) someone else's jobs and queued actions. */
export const userCacheKey = (key: string, userId: string) => `${key}:${userId}`;

// Set while the page reloads into the other view. What is in memory belongs to
// the old view: office data (with prices) must never land in the field cache.
let viewChanged = false;

const reactivePersisterStorage = {
    getItem: async (key: string) => {
        const user = useAuthStore.getState().user;
        if (!user || user.role !== 'TECHNICIAN') return null;
        const own = await idbPersisterStorage.getItem(userCacheKey(key, user.id));
        if (own !== null) return own;
        // One-time move of the pre-namespacing cache. It can only be trusted to
        // be this tech's when it holds their own assigned-jobs query.
        const legacy = await idbPersisterStorage.getItem(key);
        if (legacy === null) return null;
        await idbPersisterStorage.removeItem(key);
        return legacy.includes(`"technician-assigned-jobs","${user.id}"`) ? legacy : null;
    },
    setItem: (key: string, value: string) => {
        const user = useAuthStore.getState().user;
        if (viewChanged) return noopStorage.setItem();
        if (!user || user.role !== 'TECHNICIAN') return noopStorage.setItem();
        return idbPersisterStorage.setItem(userCacheKey(key, user.id), value);
    },
    removeItem: (key: string) => {
        const user = useAuthStore.getState().user;
        if (!user || user.role !== 'TECHNICIAN') return noopStorage.removeItem();
        return idbPersisterStorage.removeItem(userCacheKey(key, user.id));
    },
};

export const PERSIST_KEY = 'fieldio-rq-cache';

/** Decide which queued mutations survive a reload. We keep the mutationKey
 *  allow-list (only actions with a registered replayable default + serialisable
 *  variables — e.g. the receipt File on an expense can't be serialised), AND we
 *  broaden WHICH states persist: not just paused (offline), but also pending
 *  (mid-retry) and errored-with-a-retryable-error. Without that, a reload during
 *  a flaky reconnect would silently drop an in-flight field action. */
export function isReplayableMutation(mutation: Mutation) {
    const key = mutation.options?.mutationKey;
    if (!Array.isArray(key) || !OFFLINE_KEY_HEADS.has(key.join('|'))) return false;

    const { isPaused, status } = mutation.state;
    if (isPaused) return true; // queued offline, waiting for signal
    if (status === 'pending') return true; // in flight / mid-retry when we reloaded
    // Errored: a transient failure keeps retrying; a 4xx rejection is final but
    // is kept too, so it stays in the outbox as "failed" until the tech
    // discards it instead of vanishing silently on the next reload.
    if (status === 'error') return true;
    return false;
}

/** Field actions not yet on the server (queued, syncing or failed). */
export function unsyncedFieldActions(client: QueryClient): number {
    return client
        .getMutationCache()
        .getAll()
        .filter((m) => isReplayableMutation(m)).length;
}

/** Field actions saved on this device for someone in the office view. Null when they have no field data here. */
export async function savedFieldActions(userId: string): Promise<number | null> {
    const raw = await idbPersisterStorage.getItem(userCacheKey(PERSIST_KEY, userId));
    if (!raw) return null;
    try {
        return JSON.parse(raw).clientState?.mutations?.length ?? 0;
    } catch {
        return 0;
    }
}

export function Providers({ children }: { children: React.ReactNode }) {
    const [queryClient] = useState(() => {
        const client: QueryClient = new QueryClient({
            mutationCache: new MutationCache({
                onError: (error, _variables, _context, mutation) => {
                    if (isAccountPausedError(error)) void client.invalidateQueries({ queryKey: COMPANY_PLAN_KEY });
                    const key = mutation.options.mutationKey;
                    const isFieldAction = Array.isArray(key) && OFFLINE_KEY_HEADS.has(key.join('|'));
                    if (!needsDefaultErrorToast(mutation, isFieldAction)) return;
                    toast({
                        title: 'That did not go through',
                        description: apiMessage(error, 'Please check your connection and try again.'),
                        variant: 'destructive',
                    });
                },
            }),
            defaultOptions: {
                queries: {
                    staleTime: 60 * 1000,
                    // Keep cached data for a week so a tech who loses signal on
                    // Friday still has their jobs (and the offline queue) on
                    // Monday. Must match the persister maxAge below.
                    gcTime: 7 * 24 * 60 * 60 * 1000,
                    // Retry at most twice, and only for transient failures. A 4xx
                    // (incl. 401/403/404) is final — retrying wastes signal and
                    // delays showing the cached data.
                    retry: (failureCount, error) => isRetryableError(error) && failureCount < 2,
                },
                mutations: {
                    // Default networkMode: mutations fired offline are paused,
                    // persisted, and resumed automatically on reconnect.
                    // Office saves are not repeated on their own: after a lost reply the first
                    // one may have gone through, and most of them carry no Idempotency-Key.
                    // Field actions set their own endless retry in registerOfflineMutationDefaults.
                    retry: false,
                },
            },
        });
        // Register replayable field-action defaults before any persisted
        // paused mutation is restored.
        registerOfflineMutationDefaults(client);
        return client;
    });

    const [persister] = useState(() =>
        createAsyncStoragePersister({
            // Reactive storage: picks IndexedDB for technicians / no-op for office
            // on every call, so the choice follows the logged-in user's role.
            storage: reactivePersisterStorage,
            key: PERSIST_KEY,
            throttleTime: 1000,
        })
    );

    // Take over online/offline detection so that when signal returns we refresh
    // the session BEFORE react-query auto-resumes paused mutations. Otherwise the
    // whole offline queue replays with a stale/empty Bearer and the server answers
    // with a burst of 401s. react-query's own QueryClient subscription resumes the
    // paused mutations once we flip online → true, so we deliberately do NOT call
    // resumePausedMutations() here (that would double-resume).
    useEffect(() => {
        onlineManager.setEventListener((setOnline) => {
            if (typeof window === 'undefined') return () => undefined;
            const onOnline = () => {
                void ensureFreshSession().finally(() => setOnline(true));
            };
            const onOffline = () => setOnline(false);
            window.addEventListener('online', onOnline);
            window.addEventListener('offline', onOffline);
            return () => {
                window.removeEventListener('online', onOnline);
                window.removeEventListener('offline', onOffline);
            };
        });
    }, []);

    // The same person changing role (view switch here or in another tab) needs a
    // fresh app: the offline cache and every loaded screen belong to one role.
    useEffect(
        () =>
            useAuthStore.subscribe(({ user }, { user: before }) => {
                if (!user || !before || user.id !== before.id || user.role === before.role) return;
                viewChanged = true;
                window.location.assign(HOME_PATH);
            }),
        [],
    );

    return (
        <PersistQueryClientProvider
            client={queryClient}
            persistOptions={{
                persister,
                // 7 days: a tech off-signal over a weekend must still restore the
                // cache and the queued mutations. Shape is unchanged, so no buster bump.
                maxAge: 7 * 24 * 60 * 60 * 1000,
                buster: 'v1',
                dehydrateOptions: {
                    shouldDehydrateMutation: isReplayableMutation,
                },
            }}
            onSuccess={() => {
                // Only technicians have a restored on-device cache/queue to flush.
                if (!currentUserIsTechnician()) return;
                // Cache restored (app start). Prime a valid access token FIRST
                // (single-flight, shared with route bootstrap) so replayed offline
                // mutations carry a fresh Bearer and never trigger a 401 storm.
                // This is the reload/restore path; the reconnect path is handled by
                // the onlineManager listener above — the two don't overlap.
                ensureFreshSession().finally(() => {
                    // Resume offline-queued (paused) mutations.
                    queryClient.resumePausedMutations().then(() => {
                        queryClient.invalidateQueries();
                    });
                    // Mutations restored as 'pending' (in flight when we reloaded) or
                    // errored-but-retryable are NOT paused, so the call above skips them
                    // and they'd show "Syncing…" forever. Kick each one off again — the
                    // stable Idempotency-Key makes a re-run safe.
                    queryClient.getMutationCache().getAll().forEach((m) => {
                        if (!isReplayableMutation(m)) return;
                        // A restored final rejection stays failed in the outbox;
                        // re-sending it would only be refused again.
                        if (m.state.status === 'error' && !isRetryableError(m.state.failureReason)) return;
                        if (!m.state.isPaused && m.state.status !== 'success') {
                            void (m as unknown as { continue?: () => Promise<unknown> })
                                .continue?.()
                                ?.catch(() => undefined);
                        }
                    });
                });
            }}
        >
            {children}
            <ReactQueryDevtools initialIsOpen={false} />
        </PersistQueryClientProvider>
    );
}
