// @vitest-environment jsdom
import { TRANSCRIPT_PAGE_MAX, type AgentErrorCode, type Id, type TranscriptEntry } from '@aidev/contracts';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeId,fakeTranscript, fakeTurn, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ConversationTab } from './ConversationTab.tsx';
import { appendEntries, buildRows, prependEntries, toolTarget } from './model.ts';
import { safeUrl } from './SafeMarkdown.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S1 = fakeId(101);
const S2 = fakeId(102);

function entry(sessionId: Id, n: number, item: TranscriptEntry['item']): TranscriptEntry {
  return { id: `${sessionId}:x${n}`, stepRunId: fakeId(1, '01S'), turn: 1, ts: 1_000 + n, item };
}

function setup(store: Map<Id, TranscriptEntry[]>, sessionId: Id = S1) {
  const engine = createFakeEngine();
  registerFakeTranscript(engine, store);
  return renderWithEngine(<ConversationTab sessionId={sessionId} />, { engine });
}

describe('transcript/model (F03 R4)', () => {
  it('ghép tool_call với tool_result / tool_blocked theo id, ẩn usage + done', () => {
    const rows = buildRows([
      entry(S1, 1, { type: 'user', text: 'hỏi' }),
      entry(S1, 2, { type: 'turn', agent: { provider: 'claude', model: 'opus' } }),
      entry(S1, 3, { type: 'tool_call', id: 'a', name: 'Edit', input: { file_path: 'src/a.ts', old_string: 'x' } }),
      entry(S1, 4, { type: 'tool_call', id: 'b', name: 'Bash', input: { command: 'npm   test' } }),
      entry(S1, 5, { type: 'tool_result', id: 'a', ok: true, summary: 'ok' }),
      entry(S1, 6, { type: 'tool_blocked', id: 'b', name: 'Bash', rule: 'profile.chat', reason: 'chat không chạy Bash' }),
      entry(S1, 7, { type: 'usage', scope: 'call', input: 1, output: 1, cacheRead: 0, cacheWrite: 0 }),
      entry(S1, 8, { type: 'done', sdkSessionId: 's', finalText: 'x' }),
      entry(S1, 9, { type: 'text', text: '   ' }),
    ]);
    expect(rows.map((r) => r.kind)).toEqual(['user', 'turn', 'tool', 'tool']);
    expect(rows[2]).toMatchObject({ name: 'Edit', target: 'src/a.ts', status: 'ok', resultSummary: 'ok' });
    expect(rows[3]).toMatchObject({ name: 'Bash', target: 'npm test', status: 'blocked', blocked: { rule: 'profile.chat' } });
  });

  it('F06 R17: mã phiên của hãng (`provider_session`) không thành dòng, không ngắt khối đang hiện', () => {
    const said = [entry(S1, 1, { type: 'text', text: 'một' }), entry(S1, 2, { type: 'text', text: 'hai' })];
    const opened = entry(S1, 1, { type: 'provider_session', sdkSessionId: 'phien-1' });
    expect(buildRows([opened, ...said])).toEqual(buildRows(said));
    expect(buildRows([opened])).toEqual([]);
  });

  it('kết quả tool không có call (call ở trang cũ chưa tải) vẫn có dòng riêng', () => {
    const rows = buildRows([entry(S1, 1, { type: 'tool_result', id: 'z', ok: false, summary: 'lỗi' })]);
    expect(rows).toMatchObject([{ kind: 'tool', status: 'failed', resultSummary: 'lỗi' }]);
  });

  it('toolTarget: chuỗi một dòng, cắt dài, không có trường quen thì lấy chuỗi đầu', () => {
    expect(toolTarget({ pattern: 'foo' })).toBe('foo');
    expect(toolTarget({ x: 1, y: 'abc' })).toBe('abc');
    expect(toolTarget(null)).toBe('');
    expect(toolTarget('a'.repeat(500))).toHaveLength(120);
  });

  it('append / prepend bỏ mục trùng id', () => {
    const t = fakeTurn(S1, 1);
    const [a, b, c] = [t.slice(0, 1), t.slice(1, 2), t.slice(2, 3)];
    const ids = t.slice(0, 3).map((e) => e.id);
    expect(appendEntries([...a, ...b], [...b, ...c]).map((e) => e.id)).toEqual(ids);
    expect(prependEntries([...b, ...c], [...a, ...b]).map((e) => e.id)).toEqual(ids);
  });
});

