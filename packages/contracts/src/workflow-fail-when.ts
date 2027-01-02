// `fail_when` của bước `agent` đối chiếu với `output_schema` (02 §3.6b, §3.8 quy tắc 10) và khuôn `findings` (F06 R18): hàm thuần,
// dùng chung cho lúc nạp file, màn soạn và lúc chạy.
import { FINDING_SEVERITIES } from './finding.ts';
import { STRUCTURED_ROOT } from './workflow.ts';
import type { WhenExpr, WhenLiteral } from './workflow-expr.ts';

type Node = Record<string, unknown>;
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && !Array.isArray(v);
const branches = (n: Node): Node[] => (Array.isArray(n['anyOf']) ? n['anyOf'].filter(isNode).flatMap(branches) : [n]);

function typeAccepts(type: unknown, v: WhenLiteral): boolean {
  if (v === null) return type === 'null';
  if (typeof v !== 'number') return type === typeof v;
  return type === 'number' || (type === 'integer' && Number.isInteger(v));
}

/** Khuôn có cho giá trị đơn này không, theo `type`, `enum`, `const`, `anyOf`; không xét khoảng số hay `pattern`. */
function accepts(n: Node, v: WhenLiteral): boolean {
  const { type, enum: values, const: only, anyOf } = n;
  return (type === undefined || (Array.isArray(type) ? type : [type]).some((t) => typeAccepts(t, v)))
    && (!Array.isArray(values) || values.includes(v))
    && (only === undefined || only === v)
    && (!Array.isArray(anyOf) || anyOf.some((x) => isNode(x) && accepts(x, v)));
}

/** Khoá con ở mọi nhánh không phải `null`; có nhánh thiếu khoá thì coi như không có. */
function child(nodes: readonly Node[], key: string): Node[] | null {
  const out = nodes.flatMap(branches).filter((n) => n['type'] !== 'null')
    .map((n) => (isNode(n['properties']) && Object.hasOwn(n['properties'], key) ? n['properties'][key] : undefined));
  return out.length > 0 && out.every(isNode) ? out : null;
}

export const FAIL_WHEN_PROBLEMS = ['fail_when_unknown_key', 'fail_when_nullable', 'fail_when_value'] as const;
export type FailWhenProblem = (typeof FAIL_WHEN_PROBLEMS)[number];

/** Quy tắc 10: đường dẫn có trong khuôn, khoá cho phép `null` chỉ so với `null`, giá trị so sánh nằm trong khuôn. `schema` đã qua tập con strict. */
export function failWhenProblem(expr: WhenExpr, schema: Record<string, unknown>): FailWhenProblem | null {
  let nodes: Node[] = [schema];
  let nullable = false;
  for (const key of expr.path.slice(STRUCTURED_ROOT.length).split('.')) {
    const next = child(nodes, key);
    if (!next) return 'fail_when_unknown_key';
    nodes = next;
    nullable ||= nodes.some((n) => accepts(n, null));
  }
  const compares = expr.op === '==' || expr.op === '!=';
  if (nullable) return compares && expr.value === null ? null : 'fail_when_nullable';
  return compares && !nodes.some((n) => accepts(n, expr.value)) ? 'fail_when_value' : null;
}

const typesOf = (n: unknown): unknown[] => (isNode(n) && n['anyOf'] === undefined ? [n['type']].flat() : []);
/** Node khai `type` và mọi kiểu của nó nằm trong `allowed`. */
export const schemaTypeIs = (n: unknown, ...allowed: string[]): boolean => {
  const types = typesOf(n);
  return types.length > 0 && types.every((t) => allowed.includes(t as string));
};

/** Khoá `key` trong `properties` của node; undefined = không khai. */
export const schemaProperty = (n: Record<string, unknown>, key: string): unknown =>
  (isNode(n['properties']) && Object.hasOwn(n['properties'], key) ? n['properties'][key] : undefined);

/**
 * Khoá `findings` của khuôn: `none` = không có; `usable` = mỗi mục đọc được thành finding (F06 R18); `other` = có nhưng khác khuôn,
 * app không tách được từng vấn đề.
 */
export function findingsShape(schema: Record<string, unknown>): 'none' | 'usable' | 'other' {
  const list = isNode(schema['properties']) ? schema['properties']['findings'] : undefined;
  if (list === undefined) return 'none';
  const item = schemaTypeIs(list, 'array') ? (list as Node)['items'] : undefined;
  if (!schemaTypeIs(item, 'object') || !isNode((item as Node)['properties'])) return 'other';
  const { message, file, line, severity, ref } = (item as { properties: Node }).properties;
  const levels = isNode(severity) ? severity['enum'] : undefined;
  const ok = schemaTypeIs(message, 'string')
    && (file === undefined || schemaTypeIs(file, 'string', 'null'))
    && (line === undefined || schemaTypeIs(line, 'integer', 'null'))
    && (ref === undefined || schemaTypeIs(ref, 'string', 'null'))
    && (severity === undefined || (Array.isArray(levels) && levels.every((x) => (FINDING_SEVERITIES as readonly unknown[]).includes(x))));
  return ok ? 'usable' : 'other';
}

/** Mỗi mục của `findings` có khoá `ref` để agent chỉ đúng lỗi cũ mà nó báo lại (F06 R20). */
export function findingsHaveRef(schema: Record<string, unknown>): boolean {
  if (findingsShape(schema) !== 'usable') return false;
  const { findings } = schema['properties'] as { findings: { items: { properties: Node } } };
  return Object.hasOwn(findings.items.properties, 'ref');
}
