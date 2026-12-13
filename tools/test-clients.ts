/** Runs only against a fresh in-memory server on loopback. No account,
 * credential, bucket or other service is needed. */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { main } from './dev-server.ts';

async function test(client: string) {
  if (client !== 'ios' && client !== 'android') throw new Error('Choose ios or android');
  const ios = client === 'ios',
    cwd = resolve(process.env.CLIENT_ROOT ?? '../changelog-' + client);
  const vectors = ios
    ? 'ChangelogKit/Tests/ChangelogKitTests/tag-vectors.json'
    : 'kit/src/test/resources/tag-vectors.json';
  if (!readFileSync(resolve(cwd, vectors)).equals(readFileSync('contracts/tag-vectors.json')))
    throw new Error('Different tag vectors: ' + client);
  const port = ios ? 18917 : 18918;
  const url = 'http://localhost:' + port;
  for (const extra of [null, 'notes:read', 'notes:all'] as const) {
    console.log(client, extra ?? 'own notes');
    let token = '';
    const server = await main(['--port', String(port), '--fake-places', '--fake-links'], {
      extra,
      ready: (t) => {
        token = t;
      }
    });
    if (!server || !token) throw new Error('No sandbox');
    try {
      if (!server.listening) await once(server, 'listening');
      const result = await fetch(url + '/v1/notes', {
        method: 'POST',
        headers: {
          Connection: 'close',
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          'User-Agent': 'Changelog/1.0 (fixture)'
        },
        body: JSON.stringify({ text: '**Lake** walk', markup: 'rich' })
      });
      if (result.status !== 201) throw new Error('Rich fixture refused ' + result.status);
      const { note } = (await result.json()) as { note: { date: string; id: string } };
      const args = ios
        ? ['test', '--package-path', 'ChangelogKit', '--filter', 'DevServerTests']
        : ['--no-daemon', ':kit:test', '--tests', '*DevServerTest', '--rerun-tasks'];
      const run = spawn(ios ? 'swift' : './gradlew', args, {
        cwd,
        stdio: 'inherit',
        env: {
          ...process.env,
          CHANGELOG_DEV_TOKEN: token,
          CHANGELOG_DEV_URL: url,
          CHANGELOG_RICH_ID: note.id,
          CHANGELOG_RICH_DATE: note.date
        }
      });
      const [code] = await once(run, 'close');
      if (code !== 0) throw new Error(client + ' failed for ' + (extra ?? 'own notes'));
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  }
}
const clients = process.argv.slice(2);
for (const client of clients.length ? clients : ['ios', 'android']) await test(client);
