// @vitest-environment jsdom
// F18 R4, R7, R11, R16, R22 ở khung chat, với engine giả.
import { ApiFailure, apiError, type AttachmentRef, type SessionDetail, type TranscriptEntry } from '@aidev/contracts';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerFakeAttachments } from '../../../components/attachments/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { fakeProvider } from '../fake/agents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 80, 0, 0, 0, 60]);
const image = (name: string) => new File([PNG], name, { type: 'image/png' });
const text = (name: string) => new File(['dòng 1'], name, { type: 'text/plain' });

beforeAll(() => installFakeLayout());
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

const STEP = '01S0000000000000000000000A';
const entry = (n: number, item: TranscriptEntry['item']): TranscriptEntry => ({ id: `e${n}`, stepRunId: STEP, turn: 1, ts: n, item });
const fileRef = (n: number, name: string, over: Partial<AttachmentRef> = {}): AttachmentRef => ({ id: `01J00000000000000000CTD0${String(n).padStart(2, '0')}`, name, kind: 'text', bytes: 2048, state: 'kept', ...over });

function setup({ session = {}, entries = [] as TranscriptEntry[], images = true } = {}) {
  const engine = createFakeEngine();
  const drafts = registerFakeAttachments(engine);
  let current: SessionDetail = { ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), agent: { provider: 'claude', model: 'opus' }, ...session };
  const claude = fakeProvider('claude');
  engine.handle('providers.status', () => ({ items: [{ ...claude, models: claude.models.map((m) => ({ ...m, alias: 'opus', capabilities: { ...m.capabilities, image: images } })) }] }));
  engine.handle('session.get', () => current);
  registerFakeTranscript(engine, new Map([[current.id, entries]]));
  engine.handle('input.submit', () => ({ session: (current = { ...current, state: 'running', waitingFor: null }) }));
  const { container } = renderWithEngine(<ChatPane sessionId={current.id} />, { engine });
  const keep = (ref: AttachmentRef) => {
    drafts.set(ref.id, ref.kind === 'image'
      ? { kind: 'image', attachment: { id: ref.id, name: ref.name, bytes: 24, kind: 'image', mediaType: 'image/png', width: 80, height: 60 }, data: PNG }
      : { kind: 'text', attachment: { id: ref.id, name: ref.name, bytes: 2048, kind: 'text', mediaType: 'text/plain', chars: 6, masked: 0, encoding: 'utf-8' }, text: 'dòng 1' });
  };
  const push = (entriesNow: TranscriptEntry[]) => act(() => engine.emit(`session:${current.id}`, [{ type: 'transcript', entries: entriesNow }]));
  const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Tin nhắn' });
  const picker = async () => (await box(), container.querySelector<HTMLInputElement>('.ch-composer input[type=file]') as HTMLInputElement);
  const chips = () => [...container.querySelectorAll('.ch-composer .att-chip')].map((e) => e.textContent);
  const sent = () => engine.calls.filter((c) => c.name === 'input.submit').map((c) => c.input);
  return { engine, drafts, keep, push, box, picker, chips, sent, user: userEvent.setup(), id: current.id };
}
const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Gửi' });
const you = () => [...document.querySelectorAll('.tr-user')].map((e) => [e.querySelector('.tr-user-text')?.textContent, ...[...e.querySelectorAll('.att-name')].map((n) => n.textContent)]);

