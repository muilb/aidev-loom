// Tập con strict của JSON Schema cho structured output (ADR-003, 02 §3.8 quy tắc 9, F06 R7): mọi khoá của object bắt
// buộc (tuỳ chọn viết thành nullable), `additionalProperties: false`. Schema hợp lệ ở cả Claude lẫn Codex (S3).
// `checkStrictJsonSchema` báo lỗi khi ra khỏi tập con; `strictJsonSchemaToZod` dựng zod để engine validate lại `structured`.
import { z } from 'zod';

/** Kiểu JSON Schema trong tập con. */
export const STRICT_JSON_TYPES = ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'] as const;
type StrictType = (typeof STRICT_JSON_TYPES)[number];

/** Mức lồng tối đa (object / array / anyOf). */
export const STRICT_SCHEMA_MAX_DEPTH = 10;
/** Tổng số thuộc tính object tối đa trong một schema. */
export const STRICT_SCHEMA_MAX_PROPERTIES = 500;

/** Khoá được phép theo kiểu; mọi node còn được `description`, `title`, `enum`, `const`, `anyOf`, `type`. */
const COMMON_KEYS = ['type', 'description', 'title', 'enum', 'const', 'anyOf'] as const;
const KEYS_BY_TYPE: Readonly<Record<StrictType, readonly string[]>> = {
  object: ['properties', 'required', 'additionalProperties'],
  array: ['items', 'minItems', 'maxItems'],
  string: ['minLength', 'maxLength', 'pattern'],
  number: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'],
  integer: ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'],
  boolean: [],
  null: [],
};

export const STRICT_SCHEMA_ISSUE_CODES = [
  'not_object',
  'root_not_object',
  'unsupported_keyword',
  'unsupported_type',
  'missing_type',
  'required_missing',
  'required_unknown',
  'additional_properties',
  'invalid_keyword',
  'too_deep',
  'too_many_properties',
] as const;
export type StrictSchemaIssueCode = (typeof STRICT_SCHEMA_ISSUE_CODES)[number];

export interface StrictSchemaIssue {
  code: StrictSchemaIssueCode;
  /** Đường dẫn JSON Pointer tới node lỗi (`''` = gốc). */
  path: string;
  message: string;
}

type Node = Record<string, unknown>;

