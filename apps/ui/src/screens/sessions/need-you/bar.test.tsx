// @vitest-environment jsdom
// Cột duyệt và thanh (F03 R3b, T-03-32). jsdom không có bố cục: `bar` giả kết quả ẩn / hiện của `@container`, còn mốc
// 1 100 px kiểm trên chính file CSS.
import type { ApprovalView } from '@aidev/contracts';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { readFileSync } from 'node:fs';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { installDomStubs, renderShellApp } from '../../../../test/shell/helpers.tsx';
import { fakeCheckStep, fakeDecisionPayload, fakeInputPayload, fakePolicyPayload, fakeReviewPayload, registerFakeApproval, registerFakeInput } from '../../../components/approval/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeSettings, registerFakeSessions } from '../fake/engine.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { fakeNode } from '../fake/tree.ts';
import { installFakeLayout } from '../test-utils.tsx';

beforeAll(() => {
  installFakeLayout(8000);
  installDomStubs();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility;
});

/** Dạng thanh: ô nhập trong thẻ chưa mở thì ẩn, như CSS dưới 1 100 px; phần tử ẩn không nhận focus, như trình duyệt. */
function bar() {
  Element.prototype.checkVisibility = function (this: Element) {
    return !(this.matches('input, textarea, select') && this.closest('.ny-card[data-open="false"]'));
  };
  const focus = HTMLElement.prototype.focus;
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, o) {
    if (this.checkVisibility()) focus.call(this, o);
  });
}

async function open(payload: ApprovalView['payload']) {
  const engine = createFakeEngine();
  const s = { ...fakeSession({ n: 1, title: 'Phiên A', state: 'waiting', waitingFor: 'approval' }), pendingApprovalId: fakeId(501) };
  const settings = fakeSettings();
  settings.ui.sessions = { view: 'session', openSessionId: s.id };
  registerFakeSessions(engine, { chats: 0, loose: [fakeNode(1, { id: s.id, title: s.title, state: s.state, waitingFor: s.waitingFor, workflowId: 'feature' })], projects: [] }, settings);
  registerFakeTranscript(engine, new Map([[s.id, []]]));
  registerFakeApproval(engine, { checks: [fakeCheckStep('test', 1, { unit: 'passed' })] });
  if (payload.kind === 'input' || payload.kind === 'decision') registerFakeInput(engine, payload);
  const approval = { id: fakeId(501), sessionId: s.id, sessionTitle: s.title, projectId: null, kind: payload.kind, title: payload.title, createdAt: Date.now(), expiresAt: null };
  engine.handle('session.get', () => s);
  engine.handle('approvals.pending', () => ({ items: [approval], nextCursor: null }));
  engine.handle('approval.get', () => ({ approval, stepRunId: fakeId(601), state: 'pending', payload, decision: null }));
  await renderShellApp('vi', { engine });
  const card = await screen.findByRole('region', { name: /^Cần bạn · / }, { timeout: 5000 });
  const box = card.parentElement as HTMLElement;
  const sent = () => engine.calls.filter((c) => /^approval\.(decide|submitInput)$/.test(c.name)).map((c) => c.input);
  return { card, box, sent, user: userEvent.setup(), toggle: () => box.querySelector('.ny-toggle') as HTMLButtonElement };
}

