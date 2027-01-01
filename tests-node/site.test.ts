/** The public pages (site/, drawn by web/src/site.tsx), built for real into a
 * temporary folder as the release builds them: each page is its own
 * indexable document under the app's CSP, the sitemap's dates hold for the
 * words they were set for, every link goes somewhere, every number is the
 * product's own, and nothing names an Easter egg or a secret badge. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  CHECKIN_NAME_MAX,
  MERGE_GAP_SECONDS,
  NAMED_PLACES_MAX,
  NAMED_PLACE_SPOTS_MAX,
  SAME_PLACE_METRES
} from '../packages/domain/check-ins.ts';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DomUtils, parseDocument } from 'htmlparser2';
import { build } from 'vite';
import { MAX_PAUSE_DAYS } from '../packages/backend/accounts.ts';
import { MAX_FILES, MAX_UPLOAD } from '../packages/backend/media.ts';
import { NEARBY_MAX } from '../packages/backend/places.ts';
import { TILES_A_DAY } from '../packages/backend/maps.ts';
import { MAX_A_DAY, MINUTES_A_DAY } from '../packages/backend/transcribe.ts';
import { FORM_SECONDS, UPLOADS_A_DAY, UPLOAD_BYTES_A_DAY } from '../packages/backend/uploads.ts';
import {
  TOKEN_EXPIRY,
  TOKEN_NAME_MAX,
  TOKENS_MAX,
  V1_LIMITS,
  V1_RECEIPT_SECONDS,
  V1_UPCOMING_MAX
} from '../packages/backend/tokens.ts';
import { LOGIN_TTL, SESSION_IDLE, SESSION_MAX } from '../packages/backend/auth.ts';
import { SCOPES as GRANTED } from '../packages/backend/oauth.ts';
import {
  BUILDS_A_DAY,
  COMMENTARY_DAYS,
  COMMENTARY_PER_RELEASE,
  COMMENTARY_TRIES_A_DAY,
  MAX_PHOTOS,
  PAGE_SIZES
} from '../packages/book/limits.ts';
import { BADGES } from '../packages/domain/badges.ts';
import { SCREENSHOTS_MAX } from '../packages/domain/feedback.ts';
import { MAX_NOTE, WEB_NOTES_A_DAY } from '../packages/domain/notes.ts';
import { SEARCH_DAYS } from '../packages/domain/search.ts';
import { MAX_TAG, MAX_TAGS } from '../packages/domain/tags.ts';
import { PINS_MAX, RECENT_DAYS, RECENT_MAX } from '../packages/backend/tag-row.ts';
import { UPCOMING_MAX, UPCOMING_SHOWN } from '../packages/domain/upcoming.ts';
import { DOTS, PHOTOS_AN_EMAIL, PHOTOS_A_DAY } from '../packages/mail/compose.ts';
import { MAX_INLINE_BYTES, MAX_INLINE_FILES } from '../server/mcp/files.ts';
import { ME_DAYS, RANGE_DAYS_MAX, REMINDER_DAYS_MAX, V1_BODY, V1_ERRORS, V1_ROUTES } from '../server/mcp/v1.ts';
import { FEATURES } from '../web/src/lib/features.ts';
import { shareTags } from '../web/src/lib/share-card.ts';
import { API_PAGES, ORIGIN, SCOPES, readPages, sitemapDates } from '../web/src/site-pages.ts';
import { LATE_NOTICES_A_DAY, REPLY_WINDOW } from '../workers/inbound.ts';

const out = await mkdtemp(join(tmpdir(), 'yvn-site-'));
test.after(() => rm(out, { recursive: true, force: true }));
await build({
  configFile: resolve('vite.config.ts'),
  logLevel: 'error',
  build: { outDir: out, emptyOutDir: true }
});
const pages = await readPages(),
  dates = await sitemapDates(),
  html = new Map(
    await Promise.all(
      pages.map(async (p) => [p.path, await readFile(join(out, p.path, 'index.html'), 'utf8')] as const)
    )
  ),
  front = await readFile(join(out, 'front.html'), 'utf8'),
  llms = await readFile(join(out, 'llms.txt'), 'utf8'),
  sitemap = await readFile(join(out, 'sitemap.xml'), 'utf8');

const docOf = (page: string) => parseDocument(page);
const one = (page: string, test: (e: { name: string; attribs: Record<string, string> }) => boolean) =>
  DomUtils.findOne(test, docOf(page).children);
/** The page's article, the words between the bar and the foot. */
const article = (page: string) => one(page, (e) => e.name === 'article')!;
const text = (node: Parameters<typeof DomUtils.textContent>[0]) =>
  DomUtils.textContent(node).replace(/\s+/g, ' ').trim();