function isNode(v: unknown): v is Node {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function ptr(base: string, ...parts: (string | number)[]): string {
  return base + parts.map((p) => '/' + String(p).replace(/~/g, '~0').replace(/\//g, '~1')).join('');
}

/** Danh sách kiểu của node (`type` chuỗi hoặc mảng); `null` = không có `type`. */
function typesOf(node: Node): StrictType[] | 'invalid' | null {
  const t = node['type'];
  if (t === undefined) return null;
  const list = Array.isArray(t) ? t : [t];
  if (list.length === 0 || !list.every((x): x is StrictType => (STRICT_JSON_TYPES as readonly unknown[]).includes(x))) return 'invalid';
  return new Set(list).size === list.length ? list : 'invalid';
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0;
}

/** Biểu thức chính quy đúng cú pháp, đọc cùng kiểu với lúc so giá trị (`u`). */
export function patternOk(p: unknown): boolean {
  if (typeof p !== 'string') return false;
  try {
    new RegExp(p, 'u');
    return true;
  } catch {
    return false;
  }
}

/**
 * Kiểm schema thuộc tập con strict (ADR-003). Trả danh sách lỗi; rỗng = hợp lệ.
 * Gốc phải là object (`structured` của bước là object). `$schema` chỉ được ở gốc. Không hỗ trợ `$ref` / `$defs`,
 * `oneOf` / `allOf`, `format`, `patternProperties`, khoá object tuỳ chọn.
 */
export function checkStrictJsonSchema(schema: unknown): StrictSchemaIssue[] {
  const issues: StrictSchemaIssue[] = [];
  let properties = 0;
  const add = (code: StrictSchemaIssueCode, path: string, message: string): void => {
    issues.push({ code, path, message });
  };

  const visit = (node: unknown, path: string, depth: number): void => {
    if (!isNode(node)) return add('not_object', path, 'node schema phải là object');
    if (depth > STRICT_SCHEMA_MAX_DEPTH) return add('too_deep', path, `lồng quá ${STRICT_SCHEMA_MAX_DEPTH} mức`);
    const anyOf = node['anyOf'];
    const types = typesOf(node);
    if (types === 'invalid') add('unsupported_type', ptr(path, 'type'), `type phải thuộc ${STRICT_JSON_TYPES.join(', ')}, không lặp`);
    const hasValues = node['enum'] !== undefined || node['const'] !== undefined;
    if (types === null && anyOf === undefined && !hasValues) add('missing_type', path, 'thiếu type / anyOf / enum / const');

    const allowed = new Set<string>(COMMON_KEYS);
    if (path === '') allowed.add('$schema');
    for (const t of Array.isArray(types) ? types : []) for (const k of KEYS_BY_TYPE[t]) allowed.add(k);
    for (const k of Object.keys(node)) if (!allowed.has(k)) add('unsupported_keyword', ptr(path, k), `khoá "${k}" ngoài tập con strict`);

    if (node['enum'] !== undefined && (!Array.isArray(node['enum']) || node['enum'].length === 0 || !node['enum'].every(isScalar))) {
      add('invalid_keyword', ptr(path, 'enum'), 'enum phải là mảng không rỗng gồm chuỗi / số / boolean / null');
    }
    if (node['const'] !== undefined && !isScalar(node['const'])) add('invalid_keyword', ptr(path, 'const'), 'const phải là giá trị đơn');
    for (const k of ['minItems', 'maxItems', 'minLength', 'maxLength'] as const) {
      if (node[k] !== undefined && !isNonNegInt(node[k])) add('invalid_keyword', ptr(path, k), `${k} phải là số nguyên ≥ 0`);
    }
    for (const k of ['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum'] as const) {
      if (node[k] !== undefined && (typeof node[k] !== 'number' || !Number.isFinite(node[k]))) add('invalid_keyword', ptr(path, k), `${k} phải là số`);
    }
    if (node['pattern'] !== undefined && !patternOk(node['pattern'])) add('invalid_keyword', ptr(path, 'pattern'), 'pattern không phải regex hợp lệ');

    if (anyOf !== undefined) {
      if (!Array.isArray(anyOf) || anyOf.length === 0) add('invalid_keyword', ptr(path, 'anyOf'), 'anyOf phải là mảng không rỗng');
      else anyOf.forEach((s, i) => visit(s, ptr(path, 'anyOf', i), depth + 1));
    }
    if (Array.isArray(types) && types.includes('object')) visitObject(node, path, depth);
    if (Array.isArray(types) && types.includes('array')) {
      if (node['items'] === undefined) add('invalid_keyword', path, 'array phải có items');
      else visit(node['items'], ptr(path, 'items'), depth + 1);
    }
  };

  const visitObject = (node: Node, path: string, depth: number): void => {
    if (node['additionalProperties'] !== false) add('additional_properties', path, 'object phải có additionalProperties: false');
    const props = node['properties'] ?? {};
    if (!isNode(props)) return add('invalid_keyword', ptr(path, 'properties'), 'properties phải là object');
    const keys = Object.keys(props);
    properties += keys.length;
    const required = node['required'] ?? [];
    if (!Array.isArray(required) || !required.every((r) => typeof r === 'string')) {
      add('invalid_keyword', ptr(path, 'required'), 'required phải là mảng chuỗi');
    } else {
      const req = new Set(required);
      for (const k of keys) if (!req.has(k)) add('required_missing', ptr(path, 'properties', k), `khoá "${k}" phải có trong required (tuỳ chọn → nullable)`);
      for (const r of req) if (!keys.includes(r)) add('required_unknown', ptr(path, 'required'), `required có "${r}" không nằm trong properties`);
    }
    for (const k of keys) visit(props[k], ptr(path, 'properties', k), depth + 1);
  };

  if (!isNode(schema)) return [{ code: 'not_object', path: '', message: 'schema phải là object' }];
  const rootTypes = typesOf(schema);
  if (!Array.isArray(rootTypes) || rootTypes.length !== 1 || rootTypes[0] !== 'object') {
    add('root_not_object', '', 'gốc phải là type: "object"');
  }
  visit(schema, '', 0);
  if (properties > STRICT_SCHEMA_MAX_PROPERTIES) add('too_many_properties', '', `quá ${STRICT_SCHEMA_MAX_PROPERTIES} thuộc tính`);
  return issues;
}

function isScalar(v: unknown): v is string | number | boolean | null {
  return v === null || typeof v === 'string' || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));
}

export class StrictSchemaError extends Error {
  readonly issues: StrictSchemaIssue[];
  constructor(issues: StrictSchemaIssue[]) {
    super(`output_schema ngoài tập con strict: ${issues.slice(0, 5).map((i) => `${i.path || '/'} ${i.message}`).join('; ')}`);
    this.name = 'StrictSchemaError';
    this.issues = issues;
  }
}

/** Hợp các schema (một phần tử → chính nó). Danh sách rỗng không xảy ra sau `checkStrictJsonSchema`. */
function unionOf(list: readonly z.ZodType[]): z.ZodType {
  const [first, second, ...rest] = list;
  if (!first) throw new Error('unionOf: danh sách rỗng');
  return second ? z.union([first, second, ...rest]) : first;
}

function literals(values: readonly (string | number | boolean | null)[]): z.ZodType {
  return unionOf(values.map((v) => (v === null ? z.null() : z.literal(v))));
}

function numberOf(node: Node, int: boolean): z.ZodType {
  let s = int ? z.number().int() : z.number();
  if (typeof node['minimum'] === 'number') s = s.gte(node['minimum']);
  if (typeof node['maximum'] === 'number') s = s.lte(node['maximum']);
  if (typeof node['exclusiveMinimum'] === 'number') s = s.gt(node['exclusiveMinimum']);
  if (typeof node['exclusiveMaximum'] === 'number') s = s.lt(node['exclusiveMaximum']);
  return s;
}

function byType(node: Node, t: StrictType): z.ZodType {
  switch (t) {
    case 'object': {
      const props = isNode(node['properties']) ? node['properties'] : {};
      return z.strictObject(Object.fromEntries(Object.entries(props).map(([k, v]) => [k, toZod(v as Node)])));
    }
    case 'array': {
      let s = z.array(toZod(node['items'] as Node));
      if (isNonNegInt(node['minItems'])) s = s.min(node['minItems']);
      if (isNonNegInt(node['maxItems'])) s = s.max(node['maxItems']);
      return s;
    }
    case 'string': {
      let s = z.string();
      if (isNonNegInt(node['minLength'])) s = s.min(node['minLength']);
      if (isNonNegInt(node['maxLength'])) s = s.max(node['maxLength']);
      if (typeof node['pattern'] === 'string') s = s.regex(new RegExp(node['pattern'], 'u'));
      return s;
    }
    case 'number':
      return numberOf(node, false);
    case 'integer':
      return numberOf(node, true);
    case 'boolean':
      return z.boolean();
    case 'null':
      return z.null();
  }
}

function toZod(node: Node): z.ZodType {
  const parts: z.ZodType[] = [];
  const types = typesOf(node);
  if (Array.isArray(types)) {
    parts.push(unionOf(types.map((t) => byType(node, t))));
  }
  if (Array.isArray(node['anyOf'])) {
    parts.push(unionOf((node['anyOf'] as Node[]).map(toZod)));
  }
  if (Array.isArray(node['enum'])) parts.push(literals(node['enum'] as (string | number | boolean | null)[]));
  if (node['const'] !== undefined) parts.push(literals([node['const'] as string | number | boolean | null]));
  // Mọi phần cùng phải thoả (JSON Schema: các khoá của một node là AND).
  return parts.reduce((a, b) => z.intersection(a, b));
}

/**
 * Dựng zod từ schema đã thuộc tập con strict, để engine validate lại `done.structured` (ADR-003 mục 4).
 * Schema ngoài tập con → ném `StrictSchemaError` (không dựng zod "gần đúng").
 */
export function strictJsonSchemaToZod(schema: unknown): z.ZodType {
  const issues = checkStrictJsonSchema(schema);
  if (issues.length > 0) throw new StrictSchemaError(issues);
  return toZod(schema as Node);
}
