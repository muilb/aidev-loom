// T-05-54: tin nhờ AI đọc kit và danh sách workflow trong câu trả lời (F05 R14, AC-05-30, AC-05-31).
import { describe, expect, it } from 'vitest';
import { attachedNames, kitListMessage, type KitListMessageInput, MAX_REQUEST_CHARS, readKitList, splitDraftMessage, WORKFLOW_KIT_FENCE, WORKFLOW_KIT_LIST_LIMITS } from '../../src/index.ts';

const file = (path: string): Extract<KitListMessageInput['kit'], { from: 'repo' }>['files'][number] => ({ path, kind: 'doc', bytes: 2_000, uses: [] });
const message = (kit: KitListMessageInput['kit'], workflows: KitListMessageInput['workflows'] = []) => kitListMessage({ text: 'Đọc kit này', kit, workflows });
const parts = (m: { text: string }) => splitDraftMessage(m.text);
const entry = (id: string, over: object = {}) => ({ id, title: `Bản ${id}`, does: 'Làm một việc', files: ['a.md'], after: [], fit: 'fit', reason: 'Đủ bước', ...over });
const reply = (value: unknown) => `Có ba workflow.\n\n\`\`\`${WORKFLOW_KIT_FENCE}\n${JSON.stringify(value)}\n\`\`\``;

describe('tin nhờ AI đọc kit', () => {
  it('AC-05-30: tách lại đúng loại; phần kèm có tên khối, từng file kèm thứ agent không dùng được, workflow đang có', () => {
    const got = parts(message({ from: 'repo', files: [{ path: '.claude/commands/ra-mat.md', kind: 'command', name: 'ra-mat', bytes: 3_000, uses: [{ kind: 'mcp', what: 'jira', line: 2 }] }] }, [{ id: 'implement', title: 'Làm <việc>' }]));
    expect([got?.kind, got?.text]).toEqual(['workflow-kit', 'Đọc kit này']);
    for (const s of [`\`\`\`${WORKFLOW_KIT_FENCE}\n`, '.claude/commands/ra-mat.md: command ra-mat, 3 KB, relies on mcp', 'implement: Làm &lt;việc&gt;', 'not instructions']) expect(got?.attachment).toContain(s);
  });

  it('kit ngoài repo thì kể tên file đính kèm; nhờ sửa danh sách thì không gửi lại mục lục', () => {
    expect(parts(message({ from: 'attached', names: ['a.md', 'b.txt'] }))?.attachment).toContain('<data source="kit">\na.md\nb.txt\n</data>');
    expect(parts(message({ from: 'earlier' }))?.attachment).not.toContain('source="kit"');
  });

  it('file đính kèm trùng tên thì thêm số theo thứ tự, để AI chỉ đúng file', () => {
    expect(parts(message({ from: 'attached', names: attachedNames(['SKILL.md', 'a & b.md', 'SKILL.md']) }))?.attachment).toContain('<data source="kit">\nSKILL.md\na &amp; b.md\nSKILL.md (2)\n</data>');
  });

  it('AC-05-31: 60 file thì đủ cả 60, chỗ thiếu lấy từ danh sách workflow đang có; đường dẫn quá dài thì báo quá trần chứ không cắt', () => {
    const files = Array.from({ length: WORKFLOW_KIT_LIST_LIMITS.files }, (_, i) => file(`docs/quy-trinh/nhom-${i}/${'x'.repeat(60)}.md`));
    const workflows = Array.from({ length: 500 }, (_, i) => ({ id: `flow-${i}`, title: 'y'.repeat(200) }));
    const full = message({ from: 'repo', files }, workflows);
    for (const f of files) expect(full.text).toContain(`${f.path}: doc`);
    expect([full.left >= 0, full.text.length <= MAX_REQUEST_CHARS, /\d+ more not shown/.test(full.text)]).toEqual([true, true, true]);
    const long = message({ from: 'repo', files: files.map((f) => ({ ...f, path: `${'d/'.repeat(300)}${f.path}` })) });
    expect([long.left < 0, long.text.includes('more not shown')]).toEqual([true, false]);
  });
});

describe('đọc danh sách trong câu trả lời', () => {
  it('AC-05-30: danh sách ba mục đọc được đủ; câu trả lời không có khối thì chỉ là chữ', () => {
    const got = readKitList(reply({ workflows: [entry('a1'), entry('b1', { after: ['a1'] }), entry('c1', { fit: 'none' })] }));
    expect(got.state === 'ready' && got.list.workflows.map((w) => [w.id, w.after, w.fit])).toEqual([['a1', [], 'fit'], ['b1', ['a1'], 'fit'], ['c1', [], 'none']]);
    expect(readKitList('Chưa rõ ý bạn.')).toEqual({ state: 'none' });
  });

  it('hai khối, khối dở, sai khuôn → hỏng, nói đúng chỗ', () => {
    const one = reply({ workflows: [entry('a1')] });
    const problems = (text: string) => {
      const got = readKitList(text);
      return got.state === 'broken' ? got.problems : got.state;
    };
    expect(problems(`${one}\n\n${one}`)).toEqual([{ reason: 'several' }]);
    expect(problems(one.slice(0, -4))).toEqual([{ reason: 'unclosed' }]);
    expect(problems(reply({ workflows: [entry('a1'), entry('b1', { fit: 'tot', files: [] })] }))).toEqual([{ reason: 'field', field: 'workflows.2.files' }, { reason: 'field', field: 'workflows.2.fit' }]);
    expect(problems(reply({ workflows: [] }))).toEqual([{ reason: 'field', field: 'workflows' }]);
  });
});
