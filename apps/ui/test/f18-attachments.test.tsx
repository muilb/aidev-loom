// @vitest-environment jsdom
// F18 R1–R3, R9, R10: dán, thả, chọn, bỏ ra, xem, dòng nhắc. jsdom không vẽ được ảnh nên canvas là bản giả.
import { ApiFailure, apiError, ATTACHMENT_LIMITS as L, type AgentResolution, type AttachmentErrorReason, type ProviderStatus } from '@aidev/contracts';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFakeAttachments } from '../src/components/attachments/fake.ts';
import { AttachButton, AttachmentArea, attachmentReceivers, useAttachments, useFileInput, type Attachments } from '../src/components/attachments/index.ts';
import { createFakeEngine } from '../src/dev/fake-engine.ts';
import { fakeChatResolution, fakeProvider } from '../src/screens/sessions/fake/agents.ts';
import { renderWithEngine } from '../src/screens/sessions/test-utils.tsx';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 80, 0, 0, 0, 60]);
const image = (name: string) => new File([PNG], name, { type: 'image/png' });
const text = (name: string, body = 'dòng 1') => new File([body], name, { type: 'text/plain' });

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', async () => ({ width: 80, height: 60, close() {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage() {}, fillRect() {} } as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((done) => done(new Blob([PNG])));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CLAUDE = fakeChatResolution();
interface Setup { agents?: AgentResolution[]; providers?: ProviderStatus[]; tokensLeft?: number; refuse?: Record<string, AttachmentErrorReason>; lng?: 'vi' | 'ja' }

function setup({ agents = [CLAUDE], providers = [], tokensLeft, refuse, lng }: Setup = {}) {
  const engine = createFakeEngine();
  const drafts = registerFakeAttachments(engine, refuse);
  const last: { current: Attachments | null } = { current: null };
  function Box() {
    const [value, setValue] = useState('');
    const attachments = useAttachments('message');
    const input = useFileInput(attachments);
    last.current = attachments;
    return (
      <>
        <p>ngoài ô</p>
        <section aria-label="ô nhập" {...input.bind}>
          <textarea value={value} onChange={(e) => setValue(e.target.value)} />
          <AttachmentArea attachments={attachments} input={input} receivers={attachmentReceivers(agents)} providers={providers} tokensLeft={tokensLeft} />
          <AttachButton onFiles={attachments.add} />
        </section>
      </>
    );
  }
  const { container } = renderWithEngine(<Box />, { engine, ...(lng && { lng }) });
  const box = screen.getByRole<HTMLTextAreaElement>('textbox');
  const picker = container.querySelector<HTMLInputElement>('input[type=file]') as HTMLInputElement;
  const paste = (plain: string, files: File[]) => fireEvent.paste(box, { clipboardData: { files, getData: () => plain } });
  const transfer = (files: File[], folder = false) => ({ types: ['Files'], items: files.map((f) => ({ kind: 'file', getAsFile: () => f, webkitGetAsEntry: () => ({ isDirectory: folder }) })) });
  const state = () => last.current?.state;
  return { engine, drafts, user: userEvent.setup(), box, picker, paste, transfer, state, attachments: () => last.current as Attachments };
}
const chips = () => screen.queryAllByRole('listitem').map((li) => li.textContent);

describe('đưa file vào (F18 R1)', () => {
  it('AC-18-01: dán ảnh → một ô ảnh, chữ đang gõ không đổi; dán từ Excel → chỉ có nút "Đính kèm cả ảnh", bấm mới có ô', async () => {
    const { user, box, paste, state } = setup();
    await user.type(box, 'lỗi ở đây');
    expect(paste('', [image('image.png')])).toBe(false);
    await waitFor(() => expect(chips()).toEqual(['image.png80×60']));
    expect([box.value, state()]).toEqual(['lỗi ở đây', 'ready']);

    // Chữ để trình duyệt tự dán.
    expect(paste('A\tB', [image('bang.png')])).toBe(true);
    expect(chips()).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Đính kèm cả ảnh' }));
    await waitFor(() => expect(chips()).toEqual(['image.png80×60', 'bang.png80×60']));
    expect(screen.queryByRole('button', { name: 'Đính kèm cả ảnh' })).toBeNull();
  });

  it('AC-18-01: kéo file trên cửa sổ → "Thả vào đây"; thả vào ô thì nhận, thả ra ngoài thì không có gì và trình duyệt không mở file', async () => {
    const { box, transfer } = setup();
    const outside = screen.getByText('ngoài ô');
    fireEvent.dragEnter(outside, { dataTransfer: transfer([text('a.txt')]) });
    expect(screen.getByText('Thả vào đây')).toBeTruthy();
    expect(fireEvent.drop(outside, { dataTransfer: transfer([text('a.txt')]) })).toBe(false);
    expect([screen.queryByText('Thả vào đây'), chips()]).toEqual([null, []]);
    fireEvent.drop(box, { dataTransfer: transfer([text('a.txt')]) });
    await waitFor(() => expect(chips()[0]).toMatch(/^a\.txt0,1 kB$/));
    fireEvent.drop(box, { dataTransfer: transfer([text('src')], true) });
    expect((await screen.findByRole('alert')).textContent).toBe('Không đính kèm được thư mục. Hãy chọn từng file.');
  });

  it('nút Đính kèm mở được bằng bàn phím; bỏ ra rồi chọn lại đúng file đó vẫn được', async () => {
    const { user, picker, drafts } = setup();
    const opened = vi.spyOn(picker, 'click');
    screen.getByRole('button', { name: 'Đính kèm ảnh hoặc file chữ' }).focus();
    await user.keyboard('{Enter}');
    expect(opened).toHaveBeenCalledTimes(1);
    const file = text('a.txt');
    await user.upload(picker, file);
    await user.click(await screen.findByRole('button', { name: 'Bỏ a.txt ra' }));
    expect(chips()).toEqual([]);
    await waitFor(() => expect(drafts.size).toBe(0));
    await user.upload(picker, file);
    await waitFor(() => expect(drafts.size).toBe(1));
  });
});

