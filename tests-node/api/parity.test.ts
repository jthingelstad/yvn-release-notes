/** Golden owner-reader responses emitted by the original Python web.handler
 * with these fictional inputs. The fixture protects wire behavior, ordering,
 * pagination, place/weather units and version calendar semantics. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createApp } from '../../server/app/app.ts';
import { FakeStore } from '../../packages/testing/store.ts';
import { FakeObjects, FakeMail, FakeInvocations } from '../../packages/testing/services.ts';
import * as auth from '../../packages/backend/auth.ts';
import type { Item } from '../../packages/backend/store-types.ts';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/python-readers.json', import.meta.url), 'utf8')) as {
  now: number;
  profile: Item;
  items: Item[];
  cases: { method: string; path: string; body: Item | null; status: number; response: Item }[];
};
// Fields added since the Python web app, each tested on its own: a
// release's badges, the profile's "Show badges" (docs/BADGES.md,
// api.test.ts) and its "Add where I am". A path ending in / covers the paths under it.
const ADDED: [string, string[]][] = [
  ['/api/releases/', ['badges']],
  ['/api/me', ['badges', 'here']],
  // A tag's page names it and has its Upcoming dates and check-ins (2026-11-08).
  ['/api/tags/', ['name', 'upcoming', 'check_ins']]
];
for (const sample of fixture.cases)
  test('Python HTTP wire parity: ' + sample.method + ' ' + sample.path, async () => {
    const store = new FakeStore([fixture.profile, ...fixture.items]),
      token = 't'.repeat(43),
      origin = 'https://notes.example.com';
    await store.putSession(auth.digest(token), {
      user_id: 'u',
      now: fixture.now,
      expires: fixture.now + auth.SESSION_IDLE
    });
    const app = createApp({
      context: () => ({
        store,
        now: fixture.now,
        origin,
        objects: new FakeObjects(),
        mail: new FakeMail(),
        invocations: new FakeInvocations(),
        from: 'notes@example.com',
        inboundDomain: 'in.example.com',
        senderFunction: 'sender',
        exportFunction: 'export',
        fetchTitle: () => null,
        weatherFetch: async () => ({}),
        log: () => {}
      })
    });
    const answer = await app.request(sample.path, {
      method: sample.method,
      headers: { origin, cookie: auth.COOKIE + '=' + token },
      ...(sample.body ? { body: JSON.stringify(sample.body) } : {})
    });
    assert.equal(answer.status, sample.status);
    const body = (await answer.json()) as Item;
    for (const [prefix, keys] of ADDED)
      if (sample.status === 200 && (prefix.endsWith('/') ? sample.path.startsWith(prefix) : sample.path === prefix))
        for (const key of keys) {
          assert.ok(key in body, key);
          delete body[key];
        }
    // A note with no place now shows the day's or home's, derived and
    // marked (place_from); the Python views had none.
    const inherited = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(inherited);
      if (!v || typeof v !== 'object') return;
      const row = v as Record<string, unknown>;
      if ('place_from' in row) {
        assert.ok(['day', 'home'].includes(String(row.place_from)) && typeof row.place === 'string');
        delete row.place;
        delete row.place_from;
      }
      Object.values(row).forEach(inherited);
    };
    inherited(body);
    // First-class tags (2026-11-08, docs/TAGS.md): a note's tag_names sit
    // beside its tags, one each, and a tag's row has its name (and on the
    // Tags page its upcoming and check-in counts). Tested in tags.test.ts and api.test.ts.
    const named = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(named);
      if (!v || typeof v !== 'object') return;
      const row = v as Record<string, unknown>;
      if ('tag_names' in row) {
        assert.equal((row.tag_names as unknown[]).length, (row.tags as unknown[]).length);
        delete row.tag_names;
      }
      if ('tag' in row && typeof row.name === 'string') {
        delete row.name;
        if ('check_ins' in row) {
          assert.ok(typeof row.upcoming === 'number' && typeof row.check_ins === 'number');
          delete row.upcoming;
          delete row.check_ins;
        }
      }
      Object.values(row).forEach(named);
    };
    named(body);
    // The mark an edit sends back (2026-12-24), on every note. Tested in
    // note-safety.test.ts.
    const marked = (v: unknown): void => {
      if (Array.isArray(v)) return v.forEach(marked);
      if (!v || typeof v !== 'object') return;
      const row = v as Record<string, unknown>;
      if ('source' in row && 'text' in row) {
        assert.match(String(row.revision), /^[0-9a-f]{24}$/);
        delete row.revision;
      }
      Object.values(row).forEach(marked);
    };
    marked(body);
    assert.deepEqual(body, sample.response);
  });
