// `session.diff` (F03 R5): danh sách file `base..HEAD` và hunk của từng file (tải khi bung). Làm mới theo event
// `agent_turn` / `step_finished` / `workspace_created` của topic `session:<id>` (không poll; NFR-03 một đăng ký).
import type { DiffFileView, DomainEventType, Id } from '@aidev/contracts';
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useEngine } from '../../../engine/EngineProvider.tsx';
import { reread } from '../../../engine/reread.ts';

export const DIFF_REFRESH_EVENTS: ReadonlySet<DomainEventType> = new Set(['agent_turn', 'step_finished', 'workspace_created']);

export const diffKey = (sessionId: Id) => ['session.diff', { sessionId }] as const;
const fileKey = (sessionId: Id, file: string) => ['session.diff', { sessionId, file }] as const;

/** Mọi khoá `session.diff` của session (danh sách, từng file, thẻ duyệt). */
const ofSession = (sessionId: Id) => (key: QueryKey) =>
  key[0] === 'session.diff' && typeof key[1] === 'object' && key[1] !== null && (key[1] as { sessionId?: unknown }).sessionId === sessionId;

export interface DiffList {
  files: readonly DiffFileView[];
  moreFiles: number;
}

/** `enabled = false` khi session không có workspace (`git: null`, R10) hoặc engine chưa điền `git`. */
export function useSessionDiff(sessionId: Id, enabled: boolean) {
  const engine = useEngine();
  const qc = useQueryClient();

  useEffect(() => {
    if (!enabled) return undefined;
    return engine.subscribe(`session:${sessionId}`, (events) => {
      if (events.some((e) => e.type === 'event' && DIFF_REFRESH_EVENTS.has(e.event.type))) {
        void reread(qc, { predicate: (q) => ofSession(sessionId)(q.queryKey) });
      }
    });
  }, [engine, qc, sessionId, enabled]);

  return useQuery<DiffList>({
    queryKey: diffKey(sessionId),
    enabled,
    queryFn: async () => {
      const out = await engine.call('session.diff', { sessionId });
      return 'files' in out ? out : { files: [], moreFiles: 0 };
    },
    // Event chỉ đến khi màn session đang mở; quay lại session đã xem thì cache có thể cũ (`staleTime: Infinity`).
    refetchOnMount: 'always',
  });
}

export interface FileHunks {
  hunks: string;
  truncated: boolean;
  binary: boolean;
}

export function useFileHunks(sessionId: Id, file: string) {
  const engine = useEngine();
  return useQuery<FileHunks>({
    queryKey: fileKey(sessionId, file),
    queryFn: async () => {
      const out = await engine.call('session.diff', { sessionId, file });
      return 'file' in out ? out.file : { hunks: '', truncated: false, binary: false };
    },
    refetchOnMount: 'always',
  });
}
