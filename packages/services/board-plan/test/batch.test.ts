// Gửi theo loạt (plan F17 §11.2; T-17-78): không biết gì về sprint hay thẻ.
import { ApiFailure, apiError } from '@aidev/contracts';
import { boardFail } from '@aidev/service-station-link';
import { expect, it } from 'vitest';
import { type BatchStep, runBatch } from '../src/index.ts';

/** Kho và trạm giả. `answer` trả lỗi thì lần gửi đó hỏng. */
function lot(answer: (id: string) => unknown = () => undefined) {
  const sent: string[] = [];
  const t = {
    sent, saved: [] as string[],
    steps: ['a1', 'a2', 'b1', 'b2', 'c1'].map((id): BatchStep<string> => ({ id, item: id.slice(0, 1), command: `lệnh ${id}` })) as BatchStep<string>[] | null,
    run: () => runBatch<string, string>({
      waiting: () => t.steps,
      send(step) {
        sent.push(step.id);
        const failed = answer(step.id);
        return failed === undefined ? Promise.resolve(`xong ${step.id}`) : Promise.reject(failed as Error);
      },
      save(step, result, left) {
        t.saved.push('reply' in result ? result.reply : `từ chối ${step.id}`);
        t.steps = left;
        return true;
      },
    }),
  };
  return t;
}

it('gửi lần lượt, lưu kết quả sau từng bước', async () => {
  const t = lot((id) => (expect(t.saved).toHaveLength(t.sent.length - 1), void id));
  expect(await t.run()).toEqual({ end: 'finished' });
  expect([t.sent, t.saved.length, t.steps]).toEqual([['a1', 'a2', 'b1', 'b2', 'c1'], 5, []]);
});

it.each([['mất kết nối', boardFail('conflict', 'station_offline')], ['trạm trả lời sai dạng', new ApiFailure(apiError('internal', 'x', { reason: 'station_reply' }))]])(
  '%s → dừng, bước đó còn nguyên mã; chạy lại thì đi tiếp từ đúng bước đó', async (_name, error) => {
    let down = true;
    const t = lot((id) => (down && id === 'b1' ? error : undefined));
    expect(await t.run()).toEqual({ end: 'stopped', error });
    expect([t.sent, t.steps?.map((s) => s.id)]).toEqual([['a1', 'a2', 'b1'], ['b1', 'b2', 'c1']]);
    down = false;
    await t.run();
    expect(t.sent.slice(3)).toEqual(['b1', 'b2', 'c1']);
  },
);

it('một bước bị từ chối → bỏ các bước sau của mục đó, mục khác vẫn đi', async () => {
  const t = lot((id) => (id === 'a1' ? boardFail('conflict', 'card_changed') : undefined));
  expect(await t.run()).toEqual({ end: 'finished' });
  expect([t.sent, t.saved[0]]).toEqual([['a1', 'b1', 'b2', 'c1'], 'từ chối a1']);
});

it.each([['bị xoá', null], ['bị thay bằng loạt khác', [{ id: 'z1', item: 'z', command: '' }]]])('loạt %s trong lúc chờ trả lời → dừng, không ghi gì, không gửi thêm', async (_name, now) => {
  const t = lot((id) => void (id === 'a2' && (t.steps = now)));
  expect(await t.run()).toEqual({ end: 'gone' });
  expect([t.sent, t.saved, t.steps]).toEqual([['a1', 'a2'], ['xong a1'], now]);
});
