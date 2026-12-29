// @aidev/service-project-cleanup — dọn worktree và branch remote của project (F10 R9). Tách từ `service-project` theo ADR-022;
// `service-project` đăng ký ba lệnh `project.*` và truyền vào project còn trong app.
export {
  type CleanupPort, type CleanupProject, cleanupWorktrees, deleteRemoteBranches, remoteBranches, type SessionWs, sessionWorkspaces,
} from './cleanup.ts';
