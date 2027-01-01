// Ghi nhớ đang thêm bằng tay, chưa lưu ở đâu: dùng chung cho tab "Ghi nhớ tạm" và ghi nhớ của sprint.
import type { MemoryNote } from '@aidev/contracts';

export const blankNote = (projectId: string, id: string, onStation = false): MemoryNote => ({
  id, projectId, origin: 'user', state: 'open', rev: 1, edited: false, stop: null, lesson: null, onStation, createdAt: 0, decidedAt: null,
  content: { outcome: 'success', title: '', what: '', why: '', next: '', paths: [], tags: [] },
  source: { sessionId: null, stepId: null, cardId: null, commit: null, prUrl: null },
});
