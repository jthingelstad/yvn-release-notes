/** Notes written on the web when an answer is lost, a save is sent again, or
 * two places edit one note: nothing doubled, nothing overwritten unseen, and
 * no file removed that a note still lists. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import { createApp } from '../../server/app/app.ts';
import { FakeStore } from '../../packages/testing/store.ts';
import { FakeObjects, FakeMail, FakeInvocations } from '../../packages/testing/services.ts';
import type { ApiContext } from '../../packages/backend/sessions.ts';
import type { Item } from '../../packages/backend/store-types.ts';
import * as auth from '../../packages/backend/auth.ts';
import * as media from '../../packages/backend/media.ts';
import { fileFeedback } from '../../packages/backend/feedback.ts';
const origin = 'https://notes.example.com',
  now = Date.parse('2026-10-28T15:00:00Z') / 1000,
  day = '2026-10-28',
  notes = `/api/days/${day}/notes`,
  draft = 'a1'.repeat(10);
async function setup() {
  const store = new FakeStore([
      {
        pk: 'USER#u',
        sk: 'PROFILE',
        email: 'ada@example.com',
        birthday: '1981-06-14',
        tz: 'America/Chicago',
        status: 'active'
      }
    ]),
    objects = new FakeObjects(),
    token = auth.newToken();
  await store.putSession(auth.digest(token), { user_id: 'u', now, expires: now + auth.SESSION_IDLE });
  const ctx: ApiContext = {
    store,
    objects,
    mail: new FakeMail(),
    invocations: new FakeInvocations(),
    origin,
    now,
    from: 'notes@example.com',
    inboundDomain: 'in.example.com',
    senderFunction: 'sender',
    exportFunction: 'export',
    fetchTitle: () => null,
    weatherFetch: async () => ({}),
    log: () => {}
  };
  const app = createApp({ context: () => ctx });
  const call = async (method: string, path: string, value?: unknown) => {
    const r = await app.request(path, {
      method,
      headers: { origin, cookie: `${auth.COOKIE}=${token}` },
      ...(value === undefined ? {} : { body: JSON.stringify(value) })
    });
    return { status: r.status, b: (await r.json()) as Item };
  };
  let n = 0;
  const upload = async () => {
    const id = (++n).toString(16).padStart(32, '0');
    await objects.put(media.uploadKey('u', id, 'application/pdf', 'web'), Buffer.from('%PDF-1.4 fixture'), {
      type: 'application/pdf',
      tags: { outcome: 'pending' }
    });
    return { upload: id, type: 'application/pdf', name: 'a.pdf' };
  };
  /** The one time `match` is sent, `act` runs around it. */
  const once = (match: (c: unknown) => boolean, act: (run: () => Promise<unknown>) => Promise<unknown>) => {
    const send = store.memory.send.bind(store.memory);
    let done = false;
    store.memory.send = (async (c: Parameters<typeof send>[0]) => {
      if (done || !match(c)) return send(c);
      done = true;
      return act(() => send(c));
    }) as typeof store.memory.send;
  };
  return { store, objects, call, upload, once };
}
const lost = () => Object.assign(new Error('answer lost'), { name: 'TimeoutError' });
const writes = (kind: 'Put' | 'Update') => (c: unknown) =>
  c instanceof TransactWriteCommand &&
  Boolean(
    c.input.TransactItems?.some((op) =>
      String((kind === 'Put' ? op.Put?.Item : op.Update?.Key)?.sk ?? '').startsWith('NOTE#')
    )
  );
const kept = async (s: Awaited<ReturnType<typeof setup>>) => {
  const have = await s.objects.list('media/u/');
  return (await s.store.allNotes('u')).map((note) => ({
    text: note.text,
    files: ((note.media as Item[] | undefined) ?? []).map((m) => have.includes(String(m.key)))
  }));
};

test('a note whose answer was lost is answered as saved, with its files still there', async () => {
  const s = await setup();
  s.once(writes('Put'), async (run) => {
    await run();
    throw lost();
  });
  const saved = await s.call('POST', notes, { text: 'hello', uploads: [await s.upload()] });
  assert.equal(saved.status, 201);
  assert.deepEqual(await kept(s), [{ text: 'hello', files: [true] }]);
});

test('the same draft sent again is the note already kept; other words or files are a note of their own', async () => {
  const s = await setup(),
    send = async (text: string, files = 1) =>
      s.call('POST', notes, {
        text,
        draft,
        tags: ['Road Trip'],
        ...(files ? { uploads: await Promise.all(Array.from({ length: files }, s.upload)) } : {})
      });
  const first = await send('hello');
  assert.equal(first.b.id, 'w-' + draft);
  const again = await send('hello');
  assert.deepEqual([again.status, again.b.id], [201, first.b.id]);
  assert.equal((await kept(s)).length, 1);
  const changed = await send('hello, and more');
  assert.equal(changed.status, 201);
  assert.notEqual(changed.b.id, first.b.id);
  assert.deepEqual((await kept(s)).map((n) => n.text).sort(), ['hello', 'hello, and more']);
  assert.notEqual((await send('hello', 0)).b.id, first.b.id);
  // A name that isn't one of ours is not used as an id.
  const odd = await s.call('POST', notes, { text: 'x', draft: '../../PROFILE' });
  assert.match(String(odd.b.id), /^w-[0-9a-f]{20}$/);
});

