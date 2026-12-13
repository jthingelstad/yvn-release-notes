/** Exact DynamoDB shapes for API tokens and their writes (docs/API.md): the
 * token list, the owner's revoke with its 30-day pointer, a client's own
 * revoke, the token proof, a token's note added, changed and deleted, a
 * change to any note with notes:all (API 1.10.0), its
 * files and upload count, the pinned tags and the recent tags' read, and
 * the guard on a receipt under its older per-token key. The fake table runs the same
 * requests in tests-node/api/v1.test.ts; these pin what goes to AWS. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, TOKEN_TOMBSTONE_SECONDS } from '../../packages/backend/store.ts';
import { FakeStore } from '../../packages/testing/store.ts';
import type { Item, StoreCommand } from '../../packages/backend/store-types.ts';

function recorder() {
  const commands: StoreCommand[] = [],
    store = new Store(
      {
        send: async (c) => {
          commands.push(c);
          return {};
        }
      },
      'T'
    );
  return { commands, store, only: () => commands.map((c) => [c.constructor.name, c.input]) };
}
const token = { id: 'a', user_id: 'u', revision: 2, name: 'Changelog', scope: 'notes:write activity' },
  profileProof = {
    ConditionCheck: {
      TableName: 'T',
      Key: { pk: 'USER#u', sk: 'PROFILE' },
      ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(mcp_deleting)'
    }
  },
  tokenProof = {
    ConditionCheck: {
      TableName: 'T',
      Key: { pk: 'USER#u', sk: 'APITOKEN#a' },
      ConditionExpression:
        '#r = :revision AND attribute_not_exists(revoked) AND ' +
        '(attribute_not_exists(expires_at) OR expires_at > :now) AND contains(#s, :scope)',
      ExpressionAttributeNames: { '#r': 'revision', '#s': 'scope' },
      ExpressionAttributeValues: { ':revision': 2, ':now': 100, ':scope': 'notes:write' }
    }
  },
  receipt = { pk: 'USER#u', sk: 'CAPTURE#a#h', request_hash: 'hash', result: '{}', expires_at: 2000 },
  audit = { pk: 'MCPMETA#u', sk: 'LOG#001', tool: 'v1.notes.create', connection: 'a', expires_at: 4000 },
  rate = { pk: 'MCPMETA#u', sk: 'WRITERATE#v1-create#1', n: 2, revision: 2, expires_at: 8000 },
  previous = { ...rate, n: 1, revision: 1 },
  receipts = (prior: Item | null) => [
    {
      Put: {
        TableName: 'T',
        Item: receipt,
        ConditionExpression: 'attribute_not_exists(pk) OR expires_at <= :now',
        ExpressionAttributeValues: { ':now': 100 }
      }
    },
    { Put: { TableName: 'T', Item: audit, ConditionExpression: 'attribute_not_exists(pk)' } },
    {
      Put: {
        TableName: 'T',
        Item: rate,
        ...(prior
          ? {
              ConditionExpression: '#r = :r',
              ExpressionAttributeNames: { '#r': 'revision' },
              ExpressionAttributeValues: { ':r': prior.revision }
            }
          : { ConditionExpression: 'attribute_not_exists(pk)' })
      }
    }
  ],
  note = {
    pk: 'USER#u',
    sk: 'NOTE#2026-10-29#t-n',
    text: 'Coffee #walks',
    tags: ['walks'],
    links: [],
    source: 'api',
    connection: 'a',
    token: 'Changelog',
    revision: 'r1'
  };

test('the token list is one strong query of the account’s APITOKEN rows', async () => {
  const { store, only } = recorder();
  await store.apiTokens('u');
  assert.deepEqual(only(), [
    [
      'QueryCommand',
      {
        TableName: 'T',
        KeyConditionExpression: 'pk = :p AND begins_with(sk, :t)',
        ExpressionAttributeValues: { ':p': 'USER#u', ':t': 'APITOKEN#' },
        ConsistentRead: true
      }
    ]
  ]);
});

test('the owner’s revoke drops the row and keeps the pointer and its ownership row 30 days, revoked', async () => {
  const { store, only } = recorder(),
    end = 100 + TOKEN_TOMBSTONE_SECONDS;
  assert.equal(TOKEN_TOMBSTONE_SECONDS, 2_592_000);
  assert.equal(await store.dropToken('u', 'a', 'h', 100), true);
  assert.deepEqual(only(), [
    [
      'TransactWriteCommand',
      {
        TransactItems: [
          { Delete: { TableName: 'T', Key: { pk: 'USER#u', sk: 'APITOKEN#a' } } },
          {
            Update: {
              TableName: 'T',
              Key: { pk: 'OAUTHACCESS#h', sk: 'STATE' },
              UpdateExpression: 'SET revoked = :yes, expires_at = :end',
              ExpressionAttributeValues: { ':yes': true, ':end': end }
            }
          },
          {
            Update: {
              TableName: 'T',
              Key: { pk: 'OAUTHUSER#u', sk: 'ROW#OAUTHACCESS#h' },
              UpdateExpression: 'SET target = :target, expires_at = :end',
              ExpressionAttributeValues: { ':target': 'OAUTHACCESS#h', ':end': end }
            }
          }
        ]
      }
    ]
  ]);
});

test('a client’s own revoke proves the live account and the token revision it read', async () => {
  const { store, only } = recorder();
  assert.equal(await store.revokeToken(token), true);
  assert.deepEqual(only(), [
    [
      'TransactWriteCommand',
      {
        TransactItems: [
          profileProof,
          {
            Update: {
              TableName: 'T',
              Key: { pk: 'USER#u', sk: 'APITOKEN#a' },
              UpdateExpression: 'SET revoked = :yes, #r = :next',
              ConditionExpression: '#r = :revision AND attribute_not_exists(revoked)',
              ExpressionAttributeNames: { '#r': 'revision' },
              ExpressionAttributeValues: { ':yes': true, ':revision': 2, ':next': 3 }
            }
          }
        ]
      }
    ]
  ]);
});

test('the token proof names its revision, expiry and every scope it needs', () => {
  const { store } = recorder();
  assert.deepEqual(store.tokenProof(token, 100, 'notes:write'), [tokenProof]);
  assert.deepEqual(store.tokenProof(token, 100, ['notes:write', 'activity']), [
    {
      ConditionCheck: {
        ...tokenProof.ConditionCheck,
        ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
        ExpressionAttributeValues: { ...tokenProof.ConditionCheck.ExpressionAttributeValues, ':also0': 'activity' }
      }
    }
  ]);
});

test('a token’s new note: account, token, note, receipt, audit and count in one transaction', async () => {
  const { store, only } = recorder();
  assert.equal(await store.apiNoteCommit(note, null, receipt, audit, rate, null, token, 100), true);
  assert.deepEqual(only(), [
    [
      'TransactWriteCommand',
      {
        TransactItems: [
          profileProof,
          tokenProof,
          { Put: { TableName: 'T', Item: note, ConditionExpression: 'attribute_not_exists(pk)' } },
          ...receipts(null)
        ]
      }
    ]
  ]);
});

test('a token’s change goes only to its own note, from the words and revision it read', async () => {
  const changed = { ...note, text: 'Coffee #walks, then more', updated_at: 200, revision: 'r3' };
  for (const edited of [null, 150]) {
    const { store, only } = recorder(),
      old = { ...note, revision: 'r2', ...(edited ? { updated_at: edited } : {}) };
    assert.equal(await store.apiNoteCommit(changed, old, receipt, audit, rate, previous, token, 100), true);
    assert.deepEqual(only(), [
      [
        'TransactWriteCommand',
        {
          TransactItems: [
            profileProof,
            tokenProof,
            {
              Update: {
                TableName: 'T',
                Key: { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n' },
                UpdateExpression:
                  'SET #t = :text, tags = :tags, tag_names = :names, links = :links, updated_at = :updated_at, #r = :next',
                ConditionExpression:
                  '#src = :api AND #c = :token AND #t = :old AND #r = :revision AND ' +
                  (edited ? 'updated_at = :edited' : 'attribute_not_exists(updated_at)'),
                ExpressionAttributeNames: { '#t': 'text', '#r': 'revision', '#c': 'connection', '#src': 'source' },
                ExpressionAttributeValues: {
                  ':api': 'api',
                  ':token': 'a',
                  ':old': 'Coffee #walks',
                  ':revision': 'r2',
                  ':text': 'Coffee #walks, then more',
                  ':tags': ['walks'],
                  ':names': [],
                  ':links': [],
                  ':updated_at': 200,
                  ':next': 'r3',
                  ...(edited ? { ':edited': 150 } : {})
                }
              }
            },
            ...receipts(previous)
          ]
        }
      ]
    ]);
  }
});

test('with notes:all, a change to another channel’s note proves that scope, and the words and revision as read, or their absence', async () => {
  const all = { ...token, scope: 'notes:write notes:all' },
    changed = { ...note, text: 'Written in the app', tags: [], updated_at: 200, revision: 'r1' },
    reach = {
      ConditionCheck: {
        ...tokenProof.ConditionCheck,
        ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
        ExpressionAttributeValues: { ...tokenProof.ConditionCheck.ExpressionAttributeValues, ':also0': 'notes:all' }
      }
    };
  // A web note as the web keeps it (no revision), and a files-only note (no words either).
  for (const old of [
    { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n', text: 'Coffee #walks', source: 'web' },
    { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n', source: 'web', updated_at: 150 }
  ] as Item[]) {
    const { store, only } = recorder();
    assert.equal(await store.apiNoteCommit(changed, old, receipt, audit, rate, previous, all, 100), true);
    assert.deepEqual(only(), [
      [
        'TransactWriteCommand',
        {
          TransactItems: [
            profileProof,
            reach,
            {
              Update: {
                TableName: 'T',
                Key: { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n' },
                UpdateExpression:
                  'SET #t = :text, tags = :tags, tag_names = :names, links = :links, updated_at = :updated_at, #r = :next',
                ConditionExpression:
                  'attribute_exists(pk) AND ' +
                  (old.text === undefined ? 'attribute_not_exists(#t)' : '#t = :old') +
                  ' AND attribute_not_exists(#r) AND ' +
                  (old.updated_at ? 'updated_at = :edited' : 'attribute_not_exists(updated_at)'),
                ExpressionAttributeNames: { '#t': 'text', '#r': 'revision' },
                ExpressionAttributeValues: {
                  ...(old.text === undefined ? {} : { ':old': 'Coffee #walks' }),
                  ':text': 'Written in the app',
                  ':tags': [],
                  ':names': [],
                  ':links': [],
                  ':updated_at': 200,
                  ':next': 'r1',
                  ...(old.updated_at ? { ':edited': 150 } : {})
                }
              }
            },
            ...receipts(previous)
          ]
        }
      ]
    ]);
  }
  // Another token's note, with its revision: still notes:all, never its source and connection.
  const { store, only } = recorder(),
    theirs = { ...note, connection: 'b', revision: 'r2' };
  assert.equal(
    await store.apiNoteCommit({ ...changed, revision: 'r3' }, theirs, receipt, audit, rate, previous, all, 100),
    true
  );
  const update = (only()[0]![1] as { TransactItems: Item[] }).TransactItems[2]!.Update as Item;
  assert.deepEqual((only()[0]![1] as { TransactItems: Item[] }).TransactItems[1], reach);
  assert.equal(
    update.ConditionExpression,
    'attribute_exists(pk) AND #t = :old AND #r = :revision AND attribute_not_exists(updated_at)'
  );
  assert.deepEqual(update.ExpressionAttributeNames, { '#t': 'text', '#r': 'revision' });
  assert.equal((update.ExpressionAttributeValues as Item)[':revision'], 'r2');
});

test('a token’s files prove media:write too, and new ones go after those the note had when read', async () => {
  const files = {
      ConditionCheck: {
        ...tokenProof.ConditionCheck,
        ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
        ExpressionAttributeValues: { ...tokenProof.ConditionCheck.ExpressionAttributeValues, ':also0': 'media:write' }
      }
    },
    entry = { n: 1, kind: 'image', type: 'image/png', size: 9, key: 'media/u/files/f.png' };
  {
    const { store, only } = recorder(),
      fresh = { ...note, media: [entry] };
    assert.equal(await store.apiNoteCommit(fresh, null, receipt, audit, rate, null, token, 100), true);
    assert.deepEqual(only(), [
      [
        'TransactWriteCommand',
        {
          TransactItems: [
            profileProof,
            files,
            { Put: { TableName: 'T', Item: fresh, ConditionExpression: 'attribute_not_exists(pk)' } },
            ...receipts(null)
          ]
        }
      ]
    ]);
  }
  for (const had of [0, 2]) {
    const { store, only } = recorder(),
      old = { ...note, ...(had ? { media: [entry, { ...entry, n: 2 }] } : {}) },
      added = [{ ...entry, n: had + 1 }],
      changed = { ...note, updated_at: 200, revision: 'r2', media: [...((old.media as Item[]) ?? []), ...added] };
    assert.equal(await store.apiNoteCommit(changed, old, receipt, audit, rate, previous, token, 100, added), true);
    assert.deepEqual(only(), [
      [
        'TransactWriteCommand',
        {
          TransactItems: [
            profileProof,
            files,
            {
              Update: {
                TableName: 'T',
                Key: { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n' },
                UpdateExpression:
                  'SET #t = :text, tags = :tags, tag_names = :names, links = :links, updated_at = :updated_at, #r = :next, ' +
                  'media = list_append(if_not_exists(media, :none), :m)',
                ConditionExpression:
                  '#src = :api AND #c = :token AND #t = :old AND #r = :revision AND ' +
                  'attribute_not_exists(updated_at) AND ' +
                  (had ? 'size(media) = :had' : '(attribute_not_exists(media) OR size(media) = :had)') +
                  ' AND attribute_not_exists(media_gone)',
                ExpressionAttributeNames: { '#t': 'text', '#r': 'revision', '#c': 'connection', '#src': 'source' },
                ExpressionAttributeValues: {
                  ':api': 'api',
                  ':token': 'a',
                  ':old': 'Coffee #walks',
                  ':revision': 'r1',
                  ':text': 'Coffee #walks',
                  ':tags': ['walks'],
                  ':names': [],
                  ':links': [],
                  ':updated_at': 200,
                  ':next': 'r2',
                  ':m': added,
                  ':none': [],
                  ':had': had
                }
              }
            },
            ...receipts(previous)
          ]
        }
      ]
    ]);
  }
});

test('a token’s upload form counts with the web’s, in the transaction that proves account and token', async () => {
  const { store, only } = recorder(),
    day = Math.floor(100_000 / 86400);
  assert.equal(await store.apiUploadCount(token, 100_000, 500, 200, 2000), 'ok');
  await store.countUpload('u', day, 500, 200, 2000);
  const count = {
    Key: { pk: `RATE#upload:u#${day}`, sk: 'RATE' },
    UpdateExpression: 'ADD n :one, #b :size SET expires_at = :exp',
    ConditionExpression: 'attribute_not_exists(pk) OR (n < :files AND #b <= :room)',
    ExpressionAttributeNames: { '#b': 'bytes' },
    ExpressionAttributeValues: { ':one': 1, ':size': 500, ':exp': (day + 2) * 86400, ':files': 200, ':room': 1500 }
  };
  assert.deepEqual(only(), [
    [
      'TransactWriteCommand',
      {
        TransactItems: [
          profileProof,
          {
            ConditionCheck: {
              ...tokenProof.ConditionCheck,
              ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
              ExpressionAttributeValues: {
                ':revision': 2,
                ':now': 100_000,
                ':scope': 'notes:write',
                ':also0': 'media:write'
              }
            }
          },
          { Update: { TableName: 'T', ...count } }
        ]
      }
    ],
    ['UpdateCommand', { TableName: 'T', ...count }]
  ]);
});

test('the fake table says whether the count or the token refused an upload form', async () => {
  const row = { pk: 'USER#u', sk: 'APITOKEN#a', ...token, scope: 'notes:write media:write' },
    s = new FakeStore([{ pk: 'USER#u', sk: 'PROFILE', email: 'ada@example.com' }, row], 'T');
  assert.equal(await s.apiUploadCount(row, 100, 600, 2, 1000), 'ok');
  assert.equal(await s.apiUploadCount(row, 100, 600, 2, 1000), 'limited', 'over the bytes');
  assert.equal(await s.apiUploadCount(row, 100, 400, 2, 1000), 'ok');
  assert.equal(await s.apiUploadCount(row, 100, 1, 2, 1000), 'limited', 'over the files');
  for (const narrower of [
    { ...row, scope: 'notes:write' },
    { ...row, revoked: true }
  ]) {
    s.seed(narrower);
    assert.equal(await s.apiUploadCount(row, 200_000, 1, 2, 1000), 'retry');
  }
});

test('a token deletes its own note, at the revision it read, with the same proofs', async () => {
  const { store, only } = recorder();
  assert.equal(await store.apiNoteDelete(note, receipt, audit, rate, previous, token, 100), true);
  assert.deepEqual(only(), [
    [
      'TransactWriteCommand',
      {
        TransactItems: [
          profileProof,
          tokenProof,
          {
            Delete: {
              TableName: 'T',
              Key: { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n' },
              ConditionExpression:
                'attribute_exists(pk) AND #t = :old AND #r = :revision AND attribute_not_exists(updated_at) AND (attribute_not_exists(media) OR size(media) = :had) AND #src = :api AND #c = :token',
              ExpressionAttributeNames: { '#t': 'text', '#r': 'revision', '#c': 'connection', '#src': 'source' },
              ExpressionAttributeValues: {
                ':old': 'Coffee #walks',
                ':had': 0,
                ':api': 'api',
                ':token': 'a',
                ':revision': 'r1'
              }
            }
          },
          ...receipts(previous)
        ]
      }
    ]
  ]);
});

test('a file comes off on the whole list as read, and its number is kept from coming round', async () => {
  const one = { n: 1, kind: 'image', key: 'media/u/2026-10-29/t-n/1.jpg' },
    two = { n: 2, kind: 'audio', key: 'media/u/2026-10-29/t-n/2.m4a' },
    old = { ...note, media: [one, two], updated_at: 'then' },
    proof = {
      ConditionCheck: {
        ...tokenProof.ConditionCheck,
        ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
        ExpressionAttributeValues: { ...tokenProof.ConditionCheck.ExpressionAttributeValues, ':also0': 'media:write' }
      }
    },
    { store, only } = recorder(),
    media = { ...token, scope: 'notes:write media:write' };
  assert.equal(await store.apiMediaRemove(old, 2, 'now', receipt, audit, rate, previous, media, 100), true);
  const [[name, input]] = only() as [[string, { TransactItems: { Update?: Record<string, unknown> }[] }]],
    items = input.TransactItems;
  assert.equal(name, 'TransactWriteCommand');
  assert.deepEqual(items[0], profileProof);
  assert.deepEqual(items[1], proof);
  assert.deepEqual(items[2], {
    Update: {
      TableName: 'T',
      Key: { pk: 'USER#u', sk: 'NOTE#2026-10-29#t-n' },
      UpdateExpression:
        'SET media = :rest, updated_at = :at, media_gone = list_append(if_not_exists(media_gone, :none), :gone)',
      ConditionExpression:
        'attribute_exists(pk) AND #t = :old AND #r = :revision AND updated_at = :edited AND size(media) = :had AND media = :media',
      ExpressionAttributeNames: { '#t': 'text', '#r': 'revision' },
      ExpressionAttributeValues: {
        ':old': 'Coffee #walks',
        ':revision': 'r1',
        ':edited': 'then',
        ':had': 2,
        ':media': [one, two],
        ':at': 'now',
        ':none': [],
        ':gone': [2],
        ':rest': [one]
      }
    }
  });
  assert.deepEqual(items.slice(3), receipts(previous));
});

test('the last file off leaves no list, and the web’s removal has no token to prove', async () => {
  const one = { n: 1, kind: 'image', key: 'media/u/2026-10-29/t-n/1.jpg' },
    old = { ...note, media: [one], updated_at: 'then' },
    { store, only } = recorder();
  assert.equal(await store.removeMedia(old, 1, 'now'), true);
  const [[, input]] = only() as [[string, { TransactItems: { Update?: Record<string, unknown> }[] }]],
    update = input.TransactItems[0]!.Update!;
  assert.equal(input.TransactItems.length, 1);
  assert.equal(
    update.UpdateExpression,
    'SET updated_at = :at, media_gone = list_append(if_not_exists(media_gone, :none), :gone) REMOVE media'
  );
  assert.equal((update.ExpressionAttributeValues as Record<string, unknown>)[':rest'], undefined);
});

test('with notes:all, any note is deleted as it was read: words, revision, last edit and files', async () => {
  const all = { ...token, scope: 'notes:write notes:all' },
    reach = {
      ConditionCheck: {
        ...tokenProof.ConditionCheck,
        ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
        ExpressionAttributeValues: { ...tokenProof.ConditionCheck.ExpressionAttributeValues, ':also0': 'notes:all' }
      }
    },
    sk = 'NOTE#2026-10-29#e-n';
  for (const [old, condition, values] of [
    [
      { pk: 'USER#u', sk, text: 'By email', source: 'email', media: [{ n: 1 }, { n: 2 }] },
      'attribute_exists(pk) AND #t = :old AND attribute_not_exists(#r) AND attribute_not_exists(updated_at) AND size(media) = :had AND media = :media',
      { ':old': 'By email', ':had': 2, ':media': [{ n: 1 }, { n: 2 }] }
    ],
    [
      { pk: 'USER#u', sk, source: 'web', updated_at: 150 },
      'attribute_exists(pk) AND attribute_not_exists(#t) AND attribute_not_exists(#r) AND updated_at = :edited AND (attribute_not_exists(media) OR size(media) = :had)',
      { ':edited': 150, ':had': 0 }
    ],
    [
      { ...note, sk, connection: 'b', revision: 'r2' },
      'attribute_exists(pk) AND #t = :old AND #r = :revision AND attribute_not_exists(updated_at) AND (attribute_not_exists(media) OR size(media) = :had)',
      { ':old': 'Coffee #walks', ':revision': 'r2', ':had': 0 }
    ]
  ] as [Item, string, Item][]) {
    const { store, only } = recorder();
    assert.equal(await store.apiNoteDelete(old, receipt, audit, rate, previous, all, 100), true);
    assert.deepEqual(only(), [
      [
        'TransactWriteCommand',
        {
          TransactItems: [
            profileProof,
            reach,
            {
              Delete: {
                TableName: 'T',
                Key: { pk: 'USER#u', sk },
                ConditionExpression: condition,
                ExpressionAttributeNames: { '#t': 'text', '#r': 'revision' },
                ExpressionAttributeValues: values
              }
            },
            ...receipts(previous)
          ]
        }
      ]
    ]);
  }
});

test('a note’s place is set or removed on the note as read, with its proofs', async () => {
  const paris = { city: 'Paris', tz: 'Europe/Paris', lat: 48.85, lon: 2.35, from: 'chosen' },
    all = { ...token, scope: 'notes:write notes:all' },
    reach = {
      ConditionCheck: {
        ...tokenProof.ConditionCheck,
        ConditionExpression: tokenProof.ConditionCheck.ConditionExpression + ' AND contains(#s, :also0)',
        ExpressionAttributeValues: { ...tokenProof.ConditionCheck.ExpressionAttributeValues, ':also0': 'notes:all' }
      }
    },
    sk = 'NOTE#2026-10-29#e-n',
    set = 'SET #p = :p REMOVE place_cleared',
    cleared = 'SET place_cleared = :p REMOVE #p',
    names = { '#t': 'text', '#r': 'revision', '#p': 'place' },
    own = { ...names, '#c': 'connection', '#src': 'source' };
  for (const [old, by, proof, place, update, condition, attributes, values] of [
    // A token's own note: a web edit keeps its revision, so words and the
    // last edit are checked too.
    [
      note,
      token,
      tokenProof,
      paris,
      set,
      '#src = :api AND #c = :token AND attribute_exists(pk) AND #t = :old AND #r = :revision AND attribute_not_exists(updated_at) AND (attribute_not_exists(media) OR size(media) = :had)',
      own,
      { ':old': 'Coffee #walks', ':revision': 'r1', ':had': 0, ':p': paris, ':api': 'api', ':token': 'a' }
    ],
    [
      { ...note, updated_at: '2026-10-29T10:00:00', media: [{ n: 1 }] },
      token,
      tokenProof,
      null,
      cleared,
      '#src = :api AND #c = :token AND attribute_exists(pk) AND #t = :old AND #r = :revision AND updated_at = :edited AND size(media) = :had',
      own,
      {
        ':old': 'Coffee #walks',
        ':revision': 'r1',
        ':edited': '2026-10-29T10:00:00',
        ':had': 1,
        ':p': true,
        ':api': 'api',
        ':token': 'a'
      }
    ],
    // Any other note, with notes:all.
    [
      { pk: 'USER#u', sk, text: 'By email', source: 'email', media: [{ n: 1 }, { n: 2 }] },
      all,
      reach,
      paris,
      set,
      'attribute_exists(pk) AND #t = :old AND attribute_not_exists(#r) AND attribute_not_exists(updated_at) AND size(media) = :had',
      names,
      { ':old': 'By email', ':had': 2, ':p': paris }
    ],
    [
      { pk: 'USER#u', sk, source: 'web', updated_at: 150 },
      all,
      reach,
      null,
      cleared,
      'attribute_exists(pk) AND attribute_not_exists(#t) AND attribute_not_exists(#r) AND updated_at = :edited AND (attribute_not_exists(media) OR size(media) = :had)',
      names,
      { ':edited': 150, ':had': 0, ':p': true }
    ]
  ] as [Item, Item, Item, Item | null, string, string, Item, Item][]) {
    const { store, only } = recorder();
    assert.equal(await store.apiNotePlace(old, place, receipt, audit, rate, previous, by, 100), true);
    assert.deepEqual(only(), [
      [
        'TransactWriteCommand',
        {
          TransactItems: [
            profileProof,
            proof,
            {
              Update: {
                TableName: 'T',
                Key: { pk: 'USER#u', sk: old.sk },
                UpdateExpression: update,
                ConditionExpression: condition,
                ExpressionAttributeNames: attributes,
                ExpressionAttributeValues: values
              }
            },
            ...receipts(previous)
          ]
        }
      ]
    ]);
  }
});

test('a day’s own place is put or deleted with the proofs the caller sends', async () => {
  const paris = { city: 'Paris', tz: 'Europe/Paris', lat: 48.85, lon: 2.35 },
    key = { pk: 'USER#u', sk: 'PLACE#2026-10-29' };
  for (const [place, write] of [
    [paris, { Put: { TableName: 'T', Item: { ...key, ...paris } } }],
    [null, { Delete: { TableName: 'T', Key: key } }]
  ] as [Item | null, Item][]) {
    const { store, only } = recorder();
    assert.equal(await store.apiDayPlace('u', '2026-10-29', place, [tokenProof]), true);
    assert.deepEqual(only(), [['TransactWriteCommand', { TransactItems: [profileProof, write, tokenProof] }]]);
  }
});

test('pinned tags are set from the list read, first or replacing, with any proofs after', async () => {
  const { store, only } = recorder(),
    pins = (condition: string, values: Item) => ({
      Update: {
        TableName: 'T',
        Key: { pk: 'USER#u', sk: 'PROFILE' },
        UpdateExpression: 'SET pinned_tags = :pins',
        ConditionExpression: 'attribute_exists(pk) AND attribute_not_exists(mcp_deleting) AND ' + condition,
        ExpressionAttributeValues: values
      }
    });
  assert.equal(await store.setPins('u', ['walks'], null), true);
  assert.equal(await store.setPins('u', ['walks', 'cabin'], ['walks'], [tokenProof]), true);
  assert.deepEqual(only(), [
    ['TransactWriteCommand', { TransactItems: [pins('attribute_not_exists(pinned_tags)', { ':pins': ['walks'] })] }],
    [
      'TransactWriteCommand',
      {
        TransactItems: [pins('pinned_tags = :old', { ':pins': ['walks', 'cabin'], ':old': ['walks'] }), tokenProof]
      }
    ]
  ]);
});

test('the recent tags read only the tags and times of the window’s notes', async () => {
  const { store, only } = recorder();
  await store.tagsBetween('u', '2026-09-30', '2026-10-29');
  assert.deepEqual(only(), [
    [
      'QueryCommand',
      {
        TableName: 'T',
        ProjectionExpression: 'sk, #g, tag_names, written_at, received_at',
        ExpressionAttributeNames: { '#g': 'tags' },
        KeyConditionExpression: 'pk = :u AND sk BETWEEN :a AND :b',
        ExpressionAttributeValues: { ':u': 'USER#u', ':a': 'NOTE#2026-09-30#', ':b': 'NOTE#2026-10-29$' }
      }
    ]
  ]);
});

test('the fake table refuses a token proof for a revoked, expired, changed or narrower token', async () => {
  const row = { pk: 'USER#u', sk: 'APITOKEN#a', ...token, expires_at: 1000 };
  for (const [mutation, seeded] of [
    ['live', row],
    ['revoked', { ...row, revoked: true }],
    ['expired', { ...row, expires_at: 100 }],
    ['revision', { ...row, revision: 3 }],
    ['scope', { ...row, scope: 'activity' }],
    ['gone', null]
  ] as const) {
    const s = new FakeStore([{ pk: 'USER#u', sk: 'PROFILE', email: 'ada@example.com' }], 'T');
    if (seeded) s.seed(seeded);
    assert.equal(
      await s.apiNoteCommit(note, null, receipt, audit, rate, null, token, 100),
      mutation === 'live',
      mutation
    );
    assert.equal((await s.allNotes('u')).length, mutation === 'live' ? 1 : 0, mutation);
  }
});

test('files added to a note that has lost one prove how many it has lost', async () => {
  const { store, only } = recorder(),
    old = { ...note, media: [{ n: 2 }], media_gone: [1] },
    changed = { ...old, updated_at: 'now', revision: 'r2' };
  await store.apiNoteCommit(changed, old, receipt, audit, rate, previous, token, 100, [{ n: 3 }]);
  const [[, input]] = only() as [[string, { TransactItems: { Update?: Record<string, unknown> }[] }]],
    update = input.TransactItems.find((op) => op.Update)!.Update!;
  assert.ok(String(update.ConditionExpression).endsWith(' AND size(media) = :had AND size(media_gone) = :gone'));
  assert.equal((update.ExpressionAttributeValues as Record<string, unknown>)[':gone'], 1);
});

test('detached file cleanup writes and completes only its own job', async () => {
  const { store, only } = recorder(),
    job = { pk: 'CLEANUP' as const, sk: 'job', owner: 'u', objects: ['media/u/files/1'] };
  assert.deepEqual(store.cleanupWrites(job), [
    { Put: { TableName: 'T', Item: job, ConditionExpression: 'attribute_not_exists(pk)' } }
  ]);
  await store.pendingCleanup();
  await store.finishCleanup(job);
  assert.deepEqual(only(), [
    [
      'QueryCommand',
      {
        TableName: 'T',
        KeyConditionExpression: 'pk = :queue',
        ExpressionAttributeValues: { ':queue': 'CLEANUP' },
        Limit: 20
      }
    ],
    ['DeleteCommand', { TableName: 'T', Key: { pk: 'CLEANUP', sk: 'job' } }]
  ]);
});

test('two notes earning a badge in the same second keep both note events', async () => {
  const { recordActivity } = await import('../../packages/backend/activity.ts');
  const { FakeStore } = await import('../../packages/testing/store.ts');
  const store = new FakeStore();
  store.seed({ pk: 'USER#u', sk: 'PROFILE' });
  for (const id of ['first', 'second'])
    await recordActivity(store, 'u', 123, [
      { kind: 'note.added', id, fields: { note: id } },
      { kind: 'badge.earned', id: 'first', fields: {} }
    ]);
  const rows = await store.activityAll('u');
  assert.equal(rows.filter((r) => r.kind === 'note.added').length, 2);
  assert.equal(rows.filter((r) => r.kind === 'badge.earned').length, 1);
});

test('archive pages have bounded reads and use the cursor only inside the account', async () => {
  const { store, only } = recorder();
  for await (const batch of store.noteBatches('u', true)) assert.deepEqual(batch, []);
  for await (const batch of store.noteBatches('u', false, 'NOTE#2026-10-13#w-x')) assert.deepEqual(batch, []);
  const query = { TableName: 'T', KeyConditionExpression: 'pk = :u AND sk BETWEEN :a AND :b' };
  const values = { ':u': 'USER#u', ':a': 'NOTE#0000-00-00#', ':b': 'NOTE#9999-99-99$' };
  assert.deepEqual(only(), [
    [
      'QueryCommand',
      { ...query, ExpressionAttributeValues: values, ScanIndexForward: false, ProjectionExpression: 'sk', Limit: 64 }
    ],
    [
      'QueryCommand',
      {
        ...query,
        ExpressionAttributeValues: { ...values, ':a': 'NOTE#2026-10-13#w-x' },
        ConsistentRead: true,
        Limit: 512
      }
    ]
  ]);
});

test('a cleanup retry can start past permanently failed jobs', async () => {
  const { store, only } = recorder();
  await store.pendingCleanup('start');
  assert.deepEqual(only(), [
    [
      'QueryCommand',
      {
        TableName: 'T',
        KeyConditionExpression: 'pk = :queue AND sk >= :from',
        ExpressionAttributeValues: { ':queue': 'CLEANUP', ':from': 'start' },
        Limit: 20
      }
    ]
  ]);
});
