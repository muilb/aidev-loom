// Thư mục workflow của người dùng ở engine giả (F05 R2, R8, R9; T-05-28): `workflow.source`, `save`, `delete` và xác nhận bản sửa ngoài
// app, giữ đúng thứ tự và mã lỗi của `workflow-library/src/store.ts`. Engine giả không parse YAML: chỉ đọc các dòng viết theo kiểu của
// `yamlOf`, đủ để biết tiêu đề, các bước và prompt.
import {
  ApiFailure, apiError, WORKFLOW_CHANGED, workflowDraftHashInput, type ApiOutput, type ApiParsedInput, type WorkflowPromptDraft, type WorkflowSummary, type WorkflowTrustInfo,
} from '@aidev/contracts';
import type { FakeStep } from '../../dialogs/new-session/fake.ts';
import { fileKey, promptRefs, readField, type WorkflowText } from './editor/yaml-text.ts';

const USES = new Set(['agent', 'approval', 'check', 'command', 'decide', 'git.commit', 'git.pr', 'input', 'review']);

/** 64 chữ hex đổi theo nội dung; không phải SHA-256 thật. */
export function fakeHash(text: string): string {
  let out = '';
  for (let seed = 0; out.length < 64; seed++) {
    let h = 0x811c9dc5 ^ seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
    out += (h >>> 0).toString(16).padStart(8, '0');
  }
  return out;
}
const hashOf = (t: WorkflowText) => fakeHash(workflowDraftHashInput(t));

/** `params:` viết mỗi tham số một dòng, khai báo ở dạng JSON (cũng là YAML). */
export function paramsOf(yaml: string): WorkflowSummary['params'] {
  const block = /^params:\r?\n((?: {2}\w+: \{.*\}\r?\n)+)/m.exec(yaml)?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/^ {2}(\w+): (\{.*\})\r?$/gm)].map((m) => [m[1] ?? '', JSON.parse(m[2] ?? '{}') as WorkflowSummary['params'][string]]));
}

/** Chữ gốc giả của một dòng: có chú thích, mỗi bước `agent` một file prompt. */
export function yamlOf(w: WorkflowSummary, steps: readonly FakeStep[]): WorkflowText {
  const own = steps.filter((s) => !s.auto);
  const agent = (s: FakeStep) => s.uses === undefined || s.uses === 'agent';
  const lines = own.flatMap((s) => [
    `  - id: ${s.id}`,
    `    uses: ${s.uses ?? 'agent'}`,
    ...(s.when === undefined ? [] : [`    when: ${s.when}`]),
    ...(agent(s) ? [`    with: { role: assistant, profile: read-only, prompt_file: prompts/${s.id}.md }`] : []),
    ...(s.uses === 'check' ? ['    with: { checks: [lint] }'] : []),
    ...(typeof s.onFail === 'object' ? [`    on_fail: { goto: ${s.onFail.goto}, max_attempts: ${s.onFail.maxAttempts} }`] : s.onFail === 'continue' ? ['    on_fail: continue'] : []),
  ]);
  const params = Object.entries(w.params).map(([name, decl]) => `  ${name}: ${JSON.stringify(decl)}`);
  return {
    yaml: ['# Chú thích của người viết', 'schema: aidev/workflow@1', `id: ${w.id}  # tên trong máy`, `title: ${w.title}`, ...(w.description === null ? [] : [`description: ${w.description}`]), ...(params.length > 0 ? ['params:', ...params] : []), 'steps:', ...lines, ''].join('\n'),
    prompts: own.filter(agent).map((s) => ({ path: `prompts/${s.id}.md`, text: `Prompt của bước ${s.id}\n` })),
  };
}

const invalid = (line: number, text: string) => new ApiFailure(apiError('validation_failed', `Workflow còn lỗi (dòng ${line}): ${text}`, { reason: 'workflow_invalid' }));