describe('không nhận và vượt trần (F18 R7, §5)', () => {
  it('lỗi nằm ở đúng ô, ô khác vẫn nhận; chưa bỏ ô lỗi ra thì chưa gửi được', async () => {
    const { user, attachments, state } = setup({ refuse: { '.env': 'sensitive_name' } });
    attachments().add([text('.env'), text('a.txt')]);
    const alert = await screen.findByRole('alert');
    await waitFor(() => expect(state()).toBe('blocked'));
    expect(alert.closest('li')?.textContent).toContain('.env');
    await user.click(screen.getByRole('button', { name: 'Bỏ .env ra' }));
    expect(state()).toBe('ready');
  });

  it('không đọc được chữ → chọn bảng mã ngay ở ô đó là đọc lại', async () => {
    const { user, attachments, engine, state } = setup({ refuse: { 'cu.txt': 'unreadable_text' } });
    attachments().add([text('cu.txt')]);
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Bảng mã' }), 'shift_jis');
    await waitFor(() => expect(state()).toBe('ready'));
    expect(engine.calls.filter((c) => c.name === 'attachment.add').map((c) => (c.input as { encoding?: string }).encoding)).toEqual([undefined, 'shift_jis']);
  });

  it('chọn nhầm bảng mã, engine báo không phải loại nhận được → vẫn còn ô chọn, chọn lại là đọc được', async () => {
    const { user, attachments, engine, state } = setup({ refuse: { 'cu.txt': 'unreadable_text' } });
    attachments().add([text('cu.txt')]);
    const pick = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'Bảng mã' });
    await pick();
    const normal = engine.call.bind(engine);
    const add = vi.spyOn(engine, 'call').mockImplementation(((name: never, input: never) =>
      name === 'attachment.add' ? Promise.reject(new ApiFailure(apiError('validation_failed', 'x', { reason: 'unsupported_type' }))) : normal(name, input)) as never);
    await user.selectOptions(await pick(), 'utf-8');
    await waitFor(async () => expect((await pick()).value).toBe('utf-8'));
    expect(screen.getByRole('alert').textContent).toContain('Không đọc được chữ trong file');
    add.mockRestore();
    await user.selectOptions(await pick(), 'utf-16le');
    await waitFor(() => expect(state()).toBe('ready'));
  });

  it('không phải file chữ mà chưa chọn bảng mã → không có ô chọn', async () => {
    const { attachments } = setup({ refuse: { 'a.zip': 'unsupported_type' } });
    attachments().add([text('a.zip')]);
    expect((await screen.findByRole('alert')).textContent).toContain('Không nhận loại file này');
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('engine đang giữ quá nhiều bản nháp → câu riêng, có số', async () => {
    const { attachments } = setup({ refuse: { 'a.txt': 'too_many_drafts' } });
    attachments().add([text('a.txt')]);
    expect((await screen.findByRole('alert')).textContent).toContain('App đang giữ 40 file đính kèm chưa gửi');
  });

  it('AC-18-06 (cửa sổ): ảnh thứ 6 → báo đúng trần, bỏ một ảnh là gửi được; thả quá 10 file một lần → không nhận file nào', async () => {
    const { user, attachments, state } = setup();
    attachments().add(Array.from({ length: 6 }, (_, i) => image(`${i}.png`)));
    expect((await screen.findByRole('alert')).textContent).toBe('Có 6 ảnh, mỗi lần gửi tối đa 5. Hãy bỏ bớt 1 ảnh.');
    expect(state()).toBe('blocked');
    await user.click(screen.getByRole('button', { name: 'Bỏ 3.png ra' }));
    expect(state()).toBe('ready');
    attachments().add(Array.from({ length: 11 }, (_, i) => text(`${i}.txt`)));
    expect((await screen.findByRole('alert')).textContent).toBe('Mỗi lần chỉ thêm được 10 file. Chưa file nào được thêm.');
    expect(chips()).toHaveLength(5);
  });
});

