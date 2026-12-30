// Query `project.proposeChecks` (F08 R13): đọc file ở gốc repo tại commit cấu hình, chạy các bộ dò, gộp thành một bản `checks.yaml`.
// Không chạy lệnh nào của repo, không gọi agent, không mạng.
import { ApiFailure, type ApiOutput, CHECKS_PROPOSAL_NOTES, apiError } from '@aidev/contracts';
import { type ConfigGitPort, type TeamProjectRef, readChecks } from '@aidev/service-config';
import { node } from './detect/node.ts';
import type { Detected, Detector, Ecosystem, ProposalNote, RootFiles } from './detect/types.ts';
import { type ProposedFile, renderChecks } from './render.ts';

/** Đọc file ở gốc repo tại một commit; `engine-host` nối bằng adapters/git. */
export interface RepoRootPort {
  /** Tên các file thường ở gốc. */
  rootFiles(root: string, sha: string): Promise<readonly string[]>;
  /** Nội dung một file ở gốc; lớn hơn `maxBytes` → null. */
  readText(root: string, sha: string, file: string, maxBytes: number): Promise<string | null>;
}

type Proposal = ApiOutput<'project.proposeChecks'>;
interface Found {
  ecosystem: Ecosystem;
  part: Detected;
}

/** Thứ tự ghi vào file đề xuất. */
const DETECTORS: readonly Detector[] = [node];
const MAX_READ_BYTES = 256 * 1024;
/** Tính cả `setup`; người dùng hạ xuống sau khi thấy thời lượng thật. */
const TIMEOUT_SEC = 900;

async function rootFilesOf(port: RepoRootPort, root: string, sha: string): Promise<RootFiles> {
  const names = await port.rootFiles(root, sha);
  const all = new Set(names);
  const wanted = DETECTORS.flatMap((d) => d.reads).filter((f) => all.has(f));
  const texts = new Map(await Promise.all(wanted.map(async (f) => [f, await port.readText(root, sha, f, MAX_READ_BYTES)] as const)));
  return { names, has: (n) => all.has(n), text: (n) => texts.get(n) ?? undefined };
}

/** Gộp các hệ; nhiều hệ thì tên check có tiền tố `<hệ>-`. */
function merge(found: readonly Found[]): { file: ProposedFile; sources: Proposal['sources'] } {
  const file: ProposedFile = { checks: {}, shared_cache: {}, cache_dirs: [] };
  const sources: Proposal['sources'] = [];
  for (const { ecosystem, part } of found) {
    if (part.checks.length === 0) continue;
    for (const { name, run, file: from, key } of part.checks) {
      const check = found.length > 1 ? `${ecosystem}-${name}` : name;
      file.checks[check] = { ...(part.setup ? { setup: part.setup.run } : {}), run, timeout: TIMEOUT_SEC };
      if (part.setup) sources.push({ check, field: 'setup', file: part.setup.file, ...(part.setup.key ? { key: part.setup.key } : {}) });
      sources.push({ check, field: 'run', file: from, ...(key ? { key } : {}) });
    }
    Object.assign(file.shared_cache, part.sharedCache);
    file.cache_dirs = [...new Set([...file.cache_dirs, ...(part.cacheDirs ?? [])])];
  }
  return { file, sources };
}

/** Phần thuần của R13: từ file ở gốc ra bản đề xuất. */
export function proposeFrom(files: RootFiles, detectors: readonly Detector[] = DETECTORS): Omit<Proposal, 'configSha'> {
  const notes = new Set<ProposalNote>();
  const found: Found[] = [];
  for (const d of detectors) {
    const part = d.detect(files);
    if (part === 'unreadable') notes.add('file_skipped');
    else if (part) found.push({ ecosystem: d.ecosystem, part });
  }
  for (const { part } of found) part.notes?.forEach((n) => notes.add(n));
  if (found.length === 0) notes.add('unrecognized');
  const { file, sources } = merge(found);
  return { yaml: renderChecks(file), sources, notes: CHECKS_PROPOSAL_NOTES.filter((n) => notes.has(n)), recognized: found.map((f) => f.ecosystem) };
}

export async function proposeChecks(port: RepoRootPort, config: ConfigGitPort, project: TeamProjectRef): Promise<Proposal> {
  const { configSha, problem } = await readChecks(config, project);
  if (configSha === null) throw new ApiFailure(apiError('invalid_input', 'Repo chưa có commit nào ở nhánh cấu hình', { reason: 'no_commits' }));
  if (problem !== 'missing') throw new ApiFailure(apiError('conflict', 'Commit cấu hình đã có .aidev/checks.yaml', { reason: 'checks_exists' }));
  return { configSha, ...proposeFrom(await rootFilesOf(port, project.path, configSha)) };
}