describe('Dạng thanh (F03 R3b)', () => {
  it.each([
    ['Yêu cầu sửa', /^Yêu cầu sửa/, '{c}', 'request_changes'],
    ['Từ chối', /^Từ chối/, '{r}', 'reject'],
  ])('AC-03-26: "%s" bung thanh, focus ô nhận xét, chưa gửi; bấm lại mới gửi kèm nhận xét', async (_label, name, key, decision) => {
    bar();
    for (const how of ['click', 'phím']) {
      const { card, box, sent, user } = await open(fakeReviewPayload());
      const button = within(card).getByRole('button', { name });
      expect(box.dataset.open).toBe('false');
      if (how === 'click') await user.click(button);
      else {
        card.focus();
        await user.keyboard(key);
      }
      const note = within(card).getByRole('textbox', { name: 'Nhận xét' });
      expect(box.dataset.open).toBe('true');
      await waitFor(() => expect(document.activeElement).toBe(note));
      expect((note as HTMLTextAreaElement).value).toBe('');
      expect(sent()).toEqual([]);
      expect(within(card).queryByRole('alert')).toBeNull();
      await user.keyboard('sửa lại');
      await user.click(button);
      await waitFor(() => expect(sent()).toEqual([{ approvalId: fakeId(501), decision, comment: 'sửa lại' }]));
      cleanup();
    }
  });

  it('F03 R3b: Duyệt gửi ngay trên thanh; Override mở ô lý do trước', async () => {
    bar();
    const a = await open(fakeReviewPayload());
    await a.user.click(within(a.card).getByRole('button', { name: /^Duyệt/ }));
    await waitFor(() => expect(a.sent()).toEqual([{ approvalId: fakeId(501), decision: 'approve' }]));
    cleanup();
    const p = await open(fakePolicyPayload());
    expect(p.card.querySelector('.ap-summary')?.textContent).toBe('3 vi phạm policy');
    await p.user.click(within(p.card).getByRole('button', { name: /^Override/ }));
    await waitFor(() => expect(document.activeElement).toBe(within(p.card).getByRole('textbox')));
    expect(p.sent()).toEqual([]);
  });

  it('AC-03-26: thẻ quyết định và input chỉ có "Trả lời…"; mở ra đưa focus vào thẻ / ô đầu tiên, chưa gửi', async () => {
    bar();
    for (const payload of [fakeDecisionPayload(), fakeInputPayload()]) {
      const { card, box, sent, user, toggle } = await open(payload);
      expect([box.dataset.open, toggle().textContent]).toEqual(['false', 'Trả lời…']);
      await user.click(toggle());
      expect([box.dataset.open, toggle().textContent, toggle().getAttribute('aria-expanded')]).toEqual(['true', 'Thu gọn', 'true']);
      await waitFor(() => expect(document.activeElement).toBe(payload.kind === 'decision' ? card : card.querySelector('input, textarea, select')));
      expect(sent()).toEqual([]);
      cleanup();
    }
  });

  it('F03 R3b: "Mở thẻ duyệt" ở header khi form input đang thu gọn → mở ra và focus ô đầu tiên', async () => {
    bar();
    const { card, box, user } = await open(fakeInputPayload());
    await user.click(await screen.findByRole('button', { name: 'Mở thẻ duyệt' }));
    expect(box.dataset.open).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(card.querySelector('input, textarea, select')));
  });

  it('AC-03-26: base đã tiến có xung đột, không vấn đề khác → dòng base kèm file, Duyệt vẫn là nút chính', async () => {
    bar();
    const { card, box } = await open(fakeReviewPayload({ baseStatus: { aheadBy: 3, conflicts: ['src/auth/login.ts'] } }));
    expect(box.dataset.open).toBe('false');
    expect(card.querySelector('.ap-body > .ap-base')?.textContent).toMatch(/Base đã tiến 3 commit.*src\/auth\/login\.ts/);
    await waitFor(() => expect(within(card).getByRole('button', { name: /^Duyệt/ }).className).toContain('sh-btn-primary'));
  });

  it('AC-03-25: đang viết nhận xét ở cột → thẻ coi như đã mở, qua mốc không ẩn ô và chữ còn nguyên', async () => {
    const { card, box, user } = await open(fakeReviewPayload());
    const note = within(card).getByRole<HTMLTextAreaElement>('textbox', { name: 'Nhận xét' });
    await user.type(note, 'đang viết');
    bar();
    expect([box.dataset.open, note.checkVisibility(), note.value]).toEqual(['true', true, 'đang viết']);
  });
});

describe('CSS của cột và thanh (F03 R3b)', () => {
  const read = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/\s+/g, ' ');
  const css = read('./need-you.css');
  const [base = '', rest = ''] = css.split('@container main (min-width: 1100px) {');
  const [column = '', collapsed = ''] = rest.split('@container main (width < 1100px) {');

  it('AC-03-25: cột 380 px từ 1 100 px khung chính, cạnh phần tab; hẹp hơn là thanh', () => {
    expect(column).toMatch(/\.ny \{ width: 380px; max-height: none;/);
    expect(column).toMatch(/\.ny-toggle \{ display: none; \}/);
    expect(read('../view/view.css')).toContain('@container main (min-width: 1100px) { .sv-main { flex-direction: row-reverse; } }');
  });

  it('AC-03-25: chỉ phần nội dung cuộn, phần lý do + nhận xét + nút không co lại', () => {
    expect(base).toMatch(/\.ny-card \.ap-body \{ min-height: 0; overflow: auto; \}/);
    expect(base).toMatch(/\.ny-card \.ap-form \{ flex: none; \}/);
    expect(base).toMatch(/\.ny-card \.ap-card \{[^}]*max-height: 100%;/);
  });

  it('AC-03-26: thanh thu gọn ẩn ô nhận xét, phương án và nội dung, trừ tóm tắt và dòng base', () => {
    expect(collapsed).toContain(".ny-card[data-open='false'] .ap-form > :is(label, textarea),");
    expect(collapsed).toContain(".ny-card[data-open='false'] .ap-body > :not(.ap-summary, .ap-base),");
    expect(collapsed).toMatch(/\.ap-card > :is\(form, \.ap-options, \.ap-hint, \[role\]\) \{ display: none; \}/);
  });
});
