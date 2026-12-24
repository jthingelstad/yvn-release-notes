import { Store } from '../../packages/backend/store.ts';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createApp, ROUTES } from '../../server/app/app.ts';
import { MAX_BODY, tagsFrom } from '../../server/app/requests.ts';
import { FakeStore } from '../../packages/testing/store.ts';
import { FakeObjects, FakeMail, FakeInvocations } from '../../packages/testing/services.ts';
import type { ApiContext } from '../../packages/backend/sessions.ts';
import type { Item } from '../../packages/backend/store-types.ts';
import * as auth from '../../packages/backend/auth.ts';
import { withWebProof } from '../../packages/backend/guarded-store.ts';
import { sameDayBefore } from '../../packages/domain/version.ts';
import { V1_LIMITS } from '../../packages/backend/tokens.ts';
import { TILES_A_DAY } from '../../packages/backend/maps.ts';
import { WEB_NOTES_A_DAY } from '../../packages/domain/notes.ts';
import { BUILDS_A_DAY } from '../../packages/book/limits.ts';
const origin = 'https://notes.example.com',
  now = Date.parse('2026-10-13T12:00:00Z') / 1000,
  profile = {
    pk: 'USER#u',
    sk: 'PROFILE',
    email: 'ada@example.com',
    birthday: '1981-06-14',
    tz: 'America/Chicago',
    status: 'active',
    send_time: '06:00',
    city: 'Minneapolis',
    country: 'United States',
    lat: 44.98,
    lon: -93.26
  },
  city = { name: 'Paris', region: 'Ile-de-France', country: 'France', tz: 'Europe/Paris', lat: 48.85, lon: 2.35 };
/** The kinds of request that wrote a RATE# counter whose key starts so. */
function rateWrites(s: { store: FakeStore }, prefix: string): string[] {
  const touches = (key: unknown) => String((key as Item | undefined)?.pk ?? '').startsWith(`RATE#${prefix}`);
  return [
    ...new Set(
      s.store.memory.calls
        .filter(({ name, input }) =>
          name === 'TransactWriteCommand'
            ? (input.TransactItems ?? []).some((op) => Object.values(op).some((r) => touches((r as Item).Key)))
            : name !== 'GetCommand' && touches(input.Key)
        )
        .map(({ name }) => name)
    )
  ];
}
async function setup() {
  const store = new FakeStore([profile, { pk: 'EMAIL#ada@example.com', sk: 'EMAIL', user_id: 'u' }], 'T', 2),
    objects = new FakeObjects(),
    mail = new FakeMail(),
    invocations = new FakeInvocations(),
    logs: Item[] = [],
    token = auth.newToken();
  await store.putSession(auth.digest(token), { user_id: 'u', now, expires: now + auth.SESSION_IDLE });
  const ctx: ApiContext = {
    store,
    objects,
    mail,
    invocations,
    origin,
    now,
    from: 'notes@example.com',
    inboundDomain: 'in.example.com',
    senderFunction: 'sender',
    exportFunction: 'export',
    geocode: async () => [city],
    fetchTitle: () => null,
    weatherFetch: async () => ({}),
    log: (f) => logs.push(f)
  };
  const app = createApp({ context: () => ctx, viewer: () => '192.0.2.1' });
  const call = async (method: string, path: string, value?: unknown, cookie = token, originHeader = true) => {
    const headers: Record<string, string> = {};
    if (cookie) headers.cookie = auth.COOKIE + '=' + cookie;
    if (originHeader) headers.origin = origin;
    if (value !== undefined) headers['content-type'] = 'application/json';
    const r = await app.request(path, {
      method,
      headers,
      ...(value !== undefined ? { body: JSON.stringify(value) } : {})
    });
    return {
      r,
      b: r.headers.get('content-type')?.includes('application/json') ? ((await r.json()) as Item) : await r.text()
    };
  };
  return { ctx, store, objects, mail, invocations, logs, token, app, call };
}
test('every existing route is declared; unknown paths/private queries never logged; Origin precedes body or writes', async () => {
  const s = await setup();
  assert.equal(ROUTES.length, 104);
  const missing = await s.call('GET', '/secret-note?q=token');
  assert.equal(missing.r.status, 404);
  assert.equal(missing.r.headers.get('cache-control'), 'no-store');
  assert.ok(!JSON.stringify(s.logs).includes('secret-note'));
  assert.ok(!JSON.stringify(s.logs).includes('token'));
  const refused = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'private' }, s.token, false);
  assert.equal(refused.r.status, 403);
  assert.equal((await s.store.allNotes('u')).length, 0);
  const signedOut = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'private' }, '');
  assert.equal(signedOut.r.status, 401);
  assert.ok(!JSON.stringify(s.logs).includes('private'));
});
test('email ownership sign-in burns shared link/code and verifies new addresses before signup', async () => {
  const s = await setup(),
    start = await s.call('POST', '/api/auth/start', { email: 'bea@example.com' }, '');
  assert.equal(start.r.status, 202);
  assert.equal(s.mail.messages.length, 1);
  const login = s.store.memory.all().find((i) => String(i.pk).startsWith('LOGIN#'))!,
    token = 't'.repeat(43),
    code = '123456';
  await s.store.putLogin(
    auth.digest(token),
    'bea@example.com',
    auth.digest('bea@example.com'),
    auth.digest(code),
    now,
    900
  );
  const verify = await s.call('POST', '/api/auth/verify', { email: 'bea@example.com', code }, '');
  assert.equal(verify.r.status, 200);
  const cookie = verify.r.headers.get('set-cookie')!.split(';')[0]!.split('=')[1]!;
  assert.equal(
    (await s.call('GET', '/api/me', undefined, cookie)).b &&
      ((await s.call('GET', '/api/me', undefined, cookie)).b as Item).new,
    true
  );
  assert.equal((await s.call('POST', '/api/auth/verify', { token }, '')).r.status, 400);
  const signup = await s.call('PUT', '/api/me', { birthday: '1981-06-14', send_time: '06:15', place: city }, cookie);
  assert.equal(signup.r.status, 200);
  assert.equal((signup.b as Item).new, false);
  assert.ok((signup.b as Item).inbox);
  assert.equal(s.invocations.calls[0]!.name, 'sender');
  assert.ok(!JSON.stringify(s.logs).includes('bea@example.com'));
  assert.ok(login);
  // The new account's log starts with joining; signing in to make it is not a
  // sign-in to an account. Signing in to one that exists is.
  const bea = String(await s.store.userForEmail('bea@example.com')),
    kinds = (user: string) =>
      s.store.memory
        .all()
        .filter((i) => i.pk === `USER#${user}` && String(i.sk).startsWith('ACTIVITY#'))
        .map((i) => [i.kind, i.how ?? i.via]);
  assert.deepEqual(kinds(bea), [['account.created', 'web']]);
  await s.store.putLogin(
    auth.digest('u'.repeat(43)),
    'ada@example.com',
    auth.digest('ada@example.com'),
    auth.digest('654321'),
    now,
    900
  );
  assert.equal(
    (await s.call('POST', '/api/auth/verify', { email: 'ada@example.com', code: '654321' }, '')).r.status,
    200
  );
  assert.deepEqual(kinds('u'), [['signin', 'code']]);
});
test('notes/readers/tag/search/release share provenance and safe DTOs across routes', async () => {
  const s = await setup(),
    added = await s.call('POST', '/api/days/2026-10-07/notes', {
      text: '  Café #Cabin\r\nA walk.  ',
      place: city,
      tz: 'Europe/Paris'
    });
  assert.equal(added.r.status, 201);
  const id = String((added.b as Item).id);
  assert.equal((added.b as Item).text, 'Café #Cabin\nA walk.');
  assert.equal((added.b as Item).late, true);
  assert.equal((added.b as Item).place, 'Paris, Ile-de-France');
  assert.ok(!Object.hasOwn(added.b as Item, 'lat'));
  assert.ok(!Object.hasOwn(added.b as Item, 'lon'));
  assert.equal((await s.call('POST', '/api/search', { q: 'CAFE cabin' })).r.status, 200);
  assert.equal(((await s.call('POST', '/api/search', { q: 'CAFE' })).b as Item).notes, 1);
  const tags = (await s.call('GET', '/api/tags')).b as Item;
  assert.equal((tags.tags as Item[])[0]!.tag, 'cabin');
  const timeline = (await s.call('GET', '/api/days')).b as Item;
  assert.equal((timeline.days as Item[]).length, 2);
  const releases = (await s.call('GET', '/api/releases')).b as Item;
  assert.equal((releases.releases as Item[])[0]!.notes, 1);
  const view = (await s.call('GET', '/api/releases/4.5')).b as Item;
  assert.equal(view.notes, 1);
  const edited = await s.call('PUT', `/api/days/2026-10-07/notes/${id}`, { text: 'New #Evening' });
  assert.equal(edited.r.status, 200);
  assert.deepEqual((edited.b as Item).tags, ['evening']);
  assert.equal((await s.call('DELETE', `/api/days/2026-10-07/notes/${id}`)).r.status, 200);
  assert.equal((await s.store.allNotes('u')).length, 0);
});
test('settings lock birthday, pause boundaries/resume, inbox rotation, stop/restart and token unsubscribe', async () => {
  const s = await setup();
  assert.equal((await s.call('PUT', '/api/me', { birthday: '1981-06-15' })).r.status, 400);
  assert.equal((await s.call('PUT', '/api/me', { send_time: '06:01' })).r.status, 400);
  const settings = await s.call('PUT', '/api/me', { send_time: '07:15', transcribe: true, describe: true });
  assert.equal(settings.r.status, 200);
  assert.equal((settings.b as Item).transcribe, true);
  assert.equal((await s.call('PUT', '/api/pause', { days: true })).r.status, 400);
  const paused = await s.call('PUT', '/api/pause', { days: 3 });
  assert.deepEqual((paused.b as Item).pause, { from: '2026-10-13', through: '2026-10-15' });
  assert.equal((await s.call('DELETE', '/api/pause')).r.status, 200);
  assert.equal((await s.call('PUT', '/api/pause', { days: 61 })).r.status, 400);
  const first = (await s.call('POST', '/api/me/inbox', {})).b as Item,
    second = (await s.call('POST', '/api/me/inbox', {})).b as Item;
  assert.notEqual(first.inbox, second.inbox);
  const old = String(first.inbox).split('@')[0]!;
  assert.equal(await s.store.getInbox(old), null);
  const token = 'a'.repeat(24);
  await s.store.putDay('u', '2026-10-13', '4.5.121', token, '2026-10-13T10:00:00Z');
  assert.equal((await s.call('POST', '/api/unsubscribe?t=' + token, {}, '', false)).r.status, 200);
  assert.equal((await s.store.profile('u'))!.status, 'stopped');
  assert.equal((await s.call('PUT', '/api/me', { status: 'active' })).r.status, 200);
});
test('a new send time or city that leaves today with no email says so, in answer to that change alone', async () => {
  const s = await setup();
  s.ctx.now = Date.parse('2026-10-13T10:20:00Z') / 1000; // 5:20 am, before the 6:00 email
  const put = async (change: Item) => (await s.call('PUT', '/api/me', change)).b as Item;
  assert.equal((await put({ send_time: '02:15' })).starts_tomorrow, true);
  assert.ok(!Object.hasOwn(await put({ describe: true }), 'starts_tomorrow'));
  assert.ok(!Object.hasOwn((await s.call('GET', '/api/me')).b as Item, 'starts_tomorrow'));
  assert.ok(!Object.hasOwn(await put({ send_time: '06:00' }), 'starts_tomorrow'));
  assert.equal((await put({ place: city })).starts_tomorrow, true);
});
test('guarded writes merge same-key profile conditions and refuse session/profile races atomically', async () => {
  const s = await setup(),
    proved = withWebProof(s.store, 'u', auth.digest(s.token), now);
  await proved.updateProfile('u', { send_time: '08:00' });
  const tx = s.store.memory.calls.find(
    (c) => c.name === 'TransactWriteCommand' && JSON.stringify(c.input).includes('webDeleting')
  )!;
  assert.equal(tx.input.TransactItems!.length, 2);
  assert.equal((await s.store.profile('u'))!.send_time, '08:00');
  for (const change of ['session', 'deletion']) {
    const fresh = await setup();
    let raced = false;
    fresh.store.memory.beforeSend = (command) => {
      if (
        command instanceof TransactWriteCommand &&
        command.input.TransactItems?.some((op) => op.Put?.Item?.sk?.startsWith('NOTE#')) &&
        !raced
      ) {
        raced = true;
        if (change === 'session')
          fresh.store.memory.items.delete(JSON.stringify(['SESSION#' + auth.digest(fresh.token), 'SESSION']));
        else fresh.store.seed({ ...profile, mcp_deleting: true });
      }
    };
    const r = await fresh.call('POST', '/api/days/2026-10-13/notes', { text: 'Never stored' });
    assert.notEqual(r.r.status, 201);
    assert.equal((await fresh.store.allNotes('u')).length, 0);
  }
});
test('uploads check signed exact-size/type, immutable pending version, keep private metadata, clean refused commits', async () => {
  const s = await setup();
  const r = await s.call('POST', '/api/uploads', { name: 'a.pdf', type: 'application/pdf', size: 12 });
  assert.equal(r.r.status, 200);
  const upload = r.b as Item,
    fields = upload.fields as Record<string, string>,
    key = fields.key!;
  await s.objects.put(key, Buffer.from('%PDF-fixture'), { type: 'application/pdf', tags: { outcome: 'pending' } });
  const added = await s.call('POST', '/api/days/2026-10-13/notes', {
    text: 'Files',
    uploads: [{ upload: upload.upload, type: upload.type, name: 'folder/a.pdf' }]
  });
  assert.equal(added.r.status, 201);
  const shown = added.b as Item,
    file = (shown.media as Item[])[0]!;
  assert.equal(file.name, 'a.pdf');
  assert.ok(file.url);
  assert.ok(!Object.hasOwn(file, 'key'));
  const again = await s.call('POST', '/api/days/2026-10-13/notes', {
    text: 'Replay',
    uploads: [{ upload: upload.upload, type: upload.type }]
  });
  assert.equal(again.r.status, 400);
  const wrong = await s.call('POST', '/api/uploads', { name: 'script.js', type: 'text/javascript', size: 1 });
  assert.equal(wrong.r.status, 400);
});
test('account deletion requires purpose-separated code and removes all user objects/sessions/tokens', async () => {
  const s = await setup();
  await s.store.putLogin(
    auth.digest('s'.repeat(43)),
    'ada@example.com',
    auth.digest('ada@example.com'),
    auth.digest('111111'),
    now,
    900,
    'signin'
  );
  assert.equal((await s.call('DELETE', '/api/me', { code: '111111' })).r.status, 400);
  await s.call('POST', '/api/me/delete-code', {});
  await s.store.putLogin(
    auth.digest('d'.repeat(43)),
    'ada@example.com',
    auth.digest('ada@example.com'),
    auth.digest('222222'),
    now,
    900,
    'delete'
  );
  await s.store.putNote('u', '2026-10-07', 'email', { text: 'Private', raw_key: 'raw/fictional' });
  await s.objects.put('raw/fictional', Buffer.from('fixture'), { type: 'text/plain' });
  // Emails that made no note: refused, and failed (its original is untagged,
  // so nothing would ever expire it).
  for (const [id, outcome] of [
    ['refused1', 'not-filed'],
    ['failed1', 'failed']
  ]) {
    s.store.seed({ pk: 'USER#u', sk: `ACTIVITY#2026-10-07T12:00:00Z#mail#${id}`, kind: 'mail', message: id, outcome });
    await s.objects.put(`raw/${id}`, Buffer.from('fixture'), { type: 'message/rfc822' });
  }
  await s.objects.put('raw/another', Buffer.from('fixture'), { type: 'message/rfc822' });
  await s.objects.put('media/u/staged/orphan.pdf', Buffer.from('%PDF-fixture'), { type: 'application/pdf' });
  await s.objects.put('exports/u/orphan.zip', Buffer.from('zip'), { type: 'application/zip' });
  // The profile photo goes by its PROFILE pointer, before the last sweep.
  await s.store.setPhoto('u', { key: 'media/u/profile/p.jpg', at: 'then', size: 4, side: 512 }, null);
  await s.objects.put('media/u/profile/p.jpg', Buffer.from('face'), { type: 'image/jpeg' });
  const deleted = await s.call('DELETE', '/api/me', { code: '222222' });
  assert.equal(deleted.r.status, 200);
  const removals = s.objects.calls.filter((c) => c.operation === 'remove').map((c) => c.key);
  assert.ok(removals.indexOf('media/u/profile/p.jpg') < removals.indexOf('media/u/staged/orphan.pdf'));
  assert.deepEqual(await s.objects.list('media/u/'), []);
  assert.deepEqual(await s.objects.list('exports/u/'), []);
  assert.equal(await s.store.profile('u'), null);
  assert.equal(await s.store.userForEmail('ada@example.com'), null);
  assert.equal(await s.store.getSession(auth.digest(s.token)), null);
  assert.equal((await s.call('GET', '/api/me')).r.status, 401);
  assert.ok(s.objects.calls.some((c) => c.operation === 'remove' && c.key === 'raw/fictional'));
  assert.deepEqual(await s.objects.list('raw/'), ['raw/another'], 'every original of this account goes, no one else’s');
  assert.ok(!JSON.stringify(s.logs).includes('Private'));
});

