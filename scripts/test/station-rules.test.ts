// T-17-05 (ADR-019 §2, ADR-023, ADR-025, plan F17 §3): luật phụ thuộc của trạm tin, `service-board`, `service-station-link` bắt đúng ca vi phạm, bỏ qua ca hợp lệ.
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
  'station-board-only-contracts-and-store', 'only-station-imports-station-board', 'station-board-testing-only-in-tests',
  'no-http-outside-decision-jev', 'station-link-only-https-client',
];
const LEAVES = [
  'packages/contracts/src/index.ts', 'packages/adapters/store/src/index.ts', 'packages/adapters/git/src/index.ts', 'packages/kernel/src/index.ts',
  'packages/engine-host/src/index.ts', 'packages/providers/provider-fake/src/index.ts', 'packages/providers/provider-claude/src/index.ts',
  'packages/services/settings/src/index.ts',
];
const imports = (...targets: string[]): string => targets.map((t, i) => `import * as m${i} from '${t}'; export const x${i} = m${i};`).join('\n');

it('T-17-05: trạm chỉ dùng contracts + store, không ai import trạm, chỉ service-station-link gọi mạng và chỉ bằng https', async () => {
  const files: Record<string, string> = {
    ...Object.fromEntries(LEAVES.map((f) => [f, 'export const a = 1;'])),
    'apps/station/src/index.ts': imports(
      'node:https', '../../../packages/contracts/src/index.ts', '../../../packages/adapters/store/src/index.ts',
      '../../../packages/adapters/git/src/index.ts', '../../../packages/kernel/src/index.ts', '../../../packages/engine-host/src/index.ts',
      '../../../packages/station-board/src/index.ts', '../../../packages/station-board/test/testing.ts',
    ),
    'packages/station-board/src/index.ts': imports('node:https', '../../contracts/src/index.ts', '../../adapters/store/src/index.ts', '../../kernel/src/index.ts'),
    'packages/station-board/test/testing.ts': imports('../src/index.ts', '../../engine-host/src/index.ts'),
    'packages/engine-host/src/board.ts': imports('../../station-board/src/index.ts'),
    'apps/station/test/two-apps.test.ts': imports(
      '../src/index.ts', '../../../packages/station-board/test/testing.ts', '../../../packages/engine-host/src/index.ts', '../../../packages/providers/provider-fake/src/index.ts',
      '../../../packages/providers/provider-claude/src/index.ts',
    ),
    'apps/desktop/src/main.ts': imports('../../station/src/index.ts'),
    'packages/services/board/src/index.ts': imports('node:https', '../../station-link/src/index.ts', '../../settings/src/index.ts', '../../../adapters/store/src/index.ts'),
    'packages/services/board-take/src/index.ts': imports('../../station-link/src/index.ts', '../../board/src/index.ts'),
    'packages/services/board-claims/src/index.ts': imports('../../station-link/src/index.ts', '../../board/src/index.ts', '../../board-take/src/index.ts'),
    'packages/services/station-link/src/index.ts': imports('node:https', 'node:tls', 'node:http', 'node:http2', 'node:net', '../../settings/src/index.ts'),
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
    'no-http-outside-decision-jev: packages/services/audit/src/index.ts → https',
    'no-http-outside-decision-jev: packages/services/board/src/index.ts → https',
    'no-http-outside-decision-jev: packages/station-board/src/index.ts → https',
    'nobody-imports-station: apps/desktop/src/main.ts → apps/station/src/index.ts',
    'only-station-imports-station-board: packages/engine-host/src/board.ts → packages/station-board/src/index.ts',
    'services-dag: packages/services/board-claims/src/index.ts → packages/services/board-take/src/index.ts',
    'services-dag: packages/services/board-claims/src/index.ts → packages/services/board/src/index.ts',
    'services-dag: packages/services/board-take/src/index.ts → packages/services/board/src/index.ts',
    'services-dag: packages/services/board/src/index.ts → packages/services/settings/src/index.ts',
    'services-dag: packages/services/station-link/src/index.ts → packages/services/settings/src/index.ts',
    'services-no-upper: packages/services/board/src/index.ts → packages/adapters/store/src/index.ts',
    'station-board-only-contracts-and-store: packages/station-board/src/index.ts → packages/kernel/src/index.ts',
    'station-board-only-contracts-and-store: packages/station-board/test/testing.ts → packages/engine-host/src/index.ts',
    'station-board-testing-only-in-tests: apps/station/src/index.ts → packages/station-board/test/testing.ts',
    'station-link-only-https-client: packages/services/station-link/src/index.ts → http',
    'station-link-only-https-client: packages/services/station-link/src/index.ts → http2',
    'station-link-only-https-client: packages/services/station-link/src/index.ts → net',
    'station-only-contracts-and-store: apps/station/src/index.ts → packages/adapters/git/src/index.ts',
    'station-only-contracts-and-store: apps/station/src/index.ts → packages/engine-host/src/index.ts',
    'station-only-contracts-and-store: apps/station/src/index.ts → packages/kernel/src/index.ts',
    'station-tests-only-engine-host: apps/station/src/index.ts → packages/adapters/git/src/index.ts',
    'station-tests-only-engine-host: apps/station/src/index.ts → packages/kernel/src/index.ts',
    'station-tests-only-engine-host: apps/station/test/two-apps.test.ts → packages/providers/provider-claude/src/index.ts',
  ]);
}, 60_000);
