import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as p from '../../packages/mail/parse.ts';

// The shapes each mail app gives a forward, with a fictional sender.
const MAIL = 'From: Ada <ada@example.com>\r\nMIME-Version: 1.0\r\n';
const mail = (type: string, body: string) =>
  p.parseMessage(Buffer.from(`${MAIL}Content-Type: ${type}; charset=utf-8\r\n\r\n${body.replace(/\n/g, '\r\n')}`));
const plain = (body: string) => mail('text/plain', body);
const html = (body: string) => mail('text/html', body);
const text = async (msg: Promise<p.MimePart>, subject = 'Fwd: Dinner') => {
  const f = p.forwarded(await msg, subject);
  return f && p.forwardText(f);
};
const DINNER = 'Forwarded from Sam Lee:\n\nDinner is at six.\n\nBring a coat.';
const HEAD =
  'From: Sam Lee <sam@example.org>\nDate: Thu, Dec 24, 2026 at 9:00 AM\nSubject: Dinner\nTo: Ada <ada@example.com>\n';
const BODY = '\nDinner is at six.\n\nBring a coat.\n';
const quote = (s: string) => s.replace(/^/gm, '> ').replace(/> $/gm, '>');

for (const [app, body, subject] of [
  ['Gmail', '---------- Forwarded message ---------\n' + HEAD + '\n' + BODY],
  ['Thunderbird', '\n\n-------- Forwarded Message --------\n' + HEAD + BODY],
  ['Apple Mail', 'Begin forwarded message:\n\n' + quote(HEAD + BODY)],
  ['iPhone', '\n\nSent from my iPhone\n\nBegin forwarded message:\n\n' + quote(HEAD + BODY)],
  ['Proton Mail', '------- Forwarded Message -------\n' + HEAD + '\n' + quote(BODY.trim())],
  ['Fastmail', '\n\n----- Original message -----\n' + HEAD + BODY],
  ['Outlook', '\n________________________________\n' + HEAD.replace('Date:', 'Sent:') + BODY, 'Fw: Dinner'],
  [
    'old Outlook',
    '-----Original Message-----\n' + HEAD.replace(' <sam@example.org>', ' [mailto:sam@example.org]') + BODY
  ],
  ['Outlook with no rule', HEAD + BODY, 'FW: Dinner']
] as [string, string, string?][]) {
  test(`a forward from ${app} is the note, under whose words they are`, async () => {
    assert.equal(await text(plain(body), subject), DINNER);
  });
  test(`what was typed above a forward from ${app} comes first`, async () => {
    assert.equal(await text(plain('For tonight #family\n\n' + body), subject), 'For tonight #family\n\n' + DINNER);
  });
}

const HTML_HEAD =
  'From: <strong>Sam Lee</strong> <span>&lt;<a href="mailto:sam@example.org">sam@example.org</a>&gt;</span><br>Date: Thursday<br>Subject: Dinner<br>To: Ada &lt;ada@example.com&gt;<br>';
const HTML_BODY = '<p>Dinner is\nat six.</p><p><a href="https://example.org/coat">Bring a coat</a>.</p>';
for (const [app, body, subject] of [
  [
    'Gmail',
    `<div>For tonight</div><div class="gmail_quote gmail_quote_container"><div class="gmail_attr">---------- Forwarded message ---------<br>${HTML_HEAD}</div><br><br>${HTML_BODY}</div>`
  ],
  [
    'Apple Mail',
    `<div>For tonight</div><div><br><div>Begin forwarded message:</div><br><blockquote type="cite"><div><b>From: </b>Sam Lee &lt;sam@example.org&gt;<br></div><div><b>Subject: </b>Dinner<br></div><div><b>Date: </b>Thursday<br></div><div><b>To: </b>Ada<br></div><br><div>${HTML_BODY}</div></blockquote></div>`
  ],
  [
    'Outlook',
    `<div>For tonight</div><div id="appendonsend"></div><hr><div id="divRplyFwdMsg"><font><b>From:</b> Sam Lee &lt;sam@example.org&gt;<br><b>Sent:</b> Thursday<br><b>To:</b> Ada<br><b>Subject:</b> Dinner</font><div>&nbsp;</div></div><div>${HTML_BODY}</div>`,
    'Fw: Dinner'
  ],
  [
    'Proton Mail',
    `<div>For tonight</div><div class="protonmail_quote">------- Forwarded Message -------<br>${HTML_HEAD}<br><blockquote type="cite">${HTML_BODY}</blockquote></div>`
  ]
] as [string, string, string?][])
  test(`a forward from ${app} with only HTML keeps its words and its links' names`, async () => {
    const msg = html(body);
    assert.equal(
      await text(msg, subject),
      'For tonight\n\nForwarded from Sam Lee:\n\nDinner is at six.\n\nBring a coat <https://example.org/coat>.'
    );
    assert.deepEqual(p.anchors(await msg, true), { 'https://example.org/coat': 'Bring a coat' });
  });