test('concurrent requests retain distinct identities, renewed cookies and transaction guards', async () => {
  const s = await setup(),
    second = auth.newToken();
  s.store.seed({ ...profile, pk: 'USER#v', email: 'bea@example.com', tz: 'Europe/Paris' });
  for (const [token, uid] of [
    [s.token, 'u'],
    [second, 'v']
  ])
    await s.store.putSession(auth.digest(token!), {
      user_id: uid!,
      now: now - auth.SESSION_TOUCH - 1,
      expires: now + 100
    });
  const answers = await Promise.all([
    s.call('POST', '/api/days/2026-10-13/notes', { text: 'First account' }, s.token),
    s.call('POST', '/api/days/2026-10-13/notes', { text: 'Second account' }, second)
  ]);
  for (let i = 0; i < answers.length; i++) {
    assert.equal(answers[i]!.r.status, 201);
    assert.ok(answers[i]!.r.headers.get('set-cookie')!.includes([s.token, second][i]!));
  }
  assert.equal((await s.store.allNotes('u'))[0]!.text, 'First account');
  assert.equal((await s.store.allNotes('v'))[0]!.text, 'Second account');
  assert.equal(s.ctx.store, s.store);
});
test('a session ends 90 days after it signed in, however much it is used', async () => {
  const s = await setup();
  // Signed in 87 days ago and used every day: renewal stops at day 90.
  await s.store.putSession(auth.digest(s.token), {
    user_id: 'u',
    now: now - auth.SESSION_MAX + 3 * 86400,
    expires: now + 100
  });
  const renewed = await s.call('GET', '/api/me');
  assert.equal(renewed.r.status, 200);
  assert.match(renewed.r.headers.get('set-cookie')!, new RegExp(`Max-Age=${3 * 86400};`));
  assert.equal(Number((await s.store.getSession(auth.digest(s.token)))!.expires_at), now + 3 * 86400);
  // At 90 days it is over, even with time left on its row.
  const old = await setup();
  await old.store.putSession(auth.digest(old.token), {
    user_id: 'u',
    now: now - auth.SESSION_MAX,
    expires: now + 86400
  });
  assert.equal((await old.call('GET', '/api/me')).r.status, 401);
  assert.equal(auth.sessionExpiry(now), now + auth.SESSION_IDLE);
  assert.equal(auth.sessionExpiry(now, now - auth.SESSION_MAX + 60), now + 60);
});
test('revocation at attachment commit removes copied media; renewal never resurrects revoked sessions', async () => {
  const s = await setup(),
    upload = (await s.call('POST', '/api/uploads', { name: 'a.pdf', type: 'application/pdf', size: 12 })).b as Item;
  await s.objects.put((upload.fields as Item).key as string, Buffer.from('%PDF-fixture'), {
    type: 'application/pdf',
    tags: { outcome: 'pending' }
  });
  s.store.memory.beforeSend = (command) => {
    if (
      command instanceof TransactWriteCommand &&
      command.input.TransactItems?.some((op) => op.Put?.Item?.sk?.startsWith('NOTE#'))
    )
      s.store.memory.items.delete(JSON.stringify(['SESSION#' + auth.digest(s.token), 'SESSION']));
  };
  const answer = await s.call('POST', '/api/days/2026-10-13/notes', {
    text: 'Refused',
    uploads: [{ upload: upload.upload, type: upload.type }]
  });
  assert.equal(answer.r.status, 503);
  assert.deepEqual(await s.objects.list('media/u/'), []);
  assert.equal((await s.store.allNotes('u')).length, 0);
  const fresh = await setup();
  await fresh.store.putSession(auth.digest(fresh.token), {
    user_id: 'u',
    now: now - auth.SESSION_TOUCH - 1,
    expires: now + 100
  });
  fresh.store.memory.beforeSend = (command) => {
    if (
      command instanceof TransactWriteCommand &&
      command.input.TransactItems?.some((op) => op.Update?.Key?.pk === 'SESSION#' + auth.digest(fresh.token))
    )
      fresh.store.memory.items.delete(JSON.stringify(['SESSION#' + auth.digest(fresh.token), 'SESSION']));
  };
  assert.equal((await fresh.call('GET', '/api/me')).r.status, 401);
  assert.equal(await fresh.store.getSession(auth.digest(fresh.token)), null);
});

test('revoked verified signup session cannot create an account or schedule the welcome email', async () => {
  const s = await setup(),
    email = 'new@example.com',
    token = auth.newToken();
  await s.store.putSession(auth.digest(token), { email, now, expires: now + 100 });
  let raced = false;
  s.store.memory.beforeSend = (command) => {
    if (
      command instanceof TransactWriteCommand &&
      command.input.TransactItems?.some((op) => op.Put?.Item?.sk === 'PROFILE') &&
      !raced
    ) {
      raced = true;
      s.store.memory.items.delete(JSON.stringify(['SESSION#' + auth.digest(token), 'SESSION']));
    }
  };
  const result = await s.call('PUT', '/api/me', { birthday: '1981-06-14', send_time: '06:00', place: city }, token);
  assert.equal(result.r.status, 409);
  assert.equal(await s.store.userForEmail(email), null);
  assert.equal(s.invocations.calls.length, 0);
  assert.equal(s.store.memory.all().filter((i) => i.sk === 'PROFILE').length, 1);
});
test('export words and zip status/download keep owner-private wire contracts', async () => {
  const s = await setup();
  await s.store.putNote('u', '2026-10-07', 'w-test', {
    text: 'Export fixture #walks',
    source: 'web',
    written_at: '2026-10-07T17:00:00Z'
  });
  const words = await s.call('GET', '/api/export');
  assert.equal(words.r.status, 200);
  assert.equal((words.b as Item).profile && ((words.b as Item).notes as Item[])[0]!.text, 'Export fixture #walks');
  assert.ok(words.r.headers.get('content-disposition')?.endsWith('.json"'));
  const md = await s.call('GET', '/api/export?format=md');
  assert.equal(md.r.headers.get('content-type'), 'text/markdown; charset=utf-8');
  assert.ok(String(md.b).includes('Export fixture'));
  assert.equal(((await s.call('GET', '/api/export/zip')).b as Item).status, 'none');
  assert.equal((await s.call('POST', '/api/export/zip', {})).r.status, 202);
  const build = (await s.store.export('u'))!;
  await s.store.finishExport('u', String(build.id), {
    status: 'ready',
    finished_at: now,
    size: 100,
    files: 0,
    export_key: 'exports/u/test.zip'
  });
  const ready = (await s.call('GET', '/api/export/zip')).b as Item;
  assert.equal(ready.status, 'ready');
  assert.equal(ready.size, 100);
  const file = await s.call('GET', '/api/export/zip/file');
  assert.equal(file.r.status, 302);
  assert.equal(file.r.headers.get('cache-control'), 'no-store');
  assert.ok(file.r.headers.get('location')?.includes('seconds=300'));
  // Books and zips count together, BUILDS_A_DAY a UTC day (the 2026-11-08
  // security audit); past that nothing is built and the last zip stays.
  const day = Math.floor(s.ctx.now / 86400);
  s.store.seed({ pk: `RATE#builds:u#${day}`, sk: 'RATE', n: BUILDS_A_DAY, expires_at: (day + 2) * 86400 });
  const over = await s.call('POST', '/api/export/zip', {});
  assert.deepEqual([over.r.status, (over.b as Item).error], [429, 'build-limit']);
  assert.equal((await s.store.export('u'))!.id, build.id);
  assert.equal(s.invocations.calls.length, 1);
});
test('a sign-in link’s page learns whose account it opens, and which this browser is in, without using it (SIGNIN-3)', async () => {
  const s = await setup(),
    link = async (token: string, email: string, purpose?: 'delete', ttl = 900) => {
      await s.store.putLogin(auth.digest(token), email, auth.digest(email), auth.digest('111111'), now, ttl, purpose);
      return token;
    },
    eve = await link('e'.repeat(43), 'eve@example.com');
  const seen = await s.call('POST', '/api/auth/link', { token: eve });
  assert.deepEqual([seen.r.status, seen.b], [200, { email: 'eve@example.com', signed_in_as: 'ada@example.com' }]);
  assert.deepEqual((await s.call('POST', '/api/auth/link', { token: eve }, '')).b, {
    email: 'eve@example.com',
    signed_in_as: null
  });
  // Looking used nothing up: it still signs in, once, and then says nothing.
  assert.equal((await s.call('POST', '/api/auth/verify', { token: eve }, '')).r.status, 200);
  for (const token of [
    eve,
    await link('d'.repeat(43), 'ada@example.com', 'delete'),
    await link('x'.repeat(43), 'old@example.com', undefined, 0),
    'short',
    'n'.repeat(43)
  ]) {
    const r = await s.call('POST', '/api/auth/link', { token }, '');
    assert.deepEqual([r.r.status, (r.b as Item).error], [400, 'link-used-or-expired'], token);
  }
  // A POST from another site is refused before anything is read.
  assert.equal((await s.call('POST', '/api/auth/link', { token: eve }, '', false)).r.status, 403);
  assert.ok(!JSON.stringify(s.logs).includes('eve@example.com'));
});
test('an export starts only from this site, or typed in; another site’s link logs nothing (SIGNIN-6)', async () => {
  const s = await setup(),
    get = (path: string, site?: string) =>
      s.app.request(path, {
        headers: { cookie: auth.COOKIE + '=' + s.token, ...(site ? { 'sec-fetch-site': site } : {}) }
      });
  for (const site of ['cross-site', 'same-site'])
    for (const path of ['/api/export', '/api/export?format=md', '/api/export/zip', '/api/export/zip/file']) {
      const r = await get(path, site);
      assert.deepEqual([r.status, ((await r.json()) as Item).error], [403, 'origin'], `${site} ${path}`);
    }
  assert.ok(!(await s.store.activityAll('u')).some((a) => String(a.sk).includes('#export.')));
  for (const site of ['same-origin', 'none', undefined]) assert.equal((await get('/api/export', site)).status, 200);
  assert.equal((await s.store.activityAll('u')).filter((a) => String(a.sk).includes('#export.')).length, 3);
  // CloudFront passes the header on to /api/*, or the check never sees it.
  const template = await readFile(new URL('../../infra/template.yaml', import.meta.url), 'utf8'),
    policy = /  NativeHttpRequestPolicy:[\s\S]*?Headers: \[([^\]]+)\]/.exec(template)![1]!;
  assert.ok(policy.split(', ').includes('Sec-Fetch-Site'), policy);
  assert.match(
    template,
    /PathPattern: \/api\/\*\n(?:\s+\w+:.*\n)*?\s+OriginRequestPolicyId: !Ref NativeHttpRequestPolicy/
  );
});
test('an account writes WEB_NOTES_A_DAY notes a UTC day on the web; past that nothing is kept', async () => {
  const s = await setup(),
    day = Math.floor(s.ctx.now / 86400);
  s.store.seed({ pk: `RATE#webnotes:u#${day}`, sk: 'RATE', n: WEB_NOTES_A_DAY - 1, expires_at: (day + 2) * 86400 });
  assert.equal((await s.call('POST', '/api/days/2026-10-13/notes', { text: 'The last today' })).r.status, 201);
  assert.deepEqual(rateWrites(s, 'webnotes:'), ['UpdateCommand']);
  const over = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'One too many' });
  assert.deepEqual([over.r.status, (over.b as Item).error], [429, 'note-limit']);
  assert.deepEqual(
    (await s.store.allNotes('u')).map((n) => n.text),
    ['The last today']
  );
  // The next UTC day starts again.
  s.ctx.now += 86400;
  assert.equal((await s.call('POST', '/api/days/2026-10-13/notes', { text: 'Tomorrow' })).r.status, 201);
});

