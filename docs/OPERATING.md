# Operating Release Notes

How to run the product day to day. `AGENTS.md` has the rules these steps
follow; where a step needs Jamie's go, that rule is there too.
`infra/NATIVE-WEB.md` is how a release works and how to roll one back.

## Deploying

- **From GitHub** (the normal path): merging to main deploys it. `deploy`
  (`.github/workflows/deploy.yml`) follows each green `validate` push run on
  main. It builds the bundle in a job with no credentials or token
  permissions (`scripts/build-release.sh`), then runs `scripts/release.sh` as
  `ReleaseNotesGitHubDeploy` through OIDC: the code uploaded, the build's
  new web files staged beside the live ones, one stack update that takes
  every function and endpoint to the commit, the endpoint
  grants confirmed, the web app synced, IndexNow told which public pages
  changed (a failure only warns; `infra/NATIVE-WEB.md`), then the probe. Every merge releases
  everything, in about five minutes. "Run workflow" on main releases main's
  tip again. Runs share the `production-deploy` concurrency group (never
  cancelled; a newer waiting run replaces an older waiting one) and refuse
  unless main is still the commit they built. The `production` environment
  has no reviewers but admits only main, and the deploy role trusts only its
  OIDC subject. The role ARN is the environment secret
  `RELEASE_DEPLOY_ROLE_ARN` (the deploy stack's `DeployRoleArn` output), so
  the public log masks it.
- **Rolling back** is reverting the merge (`infra/NATIVE-WEB.md`). A failed
  stack update rolls itself back; a failed probe leaves the release live and
  the run red, so read it and revert.
- **From the Mac**: `./deploy.sh` (cloud-engineer profile, us-east-1) is for
  the admin id, the Turnstile mode, the code bucket's and receipt rule set's
  first setup, and GitHub being down. It runs from a clean checkout of
  `origin/main` with a green `validate` run by GitHub Actions and refuses
  anything else. `--break-glass` is for GitHub being down, never a red check:
  it skips only the fetch and the check lookups, so HEAD must still be a clean
  checkout of `origin/main` as last fetched. It builds a bundle from a
  `git archive` of HEAD with `scripts/build-release.sh` (`npm run verify`
  again, the web app, the code zips), so nothing git ignores goes in and a
  failed build stops the deploy, then hands it to `scripts/release.sh`. Their
  comments have the rest (the code bucket, cache lifetimes, the
  invalidation). A Mac build zips the same files with different bytes than
  the Linux runner, so its zips are new keys; that is harmless.
- **The admin id** (`AdminUserId`, product updates):
  `./deploy.sh --admin-user-id=ID` (an explicit empty id disables `/admin/`).
  The Turnstile mode works the same way (Turnstile, below). Every other
  release keeps both as they are.

## Node, tests and the local harness

- **Node 24** everywhere (`.node-version`, the workflows; `engines` says 24
  or later). This Mac's default `node` is newer, so put Homebrew's
  `/opt/homebrew/opt/node@24/bin` first on PATH for npm here; `deploy.sh`
  does that itself and refuses any other major. Moving to a new major
  changes all of those together, with `@types/node`.
- Tests and builds: `npm ci --ignore-scripts`, then `npm run verify`
  (format, lint, browser and server types, unit tests, both builds).
  `npm run test:server` runs Node's test suite alone. Pinned
  `pipx run --spec cfn-lint==1.57.2 cfn-lint infra/template.yaml infra/github-deploy-role.yaml infra/backup.yaml`
  checks CloudFormation; Python is a dependency of this linter, not an
  application runtime. `sh scripts/test-workflows.sh` checks the workflows.
- Locally: `npm run build`, then
  `node --import tsx tools/dev-server.ts --fake-places --fake-links`. It
  serves `dist/web` and the real Hono HTTP/MCP API against in-memory fakes,
  captures mail at `/dev-mail/`, and starts with fictional ada@example.com.
  It serves `/v1` too, and prints an API token for that account at start
  (`curl -H "Authorization: Bearer rn_..." localhost:8790/v1/me`), the
  sandbox for Changelog and any other client (docs/API.md).
  Fake places/weather and link titles prevent external fetches.
  `--dayone ZIP` imports into those fakes first. For hot reload, start it
  with `--port 8790`, then `npm run dev` (Vite on 5173, forwarding `/api` and
  development routes). `/dev-runtime/` identifies the harness; Playwright
  starts its own, never reusing another server.
- Browser tests: `e2e/` drives sign-up in Chromium against the dev server,
  reading sign-in codes and links from its `/dev-mail/`. Locally:
  `npx playwright install chromium` once, then `npm run e2e` (it builds
  first). The expected number comes from `/api/sample`, never a fixed
  string. The dev server's sign-in limits still apply (20 emails an hour
  from one network), so `--repeat-each` past about 4 trips them. On GitHub
  the `e2e` workflow runs on PRs that change `web/` or `e2e/`, on the `e2e`
  label and by hand (`AGENTS.md`, Testing).