describe('gửi kèm tin (F18 R4)', () => {
  it('gửi mã bản nháp, ô nhập trống ngay, tin hiện ngay kèm tên file; mục thật tới thì thay chỗ', async () => {
    const env = setup();
    await env.user.type(await env.box(), 'xem giúp');
    await env.user.upload(await env.picker(), [image('a.png'), text('b.txt')]);
    await waitFor(() => expect(send().disabled).toBe(false));
    const ids = [...env.drafts.keys()];
    await env.user.type(await env.box(), '{Enter}');
    await waitFor(() => expect(env.sent()).toEqual([{ sessionId: env.id, text: 'xem giúp', attachments: ids }]));
    expect([(await env.box()).value, env.chips()]).toEqual(['', []]);
    expect(you()).toEqual([['xem giúp', 'a.png', 'b.txt']]);
    env.push([entry(1, { type: 'user', text: 'xem giúp', attachments: [{ id: ids[0] as string, name: 'a.png', kind: 'image', bytes: 24, state: 'kept' }] })]);
    await waitFor(() => expect(you()).toEqual([['xem giúp', 'a.png']]));
  });

  it('AC-18-03: gửi lỗi → chữ và đủ đính kèm trở lại, gửi lại được ngay; lỗi do đính kèm thì có câu riêng', async () => {
    const env = setup();
    env.engine.handle('input.submit', () => { throw new ApiFailure(apiError('validation_failed', 'x', { reason: 'unknown_attachment' })); });
    await env.user.upload(await env.picker(), [image('a.png'), text('b.txt')]);
    await env.user.type(await env.box(), 'xem giúp');
    await waitFor(() => expect(send().disabled).toBe(false));
    await env.user.click(send());
    expect((await screen.findByRole('alert')).textContent).toBe('Không gửi được file đính kèm. Hãy bỏ ra rồi đính kèm lại.');
    expect((await env.box()).value).toBe('xem giúp');
    await waitFor(() => expect(env.chips()).toHaveLength(2));
    expect(you()).toEqual([]);
    await env.user.click(send());
    await waitFor(() => expect(env.sent()).toHaveLength(2));
    expect(env.sent()[1]).toEqual(env.sent()[0]);
  });

  it('không có đính kèm → không gửi trường `attachments`; có đính kèm mà chưa có chữ → chưa gửi được', async () => {
    const env = setup();
    await env.user.upload(await env.picker(), text('b.txt'));
    await waitFor(() => expect(env.chips()).toHaveLength(1));
    expect(send().disabled).toBe(true);
    await env.user.click(screen.getByRole('button', { name: 'Bỏ b.txt ra' }));
    expect(document.activeElement).toBe(await env.box());
    await env.user.keyboard('chào{Enter}');
    await waitFor(() => expect(env.sent()).toEqual([{ sessionId: env.id, text: 'chào' }]));
  });

  it('chat có project: "Soạn thẻ" cũng gửi kèm file đang chờ, và chờ file đọc xong như nút Gửi', async () => {
    const env = setup({ session: { projectId: '01J0000000000000000000PRJ1' } });
    env.engine.handle('workflow.list', () => ({ items: [] }));
    env.engine.handle('board.get', () => { throw new ApiFailure(apiError('not_found', 'x')); });
    await env.user.upload(await env.picker(), text('b.txt'));
    await env.user.type(await env.box(), 'việc');
    const button = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Soạn thẻ' });
    await waitFor(() => expect(button().disabled).toBe(false));
    await env.user.click(button());
    await waitFor(() => expect(env.sent()).toEqual([expect.objectContaining({ attachments: [...env.drafts.keys()] })]));
    expect(env.chips()).toEqual([]);
    await waitFor(() => expect(you()).toEqual([['việc', 'b.txt']]));
  });

  it('AC-18-08: model đang chọn không nhận ảnh → khoá Gửi, nêu model; file chữ thì gửi được', async () => {
    const env = setup({ images: false });
    await env.user.type(await env.box(), 'xem');
    await env.user.upload(await env.picker(), [image('a.png'), text('b.txt')]);
    expect(await screen.findByText('Model opus không nhận ảnh. Hãy bỏ ảnh ra hoặc đổi model.')).toBeTruthy();
    expect(send().disabled).toBe(true);
    await env.user.click(screen.getByRole('button', { name: 'Bỏ a.png ra' }));
    await waitFor(() => expect(send().disabled).toBe(false));
  });

  it('AC-18-06: ảnh đã gửi của cả chat tính vào trần ảnh mỗi session', async () => {
    const env = setup({ session: { attachments: Array.from({ length: 20 }, (_, i) => fileRef(i, `${i}.png`, { kind: 'image' })) }, entries: [entry(1, { type: 'user', text: 'cũ' })] });
    await env.user.upload(await env.picker(), image('a.png'));
    expect((await screen.findByRole('alert')).textContent).toBe('Session này sẽ có 21 ảnh, tối đa 20. Hãy bỏ bớt 1 ảnh.');
  });
});

