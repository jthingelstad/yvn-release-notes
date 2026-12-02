// The sign-in form's Turnstile handle, with a stand-in for Cloudflare's script
// and for the server's mode. The button follows the widget, not a clock.
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ASKING,
  attachTurnstile,
  BLOCKED,
  CHECKING,
  GIVE_UP_MS,
  MODE_WAIT_MS,
  RETRY_INTERVAL_MS,
  retryable,
  SITE_KEY,
  STILL,
  STUCK,
  UNSUPPORTED,
  useTurnstile,
  type TurnstileApi,
  type TurnstileMode
} from './turnstile.ts';

type Options = Parameters<TurnstileApi['render']>[1];

function standIn() {
  const renders: Options[] = [];
  const api: TurnstileApi = {
    render: (_el, options) => {
      renders.push(options);
      return `w${renders.length}`;
    },
    reset: vi.fn(),
    remove: vi.fn()
  };
  return { api, renders, load: vi.fn(async () => api) };
}

// A widget on a form, in a mode; `mode` answers at once unless told to wait.
async function drawn(mode: TurnstileMode | Promise<TurnstileMode> = 'observe', load?: () => Promise<TurnstileApi>) {
  const s = standIn();
  const t = attachTurnstile(
    () => document.createElement('div'),
    'signin',
    load ?? s.load,
    async () => mode
  );
  t.start();
  await vi.advanceTimersByTimeAsync(0);
  const widget = () => s.renders[0]!;
  return { s, t, widget };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the widget', () => {
  it('is drawn once the form is, always shown, as wide as the form, managed, and retries on its own', async () => {
    const s = standIn();
    const t = attachTurnstile(
      () => document.createElement('div'),
      'signin',
      s.load,
      async () => 'observe'
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(s.load).not.toHaveBeenCalled();
    expect(t.view().started).toBe(false);
    t.start();
    t.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(s.load).toHaveBeenCalledTimes(1);
    expect(s.renders).toHaveLength(1);
    expect(s.renders[0]).toMatchObject({
      sitekey: SITE_KEY,
      action: 'signin',
      appearance: 'always',
      size: 'flexible',
      'refresh-expired': 'auto',
      retry: 'auto',
      'retry-interval': RETRY_INTERVAL_MS
    });
    expect(t.view().started).toBe(true);
  });

  it('knows which codes Cloudflare never retries', () => {
    expect(retryable('600010')).toBe(true);
    expect(retryable('300030')).toBe(true);
    for (const code of ['110100', '110110', '110200', '200100', '400020', '400021', '400070'])
      expect(retryable(code)).toBe(false);
  });
});

