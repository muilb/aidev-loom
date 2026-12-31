// Session bắt đầu từ một PR (F10 R17–R20, ADR-036): luật của lõi, đọc từ `workspace_pin_json`.
import { type ProviderManifest, type WorkspacePin, WorkspacePinSchema } from '@aidev/contracts';

/** Workspace chốt lúc tạo session; null = session không có worktree. */
export const pinOf = (row: { workspacePinJson: string | null }): WorkspacePin | null =>
  row.workspacePinJson === null ? null : WorkspacePinSchema.parse(JSON.parse(row.workspacePinJson));

/**
 * Luật duy nhất cho provider ở session bắt đầu từ PR (R20): chọn agent, Xem trước, dự phòng và lúc mở lượt đều hỏi hàm này. Provider tự khai
 * dùng được; chưa khai → không. Trả lý do; null = được chạy.
 */
export const prSourceRefusal = (m: Pick<ProviderManifest, 'id' | 'capabilities'>): string | null =>
  m.capabilities.prSource === true ? null : `${m.id} chưa dùng được với session bắt đầu từ một PR`;
