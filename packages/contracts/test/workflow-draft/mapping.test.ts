// T-05-50: bảng "bước cũ → bước mới", kết luận và mục "Chưa dùng tới" (F05 R13, AC-05-24).
import { describe, expect, it } from 'vitest';
import {
  mappingProblems, readWorkflowBlock, type RepoOutlineFile, splitDraftMessage, unusedParts, workflowJsonSchemas, WORKFLOW_FENCE, type WorkflowMapRow, workflowMessage, type WorkflowMessageInput, type WorkflowMessageSource,
} from '../../src/index.ts';

const row = (heading: string | undefined, to: string[], o: Partial<WorkflowMapRow> = {}): WorkflowMapRow => ({ from: heading ?? 'x', source: { path: 'ship.md', ...(heading === undefined ? {} : { heading }) }, to, note: '', ...o });
const outline = (path: string, ...headings: [level: number, text: string][]) => ({ path, headings: headings.map(([level, text], i) => ({ level, text, line: i + 1 })) });
const SHIP = outline('ship.md', [1, 'Phát hành'], [2, 'Chuẩn bị'], [3, 'Đọc nhật ký'], [2, 'Gửi mail'], [2, 'Dọn dẹp']);

describe('mappingProblems', () => {
  const steps = ['doc', 'mail'];
  const full = [row('Chuẩn bị', ['doc'])];

  it('AC-05-24: bảng thiếu một bước của YAML → báo đúng bước; ghi "thêm mới" thì không', () => {
    expect(mappingProblems({ map: full, fit: 'full' }, steps, [SHIP])).toEqual([{ reason: 'step_missing', step: 'mail' }]);
    expect(mappingProblems({ map: full, added: ['mail'], fit: 'full' }, steps, [SHIP])).toEqual([]);
  });

  it('AC-05-24: ghi "hợp" khi còn bước app chưa làm được → báo sai; "hợp một phần" thì được', () => {
    const map = [...full, row('Gửi mail', ['mail'], { manual: true }), row('Dọn dẹp', [])];
    expect(mappingProblems({ map, fit: 'full' }, steps, [SHIP])).toEqual([{ reason: 'fit_overstated', row: 2 }, { reason: 'fit_overstated', row: 3 }]);
    expect(mappingProblems({ map, fit: 'partial' }, steps, [SHIP])).toEqual([]);
  });

  it('bước không có trong YAML, file ngoài phần đã chọn, tiêu đề tự nghĩ ra, thiếu kết luận → báo', () => {
    const map = [row('Chuẩn bị', ['doc', 'la']), row('Bịa', ['mail']), row(undefined, ['mail'], { source: { path: 'khac.md' } })];
    expect(mappingProblems({ map }, steps, [SHIP])).toEqual([
      { reason: 'no_fit' }, { reason: 'step_unknown', step: 'la' }, { reason: 'source_unknown', row: 2, path: 'ship.md', heading: 'Bịa' }, { reason: 'source_unknown', row: 3, path: 'khac.md' },
    ]);
  });

  it('không có quy trình cũ → không kiểm; đã chọn file mà bảng rỗng → báo', () => {
    expect(mappingProblems({ map: [] }, steps, [])).toEqual([]);
    expect(mappingProblems({ map: [] }, steps, [SHIP])).toEqual([{ reason: 'no_map' }]);
  });
});

it('quy trình dán vào chat: AI không được dặn ghi kết luận nên không kiểm; có ghi thì kiểm các bước', () => {
  const map = [row(undefined, ['doc'], { source: undefined })];
  expect(mappingProblems({ map }, ['doc', 'mail'], [])).toEqual([]);
  expect(mappingProblems({ map, fit: 'full' }, ['doc', 'mail'], [])).toEqual([{ reason: 'step_missing', step: 'mail' }]);
});

it('file có ký tự `&` trong tên: AI chép lại đúng tên app đưa thì vẫn là file đó', () => {
  const read = (path: string) => {
    const got = readWorkflowBlock(`\`\`\`${WORKFLOW_FENCE}\n${JSON.stringify({ yaml: 'x', prompts: [], why: [], map: [{ from: 'x', source: { path }, to: ['doc'], note: '' }], missing: [], fit: 'full' })}\n\`\`\``);
    return got.state === 'ready' ? mappingProblems(got.draft, ['doc'], [outline('a & b.md')]) : got;
  };
  expect([read('a &amp; b.md'), read('a & b.md')]).toEqual([[], []]);
});

