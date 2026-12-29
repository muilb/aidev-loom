// @vitest-environment jsdom
// T-12-40: Settings › Jev › "Thử câu hỏi" (F12 R20, F14 R21) và danh sách điểm built-in (F12 R21) trên engine giả, gắn trong khung
// thật. Không gọi Jev thật, không dùng khoá thật.
import { BUILTIN_DECISION_POINTS, type ApiOutput, type DecisionListItem, type DecisionsStatus } from '@aidev/contracts';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import type { FakeHandlers } from '../src/dev/fake-engine.ts';
import { RECENT_LIMIT } from '../src/screens/settings/JevPoints.tsx';
import { createFakeJev } from '../src/screens/settings/fake-jev.ts';
import { EMPTY_DRAFT, TEMPLATES, appliedRule, buildTest, formatThreshold, fromTemplate, pointRates, type PlaygroundDraft } from '../src/screens/settings/jev-playground-model.ts';
import { renderInShell, seededSettings } from './f12-shell-harness.tsx';

afterEach(cleanup);

const POINTS: DecisionsStatus['points'] = BUILTIN_DECISION_POINTS.map((point) =>
  point === 'approval.scope_drift'
    ? { point, threshold: 0.7, mode: 'active', auto30d: 3, escalated30d: 1 }
    : point === 'workflow.route'
      ? { point, threshold: 0.8, mode: 'active', auto30d: 0, escalated30d: 0 }
      : { point, threshold: point.startsWith('memory.') ? null : 0.9, mode: 'shadow', auto30d: 0, escalated30d: 0 },
);

const decision = (n: number, over: Partial<DecisionListItem> = {}): DecisionListItem => ({
  id: `01JDEC${String(n).padStart(20, '0')}`,
  sessionId: null,
  stepRunId: null,
  point: 'approval.scope_drift',
  label: 'no',
  probability: 0.12,
  threshold: 0.7,
  source: 'jev',
  cause: null,
  model: 'jev-1.14.0',
  error: null,
  latencyMs: 500,
  truncated: false,
  createdAt: Date.UTC(2026, 11, 20, 9, 30),
  ...over,
});

interface Options {
  status?: Partial<DecisionsStatus>;
  decisions?: DecisionListItem[];
  over?: FakeHandlers;
}

async function open({ status = {}, decisions = [], over = {} }: Options = {}) {
  const settings = seededSettings({ lastScreen: 'settings', settings: { category: 'jev' } });
  const env = await renderInShell({ ...settings.handlers, ...createFakeJev(settings.current, { key: 'ok', points: POINTS, ...status }, decisions).handlers, ...over });
  const section = await screen.findByRole('region', { name: 'Thử câu hỏi' });
  await screen.findByRole('table', { name: 'Điểm quyết định built-in' }); // decisions.status đã về
  const calls = (name: string) => env.engine.calls.filter((c) => c.name === name).map((c) => c.input);
  const user = userEvent.setup();
  return {
    ...env,
    section,
    user,
    calls,
    field: (name: string) => within(section).getByLabelText<HTMLInputElement>(name),
    type: (name: string, value: string) => fireEvent.change(within(section).getByLabelText(name), { target: { value } }),
    send: () => within(section).getByRole<HTMLButtonElement>('button', { name: 'Gửi tới Jev' }),
    async confirm() {
      await user.click(this.send());
      await user.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Gửi' }));
    },
  };
}

type Env = Awaited<ReturnType<typeof open>>;

async function pickTemplate(env: Env, name: string) {
  await env.user.selectOptions(within(env.section).getByLabelText('Mẫu sẵn'), name);
}

