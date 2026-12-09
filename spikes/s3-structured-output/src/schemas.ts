// Spike S3 — các biến thể schema findings của reviewer (F07 R2) đem đo trên cả hai SDK.
// JSON Schema viết tay (đúng thứ gửi cho SDK); engine kiểm lại bằng zod (`z.fromJSONSchema`) — xem validate.ts.

export type JsonSchema = Record<string, unknown>;

const SEVERITY = { type: 'string', enum: ['critical', 'major', 'minor'] } as const;
const VERDICT = { type: 'string', enum: ['pass', 'fail'] } as const;

/** v1 — đúng như brief: `fingerprint?` tuỳ chọn (không nằm trong `required`). */
export const V1_OPTIONAL: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'findings'],
  properties: {
    verdict: VERDICT,
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['file', 'line', 'severity', 'message'],
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          severity: SEVERITY,
          message: { type: 'string' },
          fingerprint: { type: 'string' },
        },
      },
    },
  },
};

/** v2 — tập con "strict" dùng được cho cả hai vendor: mọi khoá đều required, tuỳ chọn = nullable. */
export const V2_STRICT: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'findings'],
  properties: {
    verdict: VERDICT,
    findings: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['file', 'line', 'severity', 'message', 'fingerprint'],
        properties: {
          file: { type: 'string' },
          line: { type: 'integer' },
          severity: SEVERITY,
          message: { type: 'string' },
          fingerprint: { type: ['string', 'null'] },
        },
      },
    },
  },
};

/** v3 — phức tạp: nested sâu, enum dài, ràng buộc số/độ dài/pattern, `anyOf`. */
export const V3_COMPLEX: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'summary', 'findings'],
  properties: {
    verdict: VERDICT,
    summary: { type: 'object', additionalProperties: false, required: ['text', 'risk'], properties: { text: { type: 'string', minLength: 10, maxLength: 400 }, risk: { type: 'string', enum: ['low', 'medium', 'high'] } } },
    findings: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['location', 'severity', 'category', 'message', 'confidence', 'fix'],
        properties: {
          location: { type: 'object', additionalProperties: false, required: ['file', 'line', 'endLine'], properties: { file: { type: 'string', pattern: '^[^\\\\:]+$' }, line: { type: 'integer', minimum: 1 }, endLine: { type: ['integer', 'null'], minimum: 1 } } },
          severity: SEVERITY,
          category: { type: 'string', enum: ['bug', 'security', 'performance', 'style', 'test', 'docs', 'api', 'concurrency'] },
          message: { type: 'string', minLength: 5 },
          confidence: { type: 'number', minimum: 0, maximum: 1 },
          fix: { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false, required: ['kind', 'text'], properties: { kind: { type: 'string', enum: ['replace', 'insert', 'delete', 'note'] }, text: { type: 'string' } } }] },
        },
      },
    },
  },
};

/** v4 — không thể thoả (minItems 1 + maxItems 0): ép model "không tuân schema" để xem lỗi / thử lại nội bộ. */
export const V4_UNSATISFIABLE: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'findings'],
  properties: {
    verdict: VERDICT,
    findings: { type: 'array', minItems: 1, maxItems: 0, items: { type: 'string' } },
  },
};

/** v5 — ràng buộc ngữ nghĩa khó tuân thủ: fingerprint phải là đúng 12 ký tự hex (model tự "tính"). */
export const V5_PATTERN: JsonSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['verdict', 'findings'],
  properties: {
    verdict: VERDICT,
    findings: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['file', 'line', 'severity', 'message', 'fingerprint'],
        properties: {
          file: { type: 'string' },
          line: { type: 'integer', minimum: 1 },
          severity: SEVERITY,
          message: { type: 'string' },
          fingerprint: { type: 'string', pattern: '^[0-9a-f]{12}$' },
        },
      },
    },
  },
};

export const VARIANTS = {
  v1: V1_OPTIONAL,
  v2: V2_STRICT,
  v3: V3_COMPLEX,
  v4: V4_UNSATISFIABLE,
  v5: V5_PATTERN,
} as const satisfies Record<string, JsonSchema>;

export type VariantId = keyof typeof VARIANTS;

export function isVariantId(v: string): v is VariantId {
  return Object.hasOwn(VARIANTS, v);
}
