// @vitest-environment jsdom
// F10 R5: màn session nói vì sao bước `git.pr` không đẩy gì khi `origin` đã đổi, và cách đi tiếp.
import { cleanup, screen, waitFor } from '@testing-library/react';
import type { SessionDetail } from '@aidev/contracts';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { createFakeEngine } from '../../../dev/fake-engine.ts';
import type { Language } from '../../../i18n/i18n.ts';
import { fakeSession } from '../fake/sessions.ts';
import { fakeId, registerFakeTranscript } from '../fake/transcript.ts';
import { installFakeLayout, renderWithEngine } from '../test-utils.tsx';
import { SessionView } from '../view/SessionView.tsx';

beforeAll(() => installFakeLayout());
afterEach(cleanup);

const S = fakeSession({ state: 'failed', stateReason: 'workspace_error', resumable: true, endedAt: 1_000 });

function setup(changed: boolean, session: SessionDetail = S, lng: Language = 'vi') {
  const engine = createFakeEngine();
  engine.handle('session.get', () => session);
  registerFakeTranscript(engine, new Map([[session.id, []]]));
  engine.handle('session.remoteChanged', () => (changed ? { stepRunId: fakeId(1, '01R'), stepId: 'pr' } : null));
  renderWithEngine(<SessionView sessionId={session.id} />, { engine, lng });
  return { asked: () => engine.calls.filter((c) => c.name === 'session.remoteChanged') };
}

describe('origin đã đổi nên chưa đẩy (F10 R5)', () => {
  it('AC-10-71: nói app chưa đẩy gì, cách đi tiếp, có nút chạy tiếp; tiếng Nhật cũng vậy', async () => {
    setup(true);
    const el = await screen.findByRole('region', { name: 'Chưa đẩy: địa chỉ origin đã đổi' });
    expect(el.textContent).toContain('app chưa đẩy gì lên đâu');
    expect(el.textContent).toContain('tạo session mới từ branch base');
    expect(el.querySelector('button')?.textContent).toBe('Chạy tiếp');
    cleanup();
    setup(true, S, 'ja');
    const ja = await screen.findByRole('region', { name: 'プッシュしていません: origin のアドレスが変わりました' });
    expect(ja.textContent).toContain('ベースブランチから新しいセッションを作成');
  });

  it('engine trả null → không có khung; session không dừng vì workspace → không hỏi engine', async () => {
    const a = setup(false);
    await waitFor(() => expect(a.asked().length).toBe(1));
    expect(screen.queryByRole('region', { name: /origin/ })).toBeNull();
    cleanup();
    const b = setup(true, fakeSession({ state: 'failed', stateReason: 'step_failed', resumable: true, endedAt: 1_000 }));
    await screen.findByText(S.title);
    expect(b.asked()).toEqual([]);
  });
});
