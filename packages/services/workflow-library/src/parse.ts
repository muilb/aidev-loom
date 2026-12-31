// YAML của workflow người dùng và project → object cho danh mục kiểm (02 §3.8). Một chỗ parse cho lúc nạp, lúc gõ và lúc lưu
// (AC-05-06): `readYaml` giữ thêm cây YAML để đổi đường dẫn của lỗi thành số dòng.
import type { WorkflowSkipped } from '@aidev/contracts';
import type { WorkflowFile } from '@aidev/service-workflow-catalog';
import { type Document, isAlias, isMap, isScalar, isSeq, LineCounter, type Node, parseDocument, type YAMLError } from 'yaml';

/** Dòng và cột từ 1, cột tính theo ký tự UTF-16. */
export interface TextPos {
  line: number;
  column: number;
}

export interface YamlText {
  data: unknown;
  /** Chỗ bắt đầu của khoá hay phần tử ở `path`; không có thì của khoá cha gần nhất. */
  posAt(path: readonly (string | number)[]): TextPos;
}

export interface YamlFailure {
  errors: { at: TextPos | undefined; message: string }[];
}

const startOf = (n: unknown): number | undefined => (n as Node | null | undefined)?.range?.[0];

/** Vị trí ký tự của khoá sâu nhất tìm được theo `path`, và phần giá trị ở đúng `path` (không tìm hết `path` thì vắng). */
export function placeOf(doc: Document, path: readonly (string | number)[]): { at: number; value?: unknown } {
  let node: unknown = doc.contents;
  let at = startOf(node) ?? 0;
  for (const key of path) {
    if (isAlias(node)) node = node.resolve(doc);
    if (isMap(node)) {
      const pair = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === String(key));
      if (!pair) return { at };
      at = startOf(pair.key) ?? at;
      node = pair.value;
    } else if (isSeq(node)) {
      node = node.items[Number(key)];
      if (node === undefined) return { at };
      at = startOf(node) ?? at;
    } else return { at };
  }
  return { at, value: isAlias(node) ? node.resolve(doc) : node };
}

/** Câu của thư viện `yaml`, bỏ đoạn trích file ở dưới câu đầu. */
const firstLine = (e: YAMLError) => (e.message.split('\n', 1)[0] ?? '').replace(/ at line \d+, column \d+:?$/, '');

/** `LineCounter` trả 0 khi chưa đọc dòng nào (file rỗng). */
const toPos = (p: { line: number; col: number }): TextPos => ({ line: Math.max(1, p.line), column: Math.max(1, p.col) });

/** `logLevel: 'error'`: cảnh báo YAML không in ra tiến trình. */
export function readYaml(text: string): YamlText | YamlFailure {
  const lines = new LineCounter();
  const doc = parseDocument(text, { logLevel: 'error', lineCounter: lines });
  if (doc.errors.length > 0) return { errors: doc.errors.map((e) => ({ at: e.linePos && toPos(e.linePos[0]), message: firstLine(e) })) };
  try {
    return { data: doc.toJS() as unknown, posAt: (path) => toPos(lines.linePos(placeOf(doc, path).at)) };
  } catch {
    // Alias không có đích, hoặc quá nhiều alias.
    return { errors: [{ at: undefined, message: 'YAML dùng alias không hợp lệ' }] };
  }
}

/** Lý do chỉ có số dòng: câu của thư viện `yaml` có thể trích nội dung file. */
export function parseWorkflowText(file: string, text: string): WorkflowFile | WorkflowSkipped {
  const r = readYaml(text);
  if ('data' in r) return { file, data: r.data };
  const line = r.errors[0]?.at?.line;
  return { file, reason: 'invalid', message: line === undefined ? 'YAML không đọc được' : `YAML không đọc được (dòng ${line})` };
}
