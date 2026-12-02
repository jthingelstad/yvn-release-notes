// Cloudflare Turnstile for the one request that emails a typed address,
// POST /api/auth/start (sign-in, sign-up and "send it again"). The server
// checks the token (packages/backend/turnstile.ts) in the mode it is set to:
// `observe` records the answer and refuses nobody, `enforce` refuses a
// missing or failed token, `off` skips the check.
//
// Since 2026-12-02 the email form does what Cloudflare's own guide for a
// sign-in form does, as Road Sign Math's has since that morning. Until then
// the widget was hidden unless Cloudflare asked (`interaction-only`), loaded
// only once someone typed, the button always worked and a press waited five
// seconds for a token before going without one: in five days of enforce no
// real sign-in ever posted a token, the owner's included.
//
// - **The widget is always shown** (`appearance: 'always'`, Cloudflare's
//   default and "the best option for most implementations"), managed, as wide
//   as the form (`size: 'flexible'`), from the moment the email form is drawn
//   (`start()`), so a person sees it working, asking or failing.
// - **The button follows the widget, not a clock.** It is held (disabled,
//   with `CHECKING` under the widget, or `ASKING` while a checkbox shows)
//   until the widget gives a token; then it is free and a press sends at once.
//   A token that expires holds it again until the widget's own refresh.
// - **A check that can't run is said on the page, before any press**:
//   `BLOCKED` when Cloudflare's script didn't load (`script-blocked`), came
//   without its API (`script-empty`) or never arrived (`loading-timeout`);
//   `UNSUPPORTED` when Cloudflare says this browser can't run it
//   (`unsupported`); `STUCK` for a code Cloudflare never retries
//   (`FINAL_ERRORS`) and for a widget that gave nothing in `GIVE_UP_MS`
//   (`solving-timeout`, or the last `error:<code>`; never while a checkbox is
//   showing, which is the person's to answer). What the button does then is
//   the server's mode, which the page asks for (`GET /api/auth/turnstile`): in
//   `observe` it comes free, the sentence ends with `STILL` and the request
//   carries the reason; in `enforce` it stays held and the sentence is an
//   error, since that request would only be refused. Until the mode is known
//   it stays held; a mode that can't be read, or doesn't come in
//   `MODE_WAIT_MS`, is taken as `observe`, the server's default (if the server enforces after all, it refuses with its
//   own sentence, as before). A token that comes later frees it either way.
//   In `off` no widget is drawn and the button is free.
//
// Cloudflare's first error is not the end: the widget retries on its own
// (`retry: 'auto'`, every `RETRY_INTERVAL_MS`; until 2026-12-02 this page
// turned that off and reset the widget itself, at most twice), and
// Cloudflare documents most codes as retryable (one real sign-in was lost to
// 600010, 2026-10-30). So an error is only remembered and the button stays
// held; a token that comes later frees it. The error callback returns false,
// as Cloudflare's retry example does to "let Turnstile handle the retry".
//
// The request carries the token, or why there is none (`turnstile_reason`,
// the words above, or `no-widget` when the mode is off), and
// `turnstile_wait_ms`. **Its meaning changed on 2026-12-02**: it was how long
// a press waited for a token; it is now how long the widget held the button,
// from the form being drawn (or the widget being reset) until a token or a
// stated failure freed it. The server logs both and trusts neither.
//
// One press, one request. A token is single-use at Cloudflare, but the
// server keeps its verdict for five minutes and three uses, bound to the
// address it came with, so one token covers the first email and two "send it
// again"s (`tokenFor` hands it out while it is fresh for that address). A
// request that fails after carrying the token, a return to the form after a
// send ("use a different address", or back from the browser's cache) and a
// resend the kept token no longer covers reset the widget (`spent()`): the
// button is held again until the new token.
import { useEffect, useState, useSyncExternalStore } from 'react';

// Widget "Release Notes sign-in"; the site key is public.
export const SITE_KEY = '0x4AAAAAAFW0y7cvQQshNAwH';
export const SCRIPT_URL =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=releaseNotesTurnstileLoaded';
const MAX_USES = 3;
const MAX_AGE_MS = 270000;

/** How often the widget retries after an error (Cloudflare's default is 8 s). */
export const RETRY_INTERVAL_MS = 2000;
/**
 * How long a widget with no token, no final error and no checkbox showing
 * holds the button before the page says it didn't finish. Cloudflare:
 * "typically take only a few seconds".
 */
export const GIVE_UP_MS = 15000;