describe('the button follows the widget', () => {
  it('is held, with a word under the widget, until the widget gives a token; a press then sends it at once', async () => {
    const { t, widget } = await drawn();
    expect(t.view()).toMatchObject({ free: false, kind: 'wait', text: CHECKING });
    expect(t.fieldsFor('ada@example.com')).toBeNull();
    await vi.advanceTimersByTimeAsync(1200);
    widget().callback('tok-1');
    expect(t.view()).toMatchObject({ free: true, kind: '', text: '' });
    await vi.advanceTimersByTimeAsync(30000);
    // The wait is how long the widget held the button, not how long the page was open.
    expect(t.fieldsFor('Ada@Example.com')).toEqual({ turnstile_token: 'tok-1', turnstile_wait_ms: 1200 });
  });

  it('asks while a checkbox shows, and never gives up on the person', async () => {
    const { t, widget } = await drawn();
    widget()['before-interactive-callback']();
    expect(t.view()).toMatchObject({ free: false, kind: 'wait', text: ASKING });
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS * 4);
    expect(t.view()).toMatchObject({ free: false, text: ASKING });
    widget()['after-interactive-callback']();
    expect(t.view().text).toBe(CHECKING);
    widget().callback('tok-1');
    expect(t.view().free).toBe(true);
  });

  it('keeps the button held through a retryable error, and lets Cloudflare retry', async () => {
    const { t, widget } = await drawn();
    expect(widget()['error-callback']('600010')).toBe(false);
    expect(t.view()).toMatchObject({ free: false, kind: 'wait', text: CHECKING });
    await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    widget().callback('tok-1');
    expect(t.view().free).toBe(true);
    expect(t.fieldsFor('ada@example.com')).toMatchObject({ turnstile_token: 'tok-1' });
  });

  it('gives a retryable error after a token a wait of its own, so a retry that stalls is said', async () => {
    const { t, widget } = await drawn();
    widget().callback('tok-1');
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS * 2);
    expect(t.view().free).toBe(true);
    widget()['error-callback']('600010');
    expect(t.view()).toMatchObject({ free: false, kind: 'wait', text: CHECKING });
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(t.view()).toMatchObject({ free: true, text: STUCK + STILL });
  });

  it('does not let errors that keep coming push the end away', async () => {
    const { t, widget } = await drawn();
    for (let waited = 0; waited < GIVE_UP_MS + RETRY_INTERVAL_MS; waited += RETRY_INTERVAL_MS) {
      widget()['error-callback']('600010');
      await vi.advanceTimersByTimeAsync(RETRY_INTERVAL_MS);
    }
    expect(t.view()).toMatchObject({ free: true, text: STUCK + STILL });
  });

  it('asks for a checkbox that shows after the wait ran out, instead of calling it a failure', async () => {
    const { t, widget } = await drawn();
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(t.view().text).toBe(STUCK + STILL);
    widget()['before-interactive-callback']();
    expect(t.view()).toMatchObject({ free: false, kind: 'wait', text: ASKING });
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS * 4);
    expect(t.view().text).toBe(ASKING);
    widget()['after-interactive-callback']();
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(t.view().text).toBe(STUCK + STILL);
  });

  it('holds the button again when the token expires, until the widget’s own refresh', async () => {
    const { t, widget } = await drawn();
    widget().callback('tok-1');
    widget()['expired-callback']();
    expect(t.view()).toMatchObject({ free: false, text: CHECKING });
    expect(t.fieldsFor('ada@example.com')).toBeNull();
    widget().callback('tok-2');
    expect(t.fieldsFor('ada@example.com')).toMatchObject({ turnstile_token: 'tok-2' });
  });
});

