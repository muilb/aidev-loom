// Quy trình có sẵn mà câu đang gõ nhắc tới, để "Soạn workflow" chuyển thành workflow (F05 R13; T-05-50): gõ `@` rồi chọn, hoặc dán đường dẫn.
import type { Id, RepoSource } from '@aidev/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { visibleCode } from '../common/visibleText.ts';
import { foldCase, namedIn, plain, scan } from './process-names.ts';
import { useChatDraft } from './useChatDraft.ts';
import { useDiskFiles } from './useDiskFiles.ts';

const NONE: readonly RepoSource[] = [];
/** Engine chỉ kể file `.md`, nên câu không có `@` cũng không có `.md` thì không cần hỏi. */
const MAY_NAME = /\.md/i;
/** Có thể là đường dẫn đầy đủ: `D:\\`, `/`. */
const MAY_BE_FULL = /(?:^|[^\w.\\/-])(?:[a-z]:)?[\\/]/i;

export interface ProcessSources {
  /** Mọi lệnh, skill, tài liệu của repo; rỗng khi câu chưa cần tới. */
  sources: readonly RepoSource[];
  /** File mà câu nhắc tới và "Soạn workflow" sẽ dùng. */
  named: readonly string[];
  /** File câu nhắc tới mà không dùng được: chưa commit, hoặc đã từng dùng được mà nay không còn. */
  unusable: readonly string[];
  /** File của repo mà câu viết khác chữ hoa, chữ thường nên không dùng được; ghi theo đúng tên trong repo (T-05-68). */
  miscased: readonly string[];
  /** File vừa chọn bằng `@`. */
  picked(path: string): void;
  /** Đọc lại ngay trước khi gửi. Kể cả file nay không còn, để lần gửi bị từ chối; ném lỗi engine. */
  read(): Promise<readonly string[]>;
}

/** Các đường dẫn đã thấy ở chat này. `used`: từng nằm trong danh sách của repo. `picked`: chọn bằng `@`, có thể chưa commit. */
interface Seen {
  used: readonly string[];
  picked: readonly string[];
}
const UNSEEN: Seen = { used: [], picked: [] };
const add = (list: readonly string[], more: readonly string[]) => [...new Set([...list, ...more])];

/** `projectId` null → chat không có "Soạn workflow". */
export function useProcessSources(projectId: string | null, sessionId: Id, text: string): ProcessSources {
  const engine = useEngine();
  const qc = useQueryClient();
  const may = projectId !== null && MAY_NAME.test(text);
  const full = may && MAY_BE_FULL.test(text);
  const query = { ...engineQuery(engine, 'workflow.repoSources', { projectId: projectId ?? '' }), staleTime: 0 };
  const q = useQuery({ ...query, enabled: may || (projectId !== null && text.includes('@')) });
  const projects = engineQuery(engine, 'projects.list', {});
  const root = useQuery({ ...projects, enabled: full }).data?.items.find((i) => i.project.id === projectId)?.project.path;
  const seen = useChatDraft(sessionId, 'process', UNSEEN);
  const sources = q.data?.files ?? NONE;
  const listed = sources.map((f) => f.path);
  const exact = scan(may ? plain(text, root) : '', listed);
  const named = exact.paths;
  const loose = scan(exact.rest, listed, foldCase);
  // Danh sách bị cắt bớt thì không biết file là chưa commit hay chỉ không được kể tới, nên không báo.
  const onDisk = useDiskFiles(projectId, q.data?.left === 0 ? loose.rest : '');

  // Danh sách đọc lại mà thiếu một file thì câu vẫn đang nhắc tới nó: nhớ lại để lần gửi sau không lặng lẽ bỏ file (F05 R13).
  const unseen = named.filter((p) => !seen.value.used.includes(p));
  const { set } = seen;
  const key = unseen.join('\0');
  useEffect(() => {
    if (key !== '') set((s) => ({ ...s, used: add(s.used, key.split('\0')) }));
    // `set` là hàm mới ở mỗi lần vẽ.
  }, [key]);

  return {
    sources,
    named,
    unusable: may && q.data ? add(namedIn(text, add(listed, [...seen.value.used, ...seen.value.picked]), root).filter((p) => !listed.includes(p)), onDisk) : [],
    miscased: loose.paths.filter((p) => !named.includes(p)),
    picked: (path) => {
      if (projectId !== null && MAY_NAME.test(path)) set((s) => ({ ...s, picked: add(s.picked, [path]) }));
    },
    read: async () => {
      if (!may) return [];
      const [{ files }, list] = await Promise.all([qc.fetchQuery(query), full ? qc.fetchQuery(projects) : null]);
      const at = list?.items.find((i) => i.project.id === projectId)?.project.path;
      return namedIn(text, add(files.map((f) => f.path), [...seen.value.used, ...named]), at);
    },
  };
}

/** Tên file do repo đặt nên ký tự ẩn phải thấy được. */
export const fileNames = (paths: readonly string[]): string => paths.map(visibleCode).join(', ');

/** Lệnh, skill khớp phần gõ sau `@`, theo tên hoặc đường dẫn; tài liệu đã nằm trong gợi ý file thường. */
export const matching = (prefix: string, sources: readonly RepoSource[]): RepoSource[] => {
  const p = prefix.toLowerCase();
  return sources.filter((f) => f.kind !== 'doc' && (f.name?.toLowerCase().startsWith(p) || f.path.toLowerCase().startsWith(p))).slice(0, 8);
};
