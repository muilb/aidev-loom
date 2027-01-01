// Khuôn workflow gửi cho AI (F04 R12): lấy từ `workflow.schema` của engine, bỏ những chỗ bản AI viết không được dùng và phần thừa, để vừa trần phần kèm.
import type { workflowJsonSchemas } from '../workflow-steps.ts';

type Json = null | string | number | boolean | Json[] | { [k: string]: Json };
export type WorkflowJsonSchemas = ReturnType<typeof workflowJsonSchemas>;

/** `agent`: chọn model. `policy`: do app chèn. `loop`: chỉ của chat. */
const HIDDEN_FIELDS: ReadonlySet<string> = new Set(['agent', 'policy', 'loop']);
const CHAT_PROFILE = 'chat';

const isObject = (v: unknown): v is { [k: string]: Json } => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Từ khoá không nói thêm gì cho người viết: dòng `$schema`, giới hạn của kiểu số nguyên, "khoá là chữ". */
const isNoise = (k: string, v: Json): boolean =>
  k === '$schema' || ((k === 'maximum' || k === 'minimum') && Math.abs(Number(v)) === Number.MAX_SAFE_INTEGER) || (k === 'propertyNames' && JSON.stringify(v) === '{"type":"string"}');

/** `named`: các khoá của `v` là tên trường của workflow, không phải từ khoá của JSON Schema. */
function trim(v: Json, named = false): Json {
  if (Array.isArray(v)) return v.map((x) => trim(x));
  if (!isObject(v)) return v;
  const kept = Object.entries(v).filter(([k, x]) => (named ? !HIDDEN_FIELDS.has(k) : !isNoise(k, x)));
  return Object.fromEntries(kept.map(([k, x]) => {
    if (named && k === 'profile' && isObject(x) && Array.isArray(x['enum'])) return [k, { ...x, enum: x['enum'].filter((p) => p !== CHAT_PROFILE) }];
    return [k, trim(x, !named && k === 'properties')];
  }));
}

/** Nhận khuôn từ ngoài vào: gói giao diện không có phần sinh JSON Schema của zod (`dropUnusedParts`). */
export function aiWorkflowSchemas(full: WorkflowJsonSchemas): WorkflowJsonSchemas {
  return trim(full as unknown as Json) as unknown as WorkflowJsonSchemas;
}
