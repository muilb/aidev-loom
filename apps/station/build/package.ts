// Bản cài trạm (F17 plan §7, T-17-42): một file nén cho hệ đang build, có trạm đã gộp, better-sqlite3 đúng hệ và chính `node` đang chạy.
// Nén bằng `tar` có sẵn của hệ điều hành: Windows ra `.zip`, Linux ra `.tar.gz`.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';

const ROOT = path.resolve(import.meta.dirname, '..');
const REPO = path.resolve(ROOT, '..', '..');
const WINDOWS = process.platform === 'win32';
const TARGET = `${process.platform}-${process.arch}`;
if (!['win32-x64', 'linux-x64'].includes(TARGET)) throw new Error(`Bản cài trạm chỉ có cho Windows x64 và Linux x64 (NFR-07), máy này là ${TARGET}`);

export const DIST = path.join(ROOT, 'dist');
export const PACKAGE_NAME = `aidev-station-${TARGET}`;
export const ARCHIVE = path.join(DIST, `${PACKAGE_NAME}${WINDOWS ? '.zip' : '.tar.gz'}`);
export const TAR = WINDOWS ? path.join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'tar.exe') : 'tar';

const out = path.join(DIST, PACKAGE_NAME);
const app = path.join(out, 'app');

function copy(from: string, to: string): void {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.cpSync(from, to, { recursive: true });
}

/** Giấy phép của mọi thư viện đã gộp vào `station.mjs`. */
function copyLicenses(inputs: readonly string[]): void {
  const packages = new Set(inputs.flatMap((file) => /^.*node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(file)?.[0] ?? []));
  for (const dir of packages) copy(path.join(REPO, dir, 'LICENSE'), path.join(out, 'licenses', `${path.basename(dir)}.txt`));
}

async function main(): Promise<void> {
  fs.rmSync(DIST, { recursive: true, force: true });
  const { metafile } = await build({
    entryPoints: [path.join(ROOT, 'src', 'cli', 'main.ts')], outfile: path.join(app, 'station.mjs'), absWorkingDir: REPO,
    bundle: true, minify: true, legalComments: 'none', platform: 'node', format: 'esm', target: 'node22', external: ['better-sqlite3'], metafile: true, logLevel: 'warning',
  });
  copyLicenses(Object.keys(metafile.inputs));

  const sqlite = path.dirname(createRequire(path.join(REPO, 'packages', 'adapters', 'store', 'package.json')).resolve('better-sqlite3/package.json'));
  for (const part of ['package.json', 'LICENSE', 'lib', path.join('prebuilds', `${TARGET}.node`)]) copy(path.join(sqlite, part), path.join(app, 'node_modules', 'better-sqlite3', part));

  const nodeDir = path.dirname(process.execPath);
  copy(process.execPath, path.join(out, WINDOWS ? 'node.exe' : 'node'));
  copy(path.join(WINDOWS ? nodeDir : path.dirname(nodeDir), 'LICENSE'), path.join(out, 'licenses', 'node.txt'));

  for (const file of ['HUONG-DAN.md', ...(WINDOWS ? ['station.cmd', 'install-task.ps1'] : ['station', 'aidev-station.service'])]) copy(path.join(ROOT, 'install', file), path.join(out, file));
  if (!WINDOWS) for (const file of ['station', 'node']) fs.chmodSync(path.join(out, file), 0o755);
  execFileSync(TAR, [...(WINDOWS ? ['-a', '-cf'] : ['--owner=0', '--group=0', '-czf']), ARCHIVE, '-C', DIST, PACKAGE_NAME], { stdio: 'inherit' });
  console.log(`${path.relative(REPO, ARCHIVE)}: ${(fs.statSync(ARCHIVE).size / 1024 / 1024).toFixed(1)} MB`);
}

if (import.meta.main) await main();
