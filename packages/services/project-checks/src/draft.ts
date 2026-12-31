// Query `project.checkDraft` (F08 R14; T-08-28): kiểm chữ `checks.yaml` người dùng đang sửa, lỗi ghi đúng dòng. Không chạy gì.
import { createHash } from 'node:crypto';
import {
  ApiFailure, type ApiOutput, apiError, CHECKS_DRAFT_LIMITS, type CheckDef, type ChecksFile, ChecksFileSchema, checkSchemaVersion,
} from '@aidev/contracts';
import { type ConfigGitPort, readChecks, type TeamProjectRef } from '@aidev/service-config';
import { type Document, isAlias, isMap, isScalar, isSeq, LineCounter, type Node, parseDocument, visit } from 'yaml';
import { fileView } from './file-view.ts';
import { labelsOf } from './labels.ts';
import type { RepoRootPort } from './propose.ts';

type DraftError = ApiOutput<'project.checkDraft'>['errors'][number];
/** `file` null = có lỗi, hoặc bản nháp chưa có check nào (`errors` rỗng); cả hai trường hợp đều không chạy thử và không lưu được. */
export interface DraftRead {
  draftHash: string;
  file: ChecksFile | null;
  errors: DraftError[];
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const startOf = (n: unknown): number | undefined => (n as Node | null | undefined)?.range?.[0];

/** Vị trí ký tự của khoá hay phần tử ở `path`; không có thì của khoá cha gần nhất. */
function offsetAt(doc: Document, path: readonly PropertyKey[]): number {
  let node: unknown = doc.contents;
  let at = startOf(node) ?? 0;
  for (const key of path) {
    if (isAlias(node)) node = node.resolve(doc);
    let next: unknown;
    if (isMap(node)) {
      const pair = node.items.find((p) => String(isScalar(p.key) ? p.key.value : p.key) === String(key));
      if (!pair) return at;
      at = startOf(pair.key) ?? at;
      next = pair.value;
    } else if (isSeq(node)) {
      next = node.items[Number(key)];
      at = startOf(next) ?? at;
    }
    if (next === undefined || next === null) return at;
    node = next;
  }
  return at;
}

function badAlias(doc: Document): number {
  let at = 0;
  visit(doc, { Alias: (_key, node) => (node.resolve(doc) === undefined ? ((at = startOf(node) ?? 0), visit.BREAK) : undefined) });
  return at;
}

type Issue = { path: readonly PropertyKey[]; message: string };

/** Lỗi theo schema `aidev/checks@1`, cùng hàm kiểm với lúc đọc file ở commit; mỗi khoá lạ một lỗi, ở dòng của khoá đó. */
function schemaIssues(data: unknown): { file: ChecksFile } | { issues: Issue[] } {
  if (!isRecord(data)) return { issues: [{ path: [], message: 'phải là các khoá `schema`, `checks`' }] };
  const v = checkSchemaVersion(data, 'checks');
  if (!v.ok) return { issues: [{ path: ['schema'], message: v.reason === 'unsupported_major' ? `cần aidev hỗ trợ checks@${v.major}` : 'phải là aidev/checks@1' }] };
  const r = ChecksFileSchema.safeParse(data);
  if (r.success) return { file: r.data };
  return {
    issues: r.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys.map((k) => ({ path: [...i.path, k], message: 'khoá lạ' })) : [i])),
  };
}

const noChecks = (data: unknown): boolean =>
  isRecord(data) && (data['checks'] === undefined || data['checks'] === null || (isRecord(data['checks']) && Object.keys(data['checks']).length === 0));

/** Đọc bản nháp. Chạy thử và Lưu dùng đúng kết quả này, không đọc theo cách thứ hai. */
export function readDraft(yaml: string): DraftRead {
  const draftHash = createHash('sha256').update(yaml, 'utf8').digest('hex');
  const lines = new LineCounter();
  const fail = (errors: DraftError[]): DraftRead => ({
    draftHash, file: null,
    errors: errors.map((e) => ({ line: Math.max(1, e.line), message: e.message.slice(0, 1000) })).sort((a, b) => a.line - b.line).slice(0, CHECKS_DRAFT_LIMITS.maxErrors),
  });
  // `logLevel: 'error'`: cảnh báo YAML không in ra tiến trình.
  const doc = parseDocument(yaml, { logLevel: 'error', lineCounter: lines });
  if (doc.errors.length > 0) {
    // Câu đầu là lý do; phần sau là đoạn trích và vị trí, đã có ở `line`.
    return fail(doc.errors.map((e) => ({ line: e.linePos?.[0].line ?? 1, message: (e.message.split('\n', 1)[0] ?? '').replace(/ at line \d+, column \d+:?$/, '') })));
  }
  let data: unknown;
  try {
    data = doc.toJS();
  } catch {
    // Alias không có đích, hoặc quá nhiều alias.
    return fail([{ line: lines.linePos(badAlias(doc)).line, message: 'YAML dùng alias không hợp lệ' }]);
  }
  const empty = noChecks(data);
  const r = schemaIssues(data);
  if ('file' in r) return { draftHash, file: r.file, errors: [] };
  // Bản mẫu chỉ có `schema`: chưa phải lỗi, chỉ là chưa có gì để chạy (AC-08-14).
  const issues = r.issues.filter((i) => !(empty && i.path.length === 1 && i.path[0] === 'checks'));
  return fail(issues.map((i) => ({ line: lines.linePos(offsetAt(doc, i.path)).line, message: i.path.length > 0 ? `${i.path.map(String).join('.')}: ${i.message}` : i.message })));
}

const commandsOf = (defs: readonly CheckDef[]) =>
  defs.flatMap(({ name, setup, run }) => [
    ...(setup === undefined ? [] : [{ check: name, field: 'setup' as const, command: setup }]), { check: name, field: 'run' as const, command: run },
  ]);

/** Bảng lệnh của R14, kèm nhãn đọc ở commit cấu hình và mọi thiết lập sẽ chạy (R15). */
export async function checkDraft(port: RepoRootPort, config: ConfigGitPort, project: TeamProjectRef, yaml: string): Promise<ApiOutput<'project.checkDraft'>> {
  const { draftHash, file, errors } = readDraft(yaml);
  if (!file) return { commands: [], draftHash, errors };
  const { configSha } = await readChecks(config, project);
  if (configSha === null) throw new ApiFailure(apiError('invalid_input', 'Repo chưa có commit nào ở nhánh cấu hình', { reason: 'no_commits' }));
  const label = await labelsOf(port, project.path, configSha);
  const view = fileView(file);
  return { commands: commandsOf(view.checks).map((c) => ({ ...c, ...label(c.command) })), draftHash, errors, file: view };
}