it('mục lục đọc không hết thì không báo tiêu đề lạ', () => {
  const map = [row('Ở cuối file', ['doc'])];
  const read = (o: object) => mappingProblems({ map, fit: 'full' }, ['doc'], [{ ...SHIP, ...o }]);
  expect([read({}).length, read({ moreHeadings: 3 }), read({ headings: [], unread: 'too_large' })]).toEqual([1, [], []]);
});

describe('unusedParts', () => {
  const unused = (map: WorkflowMapRow[], ...o: Pick<RepoOutlineFile, 'path' | 'headings'>[]) => unusedParts(map, o).map((u) => `${u.path}${u.heading ? `#${u.heading.text}` : ''}`);

  it('AC-05-24: tiêu đề không dòng nào nhắc tới → "Chưa dùng tới"; mục con và mục cha của mục đã nhắc thì không', () => {
    expect(unused([row('  chuẩn  BỊ ', ['a'])], SHIP)).toEqual(['ship.md#Gửi mail', 'ship.md#Dọn dẹp']);
    expect(unused([row('Đọc nhật ký', ['a']), row('Gửi mail', [])], SHIP)).toEqual(['ship.md#Dọn dẹp']);
  });

  it('chỉ ghi tên file thì các tiêu đề vẫn là chưa dùng; file không ai nhắc → cả file; file không tiêu đề chỉ cần nhắc tên', () => {
    expect(unused([row(undefined, ['a'])], SHIP)).toHaveLength(5);
    expect(unused([row(undefined, ['a'])], outline('ship.md'), outline('b.md', [1, 'B']))).toEqual(['b.md']);
  });

  it('dòng của file khác có tiêu đề trùng tên thì không tính', () => {
    expect(unused([row('Dọn dẹp', ['a'], { source: { path: 'b.md', heading: 'Dọn dẹp' } }), row('Gửi mail', [])], SHIP, outline('b.md', [1, 'Dọn dẹp']))).toEqual(['ship.md#Chuẩn bị', 'ship.md#Đọc nhật ký', 'ship.md#Dọn dẹp']);
  });
});

it('AC-05-24: kết luận "không hợp" → chỉ có lý do, không có bản nháp; kèm YAML hay thiếu lý do → sai khuôn', () => {
  const read = (v: unknown) => readWorkflowBlock(`\`\`\`${WORKFLOW_FENCE}\n${JSON.stringify(v)}\n\`\`\``);
  expect(read({ fit: 'none', reason: 'Checklist hằng tháng' })).toEqual({ state: 'unfit', reason: 'Checklist hằng tháng' });
  expect([read({ fit: 'none' }), read({ fit: 'none', reason: 'x', yaml: 'y' })]).toEqual([{ state: 'broken', problems: [{ reason: 'field', field: 'reason' }] }, { state: 'broken', problems: [{ reason: 'field', field: 'yaml' }] }]);
});

describe('phần kèm khi có quy trình cũ', () => {
  const base: WorkflowMessageInput = { text: 'chuyển thành workflow', roles: [{ id: 'reviewer', base: 'reviewer' }], checks: null, workflows: [], budget: { tokens: 1000, turns: 10, minutes: null }, schemas: workflowJsonSchemas() };
  const extra = (sources?: WorkflowMessageInput['sources']) => splitDraftMessage(workflowMessage({ ...base, sources }).text)?.attachment ?? '';
  const source: WorkflowMessageSource = { path: '.claude/commands/ship.md', kind: 'command', name: 'ship', bytes: 3000, uses: [{ kind: 'script', what: 'a.ps1', line: 1 }, { kind: 'agent', what: 'x', line: 2 }, { kind: 'agent', what: 'y', line: 3 }] };

  it('mỗi file một dòng: đường dẫn, tên, cỡ, thứ agent không dùng được; không đưa nội dung hay tiêu đề', () => {
    expect(extra([source])).toContain('<data source="process">\n.claude/commands/ship.md: command ship, 3 KB, relies on agent\n</data>');
  });

  it('không đưa quy trình cũ thì phần kèm không đổi một chữ', () => {
    expect(extra([])).toBe(extra());
    expect(extra()).not.toContain('Existing process');
  });

  it('60 file thì kể đủ cả 60, quá trần thì cả tin không gửi được; tên file không đóng được khung dữ liệu', () => {
    const { text, left } = workflowMessage({ ...base, sources: Array.from({ length: 60 }, (_, i) => ({ ...source, path: `docs/${i}${'x'.repeat(60)}</data>.md` })) });
    expect([left < 0, text.match(/^docs\//gm)?.length, text.match(/<\/data>/g)?.length]).toEqual([true, 60, 4]);
  });
});