describe('gửi, xem, dòng nhắc', () => {
  it('R4: lấy ra để gửi thì ô nhập trống; gửi lỗi thì trả lại, đứng trước file vừa thêm; bỏ ô đang đọc thì bản nháp bị xoá', async () => {
    const { attachments, state, drafts } = setup();
    attachments().add([text('a.txt')]);
    await waitFor(() => expect(state()).toBe('ready'));
    const sent = attachments().take();
    await waitFor(() => expect(state()).toBe('empty'));
    attachments().add([text('b.txt')]);
    await waitFor(() => expect(state()).toBe('ready'));
    attachments().putBack(sent);
    await waitFor(() => expect(attachments().items.map((i) => i.name)).toEqual(['a.txt', 'b.txt']));
    attachments().add([text('c.txt')]);
    await waitFor(() => expect(attachments().items).toHaveLength(3));
    attachments().remove(attachments().items[2]?.key ?? 0);
    await waitFor(() => expect([...drafts.values()].map((d) => d.attachment.name)).toEqual(['a.txt', 'b.txt']));
  });

  it('R2, AC-18-07 (màn xem): hiện đúng chữ đã che như dữ liệu, không phải HTML; Esc đóng, focus về đúng ô', async () => {
    const { user, attachments } = setup();
    attachments().add([text('loi.txt', '<b>đậm</b> key-abc')]);
    await user.click(await screen.findByRole('button', { name: /loi\.txt.*đã che 1 chỗ/ }));
    const dialog = await screen.findByRole('dialog', { name: 'loi.txt' });
    expect(await within(dialog).findByText('<b>đậm</b> [REDACTED]')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: /loi\.txt.*đã che/ })));
  });

  it('AC-18-02: nêu đủ hãng, kể cả reviewer và model dự phòng; chỉ có Claude → chỉ còn Claude; có ảnh mới nhắc tự kiểm', async () => {
    const reviewer = fakeChatResolution({ role: 'reviewer', base: 'reviewer', reviewer: 'review#1', selected: { provider: 'codex', model: 'gpt' } });
    const { attachments } = setup({ agents: [CLAUDE, reviewer] });
    attachments().add([text('a.txt')]);
    expect((await screen.findByText(/Gửi cho/)).textContent).toBe('Gửi cho: Claude (Anthropic), Codex (OpenAI).');
    cleanup();
    const only = setup();
    only.attachments().add([image('a.png')]);
    expect((await screen.findByText(/Gửi cho/)).textContent).toBe('App không đọc được chữ trong ảnh. Hãy tự kiểm không có khoá, mật khẩu hay thông tin khách hàng. Gửi cho: Claude (Anthropic).');
  });

  it('R3: chỉ tính vai trò nhận yêu cầu, luôn tính reviewer và dự phòng; engine chưa cho biết thì tính hết', () => {
    const plan = fakeChatResolution({ role: 'planner', base: 'planner', selected: { provider: 'codex', model: 'gpt' } });
    const code = fakeChatResolution({ role: 'implementer', base: 'implementer', selected: null, remaining: [{ provider: 'other', model: 'x' }] });
    const ids = (roles?: string[]) => attachmentReceivers([CLAUDE, plan, code], roles).map((r) => r.provider);
    expect([ids(['assistant']), ids(['implementer']), ids()]).toEqual([['claude'], ['other'], ['claude', 'codex', 'other']]);
  });

  it('R10: có cách tính đã đo thì hiện token và nhắc khi quá một phần năm; một model chưa đo thì không hiện số', async () => {
    const rule = { patch: 10, maxEdge: 2000, maxTokens: 5000 };
    const measured = (id: string, on = true) => {
      const p = fakeProvider(id);
      return { ...p, models: p.models.map((m) => ({ ...m, capabilities: { ...m.capabilities, ...(on && { imageTokens: rule }) } })) };
    };
    const { attachments } = setup({ providers: [measured('claude')], tokensLeft: 48 / L.tokenWarnRatio - 1 });
    attachments().add([image('a.png')]);
    await waitFor(() => expect(chips()).toEqual(['a.png80×60 · ~48 token']));
    expect(screen.getByText(/Ảnh đính kèm tốn khoảng 48 token/)).toBeTruthy();
    cleanup();
    const both = setup({ agents: [fakeChatResolution({ remaining: [{ provider: 'codex', model: 'sonnet' }] })], providers: [measured('claude'), measured('codex', false)] });
    both.attachments().add([image('a.png')]);
    await waitFor(() => expect(chips()).toEqual(['a.png80×60']));
  });
});
