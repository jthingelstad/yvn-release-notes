// What a note being written survives: a failed save, a second try, the
// next note already started, midnight, and a change made somewhere else.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Note, Today as TodayData } from '../lib/types.ts';
import { todayQuery } from '../lib/queries.ts';
import { Today } from '../pages/Today.tsx';
import { draftFor, NoteForm } from './noteform.tsx';
import { NoteList } from './notelist.tsx';

vi.mock('@tanstack/react-router', async (real) => ({
  ...(await real<typeof import('@tanstack/react-router')>()),
  useBlocker: () => undefined,
  useRouterState: () => '',
  useLocation: ({ select }: { select?: (l: object) => unknown } = {}) => {
    const at = { hash: '', pathname: '/today/', searchStr: '', href: '/today/' };
    return select ? select(at) : at;
  },
  Link: ({ children }: { children: ReactNode }) => <a href="/">{children}</a>
}));

const day = '2026-10-28';
type Sent = { method: string; path: string; body: Record<string, unknown> };
let sent: Sent[], answers: ((s: Sent) => Promise<Response> | Response)[];
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  sent = [];
  answers = [];
  sessionStorage.clear();
  vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
    if ((init.method ?? 'GET') === 'GET') return json({ error: 'off' }, 500);
    const s = { method: init.method!, path, body: JSON.parse(String(init.body)) };
    sent.push(s);
    return answers.shift()!(s);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (children: ReactNode, c = client()) => <QueryClientProvider client={c}>{children}</QueryClientProvider>;
const box = () => document.querySelector<HTMLTextAreaElement>('#note-form textarea')!;
const type = (text: string) => fireEvent.change(box(), { target: { value: text } });
const press = async () => {
  await act(async () => {
    fireEvent.submit(document.querySelector('#note-form')!);
  });
};
const form = () => wrap(<NoteForm day={day} label="Add" placeholder="" submit="Save note" />);

describe('the note form', () => {
  it('names the draft the same when a save is tried again, and anew for the next note', async () => {
    render(form());
    answers = [() => Promise.reject(new Error('offline')), () => json({ id: 'w-1' }, 201), () => json({}, 201)];
    type('hello');
    await press();
    await waitFor(() => expect(box().value).toBe('hello'));
    await press();
    await waitFor(() => expect(sent.length).toBe(2));
    expect(sent[0]!.body.draft).toMatch(/^[0-9a-f]{20}$/);
    expect(sent[1]!.body.draft).toBe(sent[0]!.body.draft);
    await waitFor(() => expect(box().value).toBe(''));
    type('another');
    await press();
    await waitFor(() => expect(sent.length).toBe(3));
    expect(sent[2]!.body.draft).not.toBe(sent[0]!.body.draft);
  });

  it('names a draft by its files too: another photo is another note', () => {
    const photo = (name: string) => new File(['x'], name, { type: 'image/png', lastModified: 1 });
    const first = draftFor(day, 'hello', [], [photo('a.png')]);
    sessionStorage.setItem(`rn-draft-id-${day}`, JSON.stringify(first));
    expect(draftFor(day, 'hello', [], [photo('a.png')]).id).toBe(first.id);
    expect(draftFor(day, 'hello', [], [photo('b.png')]).id).not.toBe(first.id);
  });

  it('keeps the next note when the one before it fails', async () => {
    render(form());
    let fail = (_: Response) => {};
    answers = [() => new Promise<Response>((resolve) => (fail = resolve))];
    type('first');
    await press();
    await waitFor(() => expect(box().value).toBe(''));
    type('second, half');
    await act(async () => fail(json({ error: 'unavailable' }, 503)));
    await waitFor(() => expect(box().value).toBe('first\n\nsecond, half'));
    expect(sessionStorage.getItem(`rn-draft-${day}`)).toBe('first\n\nsecond, half');
    // Both together are another note than the first: a name of its own, which
    // its own retries keep.
    answers = [() => json({ error: 'unavailable' }, 503), () => json({ id: 'w-2' }, 201)];
    await press();
    await waitFor(() => expect(box().value).toBe('first\n\nsecond, half'));
    await press();
    await waitFor(() => expect(sent.length).toBe(3));
    const [one, two, three] = sent.map((s) => s.body.draft);
    expect(two).not.toBe(one);
    expect(three).toBe(two);
  });
});

describe('editing a note', () => {
  it('sends the revision it opened, and after a change elsewhere the one it was told', async () => {
    const n = { id: 'w-1', source: 'web', text: 'one', revision: 'r1' } as Note;
    render(wrap(<NoteList day={day} notes={[n]} tz="America/Chicago" version="45.4.14" />));
    answers = [() => json({ error: 'note-changed', revision: 'r2' }, 409), () => json({})];
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByLabelText('Edit this note'), { target: { value: 'mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText(/changed somewhere else/);
    expect((screen.getByLabelText('Edit this note') as HTMLTextAreaElement).value).toBe('mine');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(sent.map((s) => s.body.revision)).toEqual(['r1', 'r2']));
  });
});

describe('Today past midnight', () => {
  it('keeps a note being written on its day, and turns once there is nothing unsaved', async () => {
    const c = client(),
      today = (date: string): TodayData =>
        ({
          date,
          version: '45.4.14',
          tz: 'America/Chicago',
          notes: [],
          next: { version: '45.5.0', date: '2026-11-14' },
          dots: 4,
          lived: { week: 1, day: 1 },
          streak: { current: 0, longest: 0, today: false }
        }) as unknown as TodayData;
    c.setQueryData(todayQuery.queryKey, today(day));
    render(wrap(<Today />, c));
    await waitFor(() => expect(box()).toBeTruthy());
    type('late thought');
    await act(async () => void c.setQueryData(todayQuery.queryKey, today('2026-10-29')));
    expect(await screen.findByText(/the day you started this note/)).toBeTruthy();
    expect(box().value).toBe('late thought');
    answers = [() => json({ id: 'w-1' }, 201)];
    await press();
    await waitFor(() => expect(sent[0]!.path).toBe(`/api/days/${day}/notes`));
    await waitFor(() => expect(screen.getByText('Add to today')).toBeTruthy());
  });
});
