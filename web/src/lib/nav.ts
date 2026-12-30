// Moving between pages, and the profile most pages start from.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation, useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useMemo } from 'react';
import { ApiError } from './api.ts';
import { meQuery } from './queries.ts';
import { home, store } from './storage.ts';

// To another page in place of this one (location.replace): nothing to come
// back to with Back.
export function useGo() {
  const navigate = useNavigate();
  return useCallback((href: string) => navigate({ href, replace: true }), [navigate]);
}

// After signing in or out, nothing fetched for the last session is kept.
export function useSignedInAs() {
  const client = useQueryClient();
  const go = useGo();
  return useCallback(
    (href: string) => {
      client.clear();
      return go(href);
    },
    [client, go]
  );
}

// The profile. The gate (main.tsx) has it before a signed-in page shows;
// this follows it after, when it is fetched again: someone signed in
// without one yet goes to setup, and a session that ran out to sign in.
export function useMe() {
  const me = useQuery(meQuery);
  const go = useGo();
  const isNew = !!me.data?.new;
  const signedOut = me.error instanceof ApiError && me.error.answer.status === 401;
  useEffect(() => {
    if (isNew) go(home(true));
    else if (signedOut) {
      store.set('rn-back', location.pathname + location.search + location.hash);
      go('/#sign-in');
    }
  }, [isNew, signedOut, go]);
  return me;
}

// The address's ?query as plain strings, and its #hash.
export function useQueryParam(name: string): string | null {
  return useLocation({ select: (l) => new URLSearchParams(l.searchStr).get(name) });
}

export function useHashParam(name: string): string | null {
  return useLocation({ select: (l) => new URLSearchParams(l.hash).get(name) });
}

// Every value of one name in the fragment (#tag=a&tag=b), in order. Read as
// one string, so the page draws again only when they change.
export function useHashParams(name: string): string[] {
  const all = useLocation({ select: (l) => new URLSearchParams(l.hash).getAll(name).join('\n') });
  return useMemo(() => (all ? all.split('\n') : []), [all]);
}

// Whether the address is still this page's (a path such as '/release/').
// While a link's next page loads, the page it left is still drawn under the
// new address, its ?query gone: a page that sends its reader on when its
// query is missing asks this first, so a link away from it isn't bounced.
export function useStillAt(path: string): boolean {
  return useLocation({ select: (l) => l.pathname.startsWith(path) });
}