/**
 * How long the page waits for the mode before taking the server's default,
 * `observe`: a mode route that stalls must not hold the button for good
 * where the server would let the request through. A later answer still
 * counts.
 */
export const MODE_WAIT_MS = 5000;

/** Under the widget while it works, and while it asks. */
export const CHECKING = 'Checking your browser…';
export const ASKING = 'Check the box above to continue.';
/** Cloudflare's script didn't load, came empty or never arrived. */
export const BLOCKED =
  'Your browser didn’t load the check that confirms you’re not a bot. If you use a content or ad blocker, turn it off for this site and reload the page, or try another browser.';
/** Cloudflare's unsupported-callback. */
export const UNSUPPORTED = 'This browser can’t run the check that confirms you’re not a bot. Try another browser.';
/** A code Cloudflare never retries, or nothing in `GIVE_UP_MS`. */
export const STUCK =
  'The check that confirms you’re not a bot didn’t finish. Reload the page to try again, or try another browser.';
/** Added in observe, where the button comes free anyway. */
export const STILL = ' You can still sign in.';

// Cloudflare's error codes that a retry cannot mend: a bad, unknown or
// disabled site key, a domain the widget does not list, a wrong clock
// (troubleshooting/client-side-errors/error-codes). Cloudflare retries the
// rest itself.
const FINAL_ERRORS = /^(1101(00|10)|110200|200100|4000(20|21|70))$/;
export const retryable = (code: string) => !FINAL_ERRORS.test(code);
const BLOCKED_REASONS = ['script-blocked', 'script-empty', 'loading-timeout'];

export type TurnstileMode = 'observe' | 'enforce' | 'off';

interface RenderOptions {
  sitekey: string;
  action: string;
  appearance: 'always';
  size: 'flexible';
  'refresh-expired': 'auto';
  retry: 'auto';
  'retry-interval': number;
  'response-field': false;
  callback: (token: string) => void;
  'expired-callback': () => void;
  'before-interactive-callback': () => void;
  'after-interactive-callback': () => void;
  'unsupported-callback': () => void;
  'error-callback': (code?: string) => boolean;
}
export interface TurnstileApi {
  render(container: HTMLElement, options: RenderOptions): string;
  reset(id: string): void;
  remove(id: string): void;
}
declare global {
  interface Window {
    turnstile?: TurnstileApi;
    releaseNotesTurnstileLoaded?: () => void;
  }
}

let loading: Promise<TurnstileApi> | null = null;

// Checked by shape: an element with id "turnstile" would also be
// window.turnstile (named access), so never give the slot that id.
const loaded = () => (typeof window.turnstile?.render === 'function' ? window.turnstile : null);

function loadScript(): Promise<TurnstileApi> {
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    const ready = loaded();
    if (ready) return resolve(ready);
    window.releaseNotesTurnstileLoaded = () => {
      const api = loaded();
      if (api) resolve(api);
      else reject(new Error('turnstile-unavailable'));
    };
    const script = document.createElement('script');
    script.src = SCRIPT_URL;
    script.async = true;
    script.onerror = () => {
      loading = null; // a reload tries again
      reject(new Error('turnstile-blocked'));
    };
    document.head.appendChild(script);
  });
  return loading;
}

// The server's mode; a mode that can't be read is the server's default.
async function readMode(): Promise<TurnstileMode> {
  try {
    const res = await fetch('/api/auth/turnstile', { credentials: 'same-origin' });
    const mode = res.ok ? ((await res.json()) as { mode?: unknown }).mode : undefined;
    return mode === 'enforce' || mode === 'off' ? mode : 'observe';
  } catch {
    return 'observe';
  }
}

/**
 * Why a request went without a token: `script-blocked`, `script-empty`,
 * `loading-timeout` (the script did not load, loaded without the API, or
 * never arrived), `unsupported` (Cloudflare's unsupported-callback),
 * `error:<code>` (a code Cloudflare never retries, or the last error when
 * nothing came in time), `solving-timeout` (nothing in `GIVE_UP_MS`),
 * `no-slot` (nowhere to draw the widget) and `no-widget` (the mode is off).
 */
export type TurnstileReason = string;

export interface TurnstileFields {
  turnstile_token: string;
  turnstile_wait_ms: number;
  turnstile_reason?: TurnstileReason;
}

/** What the page shows: the button free or held, and the words under the widget. */
export interface TurnstileView {
  free: boolean;
  /** `wait`: quiet words; `stop`: an error, the button held for good. */
  kind: '' | 'wait' | 'stop';
  text: string;
  /** False once no widget will draw (the mode is off, or the script never came). */
  widget: boolean;
  /** True once the form has been drawn and the widget asked for. */
  started: boolean;
}