test('one draft sent twice at once leaves one note and no stray file', async () => {
  const s = await setup(),
    body = async () => ({ text: 'hello', draft, uploads: [await s.upload()] }),
    second = await body();
  let other: { status: number; b: Item } | undefined;
  s.once(writes('Put'), async (run) => {
    other = await s.call('POST', notes, second);
    return run();
  });
  const first = await s.call('POST', notes, await body());
  assert.deepEqual([first.status, other!.status], [201, 201]);
  assert.equal(first.b.id, other!.b.id);
  assert.deepEqual(await kept(s), [{ text: 'hello', files: [true] }]);
  assert.equal((await s.objects.list('media/u/')).length, 1);
});

test('files added to a note stay when the read after the write fails', async () => {
  const s = await setup(),
    { b } = await s.call('POST', notes, { text: 'one' });
  s.once(writes('Update'), async (run) => {
    await run();
    throw lost();
  });
  const added = await s.call('POST', `${notes}/${b.id}/media`, { uploads: [await s.upload()] });
  assert.equal(added.status, 200);
  assert.deepEqual(await kept(s), [{ text: 'one', files: [true] }]);
});

test('files are left alone when nothing says whether the note has them', async () => {
  const s = await setup(),
    { b } = await s.call('POST', notes, { text: 'one' });
  s.once(writes('Update'), async (run) => {
    await run();
    s.store.memory.beforeSend = (c) => {
      if (c.constructor.name === 'GetCommand') throw lost();
    };
    throw lost();
  });
  assert.equal((await s.call('POST', `${notes}/${b.id}/media`, { uploads: [await s.upload()] })).status, 503);
  s.store.memory.beforeSend = undefined;
  assert.deepEqual(await kept(s), [{ text: 'one', files: [true] }]);
});

test('an edit opened on words that changed since is refused, then saved when asked again', async () => {
  const s = await setup(),
    opened = (await s.call('POST', notes, { text: 'one', tags: ['Lake'] })).b,
    path = `${notes}/${opened.id}`;
  const a = await s.call('PUT', path, { text: 'one, and a long addition', tags: ['Lake'], revision: opened.revision });
  assert.equal(a.status, 200);
  const b = await s.call('PUT', path, { text: 'one, a typo fixed', tags: [], revision: opened.revision });
  assert.deepEqual([b.status, b.b.error, b.b.revision], [409, 'note-changed', a.b.revision]);
  assert.equal((await kept(s))[0]!.text, 'one, and a long addition');
  const forced = await s.call('PUT', path, { text: 'one, a typo fixed', tags: [], revision: b.b.revision });
  assert.equal(forced.status, 200);
  assert.equal((await kept(s))[0]!.text, 'one, a typo fixed');
  // A page from before revisions still saves.
  assert.equal((await s.call('PUT', path, { text: 'an old page' })).status, 200);
});

test('a file added meanwhile is no change to the words; an edit landing in between is', async () => {
  const s = await setup(),
    opened = (await s.call('POST', notes, { text: 'one' })).b,
    path = `${notes}/${opened.id}`;
  await s.call('POST', `${path}/media`, { uploads: [await s.upload()] });
  const saved = await s.call('PUT', path, { text: 'two', revision: opened.revision });
  assert.equal(saved.status, 200);
  s.once(writes('Update'), async (run) => {
    await s.store.updateNote('u', day, String(opened.id), 'from elsewhere', '2026-10-28T15:00:01Z');
    return run();
  });
  const raced = await s.call('PUT', path, { text: 'three', revision: saved.b.revision });
  assert.deepEqual([raced.status, raced.b.error], [409, 'note-changed']);
  assert.equal((await kept(s))[0]!.text, 'from elsewhere');
});

test('a write that met another on the same row is tried again, and a refused note is not counted', async () => {
  const s = await setup(),
    { b } = await s.call('POST', notes, { text: 'one' });
  s.once(writes('Update'), async () => {
    throw Object.assign(new Error('conflict'), {
      name: 'TransactionCanceledException',
      CancellationReasons: [{ Code: 'None' }, { Code: 'TransactionConflict' }, { Code: 'None' }]
    });
  });
  assert.equal((await s.call('PUT', `${notes}/${b.id}`, { text: 'two' })).status, 200);
  const counted = () => s.store.memory.all().find((i) => String(i.pk).startsWith('RATE#webnotes:u#'))!.n;
  assert.equal(counted(), 1);
  assert.equal((await s.call('POST', notes, { text: ' ' })).status, 400);
  assert.equal(counted(), 1);
});

test('feedback whose answer was lost keeps its screenshots', async () => {
  const s = await setup(),
    file = s.store.fileFeedback.bind(s.store);
  s.store.fileFeedback = async (...args) => {
    await file(...args);
    throw lost();
  };
  const shot = { type: 'image/png', data: Buffer.from('png'), width: 1, height: 1 };
  await assert.rejects(() =>
    fileFeedback({ store: s.store, objects: s.objects, now }, 'u', {
      kind: 'bug',
      text: 'It broke',
      follows: null,
      screenshots: [shot],
      via: 'web'
    })
  );
  const [item] = await s.store.feedbackItems('u');
  assert.deepEqual(await s.objects.list('media/u/feedback/'), [item!.screenshots[0]!.key]);
  s.store.fileFeedback = async () => {
    throw lost();
  };
  await assert.rejects(() =>
    fileFeedback({ store: s.store, objects: s.objects, now }, 'u', {
      kind: 'bug',
      text: 'Again',
      follows: null,
      screenshots: [shot],
      via: 'web'
    })
  );
  assert.equal((await s.objects.list('media/u/feedback/')).length, 1);
});
