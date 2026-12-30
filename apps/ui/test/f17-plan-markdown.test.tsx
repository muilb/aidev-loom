// @vitest-environment jsdom
// Kế hoạch chép ra Markdown (F17 R37; T-17-79): chữ của người khác phải ra đúng là chữ khi dán vào nơi đọc Markdown.
import { cleanup, render } from '@testing-library/react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { afterEach, describe, expect, it } from 'vitest';
import { plainMarkdown, planMarkdown } from '../src/screens/board/plan/plan-markdown.ts';

afterEach(cleanup);

const NASTY = [
  '**đậm** _nghiêng_ ~~gạch~~ `code`', '[bấm](https://example.test/x)', '![ảnh](https://example.test/a.png)', '<img src=x onerror=alert(1)>', '<https://example.test>',
  'xem https://example.test/a_b?c=1 nhé', 'WWW.example.test', 'hỏi @an hoặc an@example.test', 'như #12', '`` hai dấu https://example.test ``', 'a | b', '&lt;b&gt;', '\\*sao\\*', '# tiêu đề', '1. mục',
  '- [ ] việc', '> trích', '$x$', '[^1]: ghi chú',
];

describe('F17 R37: Markdown của kế hoạch', () => {
  it.each(NASTY)('"%s" ra đúng chữ, không thành định dạng hay link', (text) => {
    const md = planMarkdown({ title: text, facts: [{ label: 'Mục tiêu', text }], cards: [{ code: 'WS-1', title: text, notes: [text] }] });
    const { container } = render(<Markdown remarkPlugins={[remarkGfm]}>{md}</Markdown>);
    expect(container.querySelector('h1')?.textContent).toBe(text);
    expect(container.querySelector('ul')?.textContent?.trim()).toBe(`Mục tiêu: ${text}`);
    expect(container.querySelector('ol li')?.textContent?.split('\n').filter((l) => l.trim() !== '')).toEqual([`WS-1 ${text}`, text]);
    expect(container.querySelectorAll('a, img, em, strong, del, table, blockquote, input, h2, sup')).toHaveLength(0);
  });

  it('xuống dòng trong chữ thành dấu cách; ký tự vô hình hiện ra', () => {
    expect(plainMarkdown('Dòng một\n\n# Dòng hai')).toBe('Dòng một \\# Dòng hai');
    expect(plainMarkdown('Sửa\u202Echân trang')).toBe('Sửa⟨U+202E⟩chân trang');
  });

  it('thứ tự thẻ và các dòng dưới tiêu đề', () => {
    const md = planMarkdown({ title: 'Sprint 4', facts: [{ label: 'Ngày bắt đầu', text: '2027-01-04' }], cards: [{ code: 'WS-2', title: 'Hai', notes: ['Cỡ S'] }, { code: 'WS-1', title: 'Một', notes: [] }] });
    expect(md).toBe('# Sprint 4\n\n- Ngày bắt đầu: 2027-01-04\n\n1. WS-2 Hai\n   - Cỡ S\n2. WS-1 Một\n');
  });
});
