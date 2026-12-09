// Đọc / đánh giá log JSON của main (src/main/log.ts) cho smoke test bản phát hành (ADR-008).
import fs from 'node:fs';
import path from 'node:path';

export interface LogEvent {
  t: number;
  event: string;
  data: Record<string, unknown>;
}

/** `<AIDEV_HOME>/logs/main-YYYYMMDD.log` mới nhất, hoặc `null`. */
export function findMainLog(aidevHome: string): string | null {
  const dir = path.join(aidevHome, 'logs');
  if (!fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir).filter((f) => /^main-\d{8}\.log$/.test(f)).sort();
  const last = files.at(-1);
  return last ? path.join(dir, last) : null;
}

export function parseLogEvents(text: string): LogEvent[] {
  const out: LogEvent[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line) as Partial<LogEvent>;
      if (typeof v.event === 'string' && typeof v.t === 'number') out.push({ t: v.t, event: v.event, data: v.data ?? {} });
    } catch {
      // Dòng ghi dở (đang append) — bỏ qua, lần đọc sau sẽ đủ.
    }
  }
  return out;
}

export function readLogEvents(file: string): LogEvent[] {
  return parseLogEvents(fs.readFileSync(file, 'utf8'));
}

export interface Verdict {
  status: 'pending' | 'pass' | 'fail';
  detail: string;
}

/** Pass khi: main chạy bản đóng gói, KHÔNG phải bản E2E, engine báo ready và trả pong, cửa sổ hiện. */
export function verdict(events: LogEvent[]): Verdict {
  const ready = events.find((e) => e.event === 'app:ready');
  if (ready && ready.data['e2e'] !== false) return { status: 'fail', detail: 'bản đang chạy là bản E2E, không phải bản phát hành' };
  if (ready && ready.data['isPackaged'] !== true) return { status: 'fail', detail: 'app.isPackaged = false' };
  const bad = events.find((e) => ['engine:error', 'engine:fatal', 'engine:exit', 'window:did-fail-load'].includes(e.event));
  if (bad) return { status: 'fail', detail: `${bad.event} ${JSON.stringify(bad.data)}` };
  const engine = events.find((e) => e.event === 'engine:ready');
  const pong = events.find((e) => e.event === 'engine:pong');
  const shown = events.some((e) => e.event === 'window:ready-to-show');
  if (ready && engine && pong && shown) {
    return { status: 'pass', detail: `engine ready ${String(engine.data['startupMs'])} ms, ping ${String(pong.data['ms'])} ms` };
  }
  return { status: 'pending', detail: `đã có: ${events.map((e) => e.event).join(', ') || '(chưa có log)'}` };
}
