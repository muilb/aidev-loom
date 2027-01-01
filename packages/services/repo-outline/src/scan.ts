// Đọc một file Markdown của repo: tiêu đề, và những thứ file dựa vào (F05 R13; T-05-49). Chữ trong repo do người khác viết nên mỗi dòng
// chỉ xét tới một độ dài cố định; tìm theo mẫu chữ, có thể sót.
import { posix } from 'node:path';
import { redactSecrets, REPO_OUTLINE_LIMITS, type RepoOutlineFile, type RepoUse } from '@aidev/contracts';

/** Độ dài xét của một dòng. */
const LINE = 2_000;
/** Dòng ngắn hơn thì không mẫu nào khớp (ngắn nhất là tên agent con một chữ trong hai dấu nháy). File toàn dòng trống có hàng trăm nghìn dòng. */
const SHORTEST = 3;
const SCRIPT = /\.(?:sh|bash|ps1|psm1|bat|cmd|py|js|mjs|cjs|ts|rb|pl)$/i;
const TEMPLATE = /(?:^|[/._-])(?:templates?|mẫu|テンプレート|雛形)(?:[/._-]|$)/i;

export interface RepoNames {
  /** Mọi file của repo ở commit đang xét. */
  has(path: string): boolean;
  /** Tên agent con → file khai báo trong `.claude/agents/`. */
  agents: ReadonlyMap<string, string>;
}

const visible = (s: string): string => s.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
/** Che khoá trên chữ còn nguyên rồi mới cắt: cắt trước thì phần đầu của khoá không còn dạng khoá. */
const clean = (s: string): string => visible(redactSecrets(s)).slice(0, REPO_OUTLINE_LIMITS.text).trim();

/** Dòng cuối của phần đầu file (giữa hai dòng `---`), tính từ 0; không có → -1. */
function frontmatterEnd(lines: readonly string[]): number {
  return lines[0]?.trimEnd() === '---' ? lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---') : -1;
}