describe('Settings › Jev › Thử câu hỏi (T-12-40)', () => {
  it('F12 R20: mẫu sẵn của điểm built-in điền câu hỏi, tiêu chí, state ví dụ và ngưỡng đang áp; chỉ gửi sau khi xác nhận', async () => {
    const env = await open();
    await pickTemplate(env, 'Thay đổi vượt phạm vi task');
    const tpl = TEMPLATES['approval.scope_drift'];
    expect(env.field('Câu hỏi').value).toBe(tpl.instructions);
    expect(env.field('Có khi').value).toBe(tpl.yes);
    expect(env.field('Không khi').value).toBe(tpl.no);
    expect(env.field('State gửi kèm').value).toBe(tpl.state);
    expect(env.field('Ngưỡng').value).toBe('0.7');
    await env.user.click(env.send());
    const dialog = screen.getByRole('alertdialog', { name: 'Gửi câu hỏi này tới Jev?' });
    expect(dialog.textContent).toContain('token theo độ dài state');
    await env.user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(env.calls('decision.test')).toEqual([]);
    await env.confirm();
    expect(await within(env.section).findByText('Tự quyết: yes')).toBeTruthy();
    expect(env.calls('decision.test')).toEqual([
      { state: tpl.state, question: { type: 'noul', instructions: tpl.instructions, criteria: { true: tpl.yes, false: tpl.no } }, threshold: 0.7, model: 'pinned' },
    ]);
  });

  it('F12 R20: kết quả hiện xác suất từng phương án (lớn trước), quyết định theo ngưỡng, model thực tế, độ trễ, token', async () => {
    const answered: ApiOutput<'decision.test'> = {
      status: 'answered',
      model: 'jev-1.14.2',
      probabilities: { no: 0.25, yes: 0.75 },
      confidence: null,
      score: null,
      outcome: 'accept',
      label: 'yes',
      latencyMs: 2345,
      usage: { inputTokens: 1500, outputTokens: 3 },
      truncated: true,
    };
    const env = await open({ over: { 'decision.test': () => answered } });
    await pickTemplate(env, 'Thay đổi vượt phạm vi task');
    await env.confirm();
    const table = await within(env.section).findByRole('table', { name: 'Xác suất từng phương án' });
    const rows = within(table).getAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('th, td')].map((c) => c.textContent));
    expect(rows).toEqual([['yes', '0,75'], ['no', '0,25']]);
    const text = env.section.textContent ?? '';
    expect(text).toContain('Ngưỡng 0,70: có khi xác suất "yes" từ 0,70 trở lên, không khi từ 0,30 trở xuống.');
    expect(text).toContain('jev-1.14.2');
    expect(text).toContain('2.345 ms');
    expect(text).toContain('1.500 vào, 3 ra');
    expect(text).toContain('State dài hơn giới hạn nên đã bị cắt trước khi gửi.');
  });

  it('F12 R20: chọn phương án tự soạn — nhãn + mô tả (trống → null), tắt "other", ngưỡng có dấu phẩy, model jev-latest; không chắc → nói theo on_uncertain', async () => {
    const uncertain: ApiOutput<'decision.test'> = {
      status: 'answered', model: 'jev-1.15.0', probabilities: { fix: 0.55, feature: 0.45 }, confidence: 0.55, score: null,
      outcome: 'uncertain', label: null, latencyMs: 900, usage: { inputTokens: 40, outputTokens: 0 }, truncated: false,
    };
    const env = await open({ over: { 'decision.test': () => uncertain } });
    await env.user.click(within(env.section).getByRole('radio', { name: 'Chọn phương án' }));
    env.type('Câu hỏi', 'Is this a fix or a feature?');
    env.type('Nhãn 1', 'fix');
    env.type('Mô tả 1', 'Repairs broken behaviour');
    env.type('Nhãn 2', 'feature');
    await env.user.click(within(env.section).getByRole('button', { name: 'Thêm phương án' }));
    expect(within(env.section).getByLabelText('Nhãn 3')).toBeTruthy(); // dòng trống hẳn không chặn form
    await env.user.click(within(env.section).getByRole('checkbox', { name: /Cho Jev chọn "other"/ }));
    env.type('State gửi kèm', 'Adds a retry flag.');
    env.type('Ngưỡng', '0,9');
    await env.user.click(within(env.section).getByRole('radio', { name: /jev-latest/ }));
    await env.confirm();
    expect(await within(env.section).findByText('Không chắc: workflow sẽ đi theo on_uncertain.')).toBeTruthy();
    expect(env.section.textContent).toContain('Ngưỡng 0,90: chọn phương án có xác suất từ 0,90 trở lên (trừ "other").');
    expect(env.calls('decision.test')).toEqual([
      {
        state: 'Adds a retry flag.',
        question: { type: 'choice', instructions: 'Is this a fix or a feature?', options: { fix: 'Repairs broken behaviour', feature: null }, other: false },
        threshold: 0.9,
        model: 'latest',
      },
    ]);
  });

  it('F12 R20: chấm mức gửi độ tin cậy tối thiểu, không gửi ngưỡng; kết quả có mức và độ tin cậy', async () => {
    const scored: ApiOutput<'decision.test'> = {
      status: 'answered', model: 'jev-1.14.0', probabilities: { '0': 0.1, '1': 0.9 }, confidence: 0.82, score: 1, outcome: 'accept',
      label: '1', latencyMs: 700, usage: { inputTokens: 30, outputTokens: 0 }, truncated: false,
    };
    const env = await open({ over: { 'decision.test': () => scored } });
    env.type('Ngưỡng', '0.95'); // ô của loại noul: không gửi khi đổi sang chấm mức
    await env.user.click(within(env.section).getByRole('radio', { name: 'Chấm mức' }));
    env.type('Câu hỏi', 'How risky is this change?');
    env.type('Mức 0', 'Low');
    env.type('Mức 1', 'High');
    env.type('State gửi kèm', 'Deletes a table.');
    env.type('Độ tin cậy tối thiểu', '0.6');
    await env.confirm();
    expect(await within(env.section).findByText('Tự quyết: 1')).toBeTruthy();
    expect(env.section.textContent).toContain('Độ tin cậy tối thiểu 0,60.');
    expect(env.section.textContent).toContain('Mức: 1,00. Độ tin cậy: 0,82.');
    expect(env.calls('decision.test')).toEqual([
      { state: 'Deletes a table.', question: { type: 'score', instructions: 'How risky is this change?', levels: ['Low', 'High'] }, minConfidence: 0.6, model: 'pinned' },
    ]);
  });

  it.each([
    ['nhãn có chữ hoa', { 'Nhãn 1': 'Fix' }, 'Có nhãn sai mẫu'],
    ['nhãn "other"', { 'Nhãn 1': 'other' }, 'Nhãn "other" do aidev thêm'],
    ['trùng nhãn', { 'Nhãn 1': 'fix', 'Nhãn 2': 'fix' }, 'Hai phương án trùng nhãn.'],
    ['chỉ một phương án', { 'Nhãn 2': '' }, 'Cần từ 2 đến 50 phương án.'],
    ['ngưỡng dưới 0,6', { Ngưỡng: '0.5' }, 'Ngưỡng là số từ 0,6 đến 0,99.'],
    ['ngưỡng không phải số', { Ngưỡng: 'cao' }, 'Ngưỡng là số từ 0,6 đến 0,99.'],
    ['state trống', { 'State gửi kèm': '  ' }, 'Nhập state, tối đa 100 000 ký tự.'],
  ])('F12 R20: %s → lỗi tại form, không gửi được', async (_case, fields, message) => {
    const env = await open();
    await env.user.click(within(env.section).getByRole('radio', { name: 'Chọn phương án' }));
    const base: Record<string, string> = { 'Câu hỏi': 'Q?', 'Nhãn 1': 'fix', 'Nhãn 2': 'feature', 'State gửi kèm': 'S' };
    for (const [name, v] of Object.entries({ ...base, ...fields })) env.type(name, v);
    expect(within(env.section).getByText(new RegExp(message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))).toBeTruthy();
    expect(env.send().disabled).toBe(true);
    expect(env.calls('decision.test')).toEqual([]);
  });

  it('F12 R20: tiêu chí có / không phải điền đủ cả hai; form trống lúc mở không báo lỗi', async () => {
    const env = await open();
    expect(env.section.querySelector('.st-error')).toBeNull();
    expect(env.send().disabled).toBe(true);
    env.type('Câu hỏi', 'Q?');
    env.type('State gửi kèm', 'S');
    expect(env.send().disabled).toBe(false);
    env.type('Có khi', 'when yes');
    expect(within(env.section).getByText(/Điền cả hai tiêu chí hoặc bỏ trống cả hai/)).toBeTruthy();
    expect(env.send().disabled).toBe(true);
  });

  it('F12 R20: chưa có khoá / cài đặt chưa lưu → không gửi được; sửa form hoặc lưu cài đặt → bỏ kết quả cũ', async () => {
    const tpl0 = TEMPLATES['review.same_finding'];
    const noKey = await open({ status: { key: 'missing' } });
    await pickTemplate(noKey, 'Hai finding có trùng nhau không');
    expect(noKey.send().disabled).toBe(true);
    expect(within(noKey.section).getByText('Cần có khoá trước khi gửi câu hỏi.')).toBeTruthy();
    cleanup();

    const env = await open();
    await pickTemplate(env, 'Hai finding có trùng nhau không');
    expect(env.field('Ngưỡng').value).toBe('0.9');
    await env.confirm();
    await within(env.section).findByText('Tự quyết: yes');
    env.type('State gửi kèm', 'changed');
    expect(within(env.section).queryByText('Tự quyết: yes')).toBeNull();
    env.type('State gửi kèm', tpl0.state);
    await env.confirm();
    await within(env.section).findByText('Tự quyết: yes');
    fireEvent.change(screen.getByLabelText('Thời gian chờ (giây)'), { target: { value: '20' } });
    expect(env.send().disabled).toBe(true);
    expect(within(env.section).getByText(/câu hỏi được gửi bằng cài đặt đang lưu/)).toBeTruthy();
    expect(within(env.section).getByText('Tự quyết: yes')).toBeTruthy();
    await env.user.click(screen.getByRole('button', { name: 'Lưu' }));
    await waitFor(() => expect(env.send().disabled).toBe(false)); // lưu xong: form giữ, kết quả của cài đặt cũ bỏ
    expect(within(env.section).queryByText('Tự quyết: yes')).toBeNull();
    expect(env.field('State gửi kèm').value).toBe(tpl0.state);
  });

  it('F14 R8: lỗi → nghĩa của mã, HTTP status, request id; không hiện message của máy chủ', async () => {
    const error = { code: 'overloaded' as const, status: 503, requestId: 'req-7', message: 'SERVER TEXT' };
    const env = await open({ over: { 'decision.test': () => ({ status: 'error', error }) } });
    await pickTemplate(env, 'Chọn workflow cho yêu cầu');
    await env.confirm();
    const shown = await within(env.section).findByText(/quá tải/);
    expect(shown.textContent).toBe('Máy chủ Jev đang quá tải. Thử lại sau. HTTP 503. Request id: req-7.');
    expect(document.body.textContent).not.toContain('SERVER TEXT');
  });
});

