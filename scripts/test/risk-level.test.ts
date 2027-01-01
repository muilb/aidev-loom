import { describe, expect, it } from 'vitest';
import { parseModes, parseNameStatus, parseNumstat, parsePatch } from '../risk-level/git-diff.ts';
import { formatResult, targetBranch } from '../risk-level/index.ts';
import { classifyPath, riskLevel, type FileChange } from '../risk-level/rules.ts';

const f = (path: string, extra: Partial<FileChange> = {}): FileChange => ({ path, status: 'M', added: 1, deleted: 0, ...extra });
const T = 'T-06-02: thing';

describe('risk-level — 03 §11.2', () => {
  it('docs thường là mức 0', () => {
    expect(riskLevel({ files: [f('docs/notes.md')], title: T }).level).toBe(0);
  });

  it('README / 01 / 02 / 03 và ADR là mức 2', () => {
    for (const p of ['docs/v2/README.md', 'docs/v2/01-architecture.md', 'docs/v2/02-framework-spec.md', 'docs/adr/ADR-001-x.md']) {
      expect(classifyPath(p, 'M').level).toBe(2);
    }
    expect(classifyPath('docs/v2/features/F01-x/spec.md', 'M').level).toBe(0);
  });

  it('chuỗi i18n và chỉ thêm test là mức 0', () => {
    expect(classifyPath('apps/ui/src/locales/vi/common.json', 'M').level).toBe(0);
    expect(classifyPath('apps/ui/src/locales/ja/f04.json', 'A').level).toBe(0);
    // Đường dẫn cũ (một file / ngôn ngữ) không còn được dùng → không còn là mức 0.
    expect(classifyPath('apps/ui/src/locales/vi.json', 'M').level).toBe(1);
    expect(classifyPath('packages/steps/test/agent.test.ts', 'A').level).toBe(0);
  });

  it('steps, ui, adapters/git, workflows là mức 1', () => {
    for (const p of ['packages/steps/src/agent.ts', 'apps/ui/src/App.tsx', 'packages/adapters/git/src/x.ts', 'workflows/implement.yaml']) {
      expect(classifyPath(p, 'M').level).toBe(1);
    }
  });

  it('contracts, kernel, process, isolation, providers, guard, policy, migration, CI, risk-level, CODEOWNERS, Approver là mức 2', () => {
    for (const p of [
      'packages/contracts/src/a.ts', 'packages/kernel/src/a.ts', 'packages/adapters/process/src/a.ts',
      'packages/adapters/isolation/src/a.ts', 'packages/providers/provider-claude/src/a.ts',
      'packages/steps/src/guard-runner.ts', 'packages/steps/src/policy/a.ts', 'packages/kernel/migrations/001.sql',
      '.github/workflows/ci.yml', 'scripts/risk-level/rules.ts', '.github/CODEOWNERS', '.approver/config.yaml',
    ]) {
      expect(classifyPath(p, 'M').level, p).toBe(2);
    }
  });

  it('policy: mã và cấu hình policy là mức 2; tài liệu có chữ policy trong đường dẫn dưới docs/ thì không', () => {
    for (const p of ['packages/steps/policy/src/a.ts', 'packages/steps/src/policy.ts', '.aidev/policy.yaml', 'apps/ui/src/Policies/Tab.tsx', 'POLICY.md']) {
      expect(classifyPath(p, 'M'), p).toMatchObject({ level: 2, rule: 'policy' });
    }
    for (const p of ['docs/v2/features/F08-checks-policy/tasks.md', 'docs/plans/policy-notes.md']) {
      expect(classifyPath(p, 'M'), p).toMatchObject({ level: 0, rule: 'docs' });
    }
    // Spec lõi vẫn mức 2 dù nằm dưới docs/.
    expect(classifyPath('docs/v2/02-framework-spec.md', 'M').level).toBe(2);
    const files = [f('packages/adapters/git/src/clean.ts'), f('docs/v2/features/F08-checks-policy/tasks.md')];
    expect(riskLevel({ files, title: T }).level).toBe(1);
  });

  it('ADR-013 §5: package dịch vụ là mức 2, riêng services/views là mức 1', () => {
    for (const p of [
      'packages/services/settings/src/a.ts', 'packages/services/project/src/a.ts', 'packages/services/agents/package.json',
      'packages/services/workflow-catalog/src/a.ts', 'packages/services/diagnostics/src/a.ts', 'packages/services/memory/src/a.ts',
      'packages/services/viewsx/src/a.ts',
      // ADR-014 §2: bốn package mới (T-06-44).
      'packages/services/decisions/src/a.ts', 'packages/services/audit/src/a.ts', 'packages/services/review/package.json',
      'packages/services/config/src/a.ts',
      // ADR-034: phần tin cậy lệnh tách từ `config` (T-10-53).
      'packages/services/config-trust/src/a.ts',
      // ADR-018 §4: phần truy xuất memory (T-15-26).
      'packages/services/memory-retrieval/src/a.ts',
      // ADR-027: phần finding tách từ `review` (T-07-03).
      'packages/services/findings/src/a.ts',
      // ADR-028: workflow của người dùng (T-05-19).
      'packages/services/workflow-library/src/a.ts',
      // ADR-032: ảnh và file đính kèm (T-18-03).
      'packages/services/attachments/src/a.ts',
    ]) {
      expect(classifyPath(p, 'M').level, p).toBe(2);
    }
    expect(classifyPath('packages/services/views/src/tree.ts', 'M')).toMatchObject({ level: 1, rule: expect.stringContaining('services/views') });
    expect(classifyPath('packages/services/views/package.json', 'M').level).toBe(1);
    expect(classifyPath('packages/services/views/test/tree.test.ts', 'M').level).toBe(1);
    expect(classifyPath('packages/services/views/test/tree.test.ts', 'A').level).toBe(0);
  });

  it('ADR-035: services/session-views là mức 1 như services/views, quy tắc chung vẫn nâng lên mức 2', () => {
    expect(classifyPath('packages/services/session-views/src/diff.ts', 'M')).toMatchObject({ level: 1, rule: expect.stringContaining('ADR-035') });
    for (const p of ['packages/services/session-views/src/git-config-failure.ts', 'packages/services/session-views/src/summary.ts', 'packages/services/session-views/src/guard.ts', 'packages/services/session-views/migrations/001.sql', 'packages/services/session-viewsx/src/a.ts']) {
      expect(classifyPath(p, 'M').level, p).toBe(2);
    }
  });

  it('ADR-019 §2: trạm tin và service-board là mức 2, kể cả khi chỉ thêm test', () => {
    for (const p of ['apps/station/src/index.ts', 'apps/station/test/store.test.ts', 'packages/services/board/src/index.ts', 'packages/services/station-link/src/pin.ts', 'packages/services/board-take/src/taker.ts', 'packages/services/board-claims/src/claim.ts', 'packages/station-board/src/store/schema.ts']) {
      expect(classifyPath(p, 'A').level, p).toBe(2);
    }
    expect(classifyPath('apps/station/src/index.ts', 'M').rule).toContain('apps/station');
  });

  it('ADR-038 §B3: gói tách từ lõi là mức 2 theo luật riêng, kể cả khi chỉ thêm hay sửa một file test', () => {
    for (const status of ['A', 'M'] as const) {
      expect(classifyPath('packages/guard/test/paths.test.ts', status)).toMatchObject({ level: 2, rule: 'guard (tách từ kernel, ADR-038)' });
      expect(classifyPath('packages/event-log/test/log.test.ts', status)).toMatchObject({ level: 2, rule: 'event-log (tách từ kernel, ADR-038)' });
    }
  });

  it('ADR-013 §5: quy tắc chung vẫn nâng services/views lên mức 2', () => {
    for (const p of ['packages/services/views/src/guard.ts', 'packages/services/views/src/policy/a.ts', 'packages/services/views/migrations/001.sql']) {
      expect(classifyPath(p, 'M').level, p).toBe(2);
    }
    const views = 'packages/services/views/src/tree.ts';
    expect(riskLevel({ files: [f(views)], title: T }).level).toBe(1);
    expect(riskLevel({ files: [f(views, { added: 401 })], title: T }).level).toBe(2);
    expect(riskLevel({ files: [f('packages/services/views/test/a.test.ts', { status: 'D' })], title: T }).level).toBe(2);
    expect(riskLevel({ files: [f(views)], title: T, coverageDropped: true }).level).toBe(2);
    // Dời từ kernel sang services/views (PR tách) vẫn mức 2 vì đường dẫn cũ.
    expect(riskLevel({ files: [f(views, { status: 'R', oldPath: 'packages/kernel/src/views/tree.ts' })], title: T }).level).toBe(2);
  });

  it('đường dẫn chưa phân loại mặc định mức 2', () => {
    expect(classifyPath('packages/engine-host/src/a.ts', 'M').level).toBe(2);
    expect(classifyPath('package.json', 'M').level).toBe(2);
  });

  it('PR chạm nhiều mức lấy mức cao nhất', () => {
    expect(riskLevel({ files: [f('docs/a.md'), f('apps/ui/src/a.tsx')], title: T }).level).toBe(1);
  });

  it('tự nâng mức 2: diff > 400 dòng', () => {
    const r = riskLevel({ files: [f('docs/a.md', { added: 401 })], title: T });
    expect(r.level).toBe(2);
    expect(r.reasons.some((x) => x.rule.includes('> 400'))).toBe(true);
  });

  it('tự nâng mức 2: xoá test, thêm skip, xoá test case', () => {
    expect(riskLevel({ files: [f('packages/steps/test/a.test.ts', { status: 'D' })], title: T }).level).toBe(2);
    expect(riskLevel({ files: [f('packages/steps/test/a.test.ts', { addedLines: ["  it.skip('x', () => {})"] })], title: T }).level).toBe(2);
    expect(riskLevel({ files: [f('packages/steps/test/a.test.ts', { deletedLines: ["  it('x', () => {})"] })], title: T }).level).toBe(2);
  });

  it('tự nâng mức 2: file thực thi, coverage giảm, finding major, không có task ID', () => {
    expect(riskLevel({ files: [f('docs/run.cmd', { status: 'A' })], title: T }).level).toBe(2);
    expect(riskLevel({ files: [f('docs/x', { executable: true })], title: T }).level).toBe(2);
    expect(riskLevel({ files: [f('docs/a.md')], title: T, coverageDropped: true }).level).toBe(2);
    expect(riskLevel({ files: [f('docs/a.md')], title: T, majorFinding: true }).level).toBe(2);
    expect(riskLevel({ files: [f('docs/a.md')], title: 'fix stuff' }).level).toBe(2);
  });

  it('mã task có hai hoặc ba chữ số cuối đều nhận; mã khác dạng vẫn là mức 2; nhận mã không hạ mức của file', () => {
    const level = (title: string, path = 'docs/a.md') => riskLevel({ files: [f(path)], title }).level;
    for (const id of ['T-17-99', 'T-17-100', 'T-06-123']) {
      expect([`${id}: việc`, `Gom ${id}, và việc khác`, `việc (${id})`].map((t) => level(t)), id).toEqual([0, 0, 0]);
      expect([level(`${id}: việc`, 'apps/ui/src/App.tsx'), level(`${id}: việc`, 'packages/contracts/src/a.ts'), level(`${id}: việc`, 'apps/station/src/a.ts')], id).toEqual([1, 2, 2]);
    }
    for (const id of ['T-17-1', 'T-17-1000', 'T-7-100', 'T-017-100', 'T-17-10a', 'XT-17-100', 'AC-17-100', 'T17-100', '']) expect(level(`${id} việc`), id).toBe(2);
  });

  it('PR chỉ đổi kế hoạch / biên bản dưới docs/plans, không vào main: không cần mã task (Owner 2026-12-28)', () => {
    const plan = f('docs/plans/phase2/phase-review.md');
    expect(riskLevel({ files: [plan], title: 'Biên bản đóng Phase 2', target: 'int/p2-2a' }).level).toBe(0);
    expect(riskLevel({ files: [plan, f('docs/plans/phase2/demo-checklist.md', { status: 'A' })], title: 'x', target: 'int/ui-447' }).level).toBe(0);
    // Vào main, chưa biết nhánh đích, hoặc có file ngoài docs/plans (kể cả đặc tả, tasks.md) → vẫn mức 2.
    expect(riskLevel({ files: [plan], title: 'x', target: 'main' }).level).toBe(2);
    expect(riskLevel({ files: [plan], title: 'x' }).level).toBe(2);
    expect(riskLevel({ files: [plan, f('docs/v2/features/F01-x/spec.md')], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    expect(riskLevel({ files: [plan, f('docs/v2/features/F14-x/tasks.md')], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    // Đổi tên từ ngoài docs/plans vào trong vẫn tính đường dẫn cũ.
    expect(riskLevel({ files: [f('docs/plans/a.md', { status: 'R', oldPath: 'docs/v2/features/F01-x/spec.md' })], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    // Chỉ file tài liệu .md: script hay file khác dưới docs/plans vẫn cần mã task.
    expect(riskLevel({ files: [f('docs/plans/phase2/lane-board.py')], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    expect(riskLevel({ files: [plan, f('docs/plans/phase2/lane-board.py')], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    expect(riskLevel({ files: [f('docs/plans/a.md', { status: 'R', oldPath: 'docs/plans/a.py' })], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    // Các luật tự nâng khác vẫn giữ.
    expect(riskLevel({ files: [f('docs/plans/a.md', { added: 401 })], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    expect(riskLevel({ files: [f('docs/plans/run.cmd', { status: 'A' })], title: 'x', target: 'int/p2-2a' }).level).toBe(2);
    expect(targetBranch('origin/int/p2-2a')).toBe('int/p2-2a');
    expect(targetBranch('origin/main')).toBe('main');
  });

  it('đổi tên: tính cả đường dẫn cũ', () => {
    expect(riskLevel({ files: [f('docs/a.md', { status: 'R', oldPath: 'packages/kernel/a.md' })], title: T }).level).toBe(2);
  });

  it('parse output git', () => {
    expect(parseNameStatus('M\tdocs/a.md\nR100\told.ts\tnew.ts\n')).toEqual([
      { status: 'M', path: 'docs/a.md' },
      { status: 'R', oldPath: 'old.ts', path: 'new.ts' },
    ]);
    const num = parseNumstat('3\t1\tdocs/a.md\n-\t-\tbin.png\n2\t0\tsrc/{a => b}/x.ts\n');
    expect(num.get('docs/a.md')).toEqual({ added: 3, deleted: 1 });
    expect(num.get('bin.png')).toEqual({ added: 0, deleted: 0 });
    expect(num.get('src/b/x.ts')).toEqual({ added: 2, deleted: 0 });
    const patch = parsePatch('diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -1 +1 @@\n-old\n+new\n');
    expect(patch.get('x.ts')).toEqual({ addedLines: ['new'], deletedLines: ['old'] });
    expect(parseModes(' create mode 100755 run.sh\n mode change 100644 => 100755 b.sh\n create mode 100644 c.ts')).toEqual(new Set(['run.sh', 'b.sh']));
  });

  it('format md / json', () => {
    const r = riskLevel({ files: [f('docs/a.md')], title: T });
    expect(formatResult(r, 'md')).toContain('risk:0');
    expect(JSON.parse(formatResult(r, 'json')).level).toBe(0);
  });
});
