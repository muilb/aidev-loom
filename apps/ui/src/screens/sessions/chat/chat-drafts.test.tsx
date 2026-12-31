// @vitest-environment jsdom
// Mỗi chat giữ riêng chữ đang gõ và file đang chờ (F04 R4, F18 R4; T-18-11), với engine giả.
import { ApiFailure, apiError, type SessionDetail } from '@aidev/contracts';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { registerFakeAttachments } from '../../../components/attachments/fake.ts';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import { archiveSession } from '../common/archive.ts';
import { fakeProvider } from '../fake/agents.ts';
import { fakeSession } from '../fake/sessions.ts';
import { registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { ChatPane } from './ChatView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const file = (name: string) => new File(['dòng 1'], name, { type: 'text/plain' });

function setup() {
  const engine = createFakeEngine();
  const drafts = registerFakeAttachments(engine);
  const [a, b] = ['01S00000000000000000000CHA', '01S00000000000000000000CHB'] as [string, string];
  const chat = (id: string): SessionDetail => ({ ...fakeSession({ chat: true, state: 'waiting', waitingFor: 'input' }), agent: { provider: 'claude', model: 'opus' }, id });
  const chats = new Map([a, b].map((id) => [id, chat(id)]));
  engine.handle('providers.status', () => ({ items: [fakeProvider('claude')] }));
  engine.handle('session.get', ({ sessionId }) => chats.get(sessionId) as SessionDetail);
  engine.handle('input.submit', (input) => ({ session: chats.get('sessionId' in input ? input.sessionId : a) as SessionDetail }));
  registerFakeTranscript(engine, new Map([[a, []], [b, []]]));
  const { container, rerender } = renderWithEngine(<ChatPane sessionId={a} />, { engine });
  const box = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Tin nhắn' });
  const attach = async (f: File) => (await box(), userEvent.upload(container.querySelector('.ch-composer input[type=file]') as HTMLInputElement, f));
  const chips = () => [...container.querySelectorAll('.ch-composer .att-name')].map((e) => e.textContent);
  const seen = async () => [(await box()).value, ...chips()];
  const open = async (id: string) => {
    const before = container.querySelector('.ch-composer');
    rerender(<ChatPane sessionId={id} />);
    await waitFor(() => expect(container.querySelector('.ch-composer')).not.toBe(before));
    await box();
  };
  const send = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Gửi' });
  return { engine, drafts, a, b, box, attach, seen, open, send };
}

describe('mỗi chat giữ riêng tin đang soạn', () => {
  it('gõ chữ và thêm file ở chat A, sang chat B thì ô trống, về chat A thì còn đủ và gửi được', async () => {
    const env = setup();
    await userEvent.type(await env.box(), 'của A');
    await env.attach(file('a.txt'));
    await waitFor(() => expect(env.send().disabled).toBe(false));
    await env.open(env.b);
    expect(await env.seen()).toEqual(['']);
    await userEvent.type(await env.box(), 'của B');
    await env.open(env.a);
    expect(await env.seen()).toEqual(['của A', 'a.txt']);
    const ids = [...env.drafts.keys()];
    expect(ids).toHaveLength(1);
    await userEvent.click(env.send());
    await waitFor(() => expect(env.engine.calls.filter((c) => c.name === 'input.submit').map((c) => c.input)).toEqual([{ sessionId: env.a, text: 'của A', attachments: ids }]));
    await env.open(env.b);
    expect(await env.seen()).toEqual(['của B']);
    await env.open(env.a);
    expect(await env.seen()).toEqual(['']);
  });

  it('rời chat khi file còn đang đọc → quay lại thì đọc lại, không kẹt', async () => {
    const env = setup();
    const slow = file('a.txt');
    const { arrayBuffer } = File.prototype;
    slow.arrayBuffer = () => new Promise(() => {});
    await env.attach(slow);
    await env.open(env.b);
    slow.arrayBuffer = arrayBuffer;
    await env.open(env.a);
    await userEvent.type(await env.box(), 'x');
    await waitFor(() => expect(env.send().disabled).toBe(false));
    expect(await env.seen()).toEqual(['x', 'a.txt']);
  });

  it('gửi lỗi sau khi đã sang chat khác → chữ, file và lời báo về đúng chat đã gửi, đứng trước phần gõ thêm', async () => {
    const env = setup();
    let fail = (): void => {};
    env.engine.handle('input.submit', () => new Promise((_ok, no) => (fail = () => no(new ApiFailure(apiError('validation_failed', 'x', { reason: 'unknown_attachment' }))))));
    await userEvent.type(await env.box(), 'của A');
    await env.attach(file('a.txt'));
    await waitFor(() => expect(env.send().disabled).toBe(false));
    await userEvent.click(env.send());
    await waitFor(() => expect(env.engine.calls.some((c) => c.name === 'input.submit')).toBe(true));
    await env.open(env.b);
    await env.open(env.a);
    await userEvent.type(await env.box(), 'thêm');
    await env.open(env.b);
    fail();
    await new Promise((r) => setTimeout(r, 0));
    expect(await env.seen()).toEqual(['']);
    expect(screen.queryByRole('alert')).toBeNull();
    await env.open(env.a);
    expect(await env.seen()).toEqual(['của A\nthêm', 'a.txt']);
    expect(screen.getByRole('alert').textContent).toBe('Không gửi được file đính kèm. Hãy bỏ ra rồi đính kèm lại.');
  });

  it('lưu trữ một chat → engine thôi giữ file chờ của chat đó, chữ vẫn còn; chat khác không đổi; lưu trữ lỗi thì giữ', async () => {
    const env = setup();
    await userEvent.type(await env.box(), 'của A');
    await env.attach(file('a.txt'));
    await waitFor(() => expect(env.send().disabled).toBe(false));
    await env.open(env.b);
    await env.attach(file('b.txt'));
    await waitFor(() => expect(env.drafts.size).toBe(2));
    env.engine.handle('session.archive', () => { throw new ApiFailure(apiError('internal', 'fake')); });
    await expect(archiveSession(env.engine, env.a)).rejects.toThrow();
    expect(env.drafts.size).toBe(2);
    env.engine.handle('session.archive', () => ({ session: fakeSession({ chat: true }) }));
    await archiveSession(env.engine, env.a);
    await waitFor(() => expect([...env.drafts.values()].map((d) => d.attachment.name)).toEqual(['b.txt']));
    expect(await env.seen()).toEqual(['', 'b.txt']);
    await env.open(env.a);
    expect(await env.seen()).toEqual(['của A']);
  });
});
