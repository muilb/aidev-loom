import type { Card } from '../../src/index.ts';
export const id = (n: number): string => n.toString().padStart(26, '0');
export const AN = id(1);
export const BINH = id(2);
export const PR = 'https://github.com/acme/web-shop/pull/7';

/** Thẻ đủ điều kiện chạy, An phụ trách. */
export function card(over: Partial<Card> = {}): Card {
  return {
    id: id(10), projectId: id(11), number: 12, title: 'Lọc theo ngày', request: 'Thêm ô lọc theo ngày.', criteria: ['Lọc được theo ngày'],
    workflow: 'implement', size: 'S', mode: 'agent', assigneeId: AN, state: 'ready', sprintId: id(12), position: 0, blocked: null,
    prUrl: null, rework: [], rev: 1, createdAt: 1, updatedAt: 1, ...over,
  };
}