test('a deletion that fails part way keeps the owner signed in, and asking again finishes it', async () => {
  const s = await setup(),
    code = (token: string, digits: string) =>
      s.store.putLogin(
        auth.digest(token.repeat(43)),
        'ada@example.com',
        auth.digest('ada@example.com'),
        auth.digest(digits),
        now,
        900,
        'delete'
      );
  for (let n = 0; n < 40; n++) {
    await s.store.putNote('u', '2026-10-07', 'm' + n, { text: 'Private', raw_key: 'raw/fictional-' + n });
    await s.objects.put('raw/fictional-' + n, Buffer.from('fixture'), { type: 'text/plain' });
  }
  // One email's removal fails once, while the rows and the profile are still there.
  const remove = s.objects.remove.bind(s.objects);
  let failed = false;
  s.objects.remove = async (key: string, version?: string) => {
    if (key === 'raw/fictional-7' && !failed) {
      failed = true;
      throw new Error('storage');
    }
    return remove(key, version);
  };
  await code('d', '222222');
  assert.equal((await s.call('DELETE', '/api/me', { code: '222222' })).r.status, 503);
  assert.ok(failed);
  assert.deepEqual(await s.objects.list('raw/'), ['raw/fictional-7'], 'the removals in flight finished');
  assert.ok(await s.store.profile('u'));
  assert.ok(await s.store.getSession(auth.digest(s.token)), 'the session that asked is still there');
  await code('e', '333333');
  assert.equal((await s.call('DELETE', '/api/me', { code: '333333' })).r.status, 200);
  assert.deepEqual(await s.objects.list('raw/'), []);
  assert.equal(await s.store.profile('u'), null);
  assert.equal(await s.store.getSession(auth.digest(s.token)), null);
});
test('a deleting account blocks ordinary writes but an existing live owner session can finish confirmed deletion', async () => {
  const s = await setup();
  s.store.seed({ ...profile, mcp_deleting: true });
  assert.equal((await s.call('POST', '/api/days/2026-10-13/notes', { text: 'Blocked' })).r.status, 403);
  assert.equal((await s.call('POST', '/api/me/delete-code', {})).r.status, 202);
  await s.store.putLogin(
    auth.digest('d'.repeat(43)),
    'ada@example.com',
    auth.digest('ada@example.com'),
    auth.digest('222222'),
    now,
    900,
    'delete'
  );
  assert.equal((await s.call('DELETE', '/api/me', { code: '222222' })).r.status, 200);
  for (const call of s.store.memory.calls)
    if (call.name === 'TransactWriteCommand')
      for (const operation of call.input.TransactItems ?? []) {
        const entry = operation.Put ?? operation.Update ?? operation.Delete ?? operation.ConditionCheck!;
        if (entry.ExpressionAttributeNames) assert.ok(Object.keys(entry.ExpressionAttributeNames).length > 0);
        if (entry.ExpressionAttributeValues) assert.ok(Object.keys(entry.ExpressionAttributeValues).length > 0);
      }
  assert.equal(await s.store.profile('u'), null);
});
test('HEAD answers like GET with no body, stays a safe method, and 404s where no GET exists', async () => {
  const s = await setup(),
    head = async (path: string, cookie = '') => {
      const r = await s.app.request(path, {
        method: 'HEAD',
        headers: cookie ? { cookie: auth.COOKIE + '=' + cookie } : {}
      });
      return { r, b: await r.text() };
    };
  const get = await s.call('GET', '/api/me'),
    me = await head('/api/me', s.token);
  assert.equal(get.r.status, 200);
  assert.equal(me.r.status, 200);
  assert.equal(me.b, '');
  assert.equal(me.r.headers.get('content-type'), get.r.headers.get('content-type'));
  assert.equal(me.r.headers.get('cache-control'), 'no-store');
  assert.equal((await head('/api/health')).r.status, 200);
  assert.equal((await head('/api/me')).r.status, (await s.call('GET', '/api/me', undefined, '')).r.status);
  const postOnly = await head('/api/search', s.token);
  assert.equal(postOnly.r.status, 404);
  assert.equal(postOnly.b, '');
  assert.equal((await head('/no-such-path')).r.status, 404);
  assert.ok(s.logs.some((l) => l.event === 'web' && l.method === 'HEAD' && l.path === '/api/me' && l.status === 200));
  assert.equal((await createApp().request('/api/health', { method: 'HEAD' })).status, 200);
});
test('a full-length note of four-byte characters fits the body cap; only oversize bodies are 413', async () => {
  const s = await setup(),
    face = String.fromCodePoint(0x1f600),
    full = await s.call('POST', '/api/days/2026-10-13/notes', { text: face.repeat(20_000) });
  assert.ok(Buffer.byteLength(JSON.stringify({ text: face.repeat(20_000) })) > 64 * 1024);
  assert.equal(full.r.status, 201);
  assert.equal([...String((await s.store.allNotes('u'))[0]!.text)].length, 20_000);
  const over = await s.call('POST', '/api/days/2026-10-13/notes', { text: face.repeat(20_001) });
  assert.equal(over.r.status, 400);
  assert.equal((over.b as Item).error, 'too-long');
  const huge = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'a'.repeat(MAX_BODY) });
  assert.equal(huge.r.status, 413);
  assert.equal((await s.store.allNotes('u')).length, 1);
});
test('a saved note answers with what it unlocked; days and releases say what they collected', async () => {
  const s = await setup(),
    keys = (b: Item) => (b.unlocked as Item[]).map((u) => u.key),
    read = async (method: string, path: string, value?: unknown) => (await s.call(method, path, value)).b as Item,
    first = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'Short words', tz: 'America/Chicago' });
  assert.equal(first.r.status, 201);
  assert.deepEqual(keys(first.b as Item), ['hello', 'web', 'commit']);
  assert.deepEqual((first.b as Item).unlocked, [
    { key: 'hello', id: 'hello', name: 'Hello, world', version: '4.5.121' },
    { key: 'web', id: 'web', name: 'Web release', version: '4.5.121' },
    { key: 'commit', id: 'commit', name: 'Commit message', version: '4.5.121' }
  ]);
  // What the line showed is seen, so the email will not say it again.
  assert.deepEqual(await s.store.seenBadges('u'), new Set(['hello', 'web', 'commit']));
  assert.deepEqual((await read('POST', '/api/days/2026-10-13/notes', { text: 'Again' })).unlocked, []);
  // 4.4.100 imported, then 4.5.100 filled in: a hotfix, a twin, and this
  // release's round number and status code (100 Continue) for the album.
  await s.store.putNote('u', '2025-09-22', 'd1', { text: 'Old', source: 'import', written_at: '2025-09-22T18:00:00Z' });
  const late = await s.call('POST', '/api/days/2026-09-22/notes', { text: 'Filled in', tz: 'America/Chicago' });
  assert.deepEqual((late.b as Item).unlocked, [
    { key: 'hotfix', id: 'hotfix', name: 'Hotfix', version: '4.5.121' },
    { key: 'compatible', id: 'compatible', name: 'Backward compatible', version: '4.5.100' },
    { key: 'round@2026-09-22', id: 'round', name: 'Round number', version: '4.5.100', album: true },
    {
      key: 'status@2026-09-22',
      id: 'status',
      name: 'Status code (100 Continue)',
      version: '4.5.100',
      album: true
    }
  ]);
  // A special day collected again is not a badge: it is not kept as seen.
  assert.deepEqual(await s.store.seenBadges('u'), new Set(['hello', 'web', 'commit', 'hotfix', 'compatible']));
  assert.deepEqual((await read('GET', '/api/days/2026-09-22')).collected, [
    'Round number',
    'Status code (100 Continue)'
  ]);
  assert.ok(!('collected' in (await read('GET', '/api/days/2026-09-21'))));
  assert.deepEqual((await read('GET', '/api/releases/4.5')).badges, {
    coverage: null,
    collected: [
      { id: 'round', name: 'Round number', count: 1 },
      { id: 'status', name: 'Status code (100 Continue)', count: 1 }
    ]
  });
  assert.deepEqual((await read('GET', '/api/releases/4.3')).badges, { coverage: null, collected: [] });
  for (const words of ['Short', 'Filled', 'Old']) assert.ok(!JSON.stringify((late.b as Item).unlocked).includes(words));
  // A failed read never fails the note: it is saved, with no `unlocked`.
  // (The web's store is its own wrapper round the same client.)
  const send = s.store.client.send.bind(s.store.client);
  s.store.client.send = async (command) => {
    if (command.constructor.name === 'QueryCommand' && JSON.stringify(command.input).includes('NOTE#'))
      throw new Error('read');
    return send(command);
  };
  const failed = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'Still saved' });
  assert.equal(failed.r.status, 201);
  assert.ok(!('unlocked' in (failed.b as Item)));
  assert.deepEqual(
    s.logs.filter((l) => l.event === 'badges-error'),
    [{ event: 'badges-error', user: 'u', date: '2026-10-13' }]
  );
});

test('"Show badges" off hides every badge line; back on, what was earned meanwhile counts as seen', async () => {
  const s = await setup(),
    read = async (method: string, path: string, value?: unknown) => (await s.call(method, path, value)).b as Item;
  assert.equal((await read('GET', '/api/me')).badges, true);
  assert.equal((await s.call('PUT', '/api/me', { badges: 'no' })).r.status, 400);
  assert.equal((await read('PUT', '/api/me', { badges: false })).badges, false);
  assert.equal((await read('GET', '/api/me')).badges, false);
  // Off: no unlock, nothing seen, no Day or Release lines.
  const saved = await s.call('POST', '/api/days/2026-09-22/notes', { text: 'Filled in', tz: 'America/Chicago' });
  assert.equal(saved.r.status, 201);
  assert.ok(!('unlocked' in (saved.b as Item)));
  assert.deepEqual(await s.store.seenBadges('u'), new Set());
  assert.ok(!('collected' in (await read('GET', '/api/days/2026-09-22'))));
  assert.ok(!('badges' in (await read('GET', '/api/releases/4.5'))));
  // The page itself still answers: nothing is deleted.
  assert.ok(((await read('GET', '/api/badges')).count as number) > 0);
  // A failed seen write keeps badges off, or a later email would announce
  // everything earned meanwhile.
  const send = s.store.client.send.bind(s.store.client);
  s.store.client.send = async (command) => {
    if (JSON.stringify(command.input).includes('"BADGES"')) throw new Error('write');
    return send(command);
  };
  const refused = await s.call('PUT', '/api/me', { badges: true });
  assert.deepEqual([refused.r.status, (refused.b as Item).error], [503, 'badges-failed']);
  s.store.client.send = send;
  assert.equal((await read('GET', '/api/me')).badges, false);
  // Back on: everything earned meanwhile is seen, unannounced.
  const earned = ((await read('GET', '/api/badges')).earned as Item[]).map((e) => e.key);
  assert.equal((await read('PUT', '/api/me', { badges: true })).badges, true);
  assert.deepEqual(await s.store.seenBadges('u'), new Set(earned));
  assert.deepEqual((await read('GET', '/api/days/2026-09-22')).collected, [
    'Round number',
    'Status code (100 Continue)'
  ]);
  // Saving it on again, or once more, adds nothing new.
  s.store.memory.calls.length = 0;
  await read('PUT', '/api/me', { badges: true });
  assert.ok(!s.store.memory.calls.some((c) => JSON.stringify(c.input).includes('BADGES')));
});

test('welcome back: what was earned and not yet told shows once, and is then seen', async () => {
  const s = await setup();
  // A Supporting Member since yesterday, and a reply to yesterday's email:
  // nothing a web save told.
  s.store.seed({ ...profile, giving: { '2026': { first: '2026-10-12', last: '2026-10-12' } } });
  await s.store.putNote('u', '2026-10-12', 'm1', {
    text: 'A quiet reply',
    source: 'email',
    subject: '',
    written_at: '2026-10-12T23:00:00Z',
    tz: 'America/Chicago'
  });
  const news = await s.call('GET', '/api/badges/new'),
    b = news.b as { badges: Item[]; keys: string[] };
  assert.equal(news.r.status, 200);
  assert.deepEqual(
    b.badges.find((x) => x.id === 'giving-2026'),
    {
      key: 'giving-2026',
      id: 'giving-2026',
      name: 'Supported Signal',
      line: 'A Weekly Thing Supporting Member in 2026, the year membership went to Signal.',
      version: '4.5.120'
    }
  );
  assert.ok(b.badges.some((x) => x.id === 'ack'));
  assert.deepEqual(new Set(b.badges.map((x) => x.key)), new Set(b.keys), 'no track had two tiers to fold');
  assert.ok(!JSON.stringify(b).includes('quiet'));
  // Told: those are seen, and anything not earned is left out.
  const told = await s.call('POST', '/api/badges/seen', { keys: [...b.keys, 'made-up', b.keys[0]] });
  assert.deepEqual([told.r.status, (told.b as Item).seen], [200, b.keys.length]);
  assert.deepEqual(await s.store.seenBadges('u'), new Set(b.keys));
  assert.deepEqual((await s.call('GET', '/api/badges/new')).b, { badges: [], keys: [] });
  for (const bad of [{}, { keys: 'giving-2026' }, { keys: [1] }, { keys: Array(501).fill('ack') }]) {
    const refused = await s.call('POST', '/api/badges/seen', bad);
    assert.deepEqual([refused.r.status, (refused.b as Item).error], [400, 'badges-seen']);
  }
  assert.equal((await s.call('POST', '/api/badges/seen', { keys: [] }, undefined, false)).r.status, 403);
  assert.equal((await s.call('GET', '/api/badges/new', undefined, '')).r.status, 401);
  // With badges off there is nothing to tell, and nothing is marked.
  await s.call('PUT', '/api/me', { badges: false });
  await s.store.putNote('u', '2026-10-13', 'm2', { text: 'Another', source: 'email', subject: '' });
  assert.deepEqual((await s.call('GET', '/api/badges/new')).b, { badges: [], keys: [] });
  assert.deepEqual((await s.call('POST', '/api/badges/seen', { keys: ['commit'] })).b, { seen: 0 });
  assert.deepEqual(await s.store.seenBadges('u'), new Set(b.keys));
});

