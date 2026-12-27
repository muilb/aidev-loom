import { describe, expect, it } from 'vitest';
import {
  ApiFailure, type ClientMessage, createEngineClient, ENGINE_UNAVAILABLE, type EngineTransport,
} from '../src/index.ts';

const SID = '01JF0000000000000000000000';

function fakeTransport(opts: { failSend?: boolean } = {}) {
  const sent: ClientMessage[] = [];
  let handler: ((m: unknown) => void) | null = null;
  const transport: EngineTransport = {
    send(msg) {
      if (opts.failSend) throw new Error('port đóng');
      sent.push(msg);
    },
    onMessage(h) {
      handler = h;
      return () => (handler = null);
    },
  };
  return { transport, sent, emit: (m: unknown) => handler?.(m), attached: () => handler !== null };
}

async function failureOf(p: Promise<unknown>): Promise<ApiFailure['error']> {
  try {
    await p;
  } catch (e) {
    if (e instanceof ApiFailure) return e.error;
    throw e;
  }
  throw new Error('không ném');
}

describe('contracts/client — createEngineClient', () => {
  it('ping: gửi envelope apiVersion 1, nhận output đã validate', async () => {
    const t = fakeTransport();
    const client = createEngineClient(t.transport);
    const p = client.call('ping', {});
    expect(t.sent).toEqual([{ apiVersion: 1, id: 'c1', kind: 'query', name: 'ping', input: {} }]);
    t.emit({ apiVersion: 1, id: 'c1', ok: true, output: { pong: true, apiVersion: 1 } });
    await expect(p).resolves.toEqual({ pong: true, apiVersion: 1 });
  });

  it('validate phía gọi: input sai → invalid_input kèm fieldErrors, không gửi gì; API lạ → not_found', async () => {
    const t = fakeTransport();
    const client = createEngineClient(t.transport);
    const err = await failureOf(client.call('session.rename', { sessionId: 'x', title: '' } as never));
    expect(err.code).toBe('invalid_input');
    expect(err.fieldErrors).toBeDefined();
    expect((await failureOf(client.call('nope.call' as never, {} as never))).code).toBe('not_found');
    expect(t.sent).toEqual([]);
  });

  it('output sai contract → internal; lỗi từ engine → ApiFailure giữ nguyên error', async () => {
    const t = fakeTransport();
    const client = createEngineClient(t.transport);
    const a = client.call('ping', {});
    const b = client.call('ping', {});
    t.emit({ apiVersion: 1, id: 'c1', ok: true, output: { pong: false } });
    t.emit({ apiVersion: 1, id: 'c2', ok: false, error: { code: 'unsupported', message: 'x', reason: 'api_version' } });
    t.emit({ apiVersion: 1, id: 'c9', ok: true, output: null });
    expect((await failureOf(a)).code).toBe('internal');
    expect(await failureOf(b)).toEqual({ code: 'unsupported', message: 'x', reason: 'api_version' });
  });

  it('subscribe session:<id>: gửi subscribe một lần, unsubscribe khi listener cuối huỷ; topic chung không gửi', () => {
    const t = fakeTransport();
    const client = createEngineClient(t.transport);
    const topic = `session:${SID}` as const;
    const off1 = client.subscribe(topic, () => {});
    const off2 = client.subscribe(topic, () => {});
    const offSlots = client.subscribe('slots', () => {});
    off1();
    off1();
    expect(t.sent.map((m) => m.kind)).toEqual(['subscribe']);
    off2();
    offSlots();
    expect(t.sent).toEqual([
      { apiVersion: 1, id: 'c1', kind: 'subscribe', topic },
      { apiVersion: 1, id: 'c2', kind: 'unsubscribe', topic },
    ]);
  });

  it('push: event sai schema bị bỏ và báo onError; listener lỗi không chặn listener khác; message lạ báo onError', () => {
    const t = fakeTransport();
    const errors: unknown[] = [];
    const client = createEngineClient(t.transport, { onError: (e) => errors.push(e) });
    const got: unknown[] = [];
    client.subscribe('approvals', () => {
      throw new Error('listener hỏng');
    });
    client.subscribe('approvals', (evs) => got.push(...evs));
    t.emit({ apiVersion: 1, kind: 'push', topic: 'approvals', events: [{ type: 'approvals', pending: 0 }, { type: 'approvals' }] });
    t.emit({ apiVersion: 1, kind: 'push', topic: 'slots', events: [{ type: 'x' }] });
    t.emit({ apiVersion: 2, kind: 'push', topic: 'approvals', events: [{ type: 'approvals', pending: 1 }] });
    expect(got).toEqual([{ type: 'approvals', pending: 0 }]);
    expect(errors.map((e) => (e as Error).message)).toEqual([
      'internal: Push sai schema topic approvals',
      'listener hỏng',
      'internal: Message lạ từ engine',
    ]);
  });

  it('subscribe bị engine từ chối → onError; transport lỗi khi gửi → call bị từ chối; dispose từ chối call đang chờ với engine_unavailable (AC-16-26)', async () => {
    const errors: unknown[] = [];
    const t = fakeTransport();
    const client = createEngineClient(t.transport, { onError: (e) => errors.push(e) });
    client.subscribe(`session:${SID}`, () => {});
    t.emit({ apiVersion: 1, id: 'c1', ok: false, error: { code: 'invalid_input', message: 'topic' } });
    expect(errors).toHaveLength(1);
    const p = client.call('ping', {});
    client.dispose();
    expect(await failureOf(p)).toMatchObject({ code: 'internal', reason: ENGINE_UNAVAILABLE });
    expect(t.attached()).toBe(false);
    const broken = createEngineClient(fakeTransport({ failSend: true }).transport);
    await expect(broken.call('ping', {})).rejects.toThrow('port đóng');
  });
});
