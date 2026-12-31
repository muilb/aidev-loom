// Đọc PR để bắt đầu một session (F10 R17, R19; T-10-56): danh sách PR đang mở và nội dung một PR. Chỉ repo của `origin`, chỉ truy vấn, và chỉ
// khi người dùng mở màn chọn. Chữ đọc về đi qua bộ che secret trước khi trả (INV-12).
import {
  type AbortSignalLike, isFlaggedFile, PR_FEEDBACK_LIMITS, PR_SOURCE_LIMITS, PrOpenItemSchema, type PrOpenList, type PrSource, PrSourceSchema, type PrSourceError,
  PR_LINK, redactSecrets, resolvePrHost, webUrlOf,
} from '@aidev/contracts';
import type { GhClient } from './gh.ts';
import { ghQuery } from './gh-query.ts';
import { AUTHOR, type Author, PR_FEEDBACK_FIELDS, type PullRequest, readingOf } from './pr-read.ts';

const HEAD = `number title isDraft isCrossRepository ${AUTHOR}`;
const OPEN_QUERY = `query($owner:String!,$name:String!){
  repository(owner:$owner,name:$name){pullRequests(states:OPEN,first:${PR_SOURCE_LIMITS.open},orderBy:{field:UPDATED_AT,direction:DESC}){
    totalCount nodes{${HEAD} updatedAt}
  }}
}`;
const FILES = `files(first:${PR_SOURCE_LIMITS.filesPage},after:$after){pageInfo{endCursor hasNextPage} nodes{path}}`;
const SOURCE_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$name){pullRequest(number:$number){
    number title isDraft body baseRefName changedFiles ${FILES}
    commits{totalCount}
    ${PR_FEEDBACK_FIELDS}
  }}
}`;

const MORE_FILES_QUERY = `query($owner:String!,$name:String!,$number:Int!,$after:String){
  repository(owner:$owner,name:$name){pullRequest(number:$number){headRefOid ${FILES}}}
}`;

// Hỏi riêng sau khi biết commit cuối: `object(<sha>:<file>)` trả null khi repo không có file. `Commit.file` thì báo lỗi NOT_FOUND cho cả truy vấn,
// còn `refs/pull/<số>/head:<file>` luôn trả null.
const FILES_QUERY = `query($owner:String!,$name:String!,$submodules:String!,$attributes:String!){
  repository(owner:$owner,name:$name){submodules:object(expression:$submodules){__typename} attributes:object(expression:$attributes){... on Blob{text}}}
}`;

const LFS = /\bfilter=lfs\b/;

interface Head { number: number; title: string; isDraft: boolean; isCrossRepository: boolean; author: Author }
type OpenNode = Head & { updatedAt: string };
/** Hai file ở gốc repo, ở commit cuối của PR; null = không có. */
interface RootFiles { submodules: { __typename: string } | null; attributes: { text?: string | null } | null }
interface FilesPage { pageInfo: { endCursor: string | null; hasNextPage: boolean }; nodes: { path: string }[] }
interface SourcePr extends PullRequest, Head {
  body: string; baseRefName: string; changedFiles: number;
  files: FilesPage | null;
  commits: { totalCount: number };
}

/** Repo của `origin` ở GitHub; null = không phải GitHub, hoặc không suy ra được. */
function repoOf(remoteUrl: string): { host: string; owner: string; name: string; web: string } | null {
  const web = webUrlOf(remoteUrl);
  if (web === null || resolvePrHost(undefined, remoteUrl) !== 'github') return null;
  const [, host, owner, name] = /^https:\/\/([^/]+)\/([\w.-]+)\/([\w.-]+)$/.exec(web) ?? [];
  return host && owner && name ? { host, owner, name, web } : null;
}

const headOf = (web: string, p: Head) => ({
  prUrl: `${web}/pull/${p.number}`, number: p.number, title: redactSecrets(p.title).slice(0, PR_SOURCE_LIMITS.title),
  author: p.author?.login ?? 'ghost', bot: p.author?.__typename === 'Bot', draft: p.isDraft, fork: p.isCrossRepository,
});

export interface PrOpenRequest {
  /** Thư mục project. */
  repo: string;
  /** URL của remote `origin`. */
  remoteUrl: string;
  signal?: AbortSignalLike;
}

/** PR đang mở, mới cập nhật trước. */
export async function readOpenPrs(gh: GhClient | undefined, { repo, remoteUrl, signal }: PrOpenRequest): Promise<PrOpenList> {
  const at = repoOf(remoteUrl);
  if (!at) return { ok: false, error: 'host_unsupported' };
  const r = await ghQuery<{ repository: { pullRequests: { totalCount: number; nodes: OpenNode[] } } | null }>(gh, {
    repo, host: at.host, query: OPEN_QUERY, variables: { owner: at.owner, name: at.name }, signal,
  });
  if (!r.ok) return r;
  if (!r.data.repository) return { ok: false, error: 'no_access' };
  const { totalCount, nodes } = r.data.repository.pullRequests;
  // Mục sai khuôn thì bỏ riêng mục đó, và báo là còn PR ngoài danh sách.
  const items = nodes.map((p) => PrOpenItemSchema.safeParse({ ...headOf(at.web, p), updatedAt: Date.parse(p.updatedAt) }).data).filter((i) => i !== undefined);
  return { ok: true, items, more: totalCount > items.length };
}

export interface PrSourceRequest extends PrOpenRequest {
  prUrl: string;
}
export type PrSourceResult = { ok: true; source: PrSource } | { ok: false; error: PrSourceError };

type At = Pick<PrOpenRequest, 'repo' | 'signal'> & { host: string; variables: { owner: string; name: string; number: number } };

/** Các file PR đổi, đọc tiếp tới hết hoặc tới trần. PR có commit mới giữa chừng thì báo lỗi, không trộn hai bản. */
async function allFiles(gh: GhClient | undefined, at: At, pr: SourcePr): Promise<{ ok: true; paths: string[] } | { ok: false; error: PrSourceError }> {
  const paths: string[] = [];
  for (let page = pr.files; page; ) {
    paths.push(...page.nodes.map((f) => f.path));
    const { endCursor, hasNextPage } = page.pageInfo;
    if (!hasNextPage || endCursor === null || page.nodes.length === 0 || paths.length >= PR_SOURCE_LIMITS.files) break;
    const r = await ghQuery<{ repository: { pullRequest: Pick<SourcePr, 'headRefOid' | 'files'> | null } | null }>(gh, {
      ...at, query: MORE_FILES_QUERY, variables: { ...at.variables, after: endCursor },
    });
    if (!r.ok) return r;
    const next = r.data.repository?.pullRequest;
    if (next?.headRefOid !== pr.headRefOid) return { ok: false, error: 'failed' };
    page = next.files;
  }
  return { ok: true, paths: paths.slice(0, PR_SOURCE_LIMITS.files) };
}

/** Nội dung một PR đang mở; phần thẻ (`card`) do bên gọi điền. */
export async function readPrSource(gh: GhClient | undefined, { repo, prUrl, remoteUrl, signal }: PrSourceRequest): Promise<PrSourceResult> {
  const at = repoOf(remoteUrl);
  if (!at) return { ok: false, error: 'host_unsupported' };
  const [, host, owner, name, number] = PR_LINK.exec(prUrl) ?? [];
  // GitHub không phân biệt hoa thường ở tên chủ và tên repo.
  if (number === undefined || `https://${host}/${owner}/${name}`.toLowerCase() !== at.web.toLowerCase()) return { ok: false, error: 'other_repo' };
  const r = await ghQuery<{ repository: { pullRequest: SourcePr | null } | null }>(gh, {
    repo, host: at.host, query: SOURCE_QUERY, variables: { owner: at.owner, name: at.name, number: Number(number) }, signal,
  });
  if (!r.ok) return r;
  const pr = r.data.repository?.pullRequest;
  if (!pr) return { ok: false, error: 'no_access' };
  if (pr.state !== 'OPEN') return { ok: false, error: 'pr_not_open' };
  const root = await ghQuery<{ repository: RootFiles | null }>(gh, {
    repo, host: at.host, query: FILES_QUERY, signal,
    variables: { owner: at.owner, name: at.name, submodules: `${pr.headRefOid}:.gitmodules`, attributes: `${pr.headRefOid}:.gitattributes` },
  });
  if (!root.ok) return root;
  const files = await allFiles(gh, { repo, host: at.host, signal, variables: { owner: at.owner, name: at.name, number: Number(number) } }, pr);
  if (!files.ok) return files;
  const { submodules, attributes } = root.data.repository ?? {};
  try {
    const { reading, skipped } = readingOf(pr);
    const source = PrSourceSchema.parse({
      ...headOf(at.web, pr), description: redactSecrets(pr.body).slice(0, PR_FEEDBACK_LIMITS.body), headSha: reading.headSha, targetBranch: pr.baseRefName,
      commits: pr.commits.totalCount, changedFiles: pr.changedFiles,
      files: files.paths.map((path) => ({ path: redactSecrets(path).slice(0, PR_SOURCE_LIMITS.path), flagged: isFlaggedFile(path) })),
      submodules: submodules?.__typename === 'Blob', lfs: LFS.test(attributes?.text ?? ''), feedback: reading.items, hasOlder: reading.hasOlder, skipped, card: null,
    });
    return { ok: true, source };
  } catch {
    return { ok: false, error: 'failed' };
  }
}
