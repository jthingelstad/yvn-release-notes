/** Raw MIME remains the source of truth. Headers are parsed independently,
 * before sender proof. Retain the MIME tree: mixed text fragments are joined
 * in order; alternatives prefer plain text. Charset/filename decoding uses
 * MailParser, with all HTML conversion and remote/resource access disabled. */
import { simpleParser, type EmailAddress, type StructuredHeader } from 'mailparser';
import { Parser } from 'htmlparser2';
import { pythonTrim, pythonRstrip, codePointLength } from '../domain/unicode.ts';

export const MAX_RAW_BYTES = 40 * 1024 * 1024;
export const MAX_HEADER_BYTES = 256 * 1024;
export const MAX_MIME_DEPTH = 64;
export const MAX_MIME_PARTS = 1000;
export interface MailHeaders {
  values: Map<string, string[]>;
  from: EmailAddress[];
  get(name: string): string | undefined;
  all(name: string): string[];
}
export interface MimePart {
  type: string;
  disposition: string;
  filename: string;
  /** The part's Content-ID, without its angle brackets ('' when none). */
  cid: string;
  content: Buffer;
  text: string;
  parts: MimePart[];
}
export interface AttachmentInfo {
  content_type: string;
  filename: string;
  size: number;
  refused?: boolean;
}
const options = {
  skipHtmlToText: true,
  skipTextToHtml: true,
  skipTextLinks: true,
  skipImageLinks: true,
  keepCidLinks: true,
  keepDeliveryStatus: true
};
function split(raw: Buffer): [Buffer, Buffer] {
  // Scan only the bounded header section. A hostile body is never parsed here.
  const end = /\r?\n\r?\n|\r\r/.exec(raw.subarray(0, MAX_HEADER_BYTES + 4).toString('latin1'));
  if (!end && raw.length > MAX_HEADER_BYTES) throw new RangeError('Mail headers too large');
  return end ? [raw.subarray(0, end.index), raw.subarray(end.index + end[0].length)] : [raw, Buffer.alloc(0)];
}
export async function parseHeaders(raw: Buffer): Promise<MailHeaders> {
  const [head] = split(raw),
    values = new Map<string, string[]>();
  for (const line of head
    .toString('latin1')
    .replace(/\r\n?|\n/g, '\n')
    .replace(/\n[ \t]+/g, ' ')
    .split('\n')) {
    const match = /^([^:\s]+):[ \t]*(.*)$/.exec(line);
    if (!match) continue;
    const name = match[1]!.toLowerCase(),
      list = values.get(name) ?? [];
    list.push(match[2]!);
    values.set(name, list);
  }
  const parsed = await simpleParser(Buffer.concat([head, Buffer.from('\r\n\r\n')]), options);
  return {
    values,
    from: parsed.from?.value ?? [],
    get: (name) => values.get(name.toLowerCase())?.[0],
    all: (name) => values.get(name.toLowerCase()) ?? []
  };
}
export async function addresses(value: readonly string[]): Promise<string[]> {
  if (!value.length) return [];
  if (value.some((line) => /[\r\n]/.test(line))) return [];
  const head = await parseHeaders(Buffer.from(`From: ${value.join(', ')}\r\n\r\n`));
  function flatten(parts: EmailAddress[]): string[] {
    return parts.flatMap((a) => (a.group ? flatten(a.group) : [a.address?.toLowerCase() ?? '']));
  }
  return flatten(head.from);
}
export async function parseMessage(raw: Buffer): Promise<MimePart> {
  if (raw.length > MAX_RAW_BYTES) throw new RangeError('Mail too large');
  let count = 0;
  async function part(bytes: Buffer, depth: number): Promise<MimePart> {
    if (depth > MAX_MIME_DEPTH || ++count > MAX_MIME_PARTS) throw new RangeError('MIME nesting or part limit');
    const [head, body] = split(bytes),
      parsed = await simpleParser(Buffer.concat([head, Buffer.from('\r\n\r\n')]), options);
    const c = parsed.headers.get('content-type') as StructuredHeader | undefined;
    const d = parsed.headers.get('content-disposition') as StructuredHeader | undefined;
    const type = c?.value.toLowerCase() ?? 'text/plain',
      disposition = d?.value.toLowerCase() ?? '';
    const node: MimePart = {
      type,
      disposition,
      filename: d?.params.filename ?? c?.params.name ?? '',
      cid: String(parsed.headers.get('content-id') ?? '')
        .trim()
        .replace(/^<|>$/g, ''),
      content: Buffer.alloc(0),
      text: '',
      parts: []
    };
    const boundary = c?.params.boundary;
    if (type.startsWith('multipart/') && boundary) {
      // Byte scanning avoids retaining a copy of the whole body at each
      // nesting level (a large, deeply nested MIME body could otherwise OOM).
      if (boundary.length > 200) throw new RangeError('MIME boundary too long');
      const marker = Buffer.from('--' + boundary, 'latin1');
      let position = 0,
        start: number | undefined;
      while (position < body.length) {
        const index = body.indexOf(marker, position);
        if (index < 0) break;
        position = index + marker.length;
        if (index > 0 && body[index - 1] !== 10) continue;
        const closed = body[position] === 45 && body[position + 1] === 45;
        if (closed) position += 2;
        while (body[position] === 32 || body[position] === 9) position++;
        let after = position;
        if (body[after] === 13) after++;
        if (body[after] === 10) after++;
        else if (after !== body.length) continue;
        if (start !== undefined) {
          let finish = index;
          if (finish > 0 && body[finish - 1] === 10) {
            finish--;
            if (finish > 0 && body[finish - 1] === 13) finish--;
          }
          node.parts.push(await part(body.subarray(start, finish), depth + 1));
        }
        if (closed) {
          start = undefined;
          break;
        }
        start = after;
        position = after;
      }
      if (start !== undefined && start < body.length) node.parts.push(await part(body.subarray(start), depth + 1));
      return node;
    }
    // Decode each leaf independently, preserving alternative/mixed semantics.
    const leaf = await simpleParser(bytes, options);
    const attachment = leaf.attachments[0];
    if (attachment) {
      node.content = Buffer.from(attachment.content);
      node.filename = attachment.filename ?? node.filename;
      if (type.startsWith('text/')) {
        try {
          node.text = new TextDecoder(c?.params.charset ?? 'utf-8').decode(node.content);
        } catch {
          node.text = node.content.toString('utf8');
        }
      }
    } else {
      node.text = type === 'text/html' ? leaf.html || '' : (leaf.text ?? '');
      // Unknown charsets are explicitly UTF-8 replacement, as in the legacy parser.
      if (c?.params.charset) {
        try {
          new TextDecoder(c.params.charset);
        } catch {
          node.text = decodePayload(body, String(parsed.headers.get('content-transfer-encoding') ?? '')).toString(
            'utf8'
          );
        }
      }
      node.content = decodePayload(body, String(parsed.headers.get('content-transfer-encoding') ?? ''));
    }
    return node;
  }
  return part(raw, 0);
}
function decodePayload(body: Buffer, encoding: string): Buffer {
  if (encoding.toLowerCase() === 'base64') return Buffer.from(body.toString('ascii'), 'base64');
  if (encoding.toLowerCase() === 'quoted-printable') {
    const raw = body
      .toString('latin1')
      .replace(/=\r?\n/g, '')
      .replace(/=([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    return Buffer.from(raw, 'latin1');
  }
  return body;
}
const blocks = new Set(['p', 'div', 'br', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'pre', 'hr']);
const skipTags = new Set(['script', 'style', 'head', 'title', 'blockquote']);
/** `whole` keeps the mail that `html` otherwise leaves out as quoted, with a
 * `>` before each line of a blockquote, as a plain part has it. */
function html(html: string, whole = false): { out: string; anchors: Record<string, string> } {
  const out: string[] = [],
    stack: [string, boolean][] = [],
    open: [number, string][] = [],
    anchors: Record<string, string> = {};
  let skipped = 0,
    quotes = 0,
    pre = 0;
  const newline = () => out.push(`\n${'>'.repeat(quotes)}${quotes ? ' ' : ''}`);
  const parser = new Parser(
    {
      onopentag(tag, attrs) {
        if (tag === 'a' && !skipped) open.push([out.length, pythonTrim(attrs.href ?? '')]);
        if (['br', 'hr', 'img', 'meta', 'link', 'input'].includes(tag)) {
          if (!skipped && blocks.has(tag)) newline();
          return;
        }
        const skip = whole
          ? skipTags.has(tag) && tag !== 'blockquote'
          : skipTags.has(tag) ||
            (attrs.class ?? '').includes('gmail_quote') ||
            (attrs.class ?? '').includes('yahoo_quoted') ||
            ['divRplyFwdMsg', 'appendonsend'].includes(attrs.id ?? '');
        stack.push([tag, skip]);
        if (whole && tag === 'blockquote') {
          quotes++;
          if (!skipped) newline();
        }
        if (tag === 'pre') pre++;
        // Outlook's reply header: the email it quotes can follow the div
        // rather than sit in it, so nothing after this is read. One inside
        // mail already quoted ends with that quote.
        if (!whole && attrs.id === 'divRplyFwdMsg' && !skipped) skipped++;
        if (skip) skipped++;
        else if (!skip && !skipped && blocks.has(tag)) newline();
      },
      onclosetag(tag) {
        if (tag === 'a' && open.length && !skipped) {
          const [start, href] = open.pop()!,
            words = pythonTrim(
              out
                .slice(start)
                .join('')
                .replace(/\u00a0/g, ' ')
                .replace(whole ? /\n>+ |\s+/g : /\s+/g, ' ')
                .replace(/ {2,}/g, ' ')
            );
          if (/^https?:\/\//i.test(href) && words && !/^https?:\/\//i.test(words)) {
            anchors[href] ??= words;
            out.push(` <${href}>`);
          }
        }
        // HTMLParser ignores the closing event for void tags; htmlparser2 emits it.
        if (['br', 'hr', 'img', 'meta', 'link', 'input'].includes(tag)) return;
        while (stack.length) {
          const [was, skip] = stack.pop()!;
          if (skip) skipped--;
          if (was === 'pre') pre--;
          if (whole && was === 'blockquote') {
            quotes--;
            if (!skipped) newline();
          }
          if (was === tag) break;
        }
        if (!skipped && blocks.has(tag)) newline();
      },
      ontext(text) {
        // A line break in the source is only a space, but for a <pre>.
        if (!skipped)
          out.push(
            whole ? (pre ? text.replace(/\r?\n/g, `\n${'>'.repeat(quotes)}`) : text.replace(/\s+/g, ' ')) : text
          );
      }
    },
    { decodeEntities: true, recognizeSelfClosing: true }
  );
  parser.end(html);
  return { out: out.join(''), anchors };
}
export function htmlToText(source: string, whole = false): string {
  return pythonTrim(
    html(source, whole)
      .out.replace(/\u00a0/g, ' ')
      .split('\n')
      .map((line) => pythonTrim(line.replace(/[ \t]+/g, ' ')))
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/(\n>+)(?:\1(?=\n))+/g, '$1')
  );
}
export function bodyText(part: MimePart, whole = false): string {
  function text(p: MimePart): string {
    if (p.parts.length) {
      if (p.type === 'multipart/alternative')
        // The plain part, unless it is blank and only the HTML has the words.
        return text(
          p.parts.find((s) => s.type === 'text/plain' && s.disposition !== 'attachment' && pythonTrim(s.text)) ??
            p.parts.at(-1)!
        );
      return p.parts
        .map(text)
        .filter((t) => pythonTrim(t))
        .map((t) => t.replace(/^\n+|\n+$/g, ''))
        .join('\n');
    }
    if (p.disposition === 'attachment') return '';
    return p.type === 'text/plain' ? p.text : p.type === 'text/html' ? htmlToText(p.text, whole) : '';
  }
  return pythonTrim(text(part));
}
/** A reply's own words: what stands above the email it quotes, or, when that
 * is nothing, what was typed below the quote's last line. */
export function stripReply(text: string): string {
  return ownWords(text) || ownWords(belowQuote(text));
}
/** What follows a blank line after the last > line. A line right after one
 * may be the quote's own, wrapped by the mail app. */
function belowQuote(text: string): string {
  const lines = text.replace(/\r\n|\r/g, '\n').split('\n'),
    last = lines.findLastIndex((l) => pythonTrim(l).startsWith('>'));
  return last >= 0 && !pythonTrim(lines[last + 1] ?? '') ? lines.slice(last + 1).join('\n') : '';
}
/** Whether a reply's "On <day>, <someone> wrote:" starts at this line. */
function attribution(lines: string[], i: number): boolean {
  if (!/^On\b.+/i.test(pythonTrim(lines[i]!))) return false;
  let joined = '';
  for (const next of lines.slice(i, i + 4)) {
    joined = pythonTrim(`${joined} ${pythonTrim(next)}`);
    if (/\bwrote:\s*$/i.test(joined)) break;
  }
  return /\bwrote:\s*$/i.test(joined) && codePointLength(joined) < 400;
}
function ownWords(text: string): string {
  const lines = text.replace(/\r\n|\r/g, '\n').split('\n');
  let cut = lines.length;
  for (const [i, line] of lines.entries()) {
    const s = pythonTrim(line);
    if (
      s.startsWith('>') ||
      /^(-{2,}\s*Original Message\s*-{2,}|_{10,}|-{10,})$/i.test(s) ||
      (/^\*?From:\*?\s/i.test(s) &&
        lines.slice(i + 1, i + 4).some((l) => /^\*?(Sent|Date|To|Subject):\*?\s/i.test(pythonTrim(l))))
    ) {
      cut = i;
      break;
    }
    if (attribution(lines, i)) {
      cut = i;
      break;
    }
  }
  return unsigned(lines.slice(0, cut));
}
/** Lines without a signature, "Sent from my iPhone" or blank ends. */
function unsigned(lines: string[]): string {
  const sig = lines.findIndex((l) => l === '-- ' || l === '--');
  if (sig >= 0) lines = lines.slice(0, sig);
  const mobile =
    /^(Sent from my [\p{L}\p{N}_][\p{L}\p{N}_ ]*|Sent from (Fastmail|Gmail|Mail|Outlook|Yahoo Mail)\b.*|Get Outlook for [\p{L}\p{N}_]+.*|Sent via .+)$/iu;
  while (lines.length && (!pythonTrim(lines.at(-1)!) || mobile.test(pythonTrim(lines.at(-1)!)))) lines.pop();
  while (lines.length && !pythonTrim(lines[0]!)) lines.shift();
  return lines.map(pythonRstrip).join('\n');
}
export const noteText = (part: MimePart): string => stripReply(bodyText(part));

// Forwarded mail (Jamie, 2026-12-24: "Approved: file the words of forwarded
// emails as the note in yvn-release-notes"). A forward and a reply both
// carry another email below what was typed. These lines say it is a forward:
// Gmail, Yahoo, Proton and Thunderbird, then Apple Mail.
const FORWARDED = /^\*?(?:-{2,}\s*Forwarded message\s*-{2,}|Begin forwarded message:)\*?$/i,
  // Outlook and Fastmail head both the same way, so the subject decides.
  ORIGINAL = /^(?:-{2,}\s*Original Message\s*-{2,}|_{10,}|-{10,})$/i,
  FORWARD_SUBJECT = /^\s*(?:fwd?|fw)\s*:/i,
  HEADER = /^\*?(From|Date|Sent|To|Cc|Bcc|Subject|Reply-To):\*?(?:\s+(.*))?$/i;
export interface Forward {
  /** What was typed above the forwarded email. */
  typed: string;
  /** Who wrote it: their name, or else their address ('' when it isn't said). */
  from: string;
  address: string;
  /** Every word of it, whatever it quotes in turn included. */
  words: string;
}
const blank = (line: string | undefined) => !pythonTrim(line ?? '');
/** The lines below a forward's heading, out of the quote some mail apps put
 * them in. */
function unquoted(lines: string[]): string[] {
  const first = lines.find((l) => !blank(l));
  return first && pythonTrim(first).startsWith('>') ? lines.map((l) => l.replace(/^\s*> ?/, '')) : lines;
}
/** The email forwarded in a message, or null when it forwards none. */
export function forwarded(part: MimePart, subject = ''): Forward | null {
  const lines = bodyText(part, true)
      .replace(/\r\n|\r/g, '\n')
      .split('\n'),
    named = FORWARD_SUBJECT.test(subject);
  // From: with another header close below, past blank lines, starts an email.
  const headed = (i: number) => {
    const near = lines.slice(i).filter((l) => !blank(l));
    return /^\*?From:/i.test(pythonTrim(near[0] ?? '')) && near.slice(1, 4).some((l) => HEADER.test(pythonTrim(l)));
  };
  let at = -1,
    below = 0;
  for (const [i, line] of lines.entries()) {
    const s = pythonTrim(line);
    if (FORWARDED.test(s)) [at, below] = [i, i + 1];
    else if (named && ORIGINAL.test(s) && headed(i + 1)) [at, below] = [i, i + 1];
    else if (named && /^\*?From:/i.test(s) && headed(i)) [at, below] = [i, i];
    // Quoted mail comes first: this is a reply, whatever that mail holds.
    else if (s.startsWith('>') || (/^\*?From:/i.test(s) && headed(i)) || attribution(lines, i)) return null;
    if (at >= 0) break;
  }
  if (at < 0) return null;
  const rest = unquoted(lines.slice(below)),
    headers = new Map<string, string>();
  let i = 0,
    together = false;
  for (;;) {
    let next = i;
    while (next < rest.length && blank(rest[next])) next++;
    // Headers on lines of their own end at the first blank line. Apple Mail's
    // HTML puts one between each, so there they end once the four every email
    // has are read. What follows is the email's, even when it reads like one.
    if (next > i && (together || ['from', 'date', 'subject', 'to'].every((h) => headers.has(h)))) break;
    together ||= headers.size > 0 && next === i;
    const found = HEADER.exec(pythonTrim(rest[next] ?? '')),
      name = found?.[1]!.toLowerCase().replace('sent', 'date');
    if (!found || headers.has(name!)) break;
    let value = found[2] ?? '';
    i = next + 1;
    // The rest of a header the mail app wrapped: another header follows it
    // before a blank line, or it carries on a list of addresses.
    while (!blank(rest[i]) && !HEADER.test(pythonTrim(rest[i]!))) {
      const end = rest.findIndex((l, n) => n >= i && blank(l)),
        more = rest.slice(i, end < 0 ? undefined : end).some((l) => HEADER.test(pythonTrim(l)));
      if (!more && !value.trimEnd().endsWith(',') && !/^<\S+@\S+>,?$/.test(pythonTrim(rest[i]!))) break;
      value += ` ${pythonTrim(rest[i]!)}`;
      i++;
    }
    headers.set(name!, value);
  }
  const from = headers.get('from') ?? '',
    address = /[^\s<>[\]:"'()]+@[^\s<>[\]"'()]+/.exec(from)?.[0] ?? '',
    who = pythonTrim(
      from
        .replace(/\s*(?:<[^>]*>|\[mailto:[^\]]*\])\s*/gi, ' ')
        .replace(/["*]/g, '')
        .replace(/\s+/g, ' ')
    ),
    body = unquoted(rest.slice(i));
  while (body.length && blank(body[0])) body.shift();
  return {
    typed: unsigned(lines.slice(0, at)),
    from: who || address,
    address: address.toLowerCase(),
    words: pythonRstrip(body.map(pythonRstrip).join('\n'))
  };
}
/** A forward as the note keeps it: what was typed, then the forwarded words
 * under a line that says whose they are. */
export function forwardText(f: Forward): string {
  const label = f.from ? `Forwarded from ${f.from}:` : 'Forwarded email:';
  return [f.typed, f.words && `${label}\n\n${f.words}`].filter(Boolean).join('\n\n');
}
export function leaves(part: MimePart): MimePart[] {
  return part.parts.length ? part.parts.flatMap(leaves) : [part];
}
export function anchors(part: MimePart, whole = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of leaves(part))
    if (p.type === 'text/html' && p.disposition !== 'attachment')
      for (const [url, words] of Object.entries(html(p.text, whole).anchors)) out[url] ??= words;
  return out;
}
/** The daily email's own inline photos, as workers/send.ts names them: a
 * Content-ID `<uuid>.photo@<domain>` and a file `<uuid>.photo.jpg`. Some mail
 * apps attach them again to a reply (Proton Mail for Android, found
 * 2026-12-06). Kept, one would show in the next morning's Yesterday, come
 * back on that reply, and land on every day after, so they are not the
 * subscriber's files and are never kept. */
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const OUR_PHOTO_FILE = new RegExp(`^${UUID}\\.photo\\.jpg$`, 'i'),
  OUR_PHOTO_CID = new RegExp(`^${UUID}\\.photo@`, 'i');
export const ourPhoto = (p: Pick<MimePart, 'filename' | 'cid'>): boolean =>
  OUR_PHOTO_FILE.test(p.filename) || OUR_PHOTO_CID.test(p.cid);
/** The parts a reply carries as files: every attachment or non-text leaf
 * but the daily email's own photos coming back (`ourPhoto`). */
export function fileParts(part: MimePart): MimePart[] {
  return leaves(part).filter((p) => (p.disposition === 'attachment' || !p.type.startsWith('text/')) && !ourPhoto(p));
}
export function attachments(part: MimePart): AttachmentInfo[] {
  return fileParts(part).map((p) => ({ content_type: p.type, filename: p.filename, size: p.content.length }));
}
