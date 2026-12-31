// Tiến trình AI thoát mà không có kết quả (F07 R3b): chưa bắt đầu lượt và đã bắt đầu lượt phải phân biệt được.
import assert from 'node:assert/strict';
import type { BaseHarness, ContractCase, TurnSpec } from './case.ts';
import { assertTurnInvariants, runTurn, terminalOf } from './turn.ts';

export interface DiedHarness {
  /**
   * `before` = thoát khi chưa có tin đầu của lượt (không khởi động được), `after` = đã có tin đầu mà chưa có kết quả. Mỗi bên gồm cả thoát
   * mã 0. Provider chạy tiến trình của hãng phải khai ở chế độ phát lại.
   */
  dies?(): { before: TurnSpec[]; after: TurnSpec[] };
}

export function diedCases(h: BaseHarness & DiedHarness): ContractCase[] {
  if (!h.dies) return [];
  const dies = h.dies.bind(h);
  const expectDied = async (specs: TurnSpec[], died: true | undefined) => {
    assert.ok(specs.length > 0, 'cần ít nhất một ca');
    for (const s of specs) {
      const { events } = await runTurn(s.provider, h.input(s.input));
      assertTurnInvariants(events);
      const end = terminalOf(events);
      assert.ok(end?.type === 'error' && end.code === 'internal' && end.died === died, JSON.stringify(end));
      assert.equal(events.some((e) => e.type === 'provider_session'), died === true, 'mã phiên phải báo cùng tin đầu của lượt');
    }
  };
  return [
    { name: 'F07 R3b: tiến trình AI thoát trước tin đầu của lượt → internal, không báo `died`', run: () => expectDied(dies().before, undefined) },
    { name: 'F07 R3b: tiến trình AI thoát sau tin đầu, chưa có kết quả → internal kèm `died`', run: () => expectDied(dies().after, true) },
  ];
}