## Operator tools

All run with node@24 on PATH and the cloud-engineer profile. The ones that
write need Jamie's go for a live run (`AGENTS.md`, Operating).

- Send someone today's email now, outside their window: invoke the sender
  with `{"send_now": "<user id>"}` (add `"dry_run": true` first to see it).
  Still once per local day; never fake the clock with `now` to do it.
- The one-off fill-ins for notes from before a feature (media, link
  titles, weather, tags) and the badges baseline ran and were removed on
  2026-11-09, as was `tools/read-notes.ts` (the web app reads notes). A
  later badge that should stay quiet for what was earned before it ships
  can bring the baseline back from git
  (`git log --diff-filter=D -- tools/badges-baseline.ts`), dry run first.
- Thumbnails for photos kept before they existed: invoke the describe
  function with `{"thumbs_all": "*", "dry_run": true}` (or one user id) to
  count them; the real run drops `dry_run`. It hands itself on near its
  time limit and skips any photo that has one.
- Feedback (docs/WEB-APP.md, Feedback): `node --import tsx tools/feedback.ts list [--all]`
  prints the waiting items (every item with `--all`), newest first, by
  account id, never address; `show OWNER ID [--screenshots DIR]` prints one
  and saves its screenshots (mode 0600) to DIR, or to a new temporary
  directory, never into the repo. `answer OWNER ID --status answered|needs_info|done --text TEXT`
  is a dry run; `--write` appends the answer and emails the filer once while
  their account is active. Each `--write` is a live write; answering has
  Jamie's standing go (AGENTS.md, Feedback), so run the dry run and then
  write without asking.
- One row per subscriber (address, state, sign-up day, send time, last
  email, last note, notes, 30-day reply rate):
  `node --import tsx tools/subscribers.ts`. Reads keys and a few fields,
  never note text; it prints addresses, so its output stays on this Mac.
  The monthly counts: `node --import tsx tools/tally.ts`. Both read only.
- Day One imports: `node --import tsx tools/import-dayone.ts EMAIL ZIP...`
  prints what an import would do, as counts (`--plan-out` to a folder
  outside the repo for the full plan, note text included;
  `--weather-sample N` to check the weather archive for N days). `--write`
  imports through the Node AWS SDK.

## Turnstile

