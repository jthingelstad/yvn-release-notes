import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as p from '../../packages/mail/parse.ts';
const fixture = JSON.parse(readFileSync(new URL('./fixtures/parse.json', import.meta.url), 'utf8')) as {
  name: string;
  raw: string;
  text: string;
  attachments: p.AttachmentInfo[];
  anchors: Record<string, string>;
}[];
for (const row of fixture)
  test(`legacy MIME/body parity: ${row.name}`, async () => {
    const msg = await p.parseMessage(Buffer.from(row.raw, 'base64'));
    assert.equal(p.noteText(msg), row.text);
    assert.deepEqual(p.attachments(msg), row.attachments);
    assert.deepEqual(p.anchors(msg), row.anchors);
  });
test('header-only parse preserves duplicate original auth results and duplicate From', async () => {
  const head = await p.parseHeaders(
    Buffer.from(
      'From: Ada <ada@example.com>\r\nFrom: Other <other@example.com>\r\nAuthentication-Results: amazonses.com;\r\n dkim=pass header.d=example.com\r\nAuthentication-Results: forged.invalid; dkim=pass header.d=example.com\r\n\r\n' +
        Array.from(
          { length: 200 },
          (_, n) => `--b${n}\r\nContent-Type: multipart/mixed; boundary=b${n + 1}\r\n\r\n`
        ).join('')
    )
  );
  assert.equal(head.all('from').length, 2);
  assert.deepEqual(head.all('Authentication-Results'), [
    'amazonses.com; dkim=pass header.d=example.com',
    'forged.invalid; dkim=pass header.d=example.com'
  ]);
});
test('bounded MIME nesting is rejected after headers can be read', async () => {
  let body = 'hello';
  for (let i = 0; i < 70; i++)
    body = `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n${body}\r\n--b${i}--\r\n`;
  const raw = Buffer.from('From: ada@example.com\r\n' + body);
  await p.parseHeaders(raw);
  await assert.rejects(() => p.parseMessage(raw), /MIME nesting/);
});
test('parser enforces bounded raw/header limits and HTML never runs scripts', async () => {
  await assert.rejects(() => p.parseHeaders(Buffer.alloc(p.MAX_HEADER_BYTES + 5, 65)), /headers too large/);
  await assert.rejects(() => p.parseMessage(Buffer.alloc(p.MAX_RAW_BYTES + 1)), /Mail too large/);
  assert.equal(
    p.htmlToText('<p>A<script>bad</script><style>bad</style> B</p><blockquote>old</blockquote><p>C</p>'),
    'A B\n\nC'
  );
  assert.equal(p.htmlToText('<a href="file:///etc/passwd">local</a>'), 'local');
});
test("ourPhoto knows the daily email's inline photos by file name or Content-ID", () => {
  const uuid = 'c5f04143-b7a7-4432-8991-c5e9b3f43be2';
  assert.equal(p.ourPhoto({ filename: `${uuid}.photo.jpg`, cid: '' }), true);
  assert.equal(p.ourPhoto({ filename: `${uuid.toUpperCase()}.photo.jpg`, cid: '' }), true);
  assert.equal(p.ourPhoto({ filename: '', cid: `${uuid}.photo@notes.example.com` }), true);
  assert.equal(p.ourPhoto({ filename: 'IMG_0001.jpg', cid: '' }), false);
  assert.equal(p.ourPhoto({ filename: 'my.photo.jpg', cid: 'ii_abc123' }), false);
  assert.equal(p.ourPhoto({ filename: `x${uuid}.photo.jpg`, cid: '' }), false);
});

const MAIL = 'From: Ada <ada@example.com>\r\nMIME-Version: 1.0\r\n';
const plainMail = (words: string) => MAIL + 'Content-Type: text/plain; charset=utf-8\r\n\r\n' + words;
const alternative = (plain: string, html: string) =>
  MAIL +
  'Content-Type: multipart/alternative; boundary=b\r\n\r\n' +
  `--b\r\nContent-Type: text/plain\r\n\r\n${plain}\r\n--b\r\nContent-Type: text/html\r\n\r\n${html}\r\n--b--\r\n`;
const words = async (raw: string) => p.noteText(await p.parseMessage(Buffer.from(raw)));
const ATTRIBUTION = 'On Thu, Dec 24, 2026 at 6:00 AM Release Notes <n-x@in.example.com> wrote:\r\n';

test('words typed below the quote are the note when nothing stands above it', async () => {
  const quote = ATTRIBUTION + '> You are 5.2.113 today.\r\n> Reply any time today\r\n';
  assert.equal(
    await words(plainMail(quote + '\r\nWe walked to the lake.\r\n\r\nSent from my iPhone')),
    'We walked to the lake.'
  );
  // Words above still win, and a quoted line the mail app wrapped is no note.
  assert.equal(await words(plainMail('Above.\r\n\r\n' + quote + '\r\nBelow.')), 'Above.');
  assert.equal(await words(plainMail(quote + 'wrapped end of the line\r\n')), '');
  assert.equal(await words(plainMail(quote)), '');
  assert.equal(await words(plainMail(quote + '\r\nSent from my iPhone')), '');
});
test('a blank plain part gives way to the HTML that has the words', async () => {
  assert.equal(await words(alternative(' ', '<p>We walked to the lake.</p>')), 'We walked to the lake.');
  assert.equal(await words(alternative('Plain.', '<p>HTML.</p>')), 'Plain.');
  assert.equal(await words(alternative('', '')), '');
});
test("Outlook's quoted email is left out when it follows the reply header", async () => {
  const html =
    '<div>We walked to the lake.</div><div id="appendonsend"></div><hr>' +
    '<div id="divRplyFwdMsg"><b>From:</b> Release Notes<br><b>Sent:</b> Thursday</div>' +
    '<div><p>Yesterday: old words #tag</p><a href="https://example.com/x">old link</a></div>';
  const msg = await p.parseMessage(Buffer.from(MAIL + 'Content-Type: text/html\r\n\r\n' + html));
  assert.equal(p.noteText(msg), 'We walked to the lake.');
  assert.deepEqual(p.anchors(msg), {});
  // One inside mail already quoted ends with that quote.
  const nested =
    '<blockquote><p>Older</p><div id="divRplyFwdMsg">From: Sam</div><div>Oldest</div></blockquote>' +
    '<p>We walked to the lake.</p>';
  const below = await p.parseMessage(Buffer.from(MAIL + 'Content-Type: text/html\r\n\r\n' + nested));
  assert.equal(p.noteText(below), 'We walked to the lake.');
});
