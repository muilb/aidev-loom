// T-05-49: đọc tiêu đề và quét những thứ một file Markdown dựa vào (F05 R13).
import { REPO_OUTLINE_LIMITS } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { hooksOf, scanMarkdown } from '../src/scan.ts';

const OWN = '.claude/commands/ship.md';
const FILES = [OWN, 'scripts/check.ps1', '.claude/commands/lib/run.sh', 'docs/templates/plan.md', 'docs/mẫu/biên-bản.md', 'README.md', '.claude/agents/soi.md', '.claude/hooks/gate.js'];
const names = { has: (p: string) => FILES.includes(p), agents: new Map([['soi', '.claude/agents/soi.md']]) };
const scan = (...lines: string[]) => scanMarkdown(lines.join('\n'), OWN, names);
const headings = (...lines: string[]) => scan(...lines).headings.map((h) => [h.level, h.text, h.line]);
const uses = (...lines: string[]) => scan(...lines).uses.map((u) => [u.kind, u.what, u.line]);

describe('tiêu đề', () => {
  it('lấy tiêu đề `#` và tiêu đề gạch chân, đúng số dòng; bỏ dấu `#` đóng', () => {
    expect(headings('# Phát hành ##', '', 'Bước một', '===', '  ### Con', 'Bước hai', '---', '#không phải', '#')).toEqual([
      [1, 'Phát hành', 1], [1, 'Bước một', 3], [3, 'Con', 5], [2, 'Bước hai', 6],
    ]);
  });

  it('bỏ qua phần đầu file và khối mã; đường kẻ ngang dưới danh sách không phải tiêu đề', () => {
    expect(headings('---', 'description: x', '# chú thích', '---', '# Thật', '```sh', '# lệnh', '~~~', '```', '````md', '```', '# vẫn trong khối', '````', '- mục', '---', '## Cuối')).toEqual([[1, 'Thật', 5], [2, 'Cuối', 16]]);
  });

  it('file Windows (CRLF, BOM) cho cùng kết quả; ký tự điều khiển bị bỏ', () => {
    expect(scanMarkdown('\uFEFF---\r\nname: x\r\n---\r\n# A\u0007B\r\n', OWN, names).headings).toEqual([{ level: 1, text: 'A B', line: 4 }]);
  });

  it('quá trần thì cắt và đếm phần còn lại', () => {
    const r = scan(...Array.from({ length: REPO_OUTLINE_LIMITS.headings + 3 }, (_, i) => `# ${i} ${'x'.repeat(500)}`));
    expect([r.headings.length, r.moreHeadings, Math.max(...r.headings.map((h) => h.text.length))]).toEqual([REPO_OUTLINE_LIMITS.headings, 3, REPO_OUTLINE_LIMITS.text]);
  });
});

describe('thứ file dựa vào', () => {
  it('script và file mẫu: chỉ báo file có thật, kể cả đường dẫn kiểu Windows và tính từ thư mục của file', () => {
    expect(uses('Chạy `.\\scripts\\check.ps1 -All`, rồi `lib/run.sh`.', 'Chép @docs/templates/plan.md và "docs/mẫu/biên-bản.md".', 'Xem README.md, scripts/khong-co.ps1, `$CLAUDE_PROJECT_DIR/.claude/hooks/gate.js`.')).toEqual([
      ['script', 'scripts/check.ps1', 1], ['script', '.claude/commands/lib/run.sh', 1], ['template', 'docs/templates/plan.md', 2], ['template', 'docs/mẫu/biên-bản.md', 2], ['script', '.claude/hooks/gate.js', 3],
    ]);
  });

  it('phần đầu file: model và agent con trong danh sách tool; `model: inherit` không tính', () => {
    expect(uses('---', 'model: opus', 'allowed-tools: Bash(git:*), Task', '---', 'model: sonnet')).toEqual([['model', 'opus', 2], ['agent', 'Task', 3]]);
    expect(uses('---', 'model: inherit', 'allowed-tools:', '  - Agent', '---')).toEqual([['agent', 'Agent', 4]]);
  });

  it('agent con theo tên, hỏi giữa lượt, hook, MCP, web, lệnh nhúng', () => {
    expect(uses('Gọi `soi` để soát.', 'Dùng AskUserQuestion.', 'Hook PreToolUse chặn.', 'mcp__jira__get rồi WebFetch', 'Nhánh: !`git status`', 'hỏi lại người dùng')).toEqual([
      ['agent', '.claude/agents/soi.md', 1], ['question', 'AskUserQuestion', 2], ['hook', 'PreToolUse', 3], ['mcp', 'jira', 4], ['web', 'WebFetch', 4], ['shell', 'git status', 5], ['question', 'hỏi lại người dùng', 6],
    ]);
  });

  it('một thứ nhắc nhiều lần chỉ báo dòng đầu; quá trần thì cắt và đếm', () => {
    expect(uses('scripts/check.ps1', 'scripts/check.ps1')).toEqual([['script', 'scripts/check.ps1', 1]]);
    const r = scan(...Array.from({ length: REPO_OUTLINE_LIMITS.uses + 2 }, (_, i) => `mcp__m${i}__x`));
    expect([r.uses.length, r.moreUses]).toEqual([REPO_OUTLINE_LIMITS.uses, 2]);
  });

  it('dòng rất dài, không khoảng trắng: vẫn xong ngay', () => {
    const t0 = performance.now();
    for (const c of ['a', '#', '`', '!`', '.a', '@agent-', '"']) scan(c.repeat(REPO_OUTLINE_LIMITS.fileBytes / c.length), `# ${'#'.repeat(200_000)}x`);
    expect(performance.now() - t0).toBeLessThan(2_000);
  });
});

it('hook trong settings.json: chỉ tên sự kiện và bộ lọc; file hỏng hay sai khuôn → rỗng', () => {
  expect(hooksOf(JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ command: 'node gate.js' }] }, {}], Stop: 'x' } }))).toEqual([{ event: 'PreToolUse', matcher: 'Bash' }, { event: 'PreToolUse', matcher: '' }]);
  expect([null, '{', '[]', '{"hooks":[]}'].map(hooksOf)).toEqual([[], [], [], []]);
});
