// Repo cho test engine: dựng một lần rồi chép (`fixture`), và đẩy commit thẳng vào remote bare thay cho clone + add + commit + push.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export { fixture } from '../../adapters/git/test/template.ts';

const data = (text: string): string => `data ${Buffer.byteLength(text)}\n${text}\n`;

/** Đồng đội đẩy `commits` (mỗi phần tử là các file ghi đè của một commit) lên `branch` của remote bare; branch mới thì rẽ từ `main`. Trả sha cuối. */
export function pushCommits(bare: string, commits: readonly Record<string, string>[], branch = 'main'): string {
  const ref = `refs/heads/${branch}`;
  const file = path.join(bare, ...ref.split('/'));
  const from = fs.existsSync(file) ? ref : 'refs/heads/main';
  const stdin = commits.map((files, i) => [
    `commit ${ref}\ncommitter Đồng đội <mate@example.invalid> ${Math.floor(Date.now() / 1000)} +0000\n${data('đồng đội')}`,
    i === 0 ? `from ${from}^0\n` : '',
    ...Object.entries(files).map(([f, text]) => `M 100644 inline ${f}\n${data(text)}`),
  ].join('')).join('\n');
  execFileSync('git', ['fast-import', '--quiet'], { cwd: bare, input: stdin, stdio: ['pipe', 'ignore', 'pipe'] });
  return fs.readFileSync(file, 'utf8').trim();
}