describe('a check that can’t run is said before any press', () => {
  it('observe: the script didn’t load, came empty or never arrived; the button comes free with the reason', async () => {
    const blocked = await drawn('observe', async () => {
      throw new Error('turnstile-blocked');
    });
    expect(blocked.t.view()).toEqual({
      free: true,
      kind: 'wait',
      text: BLOCKED + STILL,
      widget: false,
      started: true
    });
    expect(blocked.t.fieldsFor('ada@example.com')).toEqual({
      turnstile_token: '',
      turnstile_wait_ms: 0,
      turnstile_reason: 'script-blocked'
    });

    const empty = await drawn('observe', async () => {
      throw new Error('turnstile-unavailable');
    });
    expect(empty.t.view().text).toBe(BLOCKED + STILL);
    expect(empty.t.fieldsFor('ada@example.com')?.turnstile_reason).toBe('script-empty');

    const never = await drawn('observe', () => new Promise<TurnstileApi>(() => undefined));
    expect(never.t.view()).toMatchObject({ free: false, text: CHECKING });
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(never.t.view()).toMatchObject({ free: true, text: BLOCKED + STILL });
    expect(never.t.fieldsFor('ada@example.com')).toMatchObject({
      turnstile_reason: 'loading-timeout',
      turnstile_wait_ms: GIVE_UP_MS
    });
  });

  it('observe: a browser Cloudflare won’t run in, a final code, or nothing in time', async () => {
    const unsupported = await drawn();
    unsupported.widget()['unsupported-callback']();
    expect(unsupported.t.view()).toMatchObject({ free: true, text: UNSUPPORTED + STILL });
    expect(unsupported.t.fieldsFor('ada@example.com')?.turnstile_reason).toBe('unsupported');

    const final = await drawn();
    final.widget()['error-callback']('110200');
    expect(final.t.view()).toMatchObject({ free: true, kind: 'wait', text: STUCK + STILL });
    expect(final.t.fieldsFor('ada@example.com')?.turnstile_reason).toBe('error:110200');

    const slow = await drawn();
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS - 1);
    expect(slow.t.view().free).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(slow.t.view()).toMatchObject({ free: true, text: STUCK + STILL });
    expect(slow.t.fieldsFor('ada@example.com')?.turnstile_reason).toBe('solving-timeout');

    // The last error is the reason when it never mended.
    const erroring = await drawn();
    erroring.widget()['error-callback']('600010');
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(erroring.t.fieldsFor('ada@example.com')?.turnstile_reason).toBe('error:600010');
  });

  it('enforce: the button stays held and the sentence is an error; a token that comes later frees it', async () => {
    const { t, widget } = await drawn('enforce');
    widget()['error-callback']('110200');
    expect(t.view()).toMatchObject({ free: false, kind: 'stop', text: STUCK });
    expect(t.fieldsFor('ada@example.com')).toBeNull();
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS);
    expect(t.view().kind).toBe('stop');

    const blocked = await drawn('enforce', async () => {
      throw new Error('turnstile-blocked');
    });
    expect(blocked.t.view()).toMatchObject({ free: false, kind: 'stop', text: BLOCKED });

    const unsupported = await drawn('enforce');
    unsupported.widget()['unsupported-callback']();
    expect(unsupported.t.view()).toMatchObject({ free: false, kind: 'stop', text: UNSUPPORTED });
    unsupported.widget().callback('tok-1');
    expect(unsupported.t.view()).toMatchObject({ free: true, kind: '', text: '' });
  });

  it('holds the button until the mode is known, and takes a mode it can’t read as observe', async () => {
    let answer!: (m: TurnstileMode) => void;
    const { t } = await drawn(new Promise<TurnstileMode>((resolve) => (answer = resolve)), async () => {
      throw new Error('turnstile-blocked');
    });
    expect(t.view()).toMatchObject({ free: false, kind: 'wait', text: BLOCKED });
    answer('enforce');
    await vi.advanceTimersByTimeAsync(0);
    expect(t.view()).toMatchObject({ free: false, kind: 'stop', text: BLOCKED });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      })
    );
    const unread = attachTurnstile(
      () => document.createElement('div'),
      'signin',
      async () => {
        throw new Error('turnstile-blocked');
      }
    );
    unread.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(unread.view()).toMatchObject({ free: true, text: BLOCKED + STILL });

    // A mode route that never answers is the default after MODE_WAIT_MS.
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => undefined))
    );
    const stalled = attachTurnstile(
      () => document.createElement('div'),
      'signin',
      async () => {
        throw new Error('turnstile-blocked');
      }
    );
    stalled.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(stalled.view()).toMatchObject({ free: false, kind: 'wait', text: BLOCKED });
    await vi.advanceTimersByTimeAsync(MODE_WAIT_MS);
    expect(stalled.view()).toMatchObject({ free: true, text: BLOCKED + STILL });

    const asked = vi.fn(async () => new Response(JSON.stringify({ mode: 'enforce' })));
    vi.stubGlobal('fetch', asked);
    const server = attachTurnstile(
      () => document.createElement('div'),
      'signin',
      async () => {
        throw new Error('turnstile-blocked');
      }
    );
    server.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked).toHaveBeenCalledWith('/api/auth/turnstile', expect.anything());
    expect(server.view().kind).toBe('stop');
  });

  it('off: no widget, the button free, and the request says so', async () => {
    const { s, t } = await drawn('off');
    expect(s.renders).toHaveLength(0);
    expect(t.view()).toMatchObject({ free: true, text: '', widget: false });
    expect(t.fieldsFor('ada@example.com')).toEqual({
      turnstile_token: '',
      turnstile_wait_ms: 0,
      turnstile_reason: 'no-widget'
    });

    // A widget drawn before the mode came is taken away.
    let answer!: (m: TurnstileMode) => void;
    const late = await drawn(new Promise<TurnstileMode>((resolve) => (answer = resolve)));
    answer('off');
    await vi.advanceTimersByTimeAsync(0);
    expect(late.s.api.remove).toHaveBeenCalledWith('w1');
    expect(late.t.view().free).toBe(true);
  });
});

