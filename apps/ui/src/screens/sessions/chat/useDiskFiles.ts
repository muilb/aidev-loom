// File `.md` mà câu nhắc tới, có trên máy nhưng không có trong danh sách của repo, tức là chưa commit (F05 R13; T-05-68). Hỏi bằng
// `project.files` như gợi ý `@`, nên file nhạy cảm và file bị `.gitignore` không hiện. Tên có dấu cách thì không tìm ra.
import { type Id, PROJECT_FILES_MAX } from '@aidev/contracts';
import { useQueries } from '@tanstack/react-query';
import { engineQuery } from '../../../dialogs/new-session/hooks.ts';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { foldCase, scan } from './process-names.ts';

const ASK_MAX = 8;
/** Lần thứ hai chỉ lấy chữ không dấu, vì tiếng Nhật viết liền trước đường dẫn. */
const SHAPES = [/[^\s\0"'`()<>[\]{},;:*?|]+\.md(?![\w/-]|\.\w)/gi, /[\w./-]+\.md(?![\w/-]|\.\w)/gi];
/** Có commit thì cũng không phải nguồn của "Soạn workflow", nên câu "chưa commit" sẽ sai. */
const NEVER = /^\.claude\/(?:agents|hooks)\/|^\.aidev\/|(?:^|\/)node_modules\//i;

/** `text`: phần câu chưa khớp file nào của repo, kể cả khi bỏ qua hoa thường. */
export function useDiskFiles(projectId: Id | null, text: string): readonly string[] {
  const engine = useEngine();
  const asked = [...new Set(SHAPES.flatMap((s) => text.match(s) ?? []))].filter((p) => !NEVER.test(p)).slice(0, ASK_MAX);
  const found = useQueries({
    queries: asked.map((prefix) => ({
      ...engineQuery(engine, 'project.files', { projectId: projectId ?? '', prefix, limit: PROJECT_FILES_MAX }),
      enabled: projectId !== null,
      staleTime: 30_000,
    })),
  }).flatMap((q) => q.data?.items ?? []);
  const files = found.filter((f) => f.kind === 'file').map((f) => f.path);
  return scan(text, [...new Set(files)], foldCase).paths;
}
