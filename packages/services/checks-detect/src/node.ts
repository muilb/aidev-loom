// Node (F08 R13): `package.json` + lockfile, `packageManager` → pnpm, yarn, npm hoặc Bun.
import { isRecord, manifestOf } from './json.ts';
import type { Detected, Detector, ProposalNote, ProposedCommand, RootFiles } from './types.ts';

const MANIFEST = 'package.json';
/** Câu `npm init` ghi sẵn: có script `test` nhưng chưa có test. */
const NPM_INIT_TEST = 'echo "Error: no test specified" && exit 1';

// Có cả hai lockfile thì `npm ci` dùng `npm-shrinkwrap.json`.
const NPM = { name: 'npm', lockfiles: ['npm-shrinkwrap.json', 'package-lock.json'], install: 'npm ci', fresh: 'npm install', test: 'test' } as const;
/** Theo thứ tự ưu tiên khi repo có lockfile của nhiều trình quản lý; `fresh`: câu cài khi chưa có lockfile. */
const MANAGERS = [
  { name: 'pnpm', lockfiles: ['pnpm-lock.yaml'], install: 'pnpm install --frozen-lockfile', fresh: 'pnpm install', test: 'test' },
  { name: 'yarn', lockfiles: ['yarn.lock'], install: 'yarn install --frozen-lockfile', fresh: 'yarn install', test: 'test' },
  NPM,
  // `bun test` là bộ chạy test riêng của Bun, không phải script `test`.
  { name: 'bun', lockfiles: ['bun.lock', 'bun.lockb'], install: 'bun install --frozen-lockfile', fresh: 'bun install', test: 'run test' },
] as const;

const CHECKS = [
  { name: 'unit', script: 'test', args: null },
  { name: 'lint', script: 'lint', args: 'run lint' },
  { name: 'typecheck', script: 'typecheck', args: 'run typecheck' },
  { name: 'build', script: 'build', args: 'run build' },
] as const;

/** Tên và số phiên bản chính ở `packageManager` (`pnpm@9.1.0`, có thể kèm `+sha…`); dạng khác hoặc tên ngoài danh sách → undefined. */
function declaredOf(value: unknown): { manager: (typeof MANAGERS)[number]; major: number } | undefined {
  const [, name, major] = (typeof value === 'string' && /^([a-z]+)@(\d+)\.\d+\.\d+(?:[-+][\w.+-]*)?$/.exec(value)) || [];
  const manager = MANAGERS.find((m) => m.name === name);
  return manager && { manager, major: Number(major) };
}

/**
 * Lockfile quyết định, vì `setup` cài đúng theo nó. `packageManager` chọn khi có lockfile của nhiều trình quản lý hoặc chưa có
 * lockfile nào; lệch với mọi lockfile đang có thì bỏ qua. Chỉ dùng tên để chọn câu viết sẵn, không đưa chữ đọc được vào lệnh.
 */
function installOf(files: RootFiles, packageManager: unknown): { manager: string; test: string; setup: ProposedCommand; notes: ProposalNote[] } {
  const declared = declaredOf(packageManager);
  const found = MANAGERS.flatMap((m) => {
    const file = m.lockfiles.find((f) => files.has(f));
    return file === undefined ? [] : [{ m, file }];
  });
  const picked = found.find((f) => f.m === declared?.manager) ?? found[0];
  if (!picked) {
    const m = declared?.manager ?? NPM;
    return { manager: m.name, test: m.test, setup: { run: m.fresh, file: MANIFEST, ...(declared ? { key: 'packageManager' } : {}) }, notes: ['no_lockfile'] };
  }
  const { m, file } = picked;
  // Yarn 2 trở lên đổi tên cờ giữ nguyên lockfile.
  const yarn2 = m.name === 'yarn' && (files.has('.yarnrc.yml') || (declared?.manager === m && declared.major >= 2));
  return { manager: m.name, test: m.test, setup: { run: yarn2 ? 'yarn install --immutable' : m.install, file }, notes: found.length > 1 ? ['multiple_lockfiles'] : [] };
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
    const { manager, test, setup, notes } = installOf(files, manifest['packageManager']);
    return {
      setup,
      checks: CHECKS.filter((c) => usable(c.script)).map((c) => ({ name: c.name, run: `${manager} ${c.args ?? test}`, file: MANIFEST, key: `scripts.${c.script}` })),
      cacheDirs: ['node_modules'],
      ...(manager === 'npm' ? { sharedCache: { npm_config_cache: 'npm' } } : {}),
      notes: usable('test') ? notes : [...notes, 'no_test_script'],
    };
  },
};
