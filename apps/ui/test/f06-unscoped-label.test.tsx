// @vitest-environment jsdom
// T-06-50: nhãn cảnh báo "provider này không bị giới hạn đọc" (AC-06-18 phần UI) ở Settings › Agent (kết quả resolve),
// Xem trước của hộp thoại Session mới, thẻ lượt và header session. UI chỉ hiện theo cờ của engine, không tự suy ra.
import type { AgentResolution, TranscriptEntry } from '@aidev/contracts';
import { cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AgentLine } from '../src/dialogs/new-session/PreviewPanel.tsx';
import { ResolveList } from '../src/screens/projects/ResolveList.tsx';
import { fakeSession } from '../src/screens/sessions/fake/sessions.ts';
import { fakeId } from '../src/screens/sessions/fake/transcript.ts';
import { SessionHeader } from '../src/screens/sessions/header/SessionHeader.tsx';
import { renderWithEngine } from '../src/screens/sessions/test-utils.tsx';
import { buildRows } from '../src/screens/sessions/transcript/model.ts';
import { TranscriptRowView } from '../src/screens/sessions/transcript/TranscriptRowView.tsx';

afterEach(cleanup);

const LABEL = 'Provider này không bị giới hạn đọc';
const LABEL_JA = 'このプロバイダーは読み取りが制限されません';
const CODEX = { provider: 'codex', model: 'gpt-x' };
const res = (over: Partial<AgentResolution> = {}): AgentResolution => ({ role: 'reviewer', base: 'reviewer', selected: CODEX, skipped: [], remaining: [], ...over });
const labels = () => screen.queryAllByRole('note').filter((n) => n.textContent?.includes(LABEL));

describe('nhãn provider không bị giới hạn đọc (T-06-50)', () => {
  it('AC-06-18: Settings › Agent — chỉ dòng có cờ unscoped có nhãn, kèm giải thích', () => {
    renderWithEngine(<ResolveList roles={[res({ unscoped: true }), res({ role: 'planner', base: 'planner', selected: { provider: 'claude', model: 'opus' } })]} />);
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent?.includes(LABEL))).toEqual([true, false]);
    expect(labels()[0]?.getAttribute('title')).toMatch(/không ép được phạm vi đọc.*project cho phép/);
  });

  it('AC-06-18: Xem trước — nhãn theo cờ của agent đã resolve; không cờ thì không', () => {
    renderWithEngine(
      <ul>
        <AgentLine a={res({ unscoped: true })} />
        <AgentLine a={res({ role: 'implementer', base: 'implementer', selected: { provider: 'claude', model: 'opus' } })} />
      </ul>,
    );
    expect(screen.getAllByRole('listitem').map((li) => li.textContent?.includes(LABEL))).toEqual([true, false]);
  });

  it('AC-06-18: thẻ lượt — turn.unscoped đi qua buildRows thành nhãn; lượt không cờ không có', () => {
    const entry = (n: number, item: TranscriptEntry['item']): TranscriptEntry => ({ id: `e${n}`, stepRunId: fakeId(1, '01S'), turn: n, ts: n, item });
    const rows = buildRows([entry(1, { type: 'turn', agent: CODEX, unscoped: true }), entry(2, { type: 'turn', agent: { provider: 'claude', model: 'opus' } })]);
    expect(rows.map((r) => r.kind === 'turn' && r.unscoped === true)).toEqual([true, false]);
    renderWithEngine(<>{rows.map((r) => <TranscriptRowView key={r.key} row={r} />)}</>);
    expect(labels()).toHaveLength(1);
    expect(labels()[0]?.closest('.tr-turn')?.textContent).toMatch(/codex/);
  });

  it('AC-06-18: header session — agentUnscoped → nhãn (tiếng Nhật theo ngôn ngữ giao diện); vắng → không', () => {
    const { unmount } = renderWithEngine(<SessionHeader session={fakeSession({ agent: CODEX, agentUnscoped: true })} />);
    expect(labels()).toHaveLength(1);
    unmount();
    renderWithEngine(<SessionHeader session={fakeSession({ agent: CODEX })} />);
    expect(labels()).toHaveLength(0);
    cleanup();
    renderWithEngine(<SessionHeader session={fakeSession({ chat: true, agent: CODEX, agentUnscoped: true })} />, { lng: 'ja' });
    expect(screen.getByRole('note').textContent).toContain(LABEL_JA);
  });
});
