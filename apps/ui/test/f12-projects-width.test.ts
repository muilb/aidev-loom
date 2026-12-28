// T-16-49 phần Projects: bề rộng nội dung (F16 R31, AC-16-28). jsdom không có layout nên chỉ kiểm quy tắc CSS; số đo thật
// thuộc E2E bề rộng.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync(new URL('../src/screens/projects/projects.css', import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/\s+/g, ' ');
const rule = (selector: string) => css.split('}').map((b) => b.split('{')).filter(([s]) => s?.trim() === selector).map(([, body]) => body).join();

describe('bề rộng màn Projects', () => {
  it('AC-16-28 (CSS): một cột tối đa 1 000 px, sát cạnh danh mục tab; danh mục thành ô chọn thì sát trái', () => {
    expect(rule('.pj-body')).toContain('grid-template-columns: 180px minmax(0, var(--w-content));');
    expect(rule(".pj-body[data-nav='select']")).toContain('grid-template-columns: minmax(0, var(--w-content));');
    expect(rule('.pj-main')).not.toMatch(/margin|max-width/);
  });

  it('F16 R31: đoạn văn và hàng nhãn, điều khiển hẹp hơn cột', () => {
    expect(rule('.pj-main p')).toContain('max-width: var(--w-prose);');
    expect(rule('.pj-main .pj-edit, .pj-main .pj-row, .pj-main .pj-mem-field')).toContain('max-width: var(--w-row);');
  });
});
