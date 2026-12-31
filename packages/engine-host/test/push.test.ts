import { MAX_PUSH_PER_SECOND, type PushMessage } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { createPushBatcher, MAX_EVENTS_PER_PUSH, PUSH_WINDOW_MS } from '../src/index.ts';
import { manualTimers } from './helpers.ts';

const SESSION = 'session:01JF0000000000000000000000' as const;

describe('engine-host push batcher', () => {
  it('NFR-03: ≤ 10 đợt flush/giây; mỗi đợt một push cho mỗi topic đang chờ — topic sessions không làm đói session:<id>', () => {
    const timers = manualTimers();
    const sent: { at: number; msg: PushMessage }[] = [];
    const b = createPushBatcher((msg) => sent.push({ at: timers.now(), msg }), timers);
    // sessions dồn dập mỗi 5 ms, session:<id> và slots thưa hơn, trong 2 giây
    for (let t = 0; t < 2000; t += 5) {
      b.add('sessions', [{ n: t }]);
      if (t % 50 === 0) b.add(SESSION, [{ n: t }]);
      if (t % 500 === 0) b.add('slots', [{ n: t }]);
      timers.advance(5);
    }
    timers.advance(PUSH_WINDOW_MS);
    const flushes = [...new Set(sent.map((s) => s.at))];
    for (let i = 0; i + MAX_PUSH_PER_SECOND < flushes.length; i++) {
      expect((flushes[i + MAX_PUSH_PER_SECOND] ?? 0) - (flushes[i] ?? 0)).toBeGreaterThanOrEqual(1000);
    }
    // trong một đợt: đúng một push cho mỗi topic có event
    for (const at of flushes) {
      const topics = sent.filter((s) => s.at === at).map((s) => s.msg.topic);
      expect(new Set(topics).size).toBe(topics.length);
    }
    const count = (topic: string) => sent.filter((s) => s.msg.topic === topic).flatMap((s) => s.msg.events).length;
    expect(count('sessions')).toBe(400);
    expect(count(SESSION)).toBe(40);
    expect(count('slots')).toBe(4);
    // session:<id> có mặt ở mọi đợt mà nó có event chờ — không phải đợi sessions hết hàng
    const sessionAt = sent.filter((s) => s.msg.topic === SESSION).map((s) => s.at);
    expect(sessionAt.length).toBeGreaterThanOrEqual(19);
  });

  it('flush gửi ngay phần đang chờ, một lần; không có gì chờ thì không gửi', () => {
    const timers = manualTimers();
    const sent: PushMessage[] = [];
    const b = createPushBatcher((m) => sent.push(m), timers);
    b.flush();
    b.add('slots', [1]);
    b.flush();
    timers.advance(PUSH_WINDOW_MS);
    expect(sent.map((m) => m.events)).toEqual([[1]]);
  });

  it('lô > 1000 event chia nhiều message trong cùng đợt; close huỷ hẹn giờ và bỏ event chờ', () => {
    const timers = manualTimers();
    const sent: PushMessage[] = [];
    const b = createPushBatcher((m) => sent.push(m), timers);
    b.add('sessions', Array.from({ length: MAX_EVENTS_PER_PUSH + 5 }, (_, i) => i));
    b.add('sessions', []);
    timers.advance(0);
    expect(sent.map((m) => m.events.length)).toEqual([MAX_EVENTS_PER_PUSH, 5]);
    b.add('slots', [1]);
    expect(timers.pending()).toBe(1);
    b.close();
    b.add('slots', [2]);
    timers.advance(1000);
    expect(timers.pending()).toBe(0);
    expect(sent).toHaveLength(2);
  });
});