export interface TurnstileHandle {
  /** The email form is drawn: load the script, ask the mode, start the clock. */
  start(): void;
  view(): TurnstileView;
  subscribe(listener: () => void): () => void;
  /**
   * The request's fields for this address when the button is free, else
   * null. Counts a use of the token.
   */
  fieldsFor(email: string): TurnstileFields | null;
  /**
   * For "send it again": the fields at once while the kept token covers this
   * address; else the widget is reset and this waits for it (a token, or a
   * stated failure in observe). Null when the widget holds the request (enforce).
   */
  whenFree(email: string): Promise<TurnstileFields | null>;
  /** The token went with a request that failed, or the form is drawn again after a send. */
  spent(): void;
  /** True when a token has gone with a request. */
  used(): boolean;
}

export function attachTurnstile(
  slot: () => HTMLElement | null,
  action: string,
  load: () => Promise<TurnstileApi> = loadScript,
  mode: () => Promise<TurnstileMode> = readMode
): TurnstileHandle {
  let api: TurnstileApi | null = null;
  let widgetId: string | null = null;
  let started = false;
  let known: TurnstileMode | null = null;
  let token = '';
  let issuedAt = 0;
  let uses = 0;
  let boundEmail = '';
  let interactive = false;
  let scriptLoaded = false;
  // final: why there is no token, said on the page. lastError: Cloudflare's
  // newest error, while its own retry may still bring a token.
  let final: TurnstileReason = '';
  let lastError = '';
  // drawn: when this hold began (the form drawn, or the widget reset).
  // freed: how long the widget held the button, once it came free.
  let drawn = 0;
  let freed = -1;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  let current: TurnstileView = { free: false, kind: '', text: '', widget: true, started: false };

  const compute = (): TurnstileView => ({ ...words(), started });
  const words = (): Omit<TurnstileView, 'started'> => {
    if (known === 'off') return { free: true, kind: '', text: '', widget: false };
    const widget = !BLOCKED_REASONS.includes(final) && final !== 'no-slot';
    if (token) return { free: true, kind: '', text: '', widget };
    if (!final) return { free: false, kind: 'wait', text: interactive ? ASKING : CHECKING, widget };
    const why = final === 'unsupported' ? UNSUPPORTED : BLOCKED_REASONS.includes(final) ? BLOCKED : STUCK;
    if (known === 'enforce') return { free: false, kind: 'stop', text: why, widget };
    if (known === 'observe') return { free: true, kind: 'wait', text: why + STILL, widget };
    return { free: false, kind: 'wait', text: why, widget };
  };
  const show = () => {
    const next = compute();
    if (next.free && freed < 0) freed = Date.now() - drawn;
    if (
      next.free === current.free &&
      next.kind === current.kind &&
      next.text === current.text &&
      next.widget === current.widget &&
      next.started === current.started
    )
      return;
    current = next;
    for (const listener of [...listeners]) listener();
  };
  const stop = (reason: TurnstileReason) => {
    token = '';
    final = reason;
    show();
  };
  // Nothing in GIVE_UP_MS: said, unless a checkbox is showing (then asked again later).
  const giveUp = () => {
    timer = undefined;
    if (token || final || known === 'off') return;
    if (interactive) return arm();
    stop(lastError || (scriptLoaded ? 'solving-timeout' : 'loading-timeout'));
  };
  const disarm = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const arm = () => {
    disarm();
    timer = setTimeout(giveUp, GIVE_UP_MS);
  };

  function render(loadedApi: TurnstileApi) {
    scriptLoaded = true;
    api = loadedApi;
    if (known === 'off') return;
    const container = slot();
    if (!container) return stop('no-slot');
    try {
      widgetId = loadedApi.render(container, {
        sitekey: SITE_KEY,
        action,
        appearance: 'always',
        size: 'flexible',
        'refresh-expired': 'auto',
        retry: 'auto',
        'retry-interval': RETRY_INTERVAL_MS,
        'response-field': false,
        callback: (value) => {
          token = value;
          issuedAt = Date.now();
          uses = 0;
          boundEmail = '';
          final = '';
          lastError = '';
          interactive = false;
          // The wait ends with the token.
          disarm();
          show();
        },
        'expired-callback': () => {
          token = '';
          show();
          arm();
        },
        // A checkbox that shows after the wait ran out means the check can go on: the words
        // follow the widget, and the wait runs again for whatever comes after the checkbox.
        'before-interactive-callback': () => {
          interactive = true;
          final = '';
          show();
          arm();
        },
        'after-interactive-callback': () => {
          interactive = false;
          show();
          if (!token && !final) arm();
        },
        'unsupported-callback': () => stop('unsupported'),
        'error-callback': (code) => {
          token = '';
          const clean =
            String(code ?? '')
              .replace(/[^a-z0-9]/gi, '')
              .slice(0, 12) || 'unknown';
          lastError = `error:${clean}`;
          interactive = false;
          if (!retryable(clean)) final = lastError;
          show();
          // A retry after a token had come gets a wait of its own, so one that stalls is said.
          // A wait that is running is left alone: errors that keep coming every retry interval
          // must not push its end away.
          if (!final && timer === undefined) arm();
          return false;
        }
      });
    } catch {
      stop('script-empty');
    }
  }

  function start() {
    if (started) return;
    started = true;
    drawn = Date.now();
    show();
    arm();
    const modeTimer = setTimeout(() => {
      if (known !== null) return;
      known = 'observe';
      show();
    }, MODE_WAIT_MS);
    mode().then((m) => {
      clearTimeout(modeTimer);
      known = m;
      if (m === 'off') {
        clearTimeout(timer);
        if (api && widgetId !== null) {
          try {
            api.remove(widgetId);
          } catch {
            // Gone already.
          }
          widgetId = null;
        }
      }
      show();
    });
    load().then(render, (error: unknown) =>
      stop((error as Error)?.message === 'turnstile-blocked' ? 'script-blocked' : 'script-empty')
    );
  }

  function spent() {
    if (!token && !uses) return;
    token = '';
    uses = 0;
    boundEmail = '';
    final = '';
    lastError = '';
    drawn = Date.now();
    freed = -1;
    if (api && widgetId !== null) {
      try {
        api.reset(widgetId);
      } catch {
        // A widget that is gone gives nothing; the clock says so.
      }
    }
    arm();
    show();
  }

  const fresh = (email: string) =>
    !!token && uses < MAX_USES && Date.now() - issuedAt <= MAX_AGE_MS && (!boundEmail || boundEmail === email);

  function fieldsFor(raw: string): TurnstileFields | null {
    const email = raw.trim().toLowerCase();
    if (!current.free) return null;
    const wait = freed < 0 ? 0 : freed;
    if (known === 'off' && !token)
      return { turnstile_token: '', turnstile_wait_ms: wait, turnstile_reason: 'no-widget' };
    if (token && fresh(email)) {
      uses += 1;
      boundEmail = email;
      return { turnstile_token: token, turnstile_wait_ms: wait };
    }
    // A token kept for another address, or used up: a new one first.
    if (token) {
      spent();
      return null;
    }
    return { turnstile_token: '', turnstile_wait_ms: wait, turnstile_reason: final };
  }

  function whenFree(raw: string): Promise<TurnstileFields | null> {
    const email = raw.trim().toLowerCase();
    start();
    if (token && !fresh(email)) spent();
    return new Promise((resolve) => {
      const check = () => {
        if (current.free) {
          const fields = fieldsFor(email);
          if (!fields) return; // the kept token was another address's: wait for the new one
          listeners.delete(check);
          return resolve(fields);
        }
        if (current.kind === 'stop') {
          listeners.delete(check);
          resolve(null);
        }
      };
      listeners.add(check);
      check();
    });
  }

  return {
    start,
    view: () => current,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    fieldsFor,
    whenFree,
    spent,
    used: () => uses > 0
  };
}

// One widget for the page, drawn into the element given to `slotRef` (a
// callback ref, so nothing is read during render), once `drawn` is true.
export function useTurnstile(action: string, drawn: boolean) {
  const [state] = useState(() => {
    let slot: HTMLDivElement | null = null;
    return {
      slotRef: (node: HTMLDivElement | null) => {
        slot = node;
      },
      turnstile: attachTurnstile(() => slot, action)
    };
  });
  const { turnstile } = state;
  useEffect(() => {
    if (drawn) turnstile.start();
  }, [drawn, turnstile]);
  // Back from the browser's cache after a send, the token is spent.
  useEffect(() => {
    const back = (e: PageTransitionEvent) => {
      if (e.persisted && turnstile.used()) turnstile.spent();
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, [turnstile]);
  const view = useSyncExternalStore(turnstile.subscribe, turnstile.view, turnstile.view);
  return { ...state, view };
}