/** Các bước khai trong YAML; sai thì ném như `workflow.save`. */
function stepsOf(yaml: string): FakeStep[] {
  const lines = yaml.split(/\r?\n/);
  const steps = lines.flatMap((line, i) => {
    const id = /^ {2}- (?:\{ )?id: ([\w-]+)/.exec(line)?.[1];
    if (id === undefined) return [];
    const own = [line, ...lines.slice(i + 1, i + 6)].join('\n').split(/\n {2}- /)[0] ?? '';
    const uses = /uses: ([\w.-]+)/.exec(own)?.[1] ?? '';
    if (!USES.has(uses)) throw invalid(i + 1, `không có loại bước "${uses}"`);
    return [{ id, uses }];
  });
  if (steps.length === 0) throw invalid(1, 'thiếu steps');
  return steps;
}

export interface FakeMine extends WorkflowText {
  /** false = khác bản app lưu hay người dùng xác nhận gần nhất. */
  trusted?: boolean;
}

interface Entry extends WorkflowText {
  base: WorkflowSummary | undefined;
  accepted: string | null;
}

const changed = () => new ApiFailure(apiError('conflict', 'Workflow trên đĩa khác bản đã mở', { reason: WORKFLOW_CHANGED }));
const exists = (file: string) => new ApiFailure(apiError('conflict', `Đã có file ${file}`, { reason: 'workflow_exists', details: { file } }));

export function gapsOf(yaml: string, prompts: readonly WorkflowPromptDraft[], message = 'Danh sách prompt không khớp với workflow'): void {
  const want = [...new Map(promptRefs(yaml).map((p) => [fileKey(p), p])).values()];
  const [has, needs] = [new Set(prompts.map((p) => fileKey(p.path))), new Set(want.map(fileKey))];
  const missing = want.filter((p) => !has.has(fileKey(p)));
  const extra = prompts.map((p) => p.path).filter((p) => !needs.has(fileKey(p)));
  if (missing.length + extra.length === 0) return;
  const details = { ...(missing.length > 0 ? { missing: missing.join('\n') } : {}), ...(extra.length > 0 ? { extra: extra.join('\n') } : {}) };
  throw new ApiFailure(apiError('validation_failed', message, { reason: 'prompts_mismatch', details }));
}

function trustInfoOf(id: string, e: Entry, projectId: string | undefined): WorkflowTrustInfo {
  const state = e.accepted === hashOf(e) ? 'trusted' : 'untrusted';
  const review = { trust: state === 'trusted' ? ('trusted' as const) : ('changed' as const), lastCommit: null };
  const size = (text: string) => new TextEncoder().encode(text).length;
  const refs = promptRefs(e.yaml);
  const config = (n: number) => ({ role: 'assistant', profile: 'read-only' as const, ...(refs[n] === undefined ? { prompt: 'x' } : { prompt_file: refs[n] }) });
  let agents = 0;
  const steps = stepsOf(e.yaml).map((s) => (s.uses === 'agent' ? { id: s.id, uses: 'agent', with: config(agents++) } : { id: s.id, uses: s.uses ?? '' }));
  return {
    source: 'user', state, configSha: projectId === undefined ? null : 'c'.repeat(40),
    file: { path: `workflows/${id}.yaml`, sha256: fakeHash(e.yaml), ...review },
    workflow: { schema: 'aidev/workflow@1', id, title: readField(e.yaml, 'title') ?? id, steps } as WorkflowTrustInfo['workflow'],
    prompts: refs.map((promptFile) => {
      const text = e.prompts.find((p) => fileKey(p.path) === fileKey(promptFile))?.text ?? '';
      return { status: 'complete' as const, promptFile, path: `workflows/${promptFile}`, sha256: fakeHash(text), text, bytes: size(text), ...review };
    }),
    notices: [],
  };
}

export interface FakeMineOptions {
  /** Dòng có sẵn; chữ gốc dựng từ `yamlOf`. */
  rows: readonly { row: WorkflowSummary; steps: readonly FakeStep[] }[];
  texts: readonly FakeMine[];
  /** File hỏng của người dùng: chiếm tên, và khi xoá thì không biết prompt nào còn dùng. */
  broken: readonly string[];
}

export function createFakeMine({ rows, texts, broken }: FakeMineOptions) {
  const disk = new Map<string, Entry>();
  /** Prompt còn lại trên đĩa mà không workflow nào dùng. */
  const orphans = new Map<string, string>();
  const accepted = (t: WorkflowText, trusted = true) => (trusted ? hashOf(t) : null);
  for (const { row, steps } of rows) {
    const text = yamlOf(row, steps);
    disk.set(row.id, { ...text, base: row, accepted: accepted(text) });
  }
  for (const { yaml, prompts, trusted } of texts) disk.set(readField(yaml, 'id') ?? '', { yaml, prompts, base: undefined, accepted: accepted({ yaml, prompts }, trusted) });

  const get = (id: string): Entry => {
    const e = disk.get(id);
    if (!e) throw new ApiFailure(apiError('not_found', `fake: workflow user:${id}`, { reason: 'workflow_not_found' }));
    return e;
  };
  const summary = ([id, e]: [string, Entry]): WorkflowSummary => ({
    input: { request: 'optional' }, workspace: 'none', ...e.base,
    params: paramsOf(e.yaml), id, source: 'user', title: readField(e.yaml, 'title') ?? id, description: readField(e.yaml, 'description'), stepCount: stepsOf(e.yaml).length, overridden: false, effective: true,
  });

  return {
    rows: () => [...disk].map(summary),
    steps: (id: string) => stepsOf(get(id).yaml),
    /** Sửa ngoài app. */
    put(id: string, text: WorkflowText): void {
      disk.set(id, { ...text, base: disk.get(id)?.base, accepted: disk.get(id)?.accepted ?? null });
    },
    drop: (id: string) => void disk.delete(id),
    text: (id: string): WorkflowText | undefined => disk.get(id),
    hasPrompt: (path: string) => [...disk.values()].some((e) => e.prompts.some((p) => fileKey(p.path) === fileKey(path))),
    source(id: string): ApiOutput<'workflow.source'> {
      const e = get(id);
      return { yaml: e.yaml, prompts: [...e.prompts], hash: hashOf(e) };
    },
    trustInfo: (id: string, projectId?: string) => trustInfoOf(id, get(id), projectId),
    trust(id: string): void {
      const e = get(id);
      e.accepted = hashOf(e);
    },
    save({ yaml, prompts, expectedHash }: ApiParsedInput<'workflow.save'>): ApiOutput<'workflow.save'> {
      const id = readField(yaml, 'id');
      if (id === null || readField(yaml, 'title') === null) throw invalid(1, 'thiếu id hoặc title');
      if (id === 'chat') throw invalid(1, 'id "chat" dành riêng cho workflow có sẵn');
      const steps = stepsOf(yaml);
      gapsOf(yaml, prompts);
      if (/^(?:con|prn|aux|nul|com\d|lpt\d)$/.test(id)) throw new ApiFailure(apiError('validation_failed', `Windows không cho đặt tên file "${id}"`, { reason: 'workflow_invalid', fieldErrors: { id: 'reserved_id' } }));
      const old = disk.get(id);
      if (expectedHash === null && (old || broken.includes(`${id}.yaml`))) throw exists(`${id}.yaml`);
      if (expectedHash !== null && (!old || hashOf(old) !== expectedHash)) throw changed();
      const mine = new Set(old?.prompts.map((p) => fileKey(p.path)));
      const others = new Map([...orphans, ...[...disk.values()].flatMap((e) => e.prompts.map((p) => [fileKey(p.path), p.text] as const))]);
      // File đang có mà giống hệt thì không tính là đè.
      const clash = prompts.find((p) => (others.get(fileKey(p.path)) ?? p.text) !== p.text && !mine.has(fileKey(p.path)));
      if (clash) throw exists(clash.path);
      for (const p of old?.prompts ?? []) if (!prompts.some((n) => fileKey(n.path) === fileKey(p.path))) orphans.set(fileKey(p.path), p.text);
      const text = { yaml, prompts };
      disk.set(id, { ...text, base: old?.base && { ...old.base, stepCount: steps.length }, accepted: hashOf(text) });
      return { id, hash: hashOf(text) };
    },
    remove({ id, expectedHash }: ApiParsedInput<'workflow.delete'>): { ok: true } {
      const e = get(id);
      if (hashOf(e) !== expectedHash) throw changed();
      disk.delete(id);
      if (broken.length > 0) for (const p of e.prompts) orphans.set(fileKey(p.path), p.text);
      return { ok: true };
    },
  };
}
