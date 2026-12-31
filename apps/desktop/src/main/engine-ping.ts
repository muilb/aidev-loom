// Kiểm sức khoẻ engine lúc khởi động: smoke test bản phát hành đọc sự kiện `engine:pong` trong log.
import type { EngineApi } from '@aidev/contracts';
import { errorText, type Log } from './log.ts';

export async function pingEngine(engine: { ready: Promise<unknown>; call: EngineApi['call'] }, log: Log): Promise<void> {
  try {
    await engine.ready;
    const t = Date.now();
    await engine.call('ping', {});
    log('engine:pong', { ms: Date.now() - t });
  } catch (err) {
    log('engine:error', { message: errorText(err) });
  }
}