test('a reply is never taken for a forward', async () => {
  const wrote = 'On Thu, Dec 24, 2026 at 6:00 AM Release Notes <n-x@in.example.com> wrote:\n';
  const inside = '---------- Forwarded message ---------\n' + HEAD + BODY;
  for (const [body, subject] of [
    ['We walked.\n\n' + wrote + quote(inside), 'Re: today'],
    ['We walked.\n\n' + wrote + inside, 'Re: today'],
    ['We walked.\n\n________________________________\n' + HEAD + BODY + inside, 'Re: today'],
    ['We walked.\n\n----- Original message -----\n' + HEAD + BODY, 'Re: Fwd: Dinner'],
    ['We walked.\n\n----------\n\nThen we swam.', 'Fwd: Dinner'],
    ['We walked.', '']
  ] as const)
    assert.equal(p.forwarded(await plain(body), subject), null, body);
  const blockquote = `<p>We walked.</p><blockquote><p>${inside.replace(/\n/g, '<br>')}</p></blockquote>`;
  assert.equal(p.forwarded(await html(blockquote), 'Re: today'), null);
});

test('everything in the forwarded email stays: its rules, its signature and the mail it quotes', async () => {
  const thread =
    'See below.\n\n----------\nTickets\n-- \nSam\n\nOn Wed, Dec 23, 2026, Kit <kit@example.org> wrote:\n> Six?\n> Or seven?';
  assert.equal(
    await text(plain('---------- Forwarded message ---------\n' + HEAD + '\n\n' + thread)),
    'Forwarded from Sam Lee:\n\n' + thread.replace('-- \n', '--\n')
  );
});

test("a forward's headers are read however they are wrapped, and the words below never are", async () => {
  const marker = '---------- Forwarded message ---------\n';
  const said = async (raw: string) => p.forwarded(await plain(marker + raw), 'Fwd: x')!;
  let f = await said(
    'From: "Lee, Sam" <Sam@Example.org>\nDate: Thursday\nSubject: A long subject that the mail app\nwrapped\nTo: Ada <ada@example.com>, Kit <kit@example.org>,\nJo <jo@example.org>\n\nDate: Saturday\nTo: the lake'
  );
  assert.deepEqual([f.from, f.address, f.words], ['Lee, Sam', 'sam@example.org', 'Date: Saturday\nTo: the lake']);
  f = await said(HEAD + '\nCc: Kit <kit@example.org>\n\nReply-To: nobody\n\nBring a coat.');
  assert.equal(f.words, 'Cc: Kit <kit@example.org>\n\nReply-To: nobody\n\nBring a coat.');
  // Headers with a blank line between them, as Apple Mail's HTML reads.
  f = await said(HEAD.replace(/\n/g, '\n\n') + 'Cc: the whole family\n\nBring a coat.');
  assert.deepEqual([f.from, f.words], ['Sam Lee', 'Cc: the whole family\n\nBring a coat.']);
  f = await said('From: <sam@example.org>\nDate: Thursday\n\nHello');
  assert.equal(p.forwardText(f), 'Forwarded from sam@example.org:\n\nHello');
  // Headers in another language stay, as words.
  f = await said('Von: Sam <sam@example.org>\nDatum: Donnerstag\n\nHallo');
  assert.equal(p.forwardText(f), 'Forwarded email:\n\nVon: Sam <sam@example.org>\nDatum: Donnerstag\n\nHallo');
  // A photo alone, forwarded: no line about words that aren't there.
  assert.equal(p.forwardText(await said(HEAD)), '');
});
