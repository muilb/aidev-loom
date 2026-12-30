// YAML của workflow người dùng và project → object cho danh mục kiểm (02 §3.8). Một chỗ parse cho lúc nạp, lúc gõ và lúc lưu
// (AC-05-06): `readYaml` giữ thêm cây YAML để đổi đường dẫn của lỗi thành số dòng.
import type { WorkflowSkipped } from '@aidev/contracts';
import type { WorkflowFile } from '@aidev/service-workflow-catalog';
import { type Document, isAlias, isMap, isScalar, isSeq, LineCounter, type Node, parseDocument, type YAMLError } from 'yaml';

export interface YamlText {
  data: unknown;
  /** Dòng (từ 1) của khoá hay phần tử ở `path`; không có thì của khoá cha gần nhất. */
  lineAt(path: readonly (string | number)[]): number;
}

export interface YamlFailure {
  errors: { line: number | undefined; message: string }[];
}

const startOf = (n: unknown): number | undefined => (n as Node | null | undefined)?.range?.[0];

/** Vị trí ký tự của khoá sâu nhất tìm được theo `path`. */
function offsetAt(doc: Document, path: readonly (string | number)[]): number {
  let node: unknown = doc.contents;
  let at = startOf(node) ?? 0;
  for (const key of path) {
    if (isAlias(node)) node = node.resolve(doc);
    if (isMap(node)) {
      const pair = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === String(key));
      if (!pair) return at;
      at = startOf(pair.key) ?? at;
      node = pair.value;
    } else if (isSeq(node)) {
      node = node.items[Number(key)];
      if (node === undefined) return at;
      at = startOf(node) ?? at;
    } else return at;
  }
  return at;
}

/** Câu của thư viện `yaml`, bỏ đoạn trích file ở dưới câu đầu. */
const firstLine = (e: YAMLError) => (e.message.split('\n', 1)[0] ?? '').replace(/ at line \d+, column \d+:?$/, '');

/** `logLevel: 'error'`: cảnh báo YAML không in ra tiến trình. */
export function readYaml(text: string): YamlText | YamlFailure {
  const lines = new LineCounter();
  const doc = parseDocument(text, { logLevel: 'error', lineCounter: lines });
  if (doc.errors.length > 0) return { errors: doc.errors.map((e) => ({ line: e.linePos?.[0].line, message: firstLine(e) })) };
  try {
    return { data: doc.toJS() as unknown, lineAt: (path) => Math.max(1, lines.linePos(offsetAt(doc, path)).line) };
  } catch {
    // Alias không có đích, hoặc quá nhiều alias.
    return { errors: [{ line: undefined, message: 'YAML dùng alias không hợp lệ' }] };
  }
}

/** Lý do chỉ có số dòng: câu của thư viện `yaml` có thể trích nội dung file. */
export function parseWorkflowText(file: string, text: string): WorkflowFile | WorkflowSkipped {
  const r = readYaml(text);
  if ('data' in r) return { file, data: r.data };
  const line = r.errors[0]?.line;
  return { file, reason: 'invalid', message: line === undefined ? 'YAML không đọc được' : `YAML không đọc được (dòng ${line})` };
}