/** The front page's drawn words, which the tour and the foot say. */
const frontApp = front.slice(front.indexOf('<div id="app">'), front.lastIndexOf('</div>', front.indexOf('</body>')));

/** What a page says to search: its title, its description and its words. */
function said(page: string) {
  const title = text(one(page, (e) => e.name === 'title')!),
    description = one(page, (e) => e.name === 'meta' && e.attribs.name === 'description')!.attribs.content!;
  return [title, description, text(article(page))].join('\n');
}
/** A page without its code: a recipe's block, and any bit of code with a
 * digit in it (`chmod 600`, `/v1/me`, an example time), which are literal,
 * not numbers the page claims. */
const literalsOut = (page: string) =>
  page.replace(/<pre>[\s\S]*?<\/pre>/g, '').replace(/<code>[^<]*\d[^<]*<\/code>/g, '');

test('site/ has the pages phases 1, 3 and 4 promised, and the API’s, and site/sitemap.json lists / and each of them', () => {
  assert.deepEqual(
    pages.map((p) => p.path),
    [
      '/how-it-works/',
      '/features/',
      '/guide/',
      '/guide/start/',
      '/guide/the-email/',
      '/guide/replying/',
      '/guide/address/',
      '/guide/photos-and-voice/',
      '/guide/places-and-map/',
      '/guide/tags-and-search/',
      '/guide/upcoming/',
      '/guide/badges/',
      '/guide/agents/',
      '/guide/book/',
      '/guide/export/',
      '/guide/pause-and-stop/',
      '/guide/delete/',
      '/guide/tokens/',
      '/guide/check-ins/',
      '/guide/api/',
      '/guide/api/basics/',
      '/guide/api/notes/',
      '/guide/api/archive/',
      '/guide/api/places/',
      '/guide/api/check-ins/',
      '/guide/api/upcoming/',
      '/guide/api/recipes/',
      '/guide/api/reference/',
      '/guide/api/clients/',
      '/guide/api/changelog/',
      '/guide/changelog/',
      '/faq/',
      '/privacy/',
      '/changelog/'
    ]
  );
  assert.deepEqual(Object.keys(dates), ['/', ...pages.map((p) => p.path)]);
});

test('each page’s <lastmod> is the day its words last changed, pinned to a hash of them', () => {
  for (const { path } of pages) {
    const hash = createHash('sha256')
      .update(said(html.get(path)!))
      .digest('hex');
    assert.equal(
      hash,
      dates[path]!.said,
      `${path} says something new. Set its "said" in site/sitemap.json to the hash above and its "lastmod" to ` +
        'the day (US Central) this change reaches the site.'
    );
    assert.match(dates[path]!.lastmod, /^\d{4}-\d{2}-\d{2}$/);
  }
});

test('sitemap.xml lists / and every page, in order, each with its pinned <lastmod> and nothing else', () => {
  const urls = Array.from(
    sitemap.matchAll(/<url>\n {4}<loc>([^<]+)<\/loc>\n {4}<lastmod>([^<]+)<\/lastmod>\n {2}<\/url>/g),
    (m) => [m[1], m[2]]
  );
  assert.deepEqual(
    urls,
    Object.entries(dates).map(([path, { lastmod }]) => [ORIGIN + path, lastmod])
  );
  assert.equal(sitemap.match(/<url>/g)?.length, urls.length);
});

