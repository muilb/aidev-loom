import { describe, expect, it } from 'vitest';
import {
  SESSION_STATES,
  SESSION_TRANSITIONS,
  TransitionError,
  assertTransition,
  holdsSlot,
  isListedTransition,
  needsUser,
  type SessionState,
  type TransitionFrom,
} from '../src/index.ts';

// Bảng 02 §2.2 chép tay (độc lập với SESSION_TRANSITIONS) để test không tự xác nhận chính nó.
const ALLOWED: ReadonlyArray<[TransitionFrom, SessionState]> = [
  [null, 'queued'],
  ['queued', 'running'],
  ['queued', 'paused'],
  ['queued', 'failed'],
  ['queued', 'cancelled'],
  ['running', 'waiting'],
  ['running', 'paused'],
  ['running', 'succeeded'],
  ['running', 'failed'],
  ['running', 'cancelled'],
  ['waiting', 'queued'],
  ['waiting', 'failed'],
  ['waiting', 'cancelled'],
  ['paused', 'queued'],
  ['paused', 'cancelled'],
  ['failed', 'queued'],
];

const FROMS: TransitionFrom[] = [null, ...SESSION_STATES];
const allowed = (f: TransitionFrom, t: SessionState) => ALLOWED.some(([a, b]) => a === f && b === t);
const ctxFor = (f: TransitionFrom, t: SessionState) => ({
  ...(t === 'waiting' ? { waitingFor: 'input' as const } : {}),
  ...(f === 'failed' ? { resumable: true } : {}),
  ...(f === 'queued' && t === 'paused' ? { pauseReason: 'app_quit' as const } : {}),
});

describe('session state machine (02 §2.2)', () => {
  it('INV-01: bảng có đúng 7 state và đủ 8 dòng (gồm "(mới)")', () => {
    expect(SESSION_STATES).toHaveLength(7);
    expect(Object.keys(SESSION_TRANSITIONS).sort()).toEqual([...SESSION_STATES, 'new'].sort());
  });

  for (const from of FROMS) {
    for (const to of SESSION_STATES) {
      const ok = allowed(from, to);
      it(`INV-01: ${from ?? '(mới)'} → ${to} ${ok ? 'hợp lệ' : 'bị từ chối (conflict)'}`, () => {
        expect(isListedTransition(from, to)).toBe(ok);
        if (ok) expect(() => assertTransition(from, to, ctxFor(from, to))).not.toThrow();
        else {
          const run = () => assertTransition(from, to, ctxFor(from, to));
          expect(run).toThrow(TransitionError);
          try {
            run();
          } catch (e) {
            expect((e as TransitionError).code).toBe('conflict');
          }
        }
      });
    }
  }

  it('INV-01: failed → queued chỉ khi resumable', () => {
    expect(() => assertTransition('failed', 'queued')).toThrow(/resumable/);
    expect(() => assertTransition('failed', 'queued', { resumable: false })).toThrow(TransitionError);
    expect(() => assertTransition('failed', 'queued', { resumable: true })).not.toThrow();
  });

  it('INV-01: queued → paused chỉ khi thoát app (F16 R18); running → paused với mọi lý do', () => {
    expect(() => assertTransition('queued', 'paused')).toThrow(/thoát app/);
    expect(() => assertTransition('queued', 'paused', { pauseReason: 'user' })).toThrow(TransitionError);
    expect(() => assertTransition('queued', 'paused', { pauseReason: 'app_quit' })).not.toThrow();
    for (const pauseReason of [undefined, 'user', 'app_quit'] as const) {
      expect(() => assertTransition('running', 'paused', pauseReason ? { pauseReason } : {})).not.toThrow();
    }
  });

  it('INV-01: tới waiting phải có waitingFor; state khác không được có', () => {
    expect(() => assertTransition('running', 'waiting')).toThrow(/waitingFor/);
    for (const w of ['approval', 'input', 'children'] as const) {
      expect(() => assertTransition('running', 'waiting', { waitingFor: w })).not.toThrow();
    }
    expect(() => assertTransition('running', 'paused', { waitingFor: 'input' })).toThrow(/waitingFor/);
  });

  it('INV-05: chỉ running giữ slot', () => {
    for (const s of SESSION_STATES) expect(holdsSlot(s)).toBe(s === 'running');
  });

  it('needsUser: chat rảnh (waiting(input) của workflow chat) không phải "cần bạn" (F04 R2b)', () => {
    expect(needsUser({ state: 'waiting', waitingFor: 'input', workflowId: 'chat' })).toBe(false);
    expect(needsUser({ state: 'waiting', waitingFor: 'approval', workflowId: 'chat' })).toBe(true);
    expect(needsUser({ state: 'waiting', waitingFor: 'input', workflowId: 'implement' })).toBe(true);
    expect(needsUser({ state: 'waiting', waitingFor: 'children', workflowId: 'implement' })).toBe(false);
    expect(needsUser({ state: 'running', waitingFor: null, workflowId: 'implement' })).toBe(false);
  });
});