test('a pause already set for the rest of this week lowers its cadence bar today', async () => {
  const s = await setup();
  // Today is Tuesday 2026-10-13: a steady week before, notes Monday and
  // Tuesday, and Wednesday to Sunday paused, so two days make it steady.
  for (const day of ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-12', '2026-10-13'])
    await s.store.putNote('u', day, 'w-' + day, { text: 'Fictional', source: 'web', written_at: `${day}T15:00:00Z` });
  await s.store.putPause('u', '2026-10-14', '2026-10-18', '2026-10-12T15:00:00Z');
  const cadence = (((await s.call('GET', '/api/badges')).b as Item).tracks as Item[]).find((t) => t.id === 'cadence')!;
  assert.deepEqual([cadence.best, cadence.now, cadence.level], [2, 2, 'alpha']);
});

test('badges count stored fields, never answer with note text, and tell a reply from the standing address', async () => {
  const s = await setup(),
    empty = (await s.call('GET', '/api/badges')).b as Item;
  assert.deepEqual([empty.today, empty.version, empty.count], ['2026-10-13', '4.5.121', 0]);
  await s.store.putNote('u', '2026-10-12', 'm1', {
    text: 'A quiet reply',
    source: 'email',
    subject: '',
    written_at: '2026-10-12T23:00:00Z',
    tz: 'America/Chicago'
  });
  await s.store.putNote('u', '2026-10-12', 'm2', {
    text: 'To the standing address',
    source: 'email',
    written_at: '2026-10-13T01:00:00Z'
  });
  const web = await s.call('POST', '/api/days/2026-10-13/notes', {
    text: 'Private words #Kubb',
    tz: 'America/Chicago'
  });
  assert.equal(web.r.status, 201);
  const answer = await s.call('GET', '/api/badges'),
    b = answer.b as Item,
    earned = new Map((b.earned as Item[]).map((e) => [e.key, e]));
  assert.equal(answer.r.status, 200);
  for (const key of ['hello', 'ack', 'webhook', 'web', 'tag', 'commit']) assert.ok(earned.has(key), key);
  assert.ok(!earned.has('hotfix'), 'an evening reply is not late');
  assert.deepEqual([earned.get('ack')!.version, earned.get('web')!.version], ['4.5.120', '4.5.121']);
  assert.equal(b.count, (b.earned as Item[]).length);
  const delivery = (b.tracks as Item[]).find((t) => t.id === 'delivery')!;
  assert.deepEqual([delivery.best, delivery.now, delivery.level], [2, 2, null]);
  assert.equal((b.release as Item).v, '4.5');
  for (const private_ of ['quiet', 'standing', 'Private', 'Kubb', 'm1', 'USER#', 'NOTE#'])
    assert.ok(!JSON.stringify(b).includes(private_), private_);
  assert.ok(!JSON.stringify(s.logs).includes('Private'));
  assert.equal((await s.call('GET', '/api/badges', undefined, '')).r.status, 401);
});

test("activity answers the owner's rows newest first, a page at a time, with no table keys", async () => {
  const s = await setup(),
    row = (at: string, id: string, fields: Item) =>
      s.store.recordMail('u', `ACTIVITY#${at}#mail#${id}`, {
        kind: 'mail',
        at,
        message: id,
        received_at: at,
        via: 'reply',
        ...fields
      });
  await row('2026-10-12T10:00:00.000Z', 'a', { outcome: 'filed', day: '2026-10-12' });
  await row('2026-10-13T10:00:00.000Z', 'b', {
    outcome: 'not-filed',
    reason: 'expired',
    day: '2026-10-09',
    text: 'Late words',
    notified_at: '2026-10-13T10:00:00.000Z'
  });
  await row('2026-10-11T10:00:00.000Z', 'c', { via: 'address', outcome: 'filed', day: '2026-10-11' });
  // An assistant's reads, which only the MCP reader writes.
  s.store.seed({
    pk: 'MCPMETA#u',
    sk: 'ACTIVITY#2026-10-12T05:00:00.000Z#reads#f1',
    kind: 'reads',
    at: '2026-10-12T05:00:00.000Z',
    day: '2026-10-12',
    client: 'Claude',
    connection: 'f1',
    calls: 3,
    tools: { notes_get_day: 3 },
    last_at: '2026-10-12T18:00:00.000Z',
    revision: 3
  });
  s.store.seed({ pk: 'MCPMETA#other', sk: 'ACTIVITY#2026-10-12T05:00:00.000Z#reads#f9', kind: 'reads' });
  const { r, b } = await s.call('GET', '/api/activity'),
    entries = (b as Item).entries as Item[];
  assert.equal(r.status, 200);
  assert.deepEqual(
    entries.map((e) => [e.kind, e.id]),
    [
      ['mail', '2026-10-13T10:00:00.000Z#mail#b'],
      ['mail', '2026-10-12T10:00:00.000Z#mail#a'],
      ['reads', '2026-10-12T05:00:00.000Z#reads#f1'],
      ['mail', '2026-10-11T10:00:00.000Z#mail#c']
    ]
  );
  assert.deepEqual(
    [entries[0]!.reason, entries[0]!.text, entries[0]!.notified, entries[1]!.reason, entries[1]!.text],
    ['expired', 'Late words', true, null, null]
  );
  assert.deepEqual(
    [entries[2]!.client, entries[2]!.calls, entries[2]!.tools, entries[2]!.revision],
    ['Claude', 3, { notes_get_day: 3 }, undefined]
  );
  assert.deepEqual([(b as Item).email, (b as Item).today, (b as Item).next], ['ada@example.com', '2026-10-13', null]);
  for (const key of ['MCPMETA#', 'USER#', 'expires_at', 'notified_at', 'f9'])
    assert.ok(!JSON.stringify(b).includes(key), key);
  // Older rows start below a row's id.
  const older = await s.call('GET', '/api/activity?before=' + encodeURIComponent('2026-10-12T10:00:00.000Z#mail#a'));
  assert.deepEqual(
    ((older.b as Item).entries as Item[]).map((e) => e.id),
    ['2026-10-12T05:00:00.000Z#reads#f1', '2026-10-11T10:00:00.000Z#mail#c']
  );
  for (const bad of ['yesterday', 'NOTE#2026-10-12', '2026-10-12T10:00:00.000Z' + '#x'.repeat(200)])
    assert.equal(
      (await s.call('GET', '/api/activity?before=' + encodeURIComponent(bad))).r.status,
      400,
      bad.slice(0, 20)
    );
  assert.equal((await s.call('GET', '/api/activity', undefined, '')).r.status, 401);
  assert.ok(!JSON.stringify(s.logs).includes('Late words'));
});

test('each change on the web leaves its activity row, never words, titles, addresses or links', async () => {
  const s = await setup(),
    step = async (method: string, path: string, value?: unknown, cookie?: string, originHeader?: boolean) => {
      s.ctx.now += 1;
      const answer = await s.call(method, path, value, cookie, originHeader);
      assert.ok(answer.r.status < 300, `${method} ${path}: ${answer.r.status}`);
      return answer.b as Item;
    };
  const note = await step('POST', '/api/days/2026-10-12/notes', { text: 'Private words', tz: 'America/Chicago' }),
    id = String(note.id);
  await step('PUT', `/api/days/2026-10-12/notes/${id}`, { text: 'Private words, changed' });
  await step('DELETE', `/api/days/2026-10-12/notes/${id}`);
  await step('PUT', '/api/me', { send_time: '07:15', transcribe: true, badges: true });
  await step('PUT', '/api/pause', { days: 3 });
  await step('DELETE', '/api/pause');
  const inboxes = [await step('POST', '/api/me/inbox', {}), await step('POST', '/api/me/inbox', {})];
  const date = await step('POST', '/api/upcoming', { kind: 'event', title: 'Secret party', date: '2026-11-01' });
  await step('PUT', `/api/upcoming/${String(date.id)}`, {
    kind: 'event',
    title: 'Secret party',
    date: '2026-11-02',
    revision: 1
  });
  const kept = await step('POST', '/api/upcoming', { kind: 'event', title: 'Kept party', date: '2026-11-03' });
  await step('DELETE', `/api/upcoming/${String(date.id)}`, { revision: 2 });
  const calendars = [await step('POST', '/api/calendar'), await step('POST', '/api/calendar')];
  await step('DELETE', '/api/calendar');
  await step('GET', '/api/export?format=md');
  await step('POST', '/api/export/zip', {});
  const token = 'a'.repeat(24);
  await s.store.putDay('u', '2026-10-13', '4.5.121', token, '2026-10-13T10:00:00Z');
  await step('POST', '/api/unsubscribe?t=' + token, {}, '', false);
  await step('PUT', '/api/me', { status: 'active' });

  const rows = s.store.memory
      .all()
      .filter((i) => i.pk === 'USER#u' && String(i.sk).startsWith('ACTIVITY#'))
      .sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : 1)),
    by = (kind: string) => rows.filter((r) => r.kind === kind);
  assert.deepEqual(
    rows.map((r) => r.kind).filter((k) => k !== 'badge.earned'),
    [
      'note.added',
      'note.edited',
      'note.deleted',
      'settings.changed',
      'pause.set',
      'pause.ended',
      'address.created',
      'address.replaced',
      'upcoming.added',
      'upcoming.changed',
      'upcoming.added',
      'upcoming.removed',
      'calendar.created',
      'calendar.replaced',
      'calendar.removed',
      'export.words',
      'export.zip',
      'status.stopped',
      'status.restarted'
    ]
  );
  // The first note's badges, with it, from the web; the first date added
  // to Upcoming earns Roadmap alpha once, with no day or note, and the
  // second date adds nothing.
  assert.deepEqual(
    by('badge.earned').map((r) => [r.badge, r.name, r.via, r.day, r.note]),
    [
      ['commit', 'Commit message', 'web', '2026-10-12', id],
      ['hello', 'Hello, world', 'web', '2026-10-12', id],
      ['hotfix', 'Hotfix', 'web', '2026-10-12', id],
      ['web', 'Web release', 'web', '2026-10-12', id],
      ['roadmap', 'Roadmap alpha', 'web', undefined, undefined]
    ]
  );
  assert.deepEqual(
    by('note.added').map((r) => [r.via, r.day, r.note, r.files]),
    [['web', '2026-10-12', id, 0]]
  );
  // Only what changed, unchanged badges left out; coordinates never.
  assert.deepEqual(by('settings.changed')[0]!.changes, [
    { field: 'send_time', from: '06:00', to: '07:15' },
    { field: 'transcribe', from: false, to: true }
  ]);
  assert.deepEqual(
    [...by('pause.set'), ...by('pause.ended')].map((r) => [r.from, r.through]),
    [
      ['2026-10-13', '2026-10-15'],
      ['2026-10-13', null]
    ]
  );
  assert.deepEqual(
    by('upcoming.removed').map((r) => r.upcoming),
    [date.id]
  );
  assert.deepEqual(by('status.restarted')[0]!.reason, 'unsubscribed');
  // The dashboards count stops and restarts from these lines (2026-11-02).
  assert.deepEqual(
    s.logs.filter((l) => l.event === 'unsubscribe' || l.event === 'restart').map((l) => [l.event, l.reason]),
    [
      ['unsubscribe', 'unsubscribed'],
      ['restart', 'unsubscribed']
    ]
  );
  assert.deepEqual(by('export.words')[0]!.format, 'md');
  const kept_ = JSON.stringify(rows);
  for (const hidden of [
    'Private words',
    'Secret party',
    'Kept party',
    'ada@example.com',
    ...inboxes.map((b) => String(b.inbox).split('@')[0]!),
    ...calendars.map((b) => String(b.calendar).split('/').at(-1)!.replace('.ics', '')),
    'lat',
    'lon'
  ])
    assert.ok(!kept_.includes(hidden), hidden);

  // The page joins a date's title as it is now; a removed date has none.
  const shown = ((await s.call('GET', '/api/activity')).b as Item).entries as Item[];
  assert.deepEqual(
    shown.filter((e) => String(e.kind).startsWith('upcoming.')).map((e) => [e.kind, e.title]),
    [
      ['upcoming.removed', null],
      ['upcoming.added', 'Kept party'],
      ['upcoming.changed', null],
      ['upcoming.added', null]
    ]
  );
  assert.ok(kept.id);
});
test("a day's own place and repeats in one second each leave a row, the day alone", async () => {
  const s = await setup(),
    call = async (method: string, path: string, value?: unknown) => {
      const answer = await s.call(method, path, value);
      assert.ok(answer.r.status < 300, `${method} ${path}: ${answer.r.status}`);
      return answer.b as Item;
    },
    city = { name: 'Paris', region: 'Ile-de-France', country: 'France', tz: 'Europe/Paris', lat: 48.85, lon: 2.35 };
  // All in the same second, as a quick hand or an assistant may.
  const id = String(
    (await call('POST', '/api/days/2026-10-12/notes', { text: 'Private words', tz: 'America/Chicago' })).id
  );
  await call('PUT', `/api/days/2026-10-12/notes/${id}`, { text: 'Changed once' });
  await call('PUT', `/api/days/2026-10-12/notes/${id}`, { text: 'Changed twice' });
  await call('PUT', '/api/days/2026-10-12/place', { place: city });
  await call('DELETE', '/api/days/2026-10-12/place');
  await call('PUT', '/api/days/2026-10-12/place', { place: city });

  const rows = s.store.memory
    .all()
    .filter((i) => i.pk === 'USER#u' && String(i.sk).startsWith('ACTIVITY#') && i.kind !== 'badge.earned')
    .sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : 1));
  assert.deepEqual(
    rows.map((r) => r.kind),
    ['note.added', 'note.edited', 'note.edited', 'place.removed', 'place.set', 'place.set']
  );
  for (const row of rows.filter((r) => String(r.kind).startsWith('place.'))) {
    assert.deepEqual(Object.keys(row).sort(), ['at', 'day', 'kind', 'pk', 'sk', 'via']);
    assert.deepEqual([row.via, row.day], ['web', '2026-10-12']);
  }
  // A repeat's key ends in a random hex tail after the day ('2026-10-12.35…'),
  // which would read as the longitude one time in a hundred: leave tails out.
  const kept = JSON.stringify(rows).replace(/\.[0-9a-f]{8}"/g, '"');
  for (const hidden of ['Paris', 'France', '48.85', '2.35', 'Private words', 'Changed'])
    assert.ok(!kept.includes(hidden), hidden);
});
test('a change whose activity row cannot be written still stands, and is logged without its words', async () => {
  const s = await setup(),
    send = s.store.memory.send.bind(s.store.memory);
  let refusal: Error = Object.assign(new Error('refused'), {
    name: 'TransactionCanceledException',
    CancellationReasons: [{ Code: 'ConditionalCheckFailed' }]
  });
  s.store.memory.send = async (command) => {
    const ops = ((command.input as Item).TransactItems ?? []) as Item[];
    if (ops.some((op) => String(((op.Put as Item | undefined)?.Item as Item | undefined)?.sk).startsWith('ACTIVITY#')))
      throw refusal;
    return send(command);
  };
  const saved = await s.call('POST', '/api/days/2026-10-12/notes', { text: 'Private words', tz: 'America/Chicago' });
  assert.equal(saved.r.status, 201);
  assert.equal((await s.store.allNotes('u')).length, 1);
  assert.deepEqual(
    s.logs.filter((l) => l.event === 'activity-unrecorded'),
    [{ event: 'activity-unrecorded', kind: 'note', user: 'u' }]
  );
  refusal = new Error('Private words');
  assert.equal((await s.call('PUT', '/api/me', { send_time: '07:15' })).r.status, 200);
  assert.equal((await s.store.profile('u'))!.send_time, '07:15');
  assert.deepEqual(s.logs.filter((l) => l.event === 'activity-unrecorded').at(-1), {
    event: 'activity-unrecorded',
    kind: 'settings',
    user: 'u'
  });
  assert.ok(!JSON.stringify(s.logs).includes('Private words'));
});
test('activity pages hold 100 rows and say where the next starts', async () => {
  const s = await setup();
  for (let i = 0; i < 101; i++) {
    const at = new Date(Date.UTC(2026, 9, 1) + i * 60_000).toISOString();
    s.store.seed({
      pk: 'USER#u',
      sk: `ACTIVITY#${at}#mail#m${i}`,
      kind: 'mail',
      at,
      message: `m${i}`,
      received_at: at
    });
  }
  const first = (await s.call('GET', '/api/activity')).b as Item,
    rows = first.entries as Item[];
  assert.equal(rows.length, 100);
  assert.equal(rows[0]!.message, 'm100');
  assert.equal(first.next, rows[99]!.id);
  const last = (await s.call('GET', '/api/activity?before=' + encodeURIComponent(String(first.next)))).b as Item;
  assert.deepEqual([(last.entries as Item[]).map((e) => e.message), last.next], [['m0'], null]);
});
test("Here names the device's spot; a note keeps the spot exact and its neighbourhood or business, the weather the city", async () => {
  const s = await setup(),
    asked: unknown[] = [],
    cafe = { name: 'Café de Flore', lat: 48.854, lon: 2.3325, distance_m: 30 };
  s.ctx.nameSpot = async (spot) => {
    asked.push(spot);
    return {
      city: 'Paris',
      region: 'Ile-de-France',
      country: 'France',
      tz: 'Europe/Paris',
      district: 'Le Marais',
      nearby: [cafe]
    };
  };
  s.ctx.weatherFetch = async () => ({
    daily: { time: ['2026-10-07'], temperature_2m_max: [20], temperature_2m_min: [10], weather_code: [2] }
  });
  const spot = { lat: 48.8566134, lon: 2.3522219, accuracy_m: 11.6 },
    here = await s.call('POST', '/api/places/here', spot);
  assert.equal(here.r.status, 200);
  assert.deepEqual(here.b, {
    name: 'Paris',
    region: 'Ile-de-France',
    country: 'France',
    tz: 'Europe/Paris',
    district: 'Le Marais',
    nearby: [cafe],
    lat: 48.856613,
    lon: 2.352222,
    accuracy_m: 12,
    from: 'device'
  });
  assert.deepEqual(asked, [{ lat: 48.856613, lon: 2.352222, accuracy_m: 12 }]);
  // Refused: signed out, without our Origin, nonsense, and a spot with no city.
  assert.equal((await s.call('POST', '/api/places/here', spot, '')).r.status, 401);
  assert.equal((await s.call('POST', '/api/places/here', spot, s.token, false)).r.status, 403);
  for (const bad of [{}, { lat: 91, lon: 0 }, { lat: '1', lon: 2 }, { lat: 1, lon: 2, accuracy_m: -1 }])
    assert.equal((await s.call('POST', '/api/places/here', bad)).r.status, 400, JSON.stringify(bad));
  const naming = s.ctx.nameSpot;
  s.ctx.nameSpot = async () => null;
  assert.deepEqual((await s.call('POST', '/api/places/here', spot)).b, { error: 'place-unnamed' });
  s.ctx.nameSpot = async () => {
    throw new Error('down');
  };
  assert.equal((await s.call('POST', '/api/places/here', spot)).r.status, 502);
  s.ctx.nameSpot = naming;
  // Each is a paid lookup (the 2026-11-08 security audit): a session that has
  // verified an address but made no account is refused before any lookup,
  // and an account's spots count against the day's 100, the row /v1 keeps,
  // counted before the lookup, so the miss and the failure above count too.
  const unclaimed = auth.newToken();
  await s.store.putSession(auth.digest(unclaimed), { email: 'bea@example.com', now, expires: now + auth.SESSION_IDLE });
  const lookups = asked.length,
    refused = await s.call('POST', '/api/places/here', spot, unclaimed);
  assert.deepEqual([refused.r.status, refused.b], [403, { error: 'no-account' }]);
  assert.equal(asked.length, lookups);
  const day = `WRITERATE#v1-here#${Math.floor(now / 86400)}`,
    count = s.store.memory.all().find((r) => r.pk === 'MCPMETA#u' && r.sk === day)!;
  assert.equal(count.n, 3);
  s.store.seed({ ...count, n: V1_LIMITS.here });
  const spent = await s.call('POST', '/api/places/here', spot);
  assert.deepEqual([spent.r.status, spent.b], [429, { error: 'here-limit' }]);
  assert.equal(asked.length, lookups);
  assert.equal(s.store.memory.all().find((r) => r.pk === 'MCPMETA#u' && r.sk === day)!.n, V1_LIMITS.here);

  // A note written there keeps the spot; it shows by name, mapped to the spot.
  const added = await s.call('POST', '/api/days/2026-10-07/notes', {
    text: 'Coffee',
    place: here.b,
    tz: 'Europe/Paris'
  });
  assert.equal(added.r.status, 201);
  const id = String((added.b as Item).id),
    note = () => s.store.memory.all().find((i) => i.sk === `NOTE#2026-10-07#${id}`)! as Item & { place: Item };
  assert.equal((added.b as Item).place, 'Le Marais, Paris');
  assert.match(String((added.b as Item).map), /48\.856613,2\.352222/);
  assert.deepEqual(
    [note().place.lat, note().place.lon, note().place.accuracy_m, note().place.from, note().place.district],
    [48.856613, 2.352222, 12, 'device', 'Le Marais']
  );
  // What was near is offered, never kept.
  assert.ok(!Object.hasOwn(note().place, 'nearby'));
  // The day's weather is for the city, never the spot.
  const sky = () => s.store.memory.all().find((i) => i.sk === 'WEATHER#2026-10-07')!;
  assert.deepEqual([sky().lat, sky().lon], [48.86, 2.35]);
  // A made-up device place is refused, nothing written.
  for (const bad of [
    { ...(here.b as Item), name: '' },
    { ...(here.b as Item), tz: 'Mars/Base' },
    { ...(here.b as Item), lat: 200 },
    { ...(here.b as Item), venue: 'x'.repeat(101) },
    { ...(here.b as Item), district: 7 }
  ])
    assert.equal(
      (await s.call('POST', '/api/days/2026-10-07/notes', { text: 'No', place: bad })).r.status,
      400,
      JSON.stringify(bad)
    );
  assert.equal((await s.store.allNotes('u')).length, 1);

  // The business picked from what was near names it, still mapped to the spot.
  const at = await s.call('PUT', `/api/days/2026-10-07/notes/${id}/place`, {
    place: { ...(here.b as Item), venue: 'Café de Flore' }
  });
  assert.equal((at.b as Item).place, 'Café de Flore, Paris');
  assert.match(String((at.b as Item).map), /ll=48\.856613,2\.352222&q=Caf%C3%A9%20de%20Flore,%20Paris$/);
  assert.equal(note().place.venue, 'Café de Flore');
});
test("a saved note's place can be set, changed and cleared, from any channel, and the log never keeps it", async () => {
  const s = await setup();
  s.ctx.weatherFetch = async () => ({
    daily: { time: ['2026-10-07'], temperature_2m_max: [20], temperature_2m_min: [10], weather_code: [2] }
  });
  // An emailed note, which came with no place.
  await s.store.putNote('u', '2026-10-07', 'm-1', {
    text: 'By email',
    source: 'email',
    written_at: '2026-10-07T15:00:00Z'
  });
  const path = '/api/days/2026-10-07/notes/m-1/place',
    note = () => s.store.memory.all().find((i) => i.sk === 'NOTE#2026-10-07#m-1')! as Item & { place: Item },
    spot = { name: 'Paris', region: 'Ile-de-France', country: 'France', lat: 48.856613, lon: 2.352222, from: 'device' };
  const set = await s.call('PUT', path, { place: spot });
  assert.equal(set.r.status, 200);
  assert.equal((set.b as Item).place, 'Paris, Ile-de-France');
  assert.equal((set.b as Item).text, 'By email');
  assert.equal(note().place.lat, 48.856613);
  assert.equal(note().updated_at, undefined);
  assert.deepEqual([s.store.memory.all().find((i) => i.sk === 'WEATHER#2026-10-07')!.lat], [48.86]);
  // Changed to a city from the search, which is kept at the city.
  const moved = await s.call('PUT', path, { place: { ...city, name: 'Lyon', lat: 45.76, lon: 4.84 } });
  assert.equal((moved.b as Item).place, 'Lyon, Ile-de-France');
  assert.deepEqual([note().place.lat, note().place.from], [45.76, 'chosen']);
  const cleared = await s.call('DELETE', path);
  assert.equal(cleared.r.status, 200);
  assert.ok(!Object.hasOwn(cleared.b as Item, 'place'));
  assert.ok(!Object.hasOwn(cleared.b as Item, 'place_cleared'));
  assert.equal(note().place_cleared, true);
  assert.ok(!Object.hasOwn(note(), 'place'));
  assert.equal((await s.call('PUT', '/api/days/2026-10-07/notes/missing/place', { place: spot })).r.status, 404);
  assert.equal((await s.call('PUT', path, { place: { ...spot, lat: 'x' } })).r.status, 400);
  assert.equal((await s.call('PUT', path, { place: spot }, s.token, false)).r.status, 403);
  const rows = s.store.memory
    .all()
    .filter((i) => i.pk === 'USER#u' && String(i.sk).startsWith('ACTIVITY#') && i.kind === 'note.edited')
    .sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : 1));
  // Rows written in one second order by their ids, not by when.
  assert.deepEqual(rows.map((r) => r.place).sort(), ['removed', 'set', 'set']);
  const kept = JSON.stringify(rows);
  for (const hidden of ['Paris', 'Lyon', '48.85', '2.35', 'By email']) assert.ok(!kept.includes(hidden), hidden);
});
test("a note without a place shows the day's city or home, marked inherited, unless it was cleared", async () => {
  const s = await setup(),
    day = async (d: string) => ((await s.call('GET', `/api/days/${d}`)).b as Item).notes as Item[];
  s.ctx.weatherFetch = async () => ({
    daily: { time: ['2026-10-07'], temperature_2m_max: [20], temperature_2m_min: [10], weather_code: [2] }
  });
  for (const [id, extra] of [
    ['m-1', {}],
    ['m-2', { place_cleared: true }],
    [
      'w-3',
      {
        place: {
          venue: 'Café de Flore',
          city: 'Paris',
          region: 'Ile-de-France',
          lat: 48.854,
          lon: 2.3325,
          from: 'device'
        }
      }
    ]
  ] as const)
    await s.store.putNote('u', '2026-10-06', id, {
      text: id,
      source: id.startsWith('m') ? 'email' : 'web',
      written_at: `2026-10-06T1${id.at(-1)}:00:00Z`,
      ...extra
    });
  await s.store.putNote('u', '2026-10-05', 'm-4', { text: 'm-4', source: 'email', written_at: '2026-10-05T15:00:00Z' });
  // A day with a placed note: its city, never the business or the spot.
  const [first, cleared, own] = await day('2026-10-06');
  assert.deepEqual([first!.place, first!.place_from, first!.map], ['Paris, Ile-de-France', 'day', undefined]);
  assert.ok(!Object.hasOwn(cleared!, 'place'));
  assert.deepEqual([own!.place, own!.place_from], ['Café de Flore, Paris', undefined]);
  // A day with nothing placed: home.
  const [lone] = await day('2026-10-05');
  assert.deepEqual([lone!.place, lone!.place_from, lone!.map], ['Minneapolis, United States', 'home', undefined]);
  // The day's own place, once set, is what it inherits; the note is unchanged.
  assert.equal((await s.call('PUT', '/api/days/2026-10-05/place', { place: city })).r.status, 200);
  const [moved] = await day('2026-10-05');
  assert.deepEqual([moved!.place, moved!.place_from], ['Paris, Ile-de-France', 'day']);
  assert.ok(
    !Object.hasOwn(
      s.store.memory.all().find((i) => i.sk === 'NOTE#2026-10-05#m-4')!,
      'place'
    )
  );
  // "No place" on it: the inherited city goes too.
  assert.equal((await s.call('DELETE', '/api/days/2026-10-05/notes/m-4/place')).r.status, 200);
  assert.ok(!Object.hasOwn((await day('2026-10-05'))[0]!, 'place'));
});
test('search and tag pages show the inherited city the whole day does, not their matches alone', async () => {
  const s = await setup();
  s.ctx.weatherFetch = async () => ({
    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] }
  });
  const add = async (text: string, place?: Item) =>
    String(((await s.call('POST', '/api/days/2026-10-06/notes', { text, ...(place ? { place } : {}) })).b as Item).id);
  await add('Croissants', city);
  const id = await add('Thinking about #walks');
  const matched = async (r: Promise<{ b: unknown }>) =>
    (((await r).b as Item).days as Item[]).flatMap((d) => d.notes as Item[]).find((n) => n.id === id)!;
  for (const found of [
    await matched(s.call('POST', '/api/search', { q: 'thinking' })),
    await matched(s.call('GET', '/api/tags/walks'))
  ])
    assert.deepEqual([found.place, found.place_from], ['Paris, Ile-de-France', 'day']);
});
test('the map pins notes with a place of their own and passes the base map through, kept by the browser alone', async () => {
  const s = await setup(),
    asked: string[] = [];
  s.ctx.weatherFetch = async () => ({
    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] }
  });
  const file = (body: string, type: string) => ({ body: new TextEncoder().encode(body), type });
  s.ctx.maps = {
    async style(scheme) {
      asked.push('style ' + scheme);
      return file(
        JSON.stringify({
          version: 8,
          sources: {
            aws: {
              type: 'vector',
              tiles: ['https://maps.geo.us-east-1.amazonaws.com/v2/tiles/vector.basemap/{z}/{x}/{y}']
            },
            other: { type: 'raster', tiles: ['https://elsewhere.example/{z}/{x}/{y}.png'] }
          },
          glyphs: 'https://maps.geo.us-east-1.amazonaws.com/v2/glyphs/{fontstack}/{range}.pbf',
          projection: { type: 'globe' },
          sky: { 'sky-color': 'hsl(208, 90%, 72%)' },
          sprite: 'https://maps.geo.us-east-1.amazonaws.com/v2/styles/x/Standard/Dark/Default/sprites/sprites',
          layers: [
            { id: 'bg', type: 'background' },
            { id: 'roads', source: 'aws' },
            { id: 'pics', source: 'other' }
          ]
        }),
        'application/json'
      );
    },
    tile: async (z, x, y) => (
      asked.push(`tile ${z}/${x}/${y}`),
      z === 9 ? null : file('pbf', 'application/x-protobuf')
    ),
    glyphs: async (fonts, range) => (asked.push(`glyphs ${fonts} ${range}`), file('pbf', 'application/x-protobuf')),
    sprites: async (scheme, name) => (asked.push(`sprites ${scheme} ${name}`), file('{}', 'application/json'))
  };
  const add = async (text: string, place?: Item) =>
    String(((await s.call('POST', '/api/days/2026-10-06/notes', { text, ...(place ? { place } : {}) })).b as Item).id);
  // Links show by name in the preview, as everywhere (links.segments), and
  // a long address counts by its name, not its length.
  s.ctx.fetchTitle = () => ({ title: 'The river walk', site: 'example.com' });
  const long = 'https://example.com/' + 'a'.repeat(200),
    inParis = await add(`Croissants and a long walk along the river ${long} #paris`, city),
    here = await add('On the bench'),
    rambling = await add('Then ' + 'more and '.repeat(30) + 'done', city),
    inherited = await add('An emailed thought'),
    cleared = await add('Nowhere in particular', city);
  await s.call('PUT', `/api/days/2026-10-06/notes/${here}/place`, {
    place: {
      name: 'Paris',
      region: 'Ile-de-France',
      country: 'France',
      district: 'Le Marais',
      lat: 48.856613,
      lon: 2.352222,
      from: 'device'
    }
  });
  await s.call('DELETE', `/api/days/2026-10-06/notes/${cleared}/place`);
  const pins = await s.call('GET', '/api/map/notes');
  assert.equal(pins.r.headers.get('cache-control'), 'no-store');
  assert.equal((pins.b as Item).notes, 5);
  // A pin's release is the year of life its day falls in (born 1981-06-14),
  // not its calendar year.
  const shown = ((pins.b as Item).pins as Item[]).sort((a, b) => String(a.text).localeCompare(String(b.text)));
  assert.deepEqual(shown, [
    {
      date: '2026-10-06',
      id: inParis,
      lat: 48.85,
      lon: 2.35,
      place: 'Paris, Ile-de-France',
      exact: false,
      tags: ['paris'],
      tag_names: ['paris'],
      release: '4.5',
      version: '4.5.114',
      written_at: '2026-10-13T12:00:00Z',
      text: 'Croissants and a long walk along the river The river walk #paris',
      parts: [
        'Croissants and a long walk along the river ',
        { url: long, label: 'The river walk', site: 'example.com' },
        ' ',
        { tag: 'paris', text: '#paris' }
      ]
    },
    {
      date: '2026-10-06',
      id: here,
      lat: 48.856613,
      lon: 2.352222,
      place: 'Le Marais, Paris',
      exact: true,
      tags: [],
      tag_names: [],
      release: '4.5',
      version: '4.5.114',
      written_at: '2026-10-13T12:00:00Z',
      text: 'On the bench',
      parts: ['On the bench']
    },
    {
      date: '2026-10-06',
      id: rambling,
      lat: 48.85,
      lon: 2.35,
      place: 'Paris, Ile-de-France',
      exact: false,
      tags: [],
      tag_names: [],
      release: '4.5',
      version: '4.5.114',
      written_at: '2026-10-13T12:00:00Z',
      text: ('Then ' + 'more and '.repeat(30)).slice(0, 139) + '…',
      parts: [('Then ' + 'more and '.repeat(30)).slice(0, 139), '…']
    }
  ]);
  assert.ok(!shown.some((p) => p.id === inherited || p.id === cleared));

  // The Map's search finds pins as the Search page finds notes (a link by
  // its name, a place by its name), and never a note with no spot of its own.
  const ids = async (q: string) =>
    (((await s.call('POST', '/api/map/search', { q })).b as Item).found as Item[]).map((f) => String(f.id)).sort();
  assert.deepEqual(await ids('croissants'), [inParis]);
  assert.deepEqual(await ids('"river walk"'), [inParis]);
  assert.deepEqual(await ids('marais bench'), [here]);
  assert.deepEqual(await ids('PARIS'), [inParis, here, rambling].sort());
  assert.deepEqual(await ids('emailed'), []);
  assert.deepEqual(await ids('nowhere'), []);
  const searched = await s.call('POST', '/api/map/search', { q: 'Croissants' });
  assert.equal(searched.r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(searched.b, { terms: ['croissants'], found: [{ date: '2026-10-06', id: inParis }] });
  for (const [q, error] of [
    ['', 'query'],
    ['""', 'query'],
    ['x'.repeat(201), 'query-too-long']
  ]) {
    const refused = await s.call('POST', '/api/map/search', { q });
    assert.deepEqual([refused.r.status, (refused.b as Item).error], [400, error], q);
  }
  assert.equal((await s.call('POST', '/api/map/search', { q: 'paris' }, '')).r.status, 401);
  assert.equal((await s.call('POST', '/api/map/search', { q: 'paris' }, undefined, false)).r.status, 403);

  // The style points every Amazon address back here and drops other sources.
  const style = await s.call('GET', '/api/map/style/Dark'),
    drawn = style.b as Item;
  assert.equal(style.r.headers.get('cache-control'), 'private, max-age=86400');
  assert.deepEqual(drawn.sources, { aws: { type: 'vector', tiles: [`${origin}/api/map/tiles/{z}/{x}/{y}`] } });
  assert.deepEqual(
    (drawn.layers as Item[]).map((l) => l.id),
    ['bg', 'roads']
  );
  assert.equal(drawn.glyphs, `${origin}/api/map/glyphs/{fontstack}/{range}.pbf`);
  assert.equal(drawn.sprite, `${origin}/api/map/sprites/Dark/sprites`);
  // Flat, not Amazon's globe.
  assert.deepEqual(drawn.projection, { type: 'mercator' });
  assert.ok(!('sky' in drawn));
  const tile = await s.call('GET', '/api/map/tiles/3/2/2');
  assert.equal(tile.r.status, 200);
  assert.equal(tile.r.headers.get('content-type'), 'application/x-protobuf');
  assert.equal(tile.r.headers.get('cache-control'), 'private, max-age=86400');
  assert.equal((await s.call('GET', '/api/map/tiles/9/1/1')).r.headers.get('cache-control'), 'no-store');
  await s.call('GET', '/api/map/glyphs/Amazon%20Ember%20Bold,Noto%20Sans%20Bold/256-511.pbf');
  await s.call('GET', '/api/map/sprites/Light/sprites@2x.json');
  assert.deepEqual(asked, [
    'style Dark',
    'tile 3/2/2',
    'tile 9/1/1',
    'glyphs Amazon Ember Bold,Noto Sans Bold 256-511',
    'sprites Light sprites@2x.json'
  ]);
  // Refused before Amazon Location is asked: signed out, no such tile, scheme,
  // glyph range or sprite file.
  for (const [path, status] of [
    ['/api/map/notes', 401],
    ['/api/map/tiles/3/2/2', 401]
  ] as const)
    assert.equal((await s.call('GET', path, undefined, '')).r.status, status, path);
  for (const path of [
    '/api/map/tiles/3/8/0',
    '/api/map/tiles/23/0/0',
    '/api/map/style/Sepia',
    '/api/map/glyphs/Amazon%20Ember%20Bold/1-256.pbf',
    '/api/map/glyphs/..%2Fetc/0-255.pbf',
    '/api/map/sprites/Light/other.png'
  ])
    assert.equal((await s.call('GET', path)).r.status, 404, path);
  assert.equal(asked.length, 5);
  // An account draws TILES_A_DAY tiles a UTC day; past that Amazon Location
  // isn't asked (the 2026-11-08 security audit).
  const day = Math.floor(s.ctx.now / 86400);
  s.store.seed({ pk: `RATE#tiles:u#${day}`, sk: 'RATE', n: TILES_A_DAY - 1, expires_at: (day + 2) * 86400 });
  assert.equal((await s.call('GET', '/api/map/tiles/3/2/2')).r.status, 200);
  // Each tile is one plain UpdateItem, never a proved transaction: the Map
  // asks for many at once, and transactions on one row conflict (2026-11-09).
  assert.deepEqual(rateWrites(s, 'tiles:'), ['UpdateCommand']);
  const over = await s.call('GET', '/api/map/tiles/3/2/2');
  assert.deepEqual([over.r.status, (over.b as Item).error], [429, 'map-limit']);
  assert.equal(asked.length, 6);
});
test("each map pin says when its note was written, for the Map's Trails, or null when nothing says", async () => {
  const s = await setup(),
    place = { city: 'Duluth', region: 'Minnesota', country: 'United States', lat: 46.79, lon: -92.1 };
  s.store.seed({ pk: 'USER#u', sk: 'NOTE#2026-10-05#m-1', text: 'Written', written_at: '2026-10-05T14:00:00Z', place });
  s.store.seed({
    pk: 'USER#u',
    sk: 'NOTE#2026-10-05#m-2',
    text: 'Received',
    received_at: '2026-10-05T15:00:00Z',
    place
  });
  s.store.seed({ pk: 'USER#u', sk: 'NOTE#2026-10-05#m-3', text: 'Neither', place });
  const pins = ((await s.call('GET', '/api/map/notes')).b as Item).pins as Item[];
  assert.deepEqual(
    pins.map((p) => [p.id, p.written_at]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    [
      ['m-1', '2026-10-05T14:00:00Z'],
      ['m-2', '2026-10-05T15:00:00Z'],
      ['m-3', null]
    ]
  );
});
test('"Add where I am" is a setting, on until turned off, and recorded as a change', async () => {
  const s = await setup();
  assert.equal(((await s.call('GET', '/api/me')).b as Item).here, true);
  const off = await s.call('PUT', '/api/me', { here: false });
  assert.equal((off.b as Item).here, false);
  assert.equal((await s.call('PUT', '/api/me', { here: 'yes' })).r.status, 400);
  const row = s.store.memory.all().find((i) => i.kind === 'settings.changed')!;
  assert.deepEqual(row.changes, [{ field: 'here', from: true, to: false }]);
});

test('the tag row: pinned tags first, then the last 30 days', async () => {
  const s = await setup();
  const note = (sk: string, tags: string[]) =>
    s.store.seed({ pk: 'USER#u', sk, text: tags.map((t) => '#' + t).join(' '), tags, source: 'web' });
  note('NOTE#2026-10-12#w-1', ['running', 'trip']);
  note('NOTE#2026-10-10#w-2', ['running']);
  note('NOTE#2026-09-01#w-3', ['ancient']);
  assert.deepEqual((await s.call('GET', '/api/tag-row')).b, {
    pinned: [],
    pinned_names: [],
    recent: [
      { tag: 'running', name: 'running', count: 2, last_used: '2026-10-12' },
      { tag: 'trip', name: 'trip', count: 1, last_used: '2026-10-12' }
    ],
    window_days: 30
  });
  // Pins keep the names they were given, each tag once.
  const set = await s.call('PUT', '/api/tag-row', { pinned: ['#Road Trip', 'cabin', 'road-trip', 'trip'] });
  assert.equal(set.r.status, 200);
  assert.deepEqual(set.b, {
    pinned: ['road-trip', 'cabin', 'trip'],
    pinned_names: ['Road Trip', 'cabin', 'trip'],
    recent: [{ tag: 'running', name: 'running', count: 2, last_used: '2026-10-12' }],
    window_days: 30
  });
  assert.deepEqual(s.store.memory.read({ pk: 'USER#u', sk: 'PROFILE' })!.pinned_tags, ['Road Trip', 'cabin', 'trip']);
  const rows = () => s.store.memory.all().filter((i) => i.kind === 'settings.changed');
  assert.equal(rows().length, 1);
  assert.equal(rows()[0]!.via, 'web');
  assert.deepEqual(rows()[0]!.changes, [{ field: 'pinned_tags', from: [], to: ['Road Trip', 'cabin', 'trip'] }]);
  // The same pins again change nothing and log nothing.
  assert.equal((await s.call('PUT', '/api/tag-row', { pinned: ['Road Trip', 'cabin', 'trip'] })).r.status, 200);
  assert.equal(rows().length, 1);
  for (const pinned of [Array.from({ length: 13 }, (_, i) => 't' + i), 'trip', ['#'], [3], undefined]) {
    const r = await s.call('PUT', '/api/tag-row', { pinned });
    assert.equal(r.r.status, 400, JSON.stringify(pinned));
    assert.equal((r.b as Item).error, 'pins');
  }
  assert.deepEqual(s.store.memory.read({ pk: 'USER#u', sk: 'PROFILE' })!.pinned_tags, ['Road Trip', 'cabin', 'trip']);
  assert.equal((await s.call('GET', '/api/tag-row', undefined, '')).r.status, 401);
  assert.equal((await s.call('PUT', '/api/tag-row', { pinned: [] }, s.token, false)).r.status, 403);
});

test('a hashtag in any script is a tag: kept on its note, listed, opened by its encoded address and pinned', async () => {
  const s = await setup();
  s.ctx.weatherFetch = async () => ({
    daily: { time: [], temperature_2m_max: [], temperature_2m_min: [], weather_code: [] }
  });
  const made = await s.call('POST', '/api/days/2026-10-06/notes', { text: 'Ramen #東京 with #Москва friends #walks' });
  assert.equal(made.r.status, 201);
  const id = String((made.b as Item).id);
  assert.deepEqual(s.store.memory.read({ pk: 'USER#u', sk: `NOTE#2026-10-06#${id}` })!.tags, [
    '東京',
    'москва',
    'walks'
  ]);
  const listed = (((await s.call('GET', '/api/tags')).b as Item).tags as Item[]).map((t) => t.tag);
  assert.deepEqual(listed.toSorted(), ['walks', 'москва', '東京']);
  const page = await s.call('GET', `/api/tags/${encodeURIComponent('東京')}`);
  assert.equal(page.r.status, 200);
  assert.equal((page.b as Item).tag, '東京');
  assert.deepEqual(
    ((page.b as Item).days as Item[]).flatMap((d) => (d.notes as Item[]).map((n) => n.id)),
    [id]
  );
  assert.equal((await s.call('GET', '/api/tags/walks')).r.status, 200);
  // Any spelling opens its tag's page (2026-11-08): capitals, a capital
  // spelled as an escape, a leading # and spaces alike.
  for (const [path, tag] of [
    ['Running', 'running'],
    ['%52unning', 'running'],
    [encodeURIComponent('Москва'), 'москва'],
    [encodeURIComponent(' #Walks '), 'walks']
  ]) {
    const r = await s.call('GET', `/api/tags/${path}`);
    assert.equal(r.r.status, 200, path);
    assert.equal((r.b as Item).tag, tag, path);
  }
  assert.equal(((await s.call('GET', `/api/tags/${encodeURIComponent('Москва')}`)).b as Item).name, 'Москва');
  // What no tags field takes is not found: broken escapes, commas, a name
  // too long, or no letter at all.
  for (const path of ['%E6%9D', encodeURIComponent('a,b'), 'x'.repeat(51), encodeURIComponent('#')])
    assert.equal((await s.call('GET', `/api/tags/${path}`)).r.status, 404, path);
  const pins = await s.call('PUT', '/api/tag-row', { pinned: ['#Москва', '東京', 'москва'] });
  assert.equal(pins.r.status, 200);
  assert.deepEqual((pins.b as Item).pinned, ['москва', '東京']);
});

// A JPEG as a canvas makes it: SOI, a JFIF APP0, the frame and the scan.
// `extra` goes before the frame (an EXIF APP1, say).
function jpeg(width: number, height = width, extra: Buffer[] = [], pad = 200) {
  const app0 = Buffer.from([0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
    sof = Buffer.alloc(19);
  sof.writeUInt16BE(0xffc0, 0);
  sof.writeUInt16BE(17, 2);
  sof[4] = 8;
  sof.writeUInt16BE(height, 5);
  sof.writeUInt16BE(width, 7);
  sof[9] = 3;
  const sos = Buffer.from([0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    app0,
    ...extra,
    sof,
    sos,
    Buffer.alloc(pad, 0x55),
    Buffer.from([0xff, 0xd9])
  ]);
}
const EXIF = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 8]), Buffer.from('Exif\0\0', 'latin1')]);
async function photoUpload(s: Awaited<ReturnType<typeof setup>>, bytes: Buffer, type = 'image/jpeg') {
  const r = await s.call('POST', '/api/uploads', { name: 'me.jpg', type, size: bytes.length });
  assert.equal(r.r.status, 200);
  const upload = r.b as Item;
  await s.objects.put((upload.fields as Item).key as string, bytes, { type, tags: { outcome: 'pending' } });
  return { upload: upload.upload, type: upload.type };
}
test('a profile photo is checked, kept under its own key, shown by a signed redirect and replaced or removed', async () => {
  const s = await setup(),
    first = await s.call('PUT', '/api/me/photo', await photoUpload(s, jpeg(512)));
  assert.equal(first.r.status, 200);
  const me = first.b as Item,
    kept = (await s.store.profile('u'))!.photo as Item;
  assert.deepEqual(me.photo, { at: '2026-10-13T12:00:00Z' });
  assert.match(String(kept.key), /^media\/u\/profile\/[0-9a-f]{32}\.jpg$/);
  assert.equal(kept.side, 512);
  assert.ok(!JSON.stringify(me).includes('media/'), 'no key in the answer');
  assert.deepEqual(await s.objects.list('media/u/web/'), [], 'the upload is gone');
  assert.equal((await s.objects.tags(String(kept.key))).outcome, 'profile');
  assert.deepEqual(((await s.call('GET', '/api/me')).b as Item).photo, { at: '2026-10-13T12:00:00Z' });
  const shown = await s.call('GET', '/api/me/photo');
  assert.equal(shown.r.status, 302);
  assert.equal(shown.r.headers.get('cache-control'), 'no-store');
  assert.ok(shown.r.headers.get('location')!.startsWith('https://files.example.test/'));
  assert.ok(shown.r.headers.get('location')!.includes(encodeURIComponent(String(kept.key))));
  assert.equal((await s.call('GET', '/api/me/photo', undefined, '')).r.status, 401);

  const second = await s.call('PUT', '/api/me/photo', await photoUpload(s, jpeg(256)));
  assert.equal(second.r.status, 200);
  const replaced = (await s.store.profile('u'))!.photo as Item;
  assert.notEqual(replaced.key, kept.key);
  assert.deepEqual(await s.objects.list('media/u/'), [replaced.key], 'the old photo is deleted');

  const removed = await s.call('DELETE', '/api/me/photo');
  assert.equal(removed.r.status, 200);
  assert.equal((removed.b as Item).photo, undefined);
  assert.equal((await s.store.profile('u'))!.photo, undefined);
  assert.deepEqual(await s.objects.list('media/u/'), []);
  assert.equal((await s.call('GET', '/api/me/photo')).r.status, 404);
  assert.equal((await s.call('DELETE', '/api/me/photo')).r.status, 200, 'nothing to remove is fine');
  const rows = s.store.memory
    .all()
    .filter((i) => String(i.kind).startsWith('photo.'))
    .sort((a, b) => (String(a.sk) < String(b.sk) ? -1 : 1));
  // One clock for the whole test, so the rows sort by kind.
  assert.deepEqual(
    rows.map((r) => [r.kind, r.via]),
    [
      ['photo.changed', 'web'],
      ['photo.removed', 'web'],
      ['photo.set', 'web']
    ]
  );
  assert.ok(!JSON.stringify(rows).includes('media/'), 'the log never names the file');
  assert.ok(!JSON.stringify(s.logs).includes('media/'));
});
test('the first profile photo earns Signed commit once, told in Settings, and removing it keeps the badge', async () => {
  const s = await setup(),
    first = await s.call('PUT', '/api/me/photo', await photoUpload(s, jpeg(512)));
  assert.equal(first.r.status, 200);
  assert.deepEqual(
    ((first.b as Item).unlocked as Item[]).map((u) => [u.id, u.name]),
    [['signed', 'Signed commit']]
  );
  assert.ok((await s.store.seenBadges('u')).has('signed'), 'Settings shows it, so the email does not');
  s.ctx.now += 1;
  const changed = await s.call('PUT', '/api/me/photo', await photoUpload(s, jpeg(256)));
  assert.equal((changed.b as Item).unlocked, undefined, 'a change earns nothing');
  s.ctx.now += 1;
  await s.call('DELETE', '/api/me/photo');
  s.ctx.now += 1;
  const again = await s.call('PUT', '/api/me/photo', await photoUpload(s, jpeg(256)));
  assert.equal((again.b as Item).unlocked, undefined, 'a photo set again earns nothing');
  const earned = s.store.memory.all().filter((i) => i.kind === 'badge.earned');
  assert.deepEqual(
    earned.map((r) => [r.badge, r.via, r.day, r.note]),
    [['signed', 'web', undefined, undefined]]
  );
  // Removed, the badge stays.
  await s.call('DELETE', '/api/me/photo');
  const shelf = (await s.call('GET', '/api/badges')).b as Item;
  assert.ok((shelf.earned as Item[]).some((e) => e.id === 'signed'));
  // Badges off: nothing earned, nothing written.
  const t = await setup();
  await t.call('PUT', '/api/me', { badges: false });
  const quiet = await t.call('PUT', '/api/me/photo', await photoUpload(t, jpeg(512)));
  assert.equal((quiet.b as Item).unlocked, undefined);
  assert.equal(t.store.memory.all().filter((i) => i.kind === 'badge.earned').length, 0);
});
test("a profile photo with EXIF, XMP, IPTC or a comment is kept without them, as Safari's canvas writes EXIF", async () => {
  const s = await setup(),
    gps = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 20]), Buffer.from('Exif\0\0GPS 44.9 -93', 'latin1')]),
    xmp = Buffer.concat([Buffer.from([0xff, 0xe1, 0, 9]), Buffer.from('<x:xmp>', 'latin1')]),
    iptc = Buffer.from([0xff, 0xed, 0, 4, 1, 2]),
    comment = Buffer.concat([Buffer.from([0xff, 0xfe, 0, 7]), Buffer.from('hello', 'latin1')]),
    icc = Buffer.concat([Buffer.from([0xff, 0xe2, 0, 8]), Buffer.from('ICC_P\0', 'latin1')]),
    sent = jpeg(512, 512, [EXIF, gps, xmp, icc, iptc, comment]),
    r = await s.call('PUT', '/api/me/photo', await photoUpload(s, sent));
  assert.equal(r.r.status, 200);
  const key = ((await s.store.profile('u'))!.photo as Item).key as string,
    kept = (await s.objects.get(key)).body;
  assert.deepEqual(kept, jpeg(512, 512, [icc]), 'only the metadata segments are cut; the colour profile stays');
  for (const word of ['Exif', 'GPS', 'xmp', 'hello']) assert.ok(!kept.includes(Buffer.from(word, 'latin1')), word);
  assert.equal(((await s.store.profile('u'))!.photo as Item).size, kept.length);
});
test('a profile photo must be a square JPEG of the right size, from an Origin', async () => {
  const s = await setup(),
    refused = async (bytes: Buffer, error: string, type = 'image/jpeg') => {
      const r = await s.call('PUT', '/api/me/photo', await photoUpload(s, bytes, type));
      assert.equal(r.r.status, 400, error);
      assert.equal((r.b as Item).error, error);
    };
  await refused(jpeg(512, 384), 'photo-size');
  await refused(jpeg(64), 'photo-size');
  await refused(jpeg(1024), 'photo-size');
  await refused(jpeg(512, 512, [], 300 * 1024), 'photo-too-big');
  await refused(
    Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40)]),
    'photo-type',
    'image/png'
  );
  await refused(Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(40)]), 'photo-type');
  assert.equal(
    (await s.call('PUT', '/api/me/photo', { upload: 'f'.repeat(32), type: 'image/jpeg' })).r.status,
    400,
    'no such upload'
  );
  const upload = await photoUpload(s, jpeg(512));
  assert.equal((await s.call('PUT', '/api/me/photo', upload, s.token, false)).r.status, 403);
  assert.equal((await s.store.profile('u'))!.photo, undefined);
  assert.ok(s.logs.every((l) => l.event !== 'photo'));
});
test('a photo replaced by another tab first is refused, and the copy just made is removed', async () => {
  const s = await setup(),
    upload = await photoUpload(s, jpeg(512));
  s.store.memory.beforeSend = (command) => {
    if (command instanceof TransactWriteCommand && JSON.stringify(command.input).includes('#photo'))
      s.store.seed({ ...profile, photo: { key: 'media/u/profile/other.jpg', at: 'then' } });
  };
  const r = await s.call('PUT', '/api/me/photo', upload);
  assert.equal(r.r.status, 409);
  assert.equal((r.b as Item).error, 'try-again');
  assert.deepEqual(await s.objects.list('media/u/'), []);
  assert.equal(((await s.store.profile('u'))!.photo as Item).key, 'media/u/profile/other.jpg');
});
test('an easter egg is found once: one row, its secret first unlocked, nothing about another egg', async () => {
  const s = await setup(),
    eggRows = () => s.store.memory.all().filter((i) => i.kind === 'egg.found'),
    first = await s.call('POST', '/api/eggs', { egg: 'developer' });
  assert.equal(first.r.status, 200);
  assert.deepEqual(
    ((first.b as Item).unlocked as Item[]).map((u) => [u.id, u.name]),
    [['developer', 'Developer mode']]
  );
  assert.deepEqual(
    eggRows().map((r) => [r.egg, r.via]),
    [['developer', 'web']]
  );
  assert.ok((await s.store.seenBadges('u')).has('developer'), 'the page shows it, so the email does not');
  assert.deepEqual(
    s.store.memory
      .all()
      .filter((i) => i.kind === 'badge.earned')
      .map((r) => [r.badge, r.via]),
    [['developer', 'web']]
  );
  // Found again: nothing written, the same answer.
  s.ctx.now += 1;
  const again = await s.call('POST', '/api/eggs', { egg: 'developer' });
  assert.deepEqual(again.b, { ok: true });
  assert.equal(eggRows().length, 1);
  // Refused: an unknown egg, no Origin, signed out. None writes, none says more.
  const unknown = await s.call('POST', '/api/eggs', { egg: 'konami' });
  assert.deepEqual([unknown.r.status, (unknown.b as Item).error], [400, 'egg']);
  assert.equal(JSON.stringify(unknown.b).includes('rtfm'), false);
  assert.equal((await s.call('POST', '/api/eggs', { egg: 'rtfm' }, s.token, false)).r.status, 403);
  assert.equal((await s.call('POST', '/api/eggs', { egg: 'rtfm' }, '')).r.status, 401);
  assert.equal(eggRows().length, 1);
  // RTFM likewise; the shelf now has both.
  s.ctx.now += 1;
  const rtfm = await s.call('POST', '/api/eggs', { egg: 'rtfm' });
  assert.deepEqual(
    ((rtfm.b as Item).unlocked as Item[]).map((u) => u.id),
    ['rtfm']
  );
  const shelf = (await s.call('GET', '/api/badges')).b as Item;
  for (const id of ['developer', 'rtfm'])
    assert.ok(
      (shelf.earned as Item[]).some((e) => e.id === id),
      id
    );
  assert.ok(!JSON.stringify(s.logs).includes('Developer mode'));
  // Badges off: the egg still counts as found, but nothing is unlocked or earned.
  const t = await setup();
  await t.call('PUT', '/api/me', { badges: false });
  const quiet = await t.call('POST', '/api/eggs', { egg: 'rtfm' });
  assert.deepEqual(quiet.b, { ok: true });
  assert.deepEqual(
    t.store.memory
      .all()
      .filter((i) => i.kind === 'egg.found')
      .map((r) => r.egg),
    ['rtfm']
  );
  assert.equal(t.store.memory.all().filter((i) => i.kind === 'badge.earned').length, 0);
});
test('two tabs finding an egg at once write one row and one unlock', async () => {
  const s = await setup(),
    both = await Promise.all([
      s.call('POST', '/api/eggs', { egg: 'rtfm' }),
      s.call('POST', '/api/eggs', { egg: 'rtfm' })
    ]);
  assert.deepEqual(
    both.map((a) => a.r.status),
    [200, 200]
  );
  assert.equal(both.filter((a) => (a.b as Item).unlocked).length, 1);
  assert.equal(s.store.memory.all().filter((i) => i.kind === 'egg.found').length, 1);
  assert.equal(s.store.memory.all().filter((i) => i.kind === 'badge.earned').length, 1);
});
test('a note written with rich text keeps its markup through views, edits and search; others stay plain', async () => {
  const s = await setup(),
    rich = await s.call('POST', '/api/days/2026-10-13/notes', {
      text: 'A **long** day at the _lake_.\n\n- towels #lake',
      markup: 'rich'
    }),
    plain = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'A 5* hotel.' }),
    odd = await s.call('POST', '/api/days/2026-10-13/notes', { text: 'Not rich.', markup: 'html' });
  assert.equal(rich.r.status, 201);
  assert.equal((rich.b as Item).markup, 'rich');
  // `parts` carry the words as typed, the hashtag found as before.
  assert.deepEqual((rich.b as Item).parts, [
    'A **long** day at the _lake_.\n\n- towels ',
    { tag: 'lake', text: '#lake' }
  ]);
  for (const r of [plain, odd]) assert.ok(!Object.hasOwn(r.b as Item, 'markup'));
  const id = String((rich.b as Item).id),
    stored = await s.store.allNotes('u'),
    day = (await s.call('GET', '/api/days/2026-10-13')).b as Item;
  assert.deepEqual(
    stored.filter((n) => n.markup).map((n) => [String(n.sk).endsWith(id), n.markup]),
    [[true, 'rich']]
  );
  assert.deepEqual(
    (day.notes as Item[]).filter((n) => n.markup).map((n) => [n.id, n.markup]),
    [[id, 'rich']]
  );
  // An edit keeps the note's markup, rich or plain.
  const edited = await s.call('PUT', `/api/days/2026-10-13/notes/${id}`, { text: 'A **longer** day.' });
  assert.equal((edited.b as Item).markup, 'rich');
  const plainId = String((plain.b as Item).id),
    still = await s.call('PUT', `/api/days/2026-10-13/notes/${plainId}`, { text: 'A **5*** hotel.', markup: 'rich' });
  assert.ok(!Object.hasOwn(still.b as Item, 'markup'));
  // Search reads a rich note's words, so a phrase runs across its marks.
  assert.equal(((await s.call('POST', '/api/search', { q: '"longer day"' })).b as Item).notes, 1);
});
test('the web takes one file off a note: the rest stay, and a note with no words keeps its last', async () => {
  const s = await setup(),
    day = '2026-10-13',
    one = { n: 1, kind: 'image', type: 'image/jpeg', key: 'media/u/2026-10-13/w/1.jpg' },
    two = { n: 2, kind: 'file', type: 'application/pdf', name: 'b.pdf', key: 'media/u/2026-10-13/w/2.pdf' },
    other = { n: 3, kind: 'file', type: 'application/pdf', key: 'media/someone/2026-10-13/w/3.pdf' };
  s.store.seed({
    pk: 'USER#u',
    sk: `NOTE#${day}#w`,
    text: '',
    source: 'email',
    raw_key: 'raw/w',
    media: [one, two, other],
    written_at: '2026-10-13T11:00:00Z',
    updated_at: '2026-10-13T11:00:00Z'
  });
  const path = `/api/days/${day}/notes/w/media`;
  assert.equal((await s.call('DELETE', `${path}/9`)).r.status, 404);
  const first = await s.call('DELETE', `${path}/1`);
  assert.equal(first.r.status, 200, JSON.stringify(first.b));
  assert.deepEqual(
    ((first.b as Item).media as Item[]).map((m) => m.n),
    [2, 3]
  );
  const removed = s.objects.calls.filter((c) => c.operation === 'remove').map((c) => c.key);
  assert.ok(removed.includes(one.key));
  assert.ok(!removed.includes('raw/w'));
  assert.equal((await s.call('DELETE', `${path}/3`)).r.status, 200);
  // Only this account's keys are ever removed.
  assert.ok(!s.objects.calls.some((c) => c.operation === 'remove' && c.key === other.key));
  const last = await s.call('DELETE', `${path}/2`);
  assert.equal(last.r.status, 400);
  assert.equal((last.b as Item).error, 'last-file');
  const row = s.store.memory.all().find((r) => r.sk === `NOTE#${day}#w`)!;
  assert.deepEqual(
    (row.media as Item[]).map((m) => m.n),
    [2]
  );
  assert.equal(s.store.memory.all().filter((r) => r.kind === 'note.files' && r.removed === 1).length, 2);
});
test('a stalled addition reads the note again after a removal and an addition left its length as it was', async () => {
  const s = await setup(),
    day = '2026-10-13',
    sk = `NOTE#${day}#race`,
    file = (n: number) => ({ n, kind: 'file', type: 'application/pdf', key: `media/u/${day}/race/${n}.pdf` });
  s.store.seed({ pk: 'USER#u', sk, text: 'Words', media: [file(1), file(2)], written_at: '2026-10-13T11:00:00Z' });
  const stalled = s.store.memory.all().find((r) => r.sk === sk)!;
  const raw = s.ctx.store as unknown as typeof s.store;
  assert.equal(await raw.removeMedia(stalled, 1, 'later'), true);
  assert.ok(await raw.addMedia('u', day, 'race', [file(3)], 1, 'later', 1));
  // As read before all that: two files, nothing taken off. Same length now.
  assert.equal(await raw.addMedia('u', day, 'race', [file(3)], 2, 'later', 0), null);
  const row = s.store.memory.all().find((r) => r.sk === sk)!;
  assert.deepEqual(
    (row.media as Item[]).map((m) => m.n),
    [2, 3]
  );
});
test('a file number past the old two digits still reaches its route', async () => {
  const s = await setup(),
    day = '2026-10-13',
    file = { n: 100, kind: 'file', type: 'application/pdf', key: `media/u/${day}/far/100.pdf` };
  s.store.seed({
    pk: 'USER#u',
    sk: `NOTE#${day}#far`,
    text: 'Words',
    media: [file],
    written_at: '2026-10-13T11:00:00Z'
  });
  assert.equal((await s.call('DELETE', `/api/days/${day}/notes/far/media/100`)).r.status, 200);
  assert.equal(s.store.memory.all().find((r) => r.sk === `NOTE#${day}#far`)!.media, undefined);
});
test('On this day on the web: the email’s picks, the newest four with their notes and the rest by date', async () => {
  const s = await setup();
  // Today is 2026-10-13 in Chicago, and the account was born 1981-06-14.
  const empty = await s.call('GET', '/api/on-this-day');
  assert.equal(empty.r.status, 200);
  assert.deepEqual(empty.b, { days: [], more: [], tz: 'America/Chicago' });
  const dates = sameDayBefore('1981-06-14', '2026-10-13').slice(0, 6);
  for (const [i, d] of dates.entries())
    s.store.seed({
      pk: 'USER#u',
      sk: `NOTE#${d}#w-${i}`,
      text: `Then ${i}`,
      source: 'web',
      written_at: `${d}T12:00:00Z`
    });
  // Each day is read alone: never the years between them.
  const ranges: string[][] = [],
    between = Store.prototype.notesBetween;
  Store.prototype.notesBetween = function (this: Store, ...args: Parameters<typeof between>) {
    ranges.push([args[1], args[2]]);
    return between.apply(this, args);
  };
  const r = await s.call('GET', '/api/on-this-day').finally(() => {
      Store.prototype.notesBetween = between;
    }),
    b = r.b as Item,
    days = b.days as Item[];
  assert.deepEqual(
    ranges.sort().reverse(),
    dates.slice(0, 4).map((d) => [d, d])
  );
  assert.deepEqual(
    days.map((d) => d.date),
    dates.slice(0, 4)
  );
  assert.equal(days[0]!.years, 1);
  assert.equal(days[3]!.years, 4);
  assert.equal((days[0]!.notes as Item[])[0]!.text, 'Then 0');
  assert.deepEqual(b.more, dates.slice(4));
});

