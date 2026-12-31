// ADR-038 §B3: các cổng của lõi vẫn canh phần guard sau khi nó thành gói riêng: hướng phụ thuộc, cấm gọi mạng, CODEOWNERS.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type ICruiseResult } from 'dependency-cruiser';
import { ESLint } from 'eslint';
import { afterAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-guard-rules-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const RULES = ['guard-event-log-only-contracts', 'guard-event-log-via-kernel', 'no-http-outside-decision-jev'];
const imports = (...targets: string[]): string => targets.map((t, i) => `import * as m${i} from '${t}'; export const x${i} = m${i};`).join('\n');

it('ADR-038: guard chỉ import contracts, chỉ lõi import thẳng guard, guard không gọi mạng', async () => {
  const files: Record<string, string> = {
    'packages/contracts/src/index.ts': 'export const c = 1;',
    'packages/kernel/src/index.ts': imports('../../guard/src/index.ts'),
    'packages/kernel/test/runner.test.ts': imports('../../guard/src/index.ts'),
    'packages/services/config/src/index.ts': imports('../../../guard/src/index.ts', '../../../kernel/src/index.ts'),
    'packages/engine-host/src/index.ts': imports('../../guard/src/index.ts', '../../kernel/src/index.ts'),
    'packages/guard/src/index.ts': imports('../../contracts/src/index.ts', 'node:fs'),
    'packages/guard/src/up.ts': imports('../../kernel/src/index.ts', 'node:http'),
    'packages/guard/test/up.test.ts': imports('../src/index.ts', '../../kernel/src/index.ts'),
  };
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, f), text);
  }
  const config = createRequire(import.meta.url)(path.join(root, '.dependency-cruiser.cjs')) as { forbidden: { name: string }[] };
  const forbidden = config.forbidden.filter((r) => RULES.includes(r.name));
  expect(forbidden.map((r) => r.name).sort()).toEqual(RULES);
  const { output } = await cruise(['packages'], { baseDir: tmp, validate: true, ruleSet: { forbidden } as never, tsPreCompilationDeps: true });
  expect((output as ICruiseResult).summary.violations.map((v) => `${v.rule.name}: ${v.from} → ${v.to}`).sort()).toEqual([
    'guard-event-log-only-contracts: packages/guard/src/up.ts → packages/kernel/src/index.ts',
    'guard-event-log-only-contracts: packages/guard/test/up.test.ts → packages/kernel/src/index.ts',
    'guard-event-log-via-kernel: packages/engine-host/src/index.ts → packages/guard/src/index.ts',
    'guard-event-log-via-kernel: packages/services/config/src/index.ts → packages/guard/src/index.ts',
    'no-http-outside-decision-jev: packages/guard/src/up.ts → http',
  ]);
}, 60_000);

it('ADR-038: `fetch` trong guard bị ESLint chặn', async () => {
  const [r] = await new ESLint({ cwd: root }).lintText("export const f = () => fetch('https://x');\n", { filePath: path.join(root, 'packages/guard/src/x.ts') });
  expect(r?.messages.map((m) => m.ruleId)).toEqual(['no-restricted-globals']);
}, 60_000);

it('ADR-038: CODEOWNERS có dòng của guard và mọi dòng trỏ tới đường dẫn có thật', () => {
  const lines = fs.readFileSync(path.join(root, '.github/CODEOWNERS'), 'utf8').split('\n').filter((l) => l.startsWith('/')).map((l) => l.split(/\s+/)[0] ?? '');
  expect(lines).toContain('/packages/guard/');
  expect(lines.filter((l) => !fs.existsSync(path.join(root, l)))).toEqual([]);
});
