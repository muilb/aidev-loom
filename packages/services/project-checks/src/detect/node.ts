// Node (F08 R13): `package.json` + lockfile → pnpm, yarn hoặc npm.
import type { Detected, Detector, ProposalNote, ProposedCommand, RootFiles } from './types.ts';

const MANIFEST = 'package.json';
/** Câu `npm init` ghi sẵn: có script `test` nhưng chưa có test. */
const NPM_INIT_TEST = 'echo "Error: no test specified" && exit 1';

/** Theo thứ tự ưu tiên khi repo có lockfile của nhiều trình quản lý. */
const MANAGERS = [
  { name: 'pnpm', lockfiles: ['pnpm-lock.yaml'], install: 'pnpm install --frozen-lockfile' },
  { name: 'yarn', lockfiles: ['yarn.lock'], install: 'yarn install --frozen-lockfile' },
  // Có cả hai thì `npm ci` dùng `npm-shrinkwrap.json`.
  { name: 'npm', lockfiles: ['npm-shrinkwrap.json', 'package-lock.json'], install: 'npm ci' },
] as const;

const CHECKS = [
  { name: 'unit', script: 'test', args: 'test' },
  { name: 'lint', script: 'lint', args: 'run lint' },
  { name: 'typecheck', script: 'typecheck', args: 'run typecheck' },
  { name: 'build', script: 'build', args: 'run build' },
] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function manifestOf(text: string | undefined): Record<string, unknown> | null {
  try {
    const data: unknown = JSON.parse((text ?? '').replace(/^\uFEFF/, ''));
    return isRecord(data) ? data : null;
  } catch {
    return null;
  }
}

function installOf(files: RootFiles): { manager: string; setup: ProposedCommand; notes: ProposalNote[] } {
  const found = MANAGERS.flatMap((m) => {
    const file = m.lockfiles.find((f) => files.has(f));
    return file === undefined ? [] : [{ manager: m.name, setup: { run: m.install as string, file } }];
  });
  const [first] = found;
  if (!first) return { manager: 'npm', setup: { run: 'npm install', file: MANIFEST }, notes: ['no_lockfile'] };
  // Yarn 2 trở lên (`.yarnrc.yml`) đổi tên cờ giữ nguyên lockfile.
  if (first.manager === 'yarn' && files.has('.yarnrc.yml')) first.setup.run = 'yarn install --immutable';
  return { ...first, notes: found.length > 1 ? ['multiple_lockfiles'] : [] };
}

export const node: Detector = {
  ecosystem: 'node',
  reads: [MANIFEST],
  detect(files): Detected | 'unreadable' | null {
    if (!files.has(MANIFEST)) return null;
    const manifest = manifestOf(files.text(MANIFEST));
    if (!manifest) return 'unreadable';
    const scripts = isRecord(manifest['scripts']) ? manifest['scripts'] : {};
    const usable = (name: string): boolean => {
      const text = scripts[name];
      return typeof text === 'string' && text.trim() !== '' && !(name === 'test' && text.trim() === NPM_INIT_TEST);
    };
    const { manager, setup, notes } = installOf(files);
    return {
      setup,
      checks: CHECKS.filter((c) => usable(c.script)).map((c) => ({ name: c.name, run: `${manager} ${c.args}`, file: MANIFEST, key: `scripts.${c.script}` })),
      cacheDirs: ['node_modules'],
      ...(manager === 'npm' ? { sharedCache: { npm_config_cache: 'npm' } } : {}),
      notes: usable('test') ? notes : [...notes, 'no_test_script'],
    };
  },
};