describe('tab Hội thoại (T-03-02)', () => {
  it('AC-03-08: markdown chứa <script> / javascript: hiện dạng chữ, không thực thi, link không có href nguy hiểm', async () => {
    const md = 'Xin chào <script>window.__pwned = 1</script> [bấm](javascript:alert(1)) <img src=x onerror="window.__pwned=2"> [ok](https://example.com)';
    setup(new Map([[S1, [entry(S1, 1, { type: 'text', text: md })]]]));
    const log = await screen.findByRole('log', { name: 'Hội thoại' });
    expect(log.textContent).toContain('<script>window.__pwned = 1</script>');
    expect(log.querySelector('script')).toBeNull();
    expect(log.querySelector('img')).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
    const hrefs = [...log.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs).toEqual(['https://example.com']);
    expect(safeUrl('javascript:alert(1)')).toBe('');
    expect(safeUrl('file:///C:/x')).toBe('');
    expect(safeUrl('https://a.b/c')).toBe('https://a.b/c');
  });

  it('AC-03-07: tool bị chặn hiện quy tắc chặn, các dòng sau vẫn hiển thị', async () => {
    setup(
      new Map([
        [
          S1,
          [
            entry(S1, 1, { type: 'tool_call', id: 'w', name: 'Write', input: { file_path: 'src/x.ts', content: 'x' } }),
            entry(S1, 2, { type: 'tool_blocked', id: 'w', name: 'Write', rule: 'profile.read-only', reason: 'chat không ghi file' }),
            entry(S1, 3, { type: 'text', text: 'Mình không sửa được file.' }),
          ],
        ],
      ]),
    );
    expect(await screen.findByText(/Bị chặn bởi quy tắc profile\.read-only/)).toBeTruthy();
    expect(screen.getByText(/chat không ghi file/)).toBeTruthy();
    expect(screen.getByText('Mình không sửa được file.')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Write src\/x\.ts.*bị chặn/ })).toBeTruthy();
  });

  it('T-04-38: lượt bị dừng (`aborted`) → "Đã dừng lượt.", không phải dòng lỗi; hết giờ và lỗi khác vẫn là dòng lỗi', async () => {
    const error = (n: number, code: AgentErrorCode) => entry(S1, n, { type: 'error', code, message: 'x', retryable: false });
    setup(new Map([[S1, [error(1, 'aborted'), error(2, 'timeout'), error(3, 'internal')]]]));
    expect((await screen.findByText('Đã dừng lượt.')).className).toBe('tr-note');
    expect([...document.querySelectorAll('.tr-error')].map((e) => e.textContent)).toEqual(['Lượt agent gặp lỗi (timeout).', 'Lượt agent gặp lỗi (internal).']);
    expect(screen.queryByText(/aborted/)).toBeNull();
  });

  it('T-04-41: hết hạn mức, giới hạn tốc độ → báo bằng câu, có giờ dùng lại được khi hãng báo; không hiện mã', async () => {
    const at = new Date(2026, 11, 31, 15, 40).getTime();
    const error = (n: number, code: AgentErrorCode, availableAt?: number) => entry(S1, n, { type: 'error', code, message: 'x', retryable: false, ...(availableAt === undefined ? {} : { availableAt }) });
    setup(new Map([[S1, [error(1, 'quota', at), error(2, 'quota'), error(3, 'rate_limited')]]]));
    expect((await screen.findByText(/^Agent đã hết hạn mức\. Dùng lại được từ .*15:40.*\.$/)).textContent).toContain('31');
    expect(screen.getByText('Agent đã hết hạn mức. Hãng không báo giờ dùng lại được.')).toBeTruthy();
    expect(screen.getByText('Hãng đang giới hạn tốc độ, lượt này chưa chạy xong.')).toBeTruthy();
    expect(screen.queryByText(/quota|rate_limited/)).toBeNull();
  });

  it('F03 R4: tool call thu gọn một dòng, bấm (hoặc Enter) để bung input + kết quả', async () => {
    setup(new Map([[S1, fakeTurn(S1, 1)]]));
    const btn = await screen.findByRole('button', { name: /Read src\/a1\.ts.*thành công/ });
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('120 dòng')).toBeNull();
    btn.focus();
    await userEvent.setup().keyboard('{Enter}');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('120 dòng')).toBeTruthy();
    expect(screen.getByText(/"file_path": "src\/a1\.ts"/)).toBeTruthy();
  });

  it('AC-03-01: mục mới qua topic session:<id> hiện ngay, không gọi lại session.transcript', async () => {
    const { engine } = setup(new Map([[S1, fakeTurn(S1, 1)]]));
    await screen.findByText('Xong lượt 1.');
    expect(engine.subscriberCount(`session:${S1}`)).toBe(1);
    const before = engine.calls.filter((c) => c.name === 'session.transcript').length;
    act(() => engine.emit(`session:${S1}`, [{ type: 'transcript', entries: fakeTurn(S1, 2) }]));
    expect(await screen.findByText('Xong lượt 2.')).toBeTruthy();
    expect(screen.getByText('Xong lượt 1.')).toBeTruthy();
    expect(engine.calls.filter((c) => c.name === 'session.transcript')).toHaveLength(before);
  });

  it('AC-03-03: transcript lớn tải theo trang ≤ 200 mục, chỉ dựng dòng đang thấy; "Tải tin cũ hơn" tải trang trước', async () => {
    const { engine, container } = setup(new Map([[S1, fakeTranscript(S1, 2_000)]]));
    // Trang đầu = 100 mục mới nhất (lượt 1984…2000); jsdom không cuộn nên chỉ kiểm phần đầu cửa sổ ảo.
    expect((await screen.findAllByText(/^Xong lượt 198\d\.$/)).length).toBeGreaterThan(0);
    expect(screen.queryByText('Xong lượt 1.')).toBeNull();
    const limits = () => engine.calls.filter((c) => c.name === 'session.transcript').map((c) => (c.input as { limit?: number }).limit ?? 0);
    expect(Math.max(...limits())).toBeLessThanOrEqual(TRANSCRIPT_PAGE_MAX);
    expect(container.querySelectorAll('.tr-row').length).toBeLessThan(60);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Tải tin cũ hơn' }));
    await waitFor(() => expect(limits()).toHaveLength(2));
    expect(engine.calls.filter((c) => c.name === 'session.transcript').at(-1)?.input).toMatchObject({ sessionId: S1, cursor: expect.any(String) });
    expect(Math.max(...limits())).toBeLessThanOrEqual(TRANSCRIPT_PAGE_MAX);
  });

  it('AC-03-04: đổi session bỏ dữ liệu cũ ngay, chuyển kênh session:<id>, push của session cũ không hiện', async () => {
    const store = new Map([
      [S1, fakeTurn(S1, 1)],
      [S2, [entry(S2, 1, { type: 'text', text: 'Nội dung của B' })]],
    ]);
    const { engine, rerender } = setup(store);
    await screen.findByText('Xong lượt 1.');
    rerender(<ConversationTab sessionId={S2} />);
    expect(screen.queryByText('Xong lượt 1.')).toBeNull();
    expect(await screen.findByText('Nội dung của B')).toBeTruthy();
    expect(engine.subscriberCount(`session:${S1}`)).toBe(0);
    expect(engine.subscriberCount(`session:${S2}`)).toBe(1);
    act(() => engine.emit(`session:${S1}`, [{ type: 'transcript', entries: fakeTurn(S1, 2) }]));
    await Promise.resolve();
    expect(screen.queryByText('Xong lượt 2.')).toBeNull();
  });

  // jsdom không có layout: kiểm các quy tắc quyết định bề rộng; số đo trên trình duyệt thật ghi ở PR T-03-33.
  it('AC-03-27: khung ≤ --w-content ở giữa, đoạn văn và tin người dùng cùng mép phải, code và bảng dùng hết khung', () => {
    const css = ['../transcript.css', '../../chat/chat.css'].map((f) => readFileSync(resolve(fileURLToPath(import.meta.url), f), 'utf8')).join('\n').replace(/\/\*[^]*?\*\//g, '');
    /** Khai báo của mọi quy tắc có đúng danh sách selector này, bỏ khoảng trắng thừa. */
    const rule = (selector: string) =>
      [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((m) => m[1]?.replace(/\s+/g, ' ').trim() === selector)
        .map((m) => m[2]?.replace(/\s+/g, ' ').trim())
        .join(' ');
    expect(rule('.tr-scroll > *')).toBe('max-width: var(--w-content); margin-inline: auto; container-type: inline-size;');
    expect(rule('.tr-tab > :not(.tr-scroll)')).toContain('max-width: calc(var(--w-content) + 2 * var(--space-3)); margin-inline: auto;');
    expect(rule('.tr-user, .md')).toBe('--tr-spare: max(0px, 100cqi - var(--w-prose)); margin-inline-end: var(--tr-spare);');
    expect(rule('.tr-user')).toContain('width: fit-content; margin-inline-start: auto;');
    expect(rule('.md pre, .md table')).toBe('margin-inline-end: calc(-1 * var(--tr-spare));');
    // Chat: ô nhắn tin và hộp hỏi thẳng hai mép với khung hội thoại.
    expect(rule('.ch')).toContain('--ch-gutter: max(var(--space-3), (100% - var(--w-content)) / 2);');
    expect(rule('.ch-composer')).toContain('padding: var(--space-2) var(--ch-gutter);');
    expect(rule('.ch-budget')).toContain('margin: 0 var(--ch-gutter);');
    expect(rule('.tr-tool-detail pre, .md pre')).toMatch(/overflow: auto;.*white-space: pre;/);
  });

  it.each([
    ['vi', 'Khối code', 'Đầu vào', 'Kết quả'],
    ['ja', 'コードブロック', null, null],
  ] as const)('AC-03-27: khối code trong tin và trong tool focus được bằng bàn phím, có nhãn (%s)', async (lng, code, input, result) => {
    const engine = createFakeEngine();
    const items: TranscriptEntry['item'][] = [
      { type: 'text', text: '```ts\nconst dai = 1;\n```' },
      { type: 'tool_call', id: 'a', name: 'Bash', input: { command: 'npm test' } },
      { type: 'tool_result', id: 'a', ok: true, summary: 'xong' },
    ];
    registerFakeTranscript(engine, new Map([[S1, items.map((x, i) => entry(S1, i + 1, x))]]));
    renderWithEngine(<ConversationTab sessionId={S1} />, { engine, lng });
    const block = await screen.findByRole('group', { name: code });
    expect([block.tagName, block.tabIndex, block.textContent]).toEqual(['PRE', 0, 'const dai = 1;\n']);
    if (input === null) return;
    await userEvent.click(screen.getByRole('button', { name: /Bash/ }));
    for (const name of [input, result]) expect(screen.getByRole('group', { name })).toHaveProperty('tabIndex', 0);
  });

  it('NFR-10: tiếng Nhật, không còn chuỗi tiếng Việt của khung', async () => {
    const engine = createFakeEngine();
    registerFakeTranscript(engine, new Map([[S1, [entry(S1, 1, { type: 'user', text: 'q' })]]]));
    renderWithEngine(<ConversationTab sessionId={S1} />, { engine, lng: 'ja' });
    const log = await screen.findByRole('log', { name: '会話' });
    expect(within(log).getByText('あなた')).toBeTruthy();
  });
});
