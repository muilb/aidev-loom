// CSS của renderer gộp thành một file theo màn: thiếu một dấu `}` là mọi rule sau đó bị lồng vào rule đang mở và mất tác
// dụng mà build không báo lỗi (`chat.css` từng làm mất CSS của dải bước, tab, hộp tăng budget; T-12-36).
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const SRC = resolve(fileURLToPath(import.meta.url), '../../src');
const files = globSync('**/*.css', { cwd: SRC });
const read = (f: string) => readFileSync(resolve(SRC, f), 'utf8').replace(/\/\*[^]*?\*\//g, '');

describe('CSS của apps/ui', () => {
  it('có file CSS để kiểm', () => expect(files.length).toBeGreaterThan(5));

  it.each(files)('%s: ngoặc cân bằng, không rule nào lồng ngoài @media / @keyframes', (f) => {
    const stack: string[] = [];
    for (const m of read(f).matchAll(/([^{};]*)\{|\}/g)) {
      if (m[0] === '}') expect(stack.pop()).toBeDefined();
      else {
        const selector = (m[1] ?? '').trim();
        expect([selector, stack.filter((s) => !s.startsWith('@'))]).toEqual([selector, []]);
        stack.push(selector);
      }
    }
    expect(stack).toEqual([]);
  });
});

/** Khối khai báo của đúng một selector, trong hoặc ngoài @container. */
const rule = (css: string, selector: string) => css.split('}').map((b) => b.split('{')).filter((b) => b.at(-2)?.trim() === selector).map((b) => b.at(-1) ?? '');

describe('T-16-50: nền chung cho mọi màn', () => {
  it('kiểu chung nạp đúng một lần ở main.tsx, trước App nên CSS của màn ghi đè được', () => {
    const importers = globSync('**/*.{ts,tsx}', { cwd: SRC }).filter((f) => /import '[^']*controls\.css'/.test(readFileSync(resolve(SRC, f), 'utf8')));
    expect(importers).toEqual(['main.tsx']);
    const main = readFileSync(resolve(SRC, 'main.tsx'), 'utf8');
    const order = ["'./theme/base.css'", "'./theme/controls.css'", "'./app/App.tsx'"].map((x) => main.indexOf(x));
    expect(order.every((x) => x > 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('F16 R31: biến bề rộng đúng số trong spec', () => {
    const base = read('theme/base.css');
    const widths = Object.fromEntries([...base.matchAll(/--(w-[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2]]));
    expect(widths).toEqual({ 'w-content': '1000px', 'w-prose': '760px', 'w-review': '1100px', 'w-two-col': '1600px', 'w-row': '640px', 'w-steps': '720px', 'w-number': '150px', 'w-panel': '380px', 'w-panel-wide': '480px', 'w-panel-compare': '640px' });
  });

  it('F16 R31: khung chính là vùng đo tên `main`; khung hai cột chỉ chia cột từ 1 200 px', () => {
    expect(rule(read('shell/shell.css'), '.shell-main').join()).toMatch(/container:\s*main \/ inline-size;/);
    const css = read('theme/controls.css');
    const [narrow, wide, ...rest] = rule(css, '.sh-two-col');
    expect(rest).toEqual([]);
    expect(narrow).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/);
    expect(narrow).toMatch(/max-width:\s*var\(--w-two-col\);/);
    expect(wide).toMatch(/grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\);/);
    expect(css).toMatch(/@container main \(min-width: 1200px\) \{\s*\.sh-two-col \{/);
  });

  it('AC-16-28 (một phần): Settings căn giữa cả màn theo khung hai cột; không còn bề rộng viết cứng ở cột', () => {
    const css = read('screens/settings/settings.css');
    expect(rule(css, '.st-screen').join()).toMatch(/max-width:\s*var\(--w-two-col\);\s*margin-inline:\s*auto;/);
    expect(rule(css, '.st-form').join()).toMatch(/min-width:\s*0;/);
    expect(rule(css, '.st-form > .sh-two-col').join()).toMatch(/width:\s*100%;/);
    expect(css.match(/max-width:\s*\d+px/g)).toBeNull();
  });

  it('nút chính khi tắt giữ màu chữ trên nền nhấn (không bị `.sh-btn:disabled` đổi sang chữ mờ)', () => {
    const css = read('theme/controls.css');
    expect(rule(css, '.sh-btn-primary:disabled').join()).toMatch(/color:\s*var\(--accent-fg\);/);
    expect(css.indexOf('.sh-btn-primary:disabled')).toBeGreaterThan(css.indexOf('.sh-btn:disabled'));
  });
});

describe('T-16-54: font giao diện', () => {
  it('Segoe UI đứng trước font Nhật và không kiểu nào đổi thứ tự theo ngôn ngữ: chữ Việt không bị tách dấu ở giao diện JA', () => {
    const stack = /--font-ui:\s*([^;]+);/.exec(read('theme/base.css'))?.[1] ?? '';
    expect(stack.split(',').map((x) => x.trim()).slice(0, 3)).toEqual(["'Segoe UI'", "'Yu Gothic UI'", 'Meiryo']);
    // Font Nhật chỉ được khai ở hai biến font chung (`--font-ui`, `--font-mono`).
    const elsewhere = files.flatMap((f) => [...read(f).matchAll(/[^;{}]*(?:Yu Gothic|Meiryo)[^;{}]*/g)].map((m) => m[0].trim())).filter((d) => !d.startsWith('--font-ui:'));
    expect(elsewhere).toEqual([]);
    expect(files.filter((f) => /:lang\(|\[lang/.test(read(f)))).toEqual([]);
  });
});

describe('T-16-55: nhãn dưới icon', () => {
  it('thanh icon giữ 48 px (F16 R1); nhãn dùng hết bề rộng, chỉ ngắt giữa chữ khi một chữ dài hơn cả thanh', () => {
    expect(read('theme/base.css')).toMatch(/--icon-bar-width:\s*48px;/);
    const label = rule(read('shell/shell.css'), '.shell-iconbar-label').join();
    expect(label).toMatch(/word-break:\s*keep-all;/);
    expect(label).toMatch(/overflow-wrap:\s*break-word;/);
    expect(label).not.toMatch(/padding/);
  });
});

describe('T-16-52: thẻ, danh mục dọc, hàng lựa chọn', () => {
  const css = read('theme/controls.css');

  it('NFR-09: mục đang chọn có thêm vạch bên cạnh, không chỉ đổi màu nền; `aria-current="false"` không tính là đang chọn', () => {
    const selected = ".sh-nav-item:is([aria-current]:not([aria-current='false']), [aria-selected='true'])";
    expect(rule(css, selected).join()).toMatch(/box-shadow:\s*inset 3px 0 0 var\(--accent\);/);
  });

  it('NFR-09: hàng lựa chọn giấu radio bằng `opacity`, vẫn nhận phím; focus vẽ trên nhãn, đổi màu khi mục có nền nhấn', () => {
    const input = rule(css, '.sh-seg input').join();
    expect(input).toMatch(/opacity:\s*0;/);
    expect(input).not.toMatch(/display:|visibility:|pointer-events:/);
    expect(rule(css, '.sh-seg > label:has(:focus-visible)').join()).toMatch(/outline:\s*2px solid var\(--focus\);/);
    expect(rule(css, '.sh-seg > label:has(:checked:focus-visible)').join()).toMatch(/outline-color:\s*var\(--accent-fg\);/);
  });
});

describe('T-12-54: bảng vai trò và khung sửa ở Settings › Agent', () => {
  it('F16 R31: khung sửa chỉ sang bên phải khi đang sửa và khung chính từ 1 200 px; hẹp hơn thì xếp một cột', () => {
    const css = read('screens/settings/settings.css').replace(/\s+/g, ' ');
    const wide = css.slice(css.indexOf('@container main (min-width: 1200px) { .st-agent[data-editing]'));
    expect(wide).toMatch(/^@container main \(min-width: 1200px\) \{ \.st-agent\[data-editing\] \{ grid-template-columns: minmax\(0, 2fr\) minmax\(0, 1fr\);/);
    expect(wide).toContain('.st-agent[data-editing] > .st-panel { grid-area: 1 / 2 / span 3; }');
    expect(rule(read('screens/settings/settings.css'), '.st-agent').join()).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/);
  });
});

describe('T-16-49: bề rộng Cần bạn, Workflows, Memory', () => {
  const has = (file: string, selector: string, ...props: string[]) => {
    const body = rule(read(file), selector).join().replace(/\s+/g, ' ');
    for (const x of props) expect(body).toContain(x);
  };

  it('AC-16-28 (CSS): Cần bạn một cột 1 000 px, Workflows và Memory 1 600 px, đều căn giữa; không còn bề rộng viết cứng', () => {
    has('screens/needs-you/needs-you.css', '.nq', 'max-width: var(--w-content);', 'margin-inline: auto;');
    has('screens/workflows/workflows.css', '.wf-screen', 'max-width: var(--w-two-col);', 'margin-inline: auto;');
    has('screens/workflows/workflows.css', '.wf-steps', 'max-width: var(--w-steps);');
    has('screens/workflows/workflows.css', '.wf-main p', 'max-width: var(--w-prose);');
    has('screens/memory/memory.css', '.mm', 'max-width: var(--w-two-col);', 'margin-inline: auto;');
    has('screens/memory/memory.css', '.mm-main p', 'max-width: var(--w-prose);');
    for (const f of ['needs-you/needs-you', 'workflows/workflows', 'memory/memory']) expect(read(`screens/${f}.css`)).not.toMatch(/\bmax-width:\s*\d+(px|rem);/);
  });

  it('F16 R31: Memory hai cột từ khung chính 900 px, chỉ khi mục có nội dung', () => {
    const css = read('screens/memory/memory.css').replace(/\s+/g, ' ');
    const wide = css.slice(css.indexOf('@container main (min-width: 900px)'));
    expect(wide).toContain('.mm-cols:has(> .mm-content) { grid-template-columns: minmax(0, 1fr) max(300px, 28%); }');
    expect(rule(read('screens/memory/memory.css'), '.mm-cols').join()).toMatch(/grid-template-columns:\s*minmax\(0, 1fr\);/);
  });
});

it('AC-01-15 (T-03-36): nút lọc ở sidebar Sessions không cắt chữ, thiếu chỗ thì xuống dòng cùng nút "⋯"', () => {
  const css = read('screens/sessions/tree/tree.css');
  expect(rule(css, '.ss-filters').join()).toMatch(/flex-wrap:\s*wrap/);
  expect(rule(css, '.ss-filter-row').join()).toMatch(/display:\s*contents/);
  expect(rule(css, '.ss-filter').join()).not.toMatch(/overflow|text-overflow|min-width/);
});

it('Thẻ duyệt: dòng cần chú ý có màu cảnh báo, câu "check cũ" chữ phụ; kiểu nút liên kết chỉ khai một chỗ, ở controls.css', () => {
  const css = read('components/approval/approval.css');
  // Khối có nhiều selector: tìm theo từng selector.
  const of = (selector: string) => css.split('}').map((b) => b.split('{')).filter((b) => (b[0] ?? '').split(',').some((s) => s.trim() === selector)).map((b) => (b[1] ?? '').trim());
  for (const s of ['.ap-jev-drift', '.ap-concerns', '.ap-concerns .ap-link']) expect([s, of(s)]).toEqual([s, ['color: var(--warning);']]);
  expect(of('.ap-stale')).toEqual([expect.stringMatching(/^display: block;\s+color: var\(--fg-muted\);$/)]);
  expect(of('.ap-link')).toEqual([]);
  expect(rule(read('theme/controls.css'), '.ap-link')).toEqual([expect.stringMatching(/background: none;[^]*color: var\(--accent\);[^]*text-decoration: underline;/)]);
});
