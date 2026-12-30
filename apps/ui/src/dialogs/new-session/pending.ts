// Session đang tạo (F02 R8): bấm Bắt đầu là khung sang màn Sessions ngay với id tạm `new-<n>`; engine tạo xong thì khung thay id tạm
// bằng id thật (`ShellApi.settlePending`), lỗi thì hộp thoại mở lại với nội dung đã nhập và lỗi đó.
// `session.create` của session có project gọi git nhiều lần và có thể fetch, mất vài giây; việc kiểm vẫn xong trước khi session được ghi.
import { defaultSessionTitle, type ApiError, type Id, type Params, type WorkflowSummary } from '@aidev/contracts';
import { createContext, useContext } from 'react';
import { PENDING_OBJECT_PREFIX } from '../../shell/layout-state.ts';

/** Phần của lần bấm Bắt đầu (`CreateArgs`) mà màn chờ và hộp thoại mở lại cần. */
export interface Submitted {
  workflow: WorkflowSummary;
  projectId: string | null;
  request: string | null;
  params: Params;
  title: string;
  /** Mã bản nháp đính kèm (F18 §4.3). */
  attachments?: readonly Id[];
}

export interface PendingSession {
  /** Id tạm, chỉ sống trong khung: không lưu vào `ui.*`, không gửi cho engine. */
  id: string;
  projectId: string | null;
  title: string;
  workflowTitle: string;
  request: string | null;
  /** Lúc bấm Bắt đầu (epoch ms), để màn chờ hiện đã đợi bao lâu. */
  startedAt: number;
}

/** Id tạm của lần mở hộp thoại thứ `n` (mỗi lần mở tạo nền nhiều nhất một session). */
export const pendingId = (n: number): string => `${PENDING_OBJECT_PREFIX}${n}`;

export function pendingSession(id: string, a: Submitted): PendingSession {
  const title = a.title.trim() || defaultSessionTitle(a.workflow, a.request, a.params);
  return { id, projectId: a.projectId, title, workflowTitle: a.workflow.title, request: a.request, startedAt: Date.now() };
}

/** Theo dõi một lần tạo chạy nền: form gọi `start` rồi bị gỡ, `failed` chạy sau đó. Vắng → hộp thoại mở tới khi tạo xong. */
export interface BackgroundCreate {
  start(args: Submitted): void;
  failed(error: ApiError): void;
}

export const PendingSessionsContext = createContext<readonly PendingSession[]>([]);

/** Session đang tạo có id tạm này; đã tạo xong hoặc không phải id tạm → `undefined`. */
export function usePendingSession(id: string | null): PendingSession | undefined {
  return useContext(PendingSessionsContext).find((p) => p.id === id);
}