test('each page is its own document: its own canonical and sharing card, indexable, one h1', () => {
  for (const [path, page] of html) {
    const url = ORIGIN + path;
    assert.ok(page.includes(`<link rel="canonical" href="${url}"/>`), path);
    assert.ok(page.includes(`<meta property="og:url" content="${url}"/>`), path);
    assert.doesNotMatch(page, /<meta[^>]*name="robots"/, path);
    assert.equal(page.match(/<h1[\s>]/g)?.length, 1, path);
    for (const [attribute, name, content] of shareTags())
      assert.equal(
        page.match(new RegExp(`<meta ${attribute}="${name}" content="([^"]*)"/>`, 'g'))?.length === 1 &&
          page.includes(`<meta ${attribute}="${name}" content="${content}"/>`),
        true,
        `${path}: ${name}`
      );
    assert.ok(text(one(page, (e) => e.name === 'title')!).endsWith(': Release Notes'), path);
  }
  assert.equal(new Set(pages.map((p) => p.title)).size, pages.length, 'each page has its own title');
});

test('the pages stay inside the CSP: their own files only, no inline script or style, never the app’s script', async () => {
  const assets = await readdir(join(out, 'assets'));
  for (const [path, page] of html) {
    assert.doesNotMatch(page, /<style|\sstyle=|\son[a-z]+=/i, path);
    const scripts = Array.from(page.matchAll(/<script([^>]*)>([^<]*)<\/script>/g));
    assert.equal(scripts.length, 1, path);
    const [, attrs, inline] = scripts[0]!;
    assert.equal(inline, '', path);
    assert.match(attrs!, /^ src="\/assets\/count-[0-9a-f]{10}\.js" defer=""$/, path);
    assert.doesNotMatch(page, /type="module"|modulepreload/, path);
    for (const [, src] of page.matchAll(/\s(?:src|href)="(\/assets\/[^"]+)"/g))
      assert.ok(assets.includes(src!.slice('/assets/'.length)), `${path}: ${src}`);
    // Nothing loads from elsewhere: every off-site address is a plain link.
    for (const [, tag, url] of page.matchAll(/<(\w+)[^>]*\s(?:src|href)="(https?:[^"]*)"/g))
      assert.ok(
        tag === 'a' || (tag === 'link' && page.includes(`<link rel="canonical" href="${url}"`)),
        `${path}: ${tag} ${url}`
      );
  }
});

test('the count script counts the page as the app does, and nothing else', async () => {
  const name = /\/assets\/(count-[0-9a-f]{10}\.js)/.exec(html.get('/faq/')!)![1]!,
    code = await readFile(join(out, 'assets', name), 'utf8');
  assert.match(code, /https:\/\/tinylytics\.app\/collector\//);
  assert.match(code, /credentials:"omit"/);
  assert.match(code, /location\.pathname/);
  assert.doesNotMatch(code, /document\.cookie|location\.search\b(?!\)\.get\("tiny_ignore"\))/);
});