describe('one press, one request', () => {
  it('a token sent with a request that failed is replaced before the next press, and the wait starts again', async () => {
    const { s, t, widget } = await drawn();
    widget().callback('tok-1');
    expect(t.fieldsFor('ada@example.com')).toMatchObject({ turnstile_token: 'tok-1' });
    expect(t.used()).toBe(true);
    t.spent();
    expect(s.api.reset).toHaveBeenCalledWith('w1');
    expect(t.view()).toMatchObject({ free: false, text: CHECKING });
    expect(t.fieldsFor('ada@example.com')).toBeNull();
    await vi.advanceTimersByTimeAsync(800);
    widget().callback('tok-2');
    expect(t.fieldsFor('ada@example.com')).toEqual({ turnstile_token: 'tok-2', turnstile_wait_ms: 800 });
  });

  it('a token kept for another address is never sent: the widget gets a new one first', async () => {
    const { s, t, widget } = await drawn();
    widget().callback('tok-1');
    expect(t.fieldsFor('ada@example.com')?.turnstile_token).toBe('tok-1');
    expect(t.fieldsFor('bea@example.com')).toBeNull();
    expect(s.api.reset).toHaveBeenCalledTimes(1);
    expect(t.view().free).toBe(false);
  });

  it('"send it again" reuses the kept token for the same address, up to three uses, then waits for a new one', async () => {
    const { s, t, widget } = await drawn();
    widget().callback('tok-1');
    expect(t.fieldsFor('ada@example.com')?.turnstile_token).toBe('tok-1');
    expect((await t.whenFree('ada@example.com'))?.turnstile_token).toBe('tok-1');
    expect((await t.whenFree('ADA@example.com'))?.turnstile_token).toBe('tok-1');
    const fourth = t.whenFree('ada@example.com');
    expect(s.api.reset).toHaveBeenCalledWith('w1');
    expect(t.view().free).toBe(false);
    widget().callback('tok-2');
    expect((await fourth)?.turnstile_token).toBe('tok-2');
  });

  it('"send it again" waits on the widget, never a clock: in enforce a check that can’t run sends nothing', async () => {
    const { t, widget } = await drawn('enforce');
    const waiting = t.whenFree('ada@example.com');
    let settled = false;
    void waiting.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(GIVE_UP_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await waiting).toBeNull();
    expect(t.view()).toMatchObject({ kind: 'stop', text: STUCK });
    widget().callback('tok-1');
    expect((await t.whenFree('ada@example.com'))?.turnstile_token).toBe('tok-1');
  });

  it('back from the browser’s cache after a send, the spent token is replaced', async () => {
    const s = standIn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ mode: 'observe' })))
    );
    window.turnstile = s.api;
    const { result } = renderHook(() => useTurnstile('signin', true));
    result.current.slotRef(document.createElement('div'));
    await vi.advanceTimersByTimeAsync(0);
    s.renders[0]!.callback('tok-1');
    expect(result.current.turnstile.fieldsFor('ada@example.com')?.turnstile_token).toBe('tok-1');
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    expect(s.api.reset).toHaveBeenCalledWith('w1');
    expect(result.current.turnstile.view().free).toBe(false);
    delete window.turnstile;
  });
});
