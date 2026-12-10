// Gợi ý `@` (F04 R4, §6): `project.files({projectId, prefix, limit ≤ 50})` — engine chỉ trả đường dẫn trong `readScope`,
// đã bỏ file nhạy cảm và file bị `.gitignore`; UI không tự liệt kê file. Chat không có project → không gợi ý.
import { PROJECT_FILES_MAX, type Id } from '@aidev/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';

export const FILES_DEBOUNCE_MS = 100;

export function useFileSuggestions(projectId: Id | null, prefix: string | null) {
  const engine = useEngine();
  const [debounced, setDebounced] = useState(prefix);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(prefix), FILES_DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, [prefix]);
  const enabled = projectId !== null && prefix !== null && debounced !== null;
  const q = useQuery({
    queryKey: ['project.files', projectId, debounced],
    queryFn: () => engine.call('project.files', { projectId: projectId ?? '', prefix: debounced ?? '', limit: PROJECT_FILES_MAX }),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  return enabled ? (q.data?.items ?? []) : [];
}