test('a web tags field sent as null is not sent, as /v1, MCP and Upcoming read it', () => {
  assert.equal(tagsFrom({ tags: null }), null);
  assert.equal(tagsFrom({}), null);
  assert.deepEqual(tagsFrom({ tags: [] }), []);
  assert.throws(
    () => tagsFrom({ tags: 'lake' }),
    (e: { status?: number; extra?: Item }) => e.status === 400 && e.extra?.reason === 'list'
  );
});

import { retryFiles } from '../../packages/backend/cleanup.ts';

test('a partial storage failure leaves a deleted web note recoverable by the cleanup worker', async () => {
  const s = await setup();
  const keys = ['media/u/files/1.pdf', 'media/u/files/2.pdf'];
  for (const key of keys) await s.objects.put(key, Buffer.from('%PDF-1.4 synthetic'), { type: 'application/pdf' });
  s.store.seed({
    pk: 'USER#u',
    sk: 'NOTE#2026-10-12#w-a',
    source: 'web',
    text: 'fictional',
    media: keys.map((key, i) => ({ n: i + 1, kind: 'file', type: 'application/pdf', key, size: 18 }))
  });
  const remove = s.objects.remove.bind(s.objects);
  s.objects.remove = async (key) => {
    if (key === keys[1]) throw new Error('offline');
    await remove(key);
  };
  assert.equal((await s.call('DELETE', '/api/days/2026-10-12/notes/w-a')).r.status, 200);
  assert.ok(!(await s.store.note('u', '2026-10-12', 'w-a', true)));
  assert.equal((await s.store.pendingCleanup()).length, 1);
  s.objects.remove = remove;
  await retryFiles(s.store, s.objects, () => {});
  assert.deepEqual(await s.store.pendingCleanup(), []);
  for (const key of keys) assert.ok(s.objects.versions.get(key)?.at(-1)?.deleted);
});
