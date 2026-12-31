// T-05-49: khai báo mục lục của repo (F05 R13).
import { describe, expect, it } from 'vitest';
import { apiEndpoint, apiKind, REPO_OUTLINE_LIMITS } from '../src/index.ts';

const SHA = 'a'.repeat(40);
const input = (name: string, v: unknown): boolean | undefined => apiEndpoint(name)?.input.safeParse(v).success;
const output = (name: string, v: unknown): boolean | undefined => apiEndpoint(name)?.output.safeParse(v).success;
const source = { path: '.claude/commands/ship.md', kind: 'command', name: 'ship', bytes: 10 };
const file = { ...source, headings: [{ level: 1, text: 'Ship', line: 1 }], uses: [{ kind: 'script', what: 'scripts/a.ps1', line: 3 }], moreHeadings: 0, moreUses: 0 };

describe('workflow.repoSources, workflow.repoOutline', () => {
  it('AC-05-24 (khai báo): cả hai chỉ đọc; project chưa có commit thì configSha null', () => {
    expect(['workflow.repoSources', 'workflow.repoOutline'].map(apiKind)).toEqual(['query', 'query']);
    expect(output('workflow.repoSources', { configSha: SHA, files: [source, { path: 'README.md', kind: 'doc', bytes: 0 }], left: 3 })).toBe(true);
    expect(output('workflow.repoSources', { configSha: null, files: [], left: 0 })).toBe(true);
  });

  it('một lần đọc tối đa 60 file, không lặp', () => {
    const paths = (n: number) => Array.from({ length: n }, (_, i) => `docs/${i}.md`);
    const pick = (list: string[]) => input('workflow.repoOutline', { projectId: '01HZZZZZZZZZZZZZZZZZZZZZZZ', paths: list });
    expect([[], paths(60), paths(61), ['a.md', 'a.md']].map(pick)).toEqual([false, true, false, false]);
  });

  it('mục lục: tiêu đề và thứ dựa vào có số dòng, cắt ở trần', () => {
    const out = (f: object) => output('workflow.repoOutline', { configSha: SHA, files: [{ ...file, ...f }], missing: ['x.md'], hooks: [{ event: 'PreToolUse', matcher: '' }] });
    const use = file.uses[0];
    expect([{}, { unread: 'too_large' }, { headings: [{ level: 7, text: 'x', line: 1 }] }, { uses: Array.from({ length: REPO_OUTLINE_LIMITS.uses + 1 }, () => use) }, { text: 'nội dung' }].map(out)).toEqual([true, true, false, false, false]);
  });
});