describe('Settings › Jev: điểm quyết định built-in (T-12-40)', () => {
  it('F12 R21: đủ mọi điểm built-in, ngưỡng chỉ xem (chưa đặt với memory.*), chế độ, tỉ lệ 30 ngày; NFR-10 đổi JA ngay', async () => {
    const env = await open();
    const table = screen.getByRole('table', { name: 'Điểm quyết định built-in' });
    expect(within(table).queryByRole('textbox')).toBeNull();
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.querySelector('code')?.textContent)).toEqual([...BUILTIN_DECISION_POINTS]);
    const cells = (i: number) => [...(rows[i] as HTMLElement).querySelectorAll('td')].slice(0, 4).map((c) => c.textContent);
    expect(cells(0)).toEqual(['0.7', 'Đang dùng', '75% (3 lần)', '25% (1 lần)']);
    expect(cells(1)).toEqual(['0.9', 'Chỉ ghi lại', 'Chưa có', 'Chưa có']);
    expect(cells(4)).toEqual(['Chưa đặt', 'Chỉ ghi lại', 'Chưa có', 'Chưa có']);
    await act(() => env.i18n.changeLanguage('ja'));
    const ja = screen.getByRole('table', { name: '組み込みの判断ポイント' });
    expect(ja.textContent).toContain('タスクの範囲外の変更');
    expect(ja.textContent).toContain('75%（3 回）');
  });

  it('F12 R21: "Xem gần đây" đọc decisions.list của đúng điểm khi mở hộp; hiện kết quả, xác suất, nguồn / lý do lên người', async () => {
    const items = [
      decision(2, { label: 'yes', probability: 0.91 }),
      decision(1, { label: null, probability: 0.55, cause: 'uncertain' }),
      decision(3, { point: 'workflow.route', label: 'docs' }),
    ];
    const env = await open({ decisions: items });
    expect(env.calls('decisions.list')).toEqual([]);
    await env.user.click(screen.getByRole('button', { name: 'Xem quyết định gần đây: Thay đổi vượt phạm vi task' }));
    const dialog = screen.getByRole('dialog', { name: 'Quyết định gần đây: Thay đổi vượt phạm vi task' });
    await within(dialog).findByRole('table');
    expect(env.calls('decisions.list')).toEqual([{ point: 'approval.scope_drift', limit: RECENT_LIMIT }]);
    const rows = within(dialog).getAllByRole('row').slice(1).map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent));
    expect(rows).toEqual([
      ['yes', '0,91', 'Jev', 'jev-1.14.0'],
      ['—', '0,55', 'Jev · không chắc', 'jev-1.14.0'],
    ]);
    await env.user.click(within(dialog).getByRole('button', { name: 'Đóng' }));
    await env.user.click(screen.getByRole('button', { name: 'Xem quyết định gần đây: Memory còn đúng không' }));
    expect(await screen.findByText('Chưa có quyết định nào ở điểm này.')).toBeTruthy();
  });

  it('F12 R21: nhiều hơn một trang → nói chỉ hiện số mới nhất; đọc lỗi → báo mã', async () => {
    const many = Array.from({ length: RECENT_LIMIT + 1 }, (_, i) => decision(100 - i));
    const env = await open({ decisions: many });
    await env.user.click(screen.getByRole('button', { name: 'Xem quyết định gần đây: Thay đổi vượt phạm vi task' }));
    expect(await screen.findByText(`Chỉ hiện ${RECENT_LIMIT} quyết định mới nhất.`)).toBeTruthy();
    cleanup();

    const broken = await open({
      over: {
        'decisions.list': () => {
          throw new Error('boom');
        },
      },
    });
    await broken.user.click(screen.getByRole('button', { name: 'Xem quyết định gần đây: Thay đổi vượt phạm vi task' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/Không đọc được danh sách quyết định/);
  });
});