function headingsOf(lines: readonly string[], from: number): Pick<RepoOutlineFile, 'headings' | 'moreHeadings'> {
  const headings: RepoOutlineFile['headings'] = [];
  let moreHeadings = 0;
  const add = (level: number, raw: string, line: number) => {
    if (visible(raw) === '') return;
    if (headings.length < REPO_OUTLINE_LIMITS.headings) headings.push({ level, text: clean(raw), line });
    else moreHeadings++;
  };
  let fence = '';
  for (let i = from; i < lines.length; i++) {
    const l = lines[i] ?? '';
    if (l === '') continue;
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (mark?.[1] !== undefined) {
      if (fence === '') fence = mark[1];
      else if (mark[1].startsWith(fence) && mark[2]?.trim() === '') fence = '';
      continue;
    }
    if (fence !== '') continue;
    const atx = /^ {0,3}(#{1,6})(?=\s|$)(.*)$/.exec(l);
    if (atx) add(atx[1]?.length ?? 1, (atx[2] ?? '').trim().replace(/(?:^|\s)#{1,100}$/, ''), i + 1);
    // Tiêu đề gạch chân: dòng chữ thường, dòng dưới chỉ có `=` hay `-`.
    const under = /^ {0,3}(?:(=+)|-+)\s*$/.exec(lines[i + 1] ?? '');
    if (!atx && under && /^ {0,3}[^\s#>|*+-]/.test(l)) add(under[1] === undefined ? 2 : 1, l, i + 1);
  }
  return { headings, moreHeadings };
}

/** Mẫu tìm trong mọi dòng; nhóm 1 (nếu có) là chữ đưa ra, vắng thì lấy cả đoạn khớp. */
const PATTERNS: readonly [RepoUse['kind'], RegExp][] = [
  ['agent', /\bsubagent_type\b|\bsub-?agents?\b|\b(?:Task|Agent) tool\b/gi],
  ['hook', /\b(?:PreToolUse|PostToolUse|UserPromptSubmit|SubagentStop|SessionStart|SessionEnd|PreCompact)\b/g],
  ['question', /\bAskUserQuestion\b|\bask the user\b|hỏi (?:lại )?người dùng|ユーザーに(?:確認|質問)/gi],
  ['mcp', /\bmcp__([A-Za-z0-9-]{1,100})/g],
  ['web', /\bWeb(?:Search|Fetch)\b/g],
  ['shell', /!`([^`]{1,200})`/g],
  ['shell', /^\s*(?:`{3,}|~{3,})!/g],
  ['model', /\bclaude-[a-z]+-\d[\w.-]{0,40}/g],
];

/** Phần đầu file: `model`, và agent con trong danh sách tool được phép. */
function fromFrontmatter(line: string): [RepoUse['kind'], string][] {
  const model = /^model:\s*["']?([\w.:/-]{1,100})/.exec(line)?.[1];
  if (model !== undefined) return model === 'inherit' ? [] : [['model', model]];
  const tool = /^(?:allowed-tools|tools):.*?\b(Task|Agent)\b/.exec(line)?.[1] ?? (/^\s+-\s*["']?(Task|Agent)\b/.exec(line)?.[1]);
  if (tool !== undefined) return [['agent', tool]];
  return /^hooks:/.test(line) ? [['hook', 'hooks']] : [];
}

/** File của repo mà dòng nhắc tới: tính từ gốc repo, rồi từ thư mục chứa file đang đọc. */
function filesIn(line: string, own: string, names: RepoNames): [RepoUse['kind'], string][] {
  return line.split(/[\s`"'()<>[\]{},;:|*?=!]+/).flatMap((word): [RepoUse['kind'], string][] => {
    const token = word.replaceAll('\\', '/').replace(/^[@/]/, '').replace(/^\$CLAUDE_PROJECT_DIR\//, '').replace(/\.$/, '');
    if (!token.includes('.')) return [];
    const path = [posix.normalize(token), posix.join(posix.dirname(own), token)].find((p) => names.has(p));
    if (path === undefined || path === own) return [];
    return TEMPLATE.test(path) ? [['template', path]] : SCRIPT.test(path) ? [['script', path]] : [];
  });
}

/** Agent con gọi bằng tên: `@agent-ten`, hoặc tên nằm riêng trong dấu nháy. */
const agentsIn = (line: string, { agents }: RepoNames): [RepoUse['kind'], string][] =>
  [...line.matchAll(/@agent-([\w-]{1,100})|[`"']([\w-]{1,100})[`"']/g)].flatMap((m): [RepoUse['kind'], string][] => {
    const file = agents.get(m[1] ?? m[2] ?? '');
    return file === undefined ? [] : [['agent', file]];
  });

function usesOf(lines: readonly string[], end: number, own: string, names: RepoNames): RepoUse[] {
  const seen = new Map<string, RepoUse>();
  const raws = new Set<string>();
  lines.forEach((line, i) => {
    if (line.trim().length < SHORTEST) return;
    const found: [RepoUse['kind'], string][] = [
      ...(i > 0 && i < end ? fromFrontmatter(line) : []),
      ...agentsIn(line, names),
      ...PATTERNS.flatMap(([kind, re]) => [...line.matchAll(re)].map((m): [RepoUse['kind'], string] => [kind, m[1] ?? m[0]])),
      ...filesIn(line, own, names),
    ];
    for (const [kind, raw] of found) {
      if (raws.has(`${kind} ${raw}`)) continue;
      raws.add(`${kind} ${raw}`);
      const what = clean(raw);
      if (what !== '' && !seen.has(`${kind} ${what}`)) seen.set(`${kind} ${what}`, { kind, what, line: i + 1 });
    }
  });
  return [...seen.values()];
}

export function scanMarkdown(text: string, own: string, names: RepoNames): Pick<RepoOutlineFile, 'headings' | 'uses' | 'moreHeadings' | 'moreUses'> {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => (l.length > LINE ? redactSecrets(l).slice(0, LINE) : l));
  const end = frontmatterEnd(lines);
  const uses = usesOf(lines, end, own, names);
  const max = REPO_OUTLINE_LIMITS.uses;
  return { ...headingsOf(lines, end + 1), uses: uses.slice(0, max), moreUses: Math.max(0, uses.length - max) };
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Hook khai trong `.claude/settings.json`. Chỉ lấy tên sự kiện và bộ lọc, không lấy chữ của lệnh. File hỏng → rỗng. */
export function hooksOf(text: string | null): { event: string; matcher: string }[] {
  let data: unknown;
  try {
    data = JSON.parse(text ?? 'null');
  } catch {
    return [];
  }
  const hooks = isRecord(data) && isRecord(data['hooks']) ? data['hooks'] : {};
  return Object.entries(hooks)
    .flatMap(([event, list]) => (Array.isArray(list) ? list : []).map((h: unknown) => ({ event: clean(event), matcher: isRecord(h) && typeof h['matcher'] === 'string' ? clean(h['matcher']) : '' })))
    .filter((h) => h.event !== '')
    .slice(0, REPO_OUTLINE_LIMITS.hooks);
}