describe('hội thoại (F18 R16, R22)', () => {
  it('R22: ảnh nhỏ và tên file dưới chữ, bấm thì xem, Esc trả focus; file đã dọn thì ô xám, không bấm được', async () => {
    const [pic, log, old] = [fileRef(1, 'a.png', { kind: 'image' }), fileRef(2, 'loi.txt'), fileRef(3, 'cu.txt', { state: 'cleaned' })];
    const env = setup({ entries: [entry(1, { type: 'user', text: 'xem', attachments: [pic, log, old] })] });
    env.keep(pic);
    env.keep(log);
    await waitFor(() => expect(document.querySelector('.att-thumb img')?.getAttribute('src')).toMatch(/^data:image\/png/));
    expect(screen.getByText('2 kB · file đã dọn')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /cu\.txt/ })).toBeNull();
    const open = screen.getByRole('button', { name: /loi\.txt/ });
    await env.user.click(open);
    expect(await within(await screen.findByRole('dialog', { name: 'loi.txt' })).findByText('dòng 1')).toBeTruthy();
    await env.user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(open));
  });

  it('file dọn xong sau khi màn đã mở → bấm vào thì nói đã dọn', async () => {
    const env = setup({ entries: [entry(1, { type: 'user', text: 'xem', attachments: [fileRef(2, 'loi.txt')] })] });
    env.engine.handle('attachment.get', () => { throw new ApiFailure(apiError('not_found', 'x', { reason: 'cleaned' })); });
    await env.user.click(await screen.findByRole('button', { name: /loi\.txt/ }));
    expect((await screen.findByRole('alert')).textContent).toBe('File này đã dọn, không xem lại được.');
  });

  it('AC-18-13 (giao diện): hãng mới chưa thấy file cũ → báo, "Đính kèm lại" chép vào tin đang soạn, trừ file đã dọn; chỉ ở lượt mới nhất', async () => {
    const [a, b] = [fileRef(1, 'a.txt'), fileRef(2, 'b.txt', { state: 'cleaned' })];
    const turn = (n: number, unseen: AttachmentRef[]) => entry(n, { type: 'turn', agent: { provider: 'codex', model: 'gpt' }, unseen });
    const env = setup({ entries: [turn(1, [a]), turn(2, [a, b])] });
    env.keep(a);
    expect((await screen.findAllByText(/chưa thấy/)).map((e) => e.textContent)).toEqual([1, 2].map((n) => `Codex (OpenAI) chưa thấy ${n} file đính kèm ở các tin trước.`));
    await env.user.click(screen.getByRole('button', { name: 'Đính kèm lại' }));
    await waitFor(() => expect(env.chips()).toEqual(['a.txt2 kB']));
    expect(env.engine.calls.filter((c) => c.name === 'attachment.copy').map((c) => c.input)).toEqual([{ ids: [a.id] }]);
  });

  it('R16, R7: nhiều file cũ hơn số một tin nhận được → chọn từng file, không tự cắt bớt', async () => {
    const files = Array.from({ length: 11 }, (_, i) => fileRef(i, `${i}.txt`));
    const env = setup({ entries: [entry(1, { type: 'turn', agent: { provider: 'claude', model: 'opus' }, unseen: files })] });
    files.forEach(env.keep);
    await env.user.click(await screen.findByRole('button', { name: 'Đính kèm lại 7.txt' }));
    await waitFor(() => expect(env.chips()).toEqual(['7.txt2 kB']));
    expect(screen.queryByRole('button', { name: 'Đính kèm lại' })).toBeNull();
  });

  it('mở lại chat khi tin đầu còn chờ → tin hiện kèm file', async () => {
    setup({ session: { request: 'việc đầu', state: 'queued', waitingFor: null, attachments: [fileRef(1, 'a.txt')] } });
    await waitFor(() => expect(you()).toEqual([['việc đầu', 'a.txt']]));
  });
});
