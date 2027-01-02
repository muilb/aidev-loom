// T-08-40 (ADR-049, 01 §3.1): lint chặn chỗ hỏi hệ điều hành mới; danh sách chỗ cũ chỉ được ngắn đi.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const RULE = 'no-restricted-properties';

/** Chỗ cũ lúc thêm luật (2027-01-02). Không thêm dòng, không tăng số: chỗ mới thì nhận hệ điều hành làm tham số. */
const OLD_PLACES: Readonly<Record<string, number>> = {
  'apps/desktop/src/main/shell-controls.ts': 1,
  'packages/adapters/git/src/attributes-guard.ts': 1,
  'packages/adapters/git/src/attributes.ts': 1,
  'packages/adapters/git/src/gh-login.ts': 1,
  'packages/adapters/git/src/inspect.ts': 1,
  'packages/adapters/git/src/risky-keys.ts': 1,
  'packages/engine-host/src/decision-store.ts': 1,
  'packages/engine-host/src/fake-script.ts': 1,
  'packages/engine-host/src/git-config-repo.ts': 1,
  'packages/engine-host/src/providers.ts': 1,
  'packages/engine-host/src/runtime.ts': 1,
  'packages/engine-host/src/safe-files.ts': 1,
  'packages/engine-host/src/user-workflows-watch.ts': 1,
  'packages/providers/provider-claude/src/manifest.ts': 1,
  'packages/providers/provider-claude/src/session-files.ts': 1,
  'packages/providers/provider-codex/src/provider.ts': 2,
  'packages/services/attachments/src/cleanup.ts': 1,
  'packages/services/data-cleanup/src/cleanup-plan.ts': 1,
  'packages/services/diagnostics/src/index.ts': 1,
  'packages/services/project/src/store.ts': 1,
};

const ASK = 'export const win = process.platform === "win32";\n';

describe('T-08-40: hỏi hệ điều hành chỉ ở chỗ đã định', { timeout: 120_000 }, () => {
  const eslint = new ESLint({ cwd: ROOT, applySuppressions: true });
  /** Lỗi còn lại của `code` nếu nó nằm ở `file`, sau khi trừ danh sách chỗ cũ. */
  const errors = async (file: string, code: string): Promise<number> => {
    const [r] = await eslint.lintText(code, { filePath: path.join(ROOT, file) });
    return (r?.messages ?? []).filter((m) => m.ruleId === RULE || m.ruleId === 'no-restricted-imports').length;
  };

  it.each([
    ['đọc thẳng', ASK],
    ['tách ra biến', 'export const { platform } = process;\n'],
    ['giá trị mặc định của tham số', 'export const f = (p: string = process.platform): string => p;\n'],
    ['hỏi qua os', "import os from 'node:os';\nexport const p = os.platform();\n"],
    ['import tên', "import { platform } from 'node:process';\nexport const p = platform;\n"],
  ])('chỗ hỏi mới báo lỗi: %s', async (_name, code) => {
    for (const file of ['packages/kernel/src/moi.ts', 'packages/engine-host/src/moi.ts', 'apps/desktop/src/main/moi.ts', 'apps/ui/src/moi.tsx']) expect(await errors(file, code), file).toBe(1);
  });

  it('thêm một chỗ vào file đã có trong danh sách chỗ cũ cũng báo lỗi', async () => {
    const file = 'packages/services/project/src/store.ts';
    expect(await errors(file, ASK)).toBe(0);
    expect(await errors(file, `${ASK}export const linux = process.platform === "linux";\n`)).toBeGreaterThan(0);
  });

  it('chỗ đã định, test, script và trạm tin không bị chặn', async () => {
    for (const file of ['packages/adapters/process/src/platform.ts', 'apps/desktop/src/main/index.ts', 'packages/kernel/test/moi.test.ts', 'scripts/moi.ts', 'apps/desktop/build/moi.ts', 'apps/station/src/moi.ts']) {
      expect(await errors(file, ASK), file).toBe(0);
    }
  });

  it('danh sách chỗ cũ chỉ ngắn đi và chỉ dùng cho luật này', () => {
    const now = JSON.parse(fs.readFileSync(path.join(ROOT, 'eslint-suppressions.json'), 'utf8')) as Record<string, Record<string, { count: number }>>;
    for (const [file, rules] of Object.entries(now)) {
      expect(Object.keys(rules), file).toEqual([RULE]);
      expect(rules[RULE]?.count, file).toBeLessThanOrEqual(OLD_PLACES[file] ?? 0);
    }
  });
});
