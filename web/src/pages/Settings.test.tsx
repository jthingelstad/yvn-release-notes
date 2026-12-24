// "Starts tomorrow" beside a new send time or city.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from '@tanstack/react-router';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { Me } from '../lib/types.ts';
import { Settings } from './Settings.tsx';

const me: Me = {
  new: false,
  email: 'ada@example.com',
  birthday: '1981-06-14',
  tz: 'America/Chicago',
  send_time: '13:00',
  status: 'active',
  transcribe: false,
  describe: false,
  badges: true,
  here: true,
  today: '2026-10-13',
  version: '4.5.121',
  city: 'Minneapolis',
  pause_starts: '2026-10-13'
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('says a new time starts tomorrow only when the answer does', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_: string, init?: RequestInit) => {
      if (init?.method !== 'PUT')
        return new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } });
      const { send_time } = JSON.parse(String(init.body));
      return new Response(
        JSON.stringify({ ...me, send_time, ...(send_time === '07:00' ? { starts_tomorrow: true } : {}) }),
        { headers: { 'content-type': 'application/json' } }
      );
    })
  );
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity, retry: false } } });
  client.setQueryData(['me'], me);
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
  render(
    <RouterContextProvider router={router}>
      <QueryClientProvider client={client}>
        <Settings />
      </QueryClientProvider>
    </RouterContextProvider>
  );
  const pick = (value: string) => fireEvent.change(screen.getByLabelText('Send my email at'), { target: { value } }),
    line = () => document.getElementById('send-time-saved');
  pick('07:00');
  await waitFor(() => expect(line()?.textContent).toBe('Saved. Starts tomorrow.'));
  expect(line()?.hidden).toBe(false);
  expect(document.getElementById('city-saved')?.hidden).toBe(true);
  pick('17:00');
  await waitFor(() => expect(line()?.textContent).toBe('Saved.'));
});