/** Every address the app answers: main.tsx's pages. */
const routes = async () => {
  const source = await readFile(resolve('web/src/main.tsx'), 'utf8');
  return new Set(['/', ...Array.from(source.matchAll(/page\('(\/[a-z-]+)'/g), (m) => `${m[1]}/`)]);
};

test('every internal link goes to a built page or file, or to a page of the app', async () => {
  const app = await routes(),
    sources: [string, string[]][] = [
      ...[...html].map(
        ([path, page]) => [path, Array.from(page.matchAll(/\shref="([^"]*)"/g), (m) => m[1]!)] as [string, string[]]
      ),
      ['front.html', Array.from(frontApp.matchAll(/\shref="([^"]*)"/g), (m) => m[1]!)],
      [
        'llms.txt',
        Array.from(llms.matchAll(/https:\/\/notes\.yourversionnumber\.com(?:[^\s)`]*[^\s)`.,])?/g), (m) => m[0])
      ]
    ];
  let checked = 0;
  for (const [from, hrefs] of sources)
    for (const href of hrefs) {
      const local = href.startsWith(ORIGIN) ? href.slice(ORIGIN.length) || '/' : href;
      if (!local.startsWith('/')) continue;
      checked++;
      const path = local.replace(/[?#].*$/, '');
      // The endpoints llms.txt names: MCP for agents, and the API for scripts and apps.
      if (path === '/mcp' || path === '/v1' || path.startsWith('/v1/')) continue;
      const built = /\.[a-z0-9]+$/.test(path) ? existsSync(join(out, path)) : existsSync(join(out, path, 'index.html'));
      assert.ok(built || app.has(path), `${from} links ${href}, which is no page`);
      if (path.startsWith('/guide/')) assert.ok(built, `${from} links ${href}, a guide page not written yet`);
    }
  assert.ok(checked > 40);
});

test('every feature has its guide page, /features/ links each, and /guide/ links every guide page', () => {
  const links = (path: string) => new Set(Array.from(html.get(path)!.matchAll(/\shref="([^"]*)"/g), (m) => m[1]!));
  const features = links('/features/'),
    guide = links('/guide/');
  for (const { features: list } of FEATURES)
    for (const f of list) {
      assert.ok(html.has(f.guide), `${f.head} links ${f.guide}, which is no page`);
      assert.ok(features.has(f.guide), `/features/ doesn’t link ${f.guide}`);
    }
  for (const { path } of pages.filter((p) => p.path.startsWith('/guide/') && p.path !== '/guide/'))
    assert.ok(guide.has(path), `/guide/ doesn’t link ${path}`);
});

test('the front page’s tour draws lib/features.ts, every feature it shows in order', () => {
  const tour = text(parseDocument(frontApp));
  let at = 0;
  for (const { head, features } of FEATURES)
    for (const f of features.filter((f) => f.tour !== false)) {
      const said = `${f.head} ${f.line}`,
        found = tour.indexOf(said, at);
      assert.ok(found > at, `${head}: the tour doesn’t say "${said}" in order`);
      at = found;
    }
  for (const f of FEATURES.flatMap((g) => g.features).filter((f) => f.tour === false))
    assert.ok(!tour.includes(f.head), `the tour shows "${f.head}", which lib/features.ts leaves out of it`);
});

test('the front page’s foot links each public page', () => {
  for (const { path } of pages.filter((p) => !p.path.startsWith('/guide/') || p.path === '/guide/'))
    assert.ok(frontApp.includes(`href="${path}"`), path);
});

/** Each number the pages and llms.txt say, as the phrase that says it, made
 * from the constant the product keeps it in. */
async function checkedPhrases() {
  const template = await readFile(resolve('infra/template.yaml'), 'utf8'),
    versions = Number(/- Id: expire-old-versions\n(?: {12}.*\n)*? {14}NoncurrentDays: (\d+)\n/.exec(template)![1]),
    contract = await readFile(resolve('server/mcp/contract.ts'), 'utf8'),
    perCall = Number(/name: 'upcoming_save',[\s\S]*?maxItems: (\d+),/.exec(contract)![1]);
  return [
    `${REPLY_WINDOW / 3600} hours`,
    `up to ${LATE_NOTICES_A_DAY} of those a day`,
    `${MAX_NOTE.toLocaleString('en-US')} characters`,
    `${LOGIN_TTL / 60} minutes`,
    `${SESSION_IDLE / 86400} days from your last visit`,
    `${SESSION_MAX / 86400} days from when you signed in`,
    `Signing in lasts ${SESSION_MAX / 86400} days at most`,
    `${DOTS} dots`,
    `up to ${PHOTOS_A_DAY} for a day and ${PHOTOS_AN_EMAIL} in all`,
    `up to ${UPCOMING_SHOWN} at a time`,
    `up to ${COMMENTARY_PER_RELEASE} books a release`,
    `${PAGE_SIZES[0].replace('x', ' by ')} inches`,
    `up to ${SCREENSHOTS_MAX} screenshots`,
    `1 to ${MAX_PAUSE_DAYS} days`,
    `within ${versions} days`,
    `at most ${MAX_INLINE_FILES} files and ${MAX_INLINE_BYTES / 1024 / 1024} MB a call`,
    `up to ${MAX_FILES} files`,
    `${MAX_UPLOAD / 1024 / 1024} MB a file`,
    `up to ${MAX_A_DAY} recordings a day and ${MINUTES_A_DAY} minutes of them`,
    `up to ${MINUTES_A_DAY} minutes of recordings a day, beside the ${MAX_A_DAY} recordings`,
    `up to ${MAX_TAG} characters`,
    `at most ${MAX_TAG} characters`,
    `has up to ${MAX_TAGS}. `,
    `Up to ${MAX_TAGS}, each`,
    `up to ${MAX_TAGS} of them`,
    `last ${RECENT_DAYS} days`,
    `up to ${PINS_MAX} tags`,
    `next ${ME_DAYS} days`,
    `up to ${TOKEN_NAME_MAX} characters`,
    `in ${TOKEN_EXPIRY['90d']! / 86400} days`,
    `up to ${TOKENS_MAX} tokens`,
    `${V1_BODY / 1024} KB`,
    `for ${V1_RECEIPT_SECONDS / 86400} days`,
    `add ${V1_LIMITS.create} notes`,
    `${V1_LIMITS.change} other changes`,
    `${V1_LIMITS.reads.toLocaleString('en-US')} times`,
    `save Upcoming ${V1_LIMITS.upcoming} times`,
    `name ${V1_LIMITS.here} spots`,
    `report ${V1_LIMITS.checkin.toLocaleString('en-US')} check-ins`,
    `look up ${V1_LIMITS.lookups} check-ins`,
    `within ${SAME_PLACE_METRES} m`,
    `within ${MERGE_GAP_SECONDS / 60} minutes`,
    `up to ${CHECKIN_NAME_MAX} characters`,
    `up to ${NAMED_PLACES_MAX} names`,
    `up to ${NAMED_PLACE_SPOTS_MAX} spots`,
    `within ${FORM_SECONDS / 60} minutes`,
    `${UPLOADS_A_DAY} files and ${UPLOAD_BYTES_A_DAY / 1024 ** 3} GB a day`,
    `past the day’s ${UPLOADS_A_DAY}`,
    `up to ${BUILDS_A_DAY} books and zips a day`,
    `fails ${COMMENTARY_TRIES_A_DAY} times in a day`,
    `up to ${WEB_NOTES_A_DAY} notes a day on the web`,
    `up to ${TILES_A_DAY.toLocaleString('en-US')} pieces of the map a day`,
    `up to ${NEARBY_MAX} businesses`,
    `up to ${V1_UPCOMING_MAX} dates a request`,
    `up to ${REMINDER_DAYS_MAX} days ahead`,
    `reads up to ${RANGE_DAYS_MAX} days`,
    `up to ${RECENT_MAX} recent ones`,
    `newest ${SEARCH_DAYS} days`,
    `up to ${UPCOMING_MAX} dates`,
    `up to ${perCall} dates a call`,
    `up to ${MAX_PHOTOS.toLocaleString('en-US')} photos`,
    `up to a year (${COMMENTARY_DAYS} days)`
  ];
}

test('every number on the pages and in llms.txt is the product’s own', async () => {
  const phrases = await checkedPhrases(),
    used = new Set<string>();
  for (const [from, words] of [
    // The reference and changelog are drawn from the API's own description, built from the
    // constants, so it has nothing to check.
    ...[...html]
      .filter(([path]) => path !== '/guide/api/reference/' && path !== '/guide/api/changelog/')
      .map(([path, page]) => [path, said(literalsOut(page))] as const),
    ['llms.txt', llms] as const
  ]) {
    let left = words;
    // An API error, said beside its HTTP status: rate_limited (429).
    for (const [code, status] of Object.entries(V1_ERRORS)) left = left.replaceAll(`${code} (${status})`, '');
    // A worked example: 5.2.113 is 52 years and 113 days, said beside it.
    for (const [phrase, years, days] of left.matchAll(/(\d+) years and (\d+) days/g)) {
      const version = `${Math.floor(Number(years) / 10)}.${Number(years) % 10}.${days}`;
      assert.ok(left.includes(version), `${from}: "${phrase}" is said without ${version}`);
      left = left.replace(phrase, '');
    }
    // Membership's one figure, said as the front page's tour says it.
    if (left.includes('100% to a nonprofit')) {
      assert.ok(frontApp.includes('100% to a nonprofit'), `${from}: the tour no longer says 100%`);
      left = left.replaceAll('100% to a nonprofit', '');
    }
    for (const phrase of phrases)
      if (left.includes(phrase)) {
        used.add(phrase);
        left = left.replaceAll(phrase, '');
      }
    // A badge's own name, like i18n, said as packages/domain/badges.ts names it.
    for (const { name } of BADGES.filter((b) => !b.secret && /\d/.test(b.name))) left = left.replaceAll(name, '');
    // The changelogs' dates: each release's day, and the launch's.
    if (from === '/changelog/' || from === '/guide/changelog/')
      left = left.replace(
        /\b(?:January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}(?:, 20\d{2})?\b/g,
        ''
      );
    left = left
      .replace(/\/v1\b/g, '') // the API's address
      .replace(/\b\d+\.\d+\.\d+\b/g, '') // versions, which are examples
      .replace(/#[a-z][a-z0-9-]*/g, ''); // a hashtag's example
    const stray = /[^\n]{0,40}\d[^\n]{0,40}/.exec(left);
    assert.equal(stray, null, `${from} says a number no constant checks: "${stray?.[0]}"`);
  }
  // Each phrase is said somewhere, so none is left to drift.
  assert.deepEqual(
    phrases.filter((p) => !used.has(p)),
    []
  );
});

test('the API pages name every /v1 request and every error with its status, and the tokens page each expiry', () => {
  const reference = text(article(html.get('/guide/api/reference/')!)),
    basics = text(article(html.get('/guide/api/basics/')!)),
    topics = ['basics', 'notes', 'archive', 'places', 'check-ins', 'upcoming']
      .map((page) => text(article(html.get(`/guide/api/${page}/`)!)))
      .join('\n');
  for (const route of V1_ROUTES) {
    assert.ok(reference.includes(`${route.method} ${route.template}`), route.name);
    assert.ok(topics.includes(`${route.method} ${route.template}`), route.name);
  }
  for (const [code, status] of Object.entries(V1_ERRORS)) assert.ok(basics.includes(`${code} (${status})`), code);
  assert.deepEqual(Object.keys(TOKEN_EXPIRY), ['90d', '1y', 'never']);
  assert.equal(TOKEN_EXPIRY['1y'], 365 * 86400);
  assert.ok(text(article(html.get('/guide/tokens/')!)).includes('in 90 days, in a year, or never'));
});

test('the API’s row of links is every page under /guide/api/, in the sitemap’s order, and each has it', () => {
  const ours = pages.map((page) => page.path).filter((path) => path.startsWith('/guide/api/'));
  assert.deepEqual(
    API_PAGES.map(([path]) => path),
    ours
  );
  for (const path of ours) assert.ok(html.get(path)!.includes('class="doc-section"'), path);
  assert.equal(html.get('/guide/tokens/')!.includes('class="doc-section"'), false);
});

test('the API changelog and its feed say every version, newest first', async () => {
  const spec = JSON.parse(await readFile('contracts/api-surface.json', 'utf8')),
    changes = spec.info['x-changes'] as { version: string; date: string; summary: string }[],
    page = html.get('/guide/api/changelog/')!,
    feed = await readFile(join(out, 'guide/api/changelog.xml'), 'utf8');
  assert.equal(changes[0]!.version, spec.info.version);
  assert.deepEqual(
    Array.from(page.matchAll(/<h2 id="([0-9-]+)">/g), (m) => m[1]),
    changes.map((c) => c.version.replace(/\./g, '-'))
  );
  assert.deepEqual(
    Array.from(feed.matchAll(/<title>([0-9.]+)<\/title>/g), (m) => m[1]),
    changes.map((c) => c.version)
  );
  // Escaped, so a change that names a `<token>` can't break a reader.
  assert.ok(!/<content type="text">[^<]*<[^/]/.test(feed));
  assert.ok(feed.includes(`<updated>${changes[0]!.date}T00:00:00Z</updated>`));
  assert.ok(page.includes('href="/guide/api/changelog.xml"'));
});

test('one link gives an agent the whole API: how to act, every request, what changed, the guide', async () => {
  const spec = JSON.parse(await readFile('contracts/api-surface.json', 'utf8')),
    guide = await readFile(join(out, 'guide/api/llms.txt'), 'utf8');
  assert.ok(guide.startsWith('# Release Notes API\n'));
  assert.ok(guide.includes(`API version ${spec.info.version}.`));
  for (const route of V1_ROUTES) assert.ok(guide.includes(`\`${route.method} ${route.template}\``), route.name);
  assert.ok(guide.includes(`**${spec.info['x-changes'][0].version}**`));
  for (const [path] of API_PAGES) {
    if (path === '/guide/api/reference/' || path === '/guide/api/changelog/') continue;
    assert.ok(guide.includes(`\n## ${pages.find((p) => p.path === path)!.title}\n`), path);
  }
  assert.ok(guide.includes('\n### Your first note\n'));
  assert.ok(guide.includes('\n## API tokens\n'));
  // Links work from wherever the file was read, code stays as it was written, and
  // no heading in it passes for the file's own title.
  assert.ok(!/\]\(\//.test(guide), 'a link with no address');
  assert.ok(guide.includes('curl https://notes.yourversionnumber.com/v1/notes'));
  let code = false;
  const titles = guide.split('\n').filter((line) => {
    if (line.startsWith('```')) code = !code;
    return !code && line.startsWith('# ');
  });
  assert.deepEqual(titles, ['# Release Notes API']);
  // Each place that points at it.
  assert.ok(llms.includes(`${ORIGIN}/guide/api/llms.txt`));
  assert.ok(llms.includes(`${ORIGIN}/guide/api/changelog/`));
  assert.ok(html.get('/guide/api/')!.includes(`${ORIGIN}/guide/api/llms.txt`));
  assert.ok(html.get('/guide/api/')!.includes('rel="alternate" type="text/plain"'));
  assert.ok(String(spec.info.description).includes('/guide/api/llms.txt'));
});

test('the reference spells out every object, one made of others too', () => {
  const reference = html.get('/guide/api/reference/')!,
    said = text(article(reference));
  assert.ok(!said.includes('It is any.'));
  // Upcoming is made of two schemas, and a client needs these two to change one.
  const upcoming = reference.slice(reference.indexOf('<h3 id="upcoming"'));
  for (const field of ['id', 'revision', 'title']) assert.ok(upcoming.includes(`<code>${field}</code>`), field);
});

test('no page has two headings with one id, and the reference links only to its own', () => {
  for (const [path, page] of html) {
    const ids = Array.from(page.matchAll(/<h[23] id="([^"]*)"/g), (m) => m[1]!);
    assert.equal(new Set(ids).size, ids.length, path + ': ' + ids.filter((id, i) => ids.indexOf(id) !== i).join(', '));
  }
  const reference = html.get('/guide/api/reference/')!,
    ids = new Set(Array.from(reference.matchAll(/ id="([^"]*)"/g), (m) => m[1]!));
  for (const [, to] of reference.matchAll(/href="#([^"]*)"/g)) assert.ok(ids.has(to!), to);
});

test('llms.txt names each page and the MCP address, and each scope the server grants', () => {
  assert.match(llms, /^# Release Notes\n\n> /);
  for (const page of pages)
    assert.ok(llms.includes(`- [${page.title}](${ORIGIN}${page.path}): ${page.description}`), page.path);
  assert.ok(llms.includes(`${ORIGIN}/mcp`));
  assert.ok(llms.includes(`${ORIGIN}/v1/openapi.json`) && llms.includes(`${ORIGIN}/guide/api/`));
  assert.deepEqual(SCOPES.map(([scope]) => scope).sort(), [...GRANTED].sort());
  for (const [scope] of SCOPES) assert.ok(llms.includes(`- \`${scope}\`: `), scope);
});

test('no page, front-page tour or llms.txt names an Easter egg or a secret badge', () => {
  const secret = BADGES.filter((b) => b.secret).map((b) => b.name);
  assert.ok(secret.length >= 5);
  const banned = [
    /\/man\b/,
    /RTFM/i,
    /developer mode/i,
    /teapot/i,
    /status code/i,
    /\b(tap|click|press)\w* (\w+ ){0,3}(times|in a row)\b/i,
    ...secret.map((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/[’']/g, "['’]")}\\b`))
  ];
  for (const [from, words] of [
    ...[...html].map(([path, page]) => [path, page] as const),
    ['front.html', frontApp] as const,
    ['llms.txt', llms] as const
  ])
    for (const pattern of banned) assert.doesNotMatch(words, pattern, `${from}: ${pattern}`);
});
