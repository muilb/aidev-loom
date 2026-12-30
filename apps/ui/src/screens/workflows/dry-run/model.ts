// Kịch bản chạy thử ở giao diện (F05 R7; T-05-32): những gì người dùng đã chọn, cách đổi thành `scenario` của `workflow.dryRun`, và lỗi
// `fieldErrors` của engine về đúng ô. Hàm thuần. Dùng Map vì `constructor` cũng là tên bước hợp lệ.
import type { DryRunScenario, PreviewStep } from '@aidev/contracts';

/** Nhãn đã chọn cho một bước `decide`; bước không có trong Map = để engine lấy phương án đầu. */
export type LabelChoice = { kind: 'unsure' } | { kind: 'known' | 'typed'; label: string };

export interface Scenario {
  /** Chỉ những ô người dùng đã sửa: ô khác theo giá trị mặc định của chính bản đang thử. */
  params: ReadonlyMap<string, string | boolean>;
  /** Bước → số lần trượt đầu tiên, từ 1. */
  fail: ReadonlyMap<string, number>;
  labels: ReadonlyMap<string, LabelChoice>;
}

export const EMPTY_SCENARIO: Scenario = { params: new Map(), fail: new Map(), labels: new Map() };

/** Bản sao có thêm `value`; `undefined` = bỏ. */
export function withEntry<V>(map: ReadonlyMap<string, V>, key: string, value: V | undefined): ReadonlyMap<string, V> {
  const next = new Map(map);
  if (value === undefined) next.delete(key);
  else next.set(key, value);
  return next;
}

/** Phần của kịch bản còn khớp với các bước đang hiện; bước đã xoá khỏi YAML không gửi lên. Ô tham số để trống = không nhập. */
export function toScenario(s: Scenario, steps: readonly PreviewStep[]): DryRunScenario {
  const ids = new Set(steps.map((x) => x.id));
  const decides = new Set(steps.filter((x) => x.uses === 'decide').map((x) => x.id));
  return {
    params: Object.fromEntries([...s.params].filter(([, v]) => typeof v === 'boolean' || v.trim() !== '')),
    fail: Object.fromEntries([...s.fail].filter(([id]) => ids.has(id))),
    labels: Object.fromEntries([...s.labels].filter(([id]) => decides.has(id)).map(([id, c]) => [id, c.kind === 'unsure' ? null : c.label.trim()])),
  };
}

/** Lỗi theo ô, cùng dạng khoá với `fieldErrors` của engine: `params.<tên>`, `fail.<bước>`, `labels.<bước>`. */
export type FieldErrors = ReadonlyMap<string, string>;

/** Nhãn tự gõ còn trống. */
export function blankLabels(s: DryRunScenario): FieldErrors {
  return new Map(Object.entries(s.labels).flatMap(([id, label]) => (label === '' ? [[`labels.${id}`, 'required'] as const] : [])));
}

function valueAt(s: DryRunScenario, key: string): unknown {
  const dot = key.indexOf('.');
  const group = key.slice(0, dot);
  if (group !== 'params' && group !== 'fail' && group !== 'labels') return undefined;
  return new Map<string, unknown>(Object.entries(s[group])).get(key.slice(dot + 1));
}

/** Lỗi của lần gửi trước, bỏ những ô đã sửa từ đó. */
export function remaining(errors: FieldErrors, sent: DryRunScenario, now: DryRunScenario): FieldErrors {
  return new Map([...errors].filter(([key]) => Object.is(valueAt(sent, key), valueAt(now, key))));
}
