// Nhận một lệnh từ app (F17 R25, R30): che secret, chạy, nhớ kết quả. Cùng máy gửi lại cùng `commandId` thì nhận đúng kết quả cũ.
import { type StationReply, StationRequestSchema } from '@aidev/contracts';
import { redactDeep } from '../access/redact.ts';
import { type CommandContext, runCommand } from './index.ts';

const KEEP_MS = 30 * 24 * 60 * 60 * 1000;

export function applyCommand(ctx: CommandContext, body: unknown): StationReply {
  const request = StationRequestSchema.safeParse(body);
  if (!request.success) return { ok: false, error: { code: 'invalid_input' } };
  const { commandId, name, input } = request.data;
  const { db, now, author } = ctx;
  // Kết quả và thay đổi nằm trong một transaction: trạm tắt giữa chừng thì không thể đã làm mà chưa nhớ.
  return db.tx(() => {
    const done = db.prepare('SELECT reply_json AS reply FROM applied_commands WHERE device_id = ? AND command_id = ?').get<{ reply: string }>(author.deviceId, commandId);
    if (done) return JSON.parse(done.reply) as StationReply;
    const reply = runCommand(ctx, name, redactDeep(input));
    db.prepare('INSERT INTO applied_commands (device_id, command_id, reply_json, at) VALUES (?, ?, ?, ?)').run(author.deviceId, commandId, JSON.stringify(reply), now);
    db.prepare('DELETE FROM applied_commands WHERE at < ?').run(now - KEEP_MS);
    return reply;
  });
}
