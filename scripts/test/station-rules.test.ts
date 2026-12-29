// T-17-05 (ADR-019 §2, plan F17 §3): luật phụ thuộc của trạm tin và `service-board` bắt đúng ca vi phạm, bỏ qua ca hợp lệ.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise, type ICruiseResult } from 'dependency-cruiser';
import { afterAll, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aidev-station-rules-'));
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));

const RULES = [
  'services-no-upper', 'services-dag', 'station-only-contracts-and-store', 'station-tests-only-engine-host', 'nobody-imports-station',
  'no-http-outside-decision-jev', 'board-only-https-client',
];
const LEAVES = [
  'packages/contracts/src/index.ts', 'packages/adapters/store/src/index.ts', 'packages/adapters/git/src/index.ts', 'packages/kernel/src/index.ts',
  'packages/engine-host/src/index.ts', 'packages/providers/provider-fake/src/index.ts', 'packages/providers/provider-claude/src/index.ts',
  'packages/services/settings/src/index.ts',
];
const imports = (...targets: string[]): string => targets.map((t, i) => `import * as m${i} from '${t}'; export const x${i} = m${i};`).join('\n');

it('T-17-05: trạm chỉ dùng contracts + store, không ai import trạm, service-board chỉ gọi mạng bằng https', async () => {
  const files: Record<string, string> = {
    ...Object.fromEntries(LEAVES.map((f) => [f, 'export const a = 1;'])),
    'apps/station/src/index.ts': imports(
      'node:https', '../../../packages/contracts/src/index.ts', '../../../packages/adapters/store/src/index.ts',
      '../../../packages/adapters/git/src/index.ts', '../../../packages/kernel/src/index.ts', '../../../packages/engine-host/src/index.ts',
    ),
    'apps/station/test/two-apps.test.ts': imports(
      '../src/index.ts', '../../../packages/engine-host/src/index.ts', '../../../packages/providers/provider-fake/src/index.ts',
      '../../../packages/providers/provider-claude/src/index.ts',
    ),
    'apps/desktop/src/main.ts': imports('../../station/src/index.ts'),
    'packages/services/board/src/index.ts': imports('node:https', 'node:tls', 'node:http', 'node:http2', 'node:net', '../../settings/src/index.ts', '../../../adapters/store/src/index.ts'),
    'packages/services/audit/src/index.ts': imports('node:https'),
  };
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true });
    fs.writeFileSync(path.join(tmp, f), text);
  }
  const config = createRequire(import.meta.url)(path.join(root, '.dependency-cruiser.cjs')) as { forbidden: { name: string }[] };
  const forbidden = config.forbidden.filter((r) => RULES.includes(r.name));
  expect(new Set(forbidden.map((r) => r.name))).toEqual(new Set(RULES));
  const { output } = await cruise(['packages', 'apps'], { baseDir: tmp, validate: true, ruleSet: { forbidden } as never, tsPreCompilationDeps: true });
  expect((output as ICruiseResult).summary.violations.map((v) => `${v.rule.name}: ${v.from} → ${v.to}`).sort()).toEqual([
    'board-only-https-client: packages/services/board/src/index.ts → http',
    'board-only-https-client: packages/services/board/src/index.ts → http2',
    'board-only-https-client: packages/services/board/src/index.ts → net',
    'no-http-outside-decision-jev: packages/services/audit/src/index.ts → https',
    'nobody-imports-station: apps/desktop/src/main.ts → apps/station/src/index.ts',
    'services-dag: packages/services/board/src/index.ts → packages/services/settings/src/index.ts',
    'services-no-upper: packages/services/board/src/index.ts → packages/adapters/store/src/index.ts',
    'station-only-contracts-and-store: apps/station/src/index.ts → packages/adapters/git/src/index.ts',
    'station-only-contracts-and-store: apps/station/src/index.ts → packages/engine-host/src/index.ts',
    'station-only-contracts-and-store: apps/station/src/index.ts → packages/kernel/src/index.ts',
    'station-tests-only-engine-host: apps/station/src/index.ts → packages/adapters/git/src/index.ts',
    'station-tests-only-engine-host: apps/station/src/index.ts → packages/kernel/src/index.ts',
    'station-tests-only-engine-host: apps/station/test/two-apps.test.ts → packages/providers/provider-claude/src/index.ts',
  ]);
}, 60_000);
