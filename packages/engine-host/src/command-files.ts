// File lệnh của repo mà prompt của workflow gọi trực tiếp (F05 plan §11.9, F12 R2d, INV-21; T-05-14): tên → file trong plugin snapshot, và
// phép so bản sắp ghi vào snapshot với bản cổng tạo session đã kiểm.
import { createHash } from 'node:crypto';
import { ApiFailure, apiError, CommandTrustPathSchema, type SlashCall, WORKFLOW_CHANGED } from '@aidev/contracts';
import { commandName, type CommandBlob } from '@aidev/service-workflow-catalog';
import { commandFiles, PLUGIN_NAME, pluginEntries, type PluginRead } from './plugin-snapshot.ts';

/** File lệnh của một tên viết trong prompt, đúng byte sẽ ghi vào plugin snapshot. `read` null = repo không có gì để chép. */
export function commandBlob(token: string, read: PluginRead | null): CommandBlob {
  const name = commandName(token, PLUGIN_NAME);
  const same = (n: string) => n.toLowerCase() === name.toLowerCase();
  const files = read?.snapshot.files ?? [];
  const paths = files.map((f) => f.path);
  const hits = commandFiles(paths).filter(([n]) => same(n));
  const file = hits.find(([n]) => n === name)?.[1];
  if (file === undefined) {
    // Có file mang tên đó ở commit nhưng bị bỏ lúc lọc hay làm sạch.
    const dropped = read?.changes.some((c) => c.kind === 'file_dropped' && commandFiles([c.file.replace(/^\.claude\//, '')]).some(([n]) => n === name));
    return { path: null, problem: dropped ? 'dropped' : 'missing' };
  }
  if (hits.length > 1 || pluginEntries(paths).skills.some(same)) return { path: null, problem: 'ambiguous' };
  const path = `.claude/${file}`;
  const data = files.find((f) => f.path === file)?.data;
  if (!data || !CommandTrustPathSchema.safeParse(path).success) return { path: null, problem: 'dropped' };
  return { path, bytes: data.length, data, sanitized: !Buffer.from(data).equals(read?.raw.get(path) ?? Buffer.alloc(0)) };
}

/** Mã nội dung của các file lệnh mà cổng tạo session đã kiểm: đường dẫn trong repo → SHA-256. */
export type CheckedCommands = ReadonlyMap<string, string>;

/** Bản sắp ghi vào snapshot phải đúng là bản đã kiểm; khác, thiếu hay chưa kiểm → không tạo session. */
export function assertCheckedCommands(calls: readonly SlashCall[], read: PluginRead | null, checked: CheckedCommands | undefined): void {
  for (const { token } of calls) {
    const blob = commandBlob(token, read);
    if ('data' in blob && checked?.get(blob.path) === createHash('sha256').update(blob.data).digest('hex')) continue;
    throw new ApiFailure(apiError('conflict', `Lệnh /${token.slice(0, 200)} khác bản đã kiểm tin cậy`, { reason: WORKFLOW_CHANGED }));
  }
}