- **Live is in `enforce`** (2026-12-24, Jamie's approval). A person who says
  they can't sign in may be held by the check: their page says why. Going
  back is `./deploy.sh --turnstile-mode=observe`.
- Set it from the Mac, as the admin id is: `./deploy.sh --turnstile-mode=enforce`
  (or `observe`, `off`, `default` to clear it back to the code's default).
- Read the observe numbers in Logs Insights on the web function's log group:
  `filter message.event = "turnstile" | stats count() by message.result, message.mode, message.codes`
  (add `| filter message.result != "pass"` to see what enforce would refuse).
  Why a page sent no token:
  `filter message.event = "turnstile" and message.result = "missing" | stats count() by message.client_reason`.
  Enforce once `missing` from real people (a sign-in code verified right
  after) is near zero. The function logs JSON under `message`, so a bare
  `event` matches nothing.
- `client_reason` is one of `script-blocked`, `script-empty`,
  `loading-timeout`, `unsupported`, `error:<code>`, `solving-timeout`,
  `no-slot` or `no-widget` (the mode is off) (`web/src/lib/turnstile.ts`);
  `interactive-timeout` was retired on 2026-12-02, when the page stopped
  timing out a checkbox. `client_wait_ms` beside it changed meaning on
  2026-12-02: it was how long a press waited for a token; it is now how
  long the widget held the button from the form being drawn (or the widget
  being reset) until a token or a stated failure freed it.
- `codes` holds Cloudflare's siteverify codes, plus our own:
  `hostname-mismatch` and `action-mismatch` (Cloudflare said success, but for
  a host other than notes.yourversionnumber.com or an action other than
  `signin`: a `fail`), `token-other-address`, `token-used-up`,
  `token-expired` (the kept verdict), and `secret-lookup`, `http-<status>` or
  a timeout name (an `error`). Cloudflare's `internal-error` is an `error`
  too, so it goes ahead in every mode (Jamie: "I'll accept risk when
  Cloudflare is down").
- `client` says which kind of caller sent the request: `page` (the current
  sign-in page, which the apps and the MCP consent flow open too),
  `old-page` (a tab still running page code from 2026-10-14 to 10-20),
  `browser` (no page fields, but a browser's `Sec-Fetch-Site`) or `script`
  (neither). `fetch_site` is that header (`same-origin`, `same-site`,
  `cross-site`, `none` or `other`). Like the reason, both are logged and
  never trusted. Who sent the token-less requests:
  `filter message.event = "turnstile" and message.result = "missing" | stats count() by message.client, message.fetch_site, message.client_reason`.
- Since 2026-12-02 the button follows the widget (`docs/WEB-APP.md`, Front
  end): held until a token, a check that can't run said before any press,
  and only in `observe` (the page asks `GET /api/auth/turnstile`) a request
  without a token. In `enforce` a person whose check can't run sees why and
  sends nothing, so the log no longer shows their `missing`. After a
  Cloudflare error that a retry can mend, Cloudflare retries every two
  seconds (`retry: 'auto'`) and the button stays held.
- The widget is "Release Notes sign-in" (managed, site key
  `0x4AAAAAAFW0y7cvQQshNAwH`, public, domain notes.yourversionnumber.com),
  made with the `cf` CLI. One token serves one address for five minutes and
  three uses (`TURNSTILE#`). The page loads Cloudflare's script once the
  email form is drawn; tests and e2e stub it
  (`e2e/turnstile-stub.mjs`).

## Runtime secret

The credentials live in one Secrets Manager secret,
`yvn-release-notes-runtime` (stack parameter `RuntimeSecretName`), a JSON
object of `ANTHROPIC_API_KEY` (the describer, and the export worker for a
book's commentary) and `TURNSTILE_SECRET_KEY` (the web function), as the Librarian keeps `weekly-thing-librarian-runtime`. Jamie
keeps it by hand in the console: the stack does not own it and no deploy
writes it. Rotate a key by editing the secret: Turnstile picks a new value up
when a container starts (an empty one is looked for again every five
minutes, and until then every check records `unconfigured` and goes ahead);
the describer reads it on each run, and the export worker for each book
with commentary.

The Weekly Thing gate needs no key: the web function asks the Librarian's
public `/auth` (`https://librarian.thingelstad.com/auth`, `source:
release-notes`). It logs `weekly-thing` with the standing on each lookup,
`weekly-thing-error` with the Librarian's status when one fails (sign-up
then goes ahead), and `weekly-thing-subscribe` with its outcome (`added`,
`already`, `review`, `by-hand`) or `weekly-thing-subscribe-error`, never the
address. Subscribes are in the Librarian's ledger and its morning digest
names the `release-notes form`.

## Alarms, dashboards and failures

- Alarms go to SNS `yvn-release-notes-alarms`, which is subscribed to the
  sysadmin `projects-ops-alerts` queue. The queue's policy must list the
  topic. The stack has two alarms since 2026-11-03,
  `yvn-release-notes-failed-queue` and `yvn-release-notes-overdue`: the
  account keeps alarms only where someone acts on them, and the other ten
  (sender and MCP errors, the sign-in total, the inbound-failed queue's age
  and the web and MCP endpoints' errors and ceilings) were removed. Their
  numbers are still in Grafana and the logs.
- SQS `yvn-release-notes-failed` holds what gave up after its retries: a
  bounce or complaint the events function could not apply (the SNS message,
  address included, so it never goes to the ops queue), an inbound email
  still failing after two retries (the SES event: addresses and subject,
  never the body, which stays in `raw/`; it reaches here through SQS
  `yvn-release-notes-inbound-failed`, below) and a transcribe or describe stream batch
  (shard and sequence numbers only). Kept 14 days; alarm
  `yvn-release-notes-failed-queue` fires on anything in it. Apply a stuck
  bounce by hand; replay an inbound event, once its cause is fixed, by
  invoking the inbound function's `live` alias with
  `{"Records": [<the record>]}`. Then delete the message. Do not assume the
  owner heard: an inbound failure leaves a `failed` mail row in the activity
  log and one email, but a failure before the address named anyone, a
  stopped owner or a day's fourth notice leaves no email, and the first no
  row.
- SQS `yvn-release-notes-inbound-failed` holds inbound's failure records on
  their way to the failed queue. Inbound reads each, writes its failed row
  and notice (a timeout or crash has neither until then), and sends it on
  unchanged; three failed reads send it on unread. One that waits a quarter
  hour (its `ApproximateAgeOfOldestMessage`) means inbound is not reading
  it: check the `live` alias's event source mapping. No alarm watches it
  since 2026-11-03.
- The describe, transcribe and export functions each run at most two at
  once (reserved concurrency 2, 2026-10-09 audit). Throttled stream batches
  wait and are tried again without using up their retries, and throttled
  async events are tried for up to six hours, so a busy moment is slower,
  not lost.
- The dashboards are Grafana on Otto (https://otto.tail09aaf9.ts.net:10003,
  tailnet only): Release Notes for the sends and the plumbing, Release Notes
  product for use. otto-ops `scripts/build_grafana_dashboards.py` writes
  them; the stack owns no CloudWatch dashboard since 2026-11-02. They count
  stops and restarts from the web function's `{"event":"unsubscribe"}` (a
  link unsubscribe) and `{"event":"restart","reason":...}` lines, and
  bounces and complaints from the events function's `mail-event` lines. Alarm
  `yvn-release-notes-overdue` fires when anyone's email is over half an hour
  late for two quarter hours (census `Overdue`); a send time moved past
  today's window also trips it, for that day.
- Metric `ReleaseNotes/SignInTotalLimited` counts each time the hour's
  sign-in emails to addresses with no account (200, `LIMIT_TOTAL` in
  `packages/backend/auth.ts`) are used up, from the web function's
  `{"event":"mail-limited","limit":"total"}` log line (renaming it silently
  breaks the metric): nobody new can sign in until the hour turns, though
  members still can (2026-11-08). No alarm watches it since 2026-11-03.
  The narrower limits are checked first and a refused request counts
  against none, so reaching the total takes many networks.
- The distribution's access log is the log group
  `/yvn-release-notes/web-access`, kept 731 days: one JSON line per request
  with the method, status, bytes, timing, edge result and user agent, never
  the client's address, the query string (where OAuth codes travel) or the
  path (a calendar link is its token). Logs
  Insights: `` stats count() by `sc-status` ``.

## DNS

DNS for `yourversionnumber.com` is in Route 53, as code: every record is in
the zone stack in `~/Projects/projects-sysadmin`
(`config/dns-yourversionnumber-com-stack.yaml`; its `docs/DNS-MIGRATION.md`,
moved from Namecheap on 2026-10-27). Change a record there, never in the
console, and never ask Jamie to add one at Namecheap, which stays the
registrar only. Mail records (MX, SPF, DKIM, DMARC) change only with Jamie's
approval line. Read current values from DNS or the zone stack, never from
this repo.

- This stack needs the three DKIM CNAMEs (stack outputs `DkimRecord1-3`), an
  MX on the inbound subdomain to SES inbound, and an MX plus SPF on the MAIL
  FROM subdomain. DMARC is Jamie's own record. All were live on 2026-10-07.
- The root domain's mail is Jamie's Fastmail (MX, SPF and `fm1-3._domainkey`,
  2026-10-08): notes@, postmaster@ and abuse@ reach Jamie. It is separate
  from the stack's records; the root SPF stays Fastmail-only, since SES
  mail's SPF is checked on the MAIL FROM subdomain.
- The web app adds two records: the ACM validation CNAME for
  `notes.yourversionnumber.com` and `notes` CNAME to the stack output
  `WebDistributionDomain`. The certificate lives outside the stack (an
  in-stack one would hold every deploy until DNS validated); `deploy.sh`
  finds it once ACM says ISSUED and only then attaches the alias.

### Census monitoring cost

The sender still logs every count-only census each quarter hour. Only `Overdue`
is promoted to a custom metric for its delivery alarm; informational counts are
queried from the existing 90-day sender logs by the Grafana dashboards. This
stops publishing thirteen informational metric series without changing census
calculations or the sender schedule. Old metric history remains in CloudWatch;
the replacement charts cover the log retention window. Revert the change to
restore metric publication.

## Detached files

Web and API removals write a CLEANUP task in the same transaction as
the change to the note. Capture retries up to 20 tasks every quarter hour
on the sender schedule. The immediate attempt and scheduled retries are
safe to repeat. A task remains until all its keys have been removed.
Repeated `cleanup-pending` events warrant checking Capture and storage
permissions. Logs contain counts only. Never copy the keys to a ticket.

## Mobile compatibility

With the iPhone and Android repositories beside this checkout, run
`npm run test:clients`, or append `-- ios` or `-- android` for one.
The runner checks both copies of the tag vectors and exercises a fresh
loopback server for each scope, including a shared rich note. The CI
workflow pins reviewed client snapshots. Update the corresponding SHA
when a client changes its contract tests.