describe('jev-playground-model (T-12-40)', () => {
  const draft = (over: Partial<PlaygroundDraft>): PlaygroundDraft => ({ ...EMPTY_DRAFT, instructions: 'Q?', state: 'S', ...over });

  it('F12 R21: tỉ lệ tự quyết / lên người cộng lại 100; chưa có lần nào → null', () => {
    expect(pointRates({ auto30d: 0, escalated30d: 0 })).toBeNull();
    expect(pointRates({ auto30d: 2, escalated30d: 1 })).toEqual({ total: 3, auto: 67, escalated: 33 });
    expect(pointRates({ auto30d: 0, escalated30d: 4 })).toEqual({ total: 4, auto: 0, escalated: 100 });
  });

  it('F12 R20: biên của ngưỡng 0,6–0,99 và độ tin cậy 0–1; quy tắc áp mặc định khi bỏ trống', () => {
    expect(buildTest(draft({ threshold: '0.6' })).input?.threshold).toBe(0.6);
    expect(buildTest(draft({ threshold: '0.99' })).input?.threshold).toBe(0.99);
    expect(buildTest(draft({ threshold: '1' })).errors.has('threshold')).toBe(true);
    expect(buildTest(draft({ kind: 'score', levels: ['a', 'b'], minConfidence: '1' })).input?.minConfidence).toBe(1);
    expect(buildTest(draft({ kind: 'score', levels: ['a', 'b'], minConfidence: '1.1' })).errors.has('minConfidence')).toBe(true);
    const plain = buildTest(draft({})).input;
    expect(plain && appliedRule(plain)).toEqual({ kind: 'threshold', value: 0.8, lower: 0.2 });
    const score = buildTest(draft({ kind: 'score', levels: ['a', 'b'] })).input;
    expect(score && appliedRule(score)).toEqual({ kind: 'minConfidence', value: 0.5 });
    expect(buildTest(draft({ kind: 'score', levels: ['a'] })).errors.has('levelsCount')).toBe(true);
    expect(buildTest(draft({ kind: 'score', levels: ['a', ' '] })).errors.has('levelEmpty')).toBe(true);
  });

  it('F12 R20: mẫu dùng ngưỡng của điểm; điểm chưa có ngưỡng → để trống; giữ model đang chọn', () => {
    const latest = { ...EMPTY_DRAFT, model: 'latest' as const };
    expect(fromTemplate(latest, 'review.finding_resolved', 0.9)).toMatchObject({ threshold: '0.9', model: 'latest', kind: 'noul' });
    expect(fromTemplate(latest, 'workflow.route', null).threshold).toBe('');
    expect(fromTemplate(latest, 'workflow.route', undefined).options.map((o) => o.label)).toEqual(['chat', 'implement', 'implement-each', 'review', 'docs']);
    expect(formatThreshold(0.85)).toBe('0.85');
    for (const point of Object.keys(TEMPLATES) as (keyof typeof TEMPLATES)[]) expect(buildTest(fromTemplate(EMPTY_DRAFT, point, 0.8)).input).not.toBeNull();
  });
});
