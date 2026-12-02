// The sign-in page's words when Cloudflare Turnstile, enforced, refuses the
// email (POST /api/auth/start answers 403 `turnstile`): on "Send me a link"
// and on "send it again" alike, the page says SAY.turnstile. And the form's
// button following the widget (lib/turnstile.ts, here a stand-in): held with
// the widget's words until it is free, one press one request, and a token
// that went with a failed request replaced.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SAY } from '../lib/say.ts';

vi.mock('@tanstack/react-router', async (original) => ({
  ...(await original<typeof import('@tanstack/react-router')>()),
  useLocation: () => '',
  useNavigate: () => () => undefined,
  useRouterState: () => '/',
  Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>
}));
vi.mock('../lib/nav.ts', () => ({ useGo: () => () => undefined, useSignedInAs: () => () => undefined }));
const widget = vi.hoisted(() => {
  const fields = { turnstile_token: 'token', turnstile_wait_ms: 900 };
  return {
    fields,
    view: { free: true, kind: '' as '' | 'wait' | 'stop', text: '', widget: true, started: true },
    handle: {
      fieldsFor: vi.fn((): typeof fields | null => fields),
      whenFree: vi.fn(async (): Promise<typeof fields | null> => fields),
      spent: vi.fn(),
      used: vi.fn(() => false)
    }
  };
});
vi.mock('../lib/turnstile.ts', () => ({
  useTurnstile: () => ({ slotRef: () => undefined, turnstile: widget.handle, view: widget.view })
}));

const { Home } = await import('./Home.tsx');

const REFUSED = 'We couldn’t confirm you’re not a bot. Reload the page and try again.';

function serve(start = () => new Response(JSON.stringify({ error: 'turnstile' }), { status: 403 })) {
  const fetch = vi.fn(async (path: string) =>
    path === '/api/auth/start' ? start() : new Response(JSON.stringify({ error: 'signed-out' }), { status: 401 })
  );
  vi.stubGlobal('fetch', fetch);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Home />
    </QueryClientProvider>
  );
  return fetch;
}
const started = (fetch: ReturnType<typeof serve>) => fetch.mock.calls.filter(([path]) => path === '/api/auth/start');

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  Object.assign(widget.view, { free: true, kind: '', text: '' });
  widget.handle.fieldsFor.mockImplementation(() => widget.fields);
  widget.handle.whenFree.mockImplementation(async () => widget.fields);
  widget.handle.spent.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, '', '/');
});

describe('Home, refused by Turnstile', () => {
  it('is the one sentence every site shows', () => {
    expect(SAY.turnstile).toBe(REFUSED);
  });

  it('says it under the email form when "Send me a link" is refused', async () => {
    history.replaceState(null, '', '/#sign-in');
    const fetch = serve();
    await userEvent.type(await screen.findByRole('textbox', { name: 'Your email' }), 'ada@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send me a link' }));
    await waitFor(() => expect(started(fetch)).toHaveLength(1));
    const form = document.getElementById('start-form')!;
    await waitFor(() => expect(form.querySelector('[role=alert]')?.textContent).toBe(REFUSED));
    expect(form.hidden).toBe(false);
    expect(document.getElementById('check')!.hidden).toBe(true);
    // The token went with the refused request: the widget gets a new one.
    expect(widget.handle.spent).toHaveBeenCalledTimes(1);
  });

  it('says it under the code form when "send it again" is refused', async () => {
    sessionStorage.setItem('rn-email', 'ada@example.com');
    const fetch = serve();
    await waitFor(() => expect(document.getElementById('check')!.hidden).toBe(false));
    await userEvent.click(screen.getByRole('link', { name: 'send it again' }));
    await waitFor(() => expect(started(fetch)).toHaveLength(1));
    const form = document.getElementById('code-form')!;
    await waitFor(() => expect(form.querySelector('[role=alert]')?.textContent).toBe(REFUSED));
    expect(document.getElementById('resent')!.hidden).toBe(true);
  });
});

describe('Home, the button follows the widget', () => {
  const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Send me a link' });
  const note = () => document.querySelector<HTMLElement>('#start-form .turnstile-note')!;

  it('is held with the widget’s words under it, and a press of Return sends nothing', async () => {
    Object.assign(widget.view, { free: false, kind: 'wait', text: 'Checking your browser…' });
    widget.handle.fieldsFor.mockImplementation(() => null);
    history.replaceState(null, '', '/#sign-in');
    const fetch = serve();
    const field = await screen.findByRole('textbox', { name: 'Your email' });
    expect(button().disabled).toBe(true);
    expect(note().hidden).toBe(false);
    expect(note().textContent).toBe('Checking your browser…');
    // The widget sits between the email and the button.
    expect(field.compareDocumentPosition(note()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(note().compareDocumentPosition(button()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.type(field, 'ada@example.com{Enter}');
    await new Promise((r) => setTimeout(r, 20));
    expect(started(fetch)).toHaveLength(0);
  });

  it('in enforce, a check that can’t run is drawn as an error and the button stays held', async () => {
    Object.assign(widget.view, { free: false, kind: 'stop', text: 'This browser can’t run the check.' });
    history.replaceState(null, '', '/#sign-in');
    serve();
    await screen.findByRole('textbox', { name: 'Your email' });
    expect(button().disabled).toBe(true);
    expect(note().dataset.kind).toBe('stop');
  });

  it('once free, one press is one request, carrying the widget’s fields', async () => {
    history.replaceState(null, '', '/#sign-in');
    let answer!: (r: Response) => void;
    const fetch = serve(() => new Promise<Response>((resolve) => (answer = resolve)) as unknown as Response);
    await userEvent.type(await screen.findByRole('textbox', { name: 'Your email' }), 'ada@example.com');
    expect(button().disabled).toBe(false);
    expect(note().hidden).toBe(true);
    await userEvent.dblClick(button());
    await userEvent.click(button());
    await waitFor(() => expect(started(fetch)).toHaveLength(1));
    const [, init] = started(fetch)[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      email: 'ada@example.com',
      turnstile_token: 'token',
      turnstile_wait_ms: 900
    });
    answer(new Response(JSON.stringify({ ok: true }), { status: 202 }));
    await waitFor(() => expect(document.getElementById('check')!.hidden).toBe(false));
    expect(widget.handle.spent).not.toHaveBeenCalled();
  });

  it('"send it again" sends nothing while the widget holds it, and its words show under the step', async () => {
    Object.assign(widget.view, { free: false, kind: 'stop', text: 'The check didn’t finish.' });
    widget.handle.whenFree.mockImplementation(async () => null);
    sessionStorage.setItem('rn-email', 'ada@example.com');
    const fetch = serve();
    await waitFor(() => expect(document.getElementById('check')!.hidden).toBe(false));
    await userEvent.click(screen.getByRole('link', { name: 'send it again' }));
    await waitFor(() => expect(widget.handle.whenFree).toHaveBeenCalledWith('ada@example.com'));
    expect(started(fetch)).toHaveLength(0);
    const form = document.getElementById('start-form')!;
    expect(form.hidden).toBe(false);
    expect(form.dataset.parked).toBe('');
    expect(form.querySelector<HTMLElement>('.turnstile-box')!.dataset.wanted).toBe('');
    expect(note().textContent).toBe('The check didn’t finish.');
  });
});
