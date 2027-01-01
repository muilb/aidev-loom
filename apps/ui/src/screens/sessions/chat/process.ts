// Quy trình có sẵn mà câu đang gõ nhắc tới, để "Soạn workflow" chuyển thành workflow (F05 R13; T-05-50): gõ `@` rồi chọn, hoặc dán đường dẫn.
import { REPO_OUTLINE_LIMITS, type RepoSource } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';

const NONE: readonly RepoSource[] = [];
/** Engine chỉ kể file `.md`, nên câu không có `@` cũng không có `.md` thì không cần hỏi. */
const MAY_NAME = /\.md/i;

export interface ProcessSources {
  /** Mọi lệnh, skill, tài liệu của repo; rỗng khi câu chưa cần tới. */
  sources: readonly RepoSource[];
  /** File mà câu nhắc tới. */
  named: readonly string[];
  /** Đọc lại ngay trước khi gửi, kể cả file đã hiện mà nay không còn; ném lỗi engine. */
  read(): Promise<readonly string[]>;
}

/** `projectId` null → chat không có "Soạn workflow". */
export function useProcessSources(projectId: string | null, text: string): ProcessSources {
  const engine = useEngine();
  const qc = useQueryClient();
  const may = projectId !== null && MAY_NAME.test(text);
  const query = { ...engineQuery(engine, 'workflow.repoSources', { projectId: projectId ?? '' }), staleTime: 0 };
  const q = useQuery({ ...query, enabled: may || (projectId !== null && text.includes('@')) });
  const sources = q.data?.files ?? NONE;
  const named = may ? namedIn(text, sources) : [];
  return {
    sources,
    named,
    read: async () => (may ? [...new Set([...named, ...namedIn(text, (await qc.fetchQuery(query)).files)])].slice(0, REPO_OUTLINE_LIMITS.pick) : []),
  };
}

/** Chữ còn nối tiếp đường dẫn: `a.md` trong `docs/a.md` hay `a.md.bak` là file khác. Chữ tiếng Nhật viết liền và dấu câu thì không phải. */
const BEFORE = /[\w./\\-]$/;
const AFTER = /^(?:[\w/\\-]|\.\w)/;

/** File có đường dẫn đứng riêng trong câu, theo thứ tự nhắc tới. Đường dẫn dài xét trước, vì tên có dấu cách có thể chứa tên khác. */
export function namedIn(text: string, sources: readonly RepoSource[]): readonly string[] {
  const found: { path: string; at: number }[] = [];
  let rest = text;
  for (const path of sources.map((f) => f.path).filter((p) => text.includes(p)).toSorted((a, b) => b.length - a.length)) {
    let first = -1;
    for (let at = rest.indexOf(path); at >= 0; at = rest.indexOf(path, at + 1)) {
      if (BEFORE.test(rest.slice(Math.max(0, at - 1), at)) || AFTER.test(rest.slice(at + path.length, at + path.length + 2))) continue;
      if (first < 0) first = at;
      rest = rest.slice(0, at) + '\0'.repeat(path.length) + rest.slice(at + path.length);
    }
    if (first >= 0) found.push({ path, at: first });
  }
  return found.sort((a, b) => a.at - b.at).map((f) => f.path).slice(0, REPO_OUTLINE_LIMITS.pick);
}

/** Lệnh, skill khớp phần gõ sau `@`, theo tên hoặc đường dẫn; tài liệu đã nằm trong gợi ý file thường. */
export const matching = (prefix: string, sources: readonly RepoSource[]): RepoSource[] => {
  const p = prefix.toLowerCase();
  return sources.filter((f) => f.kind !== 'doc' && (f.name?.toLowerCase().startsWith(p) || f.path.toLowerCase().startsWith(p))).slice(0, 8);
};
