// `EngineApi` (01 §4, 02 §11): gộp mọi command / query / topic của Phase 1. Đây là nguồn chính của Engine API;
// sau M0 chỉ đổi bằng PR contracts riêng (Owner duyệt).
import type { z } from 'zod';
import { agentCommands, agentQueries } from './agents.ts';
import { appCommands, appQueries } from './app.ts';
import { attachmentCommands, attachmentQueries } from './attachment.ts';
import { auditCommands, auditQueries } from './audit.ts';
import { boardCommands, boardQueries } from './board.ts';
import { chatCommands, chatQueries } from './chat.ts';
import { decisionCommands, decisionQueries } from './decisions.ts';
import { humanCommands, humanQueries } from './human.ts';
import type { Endpoint } from './endpoint.ts';
import type { Topic } from './envelope.ts';
import { memoryCommands, memoryQueries } from './memory.ts';
import { memoryNoteCommands, memoryNoteQueries } from './memory-notes.ts';
import { prFeedbackCommands, prFeedbackQueries } from './pr-feedback.ts';
import { prReviewPostCommands, prReviewPostQueries } from './pr-review-post.ts';
import { prSourceQueries } from './pr-source.ts';
import { projectCommands, projectQueries } from './project.ts';
import { iterationQueries } from './iterations.ts';
import { reviewQueries } from './review.ts';
import { repoOutlineQueries } from './repo-outline.ts';
import { roleCommands, roleQueries } from './roles.ts';
import { sessionCommands, sessionQueries } from './session.ts';
import { sessionRunCommands, sessionRunQueries } from './session-run.ts';
import type { TopicEvent } from './topics.ts';
import { workflowQueries } from './workflow.ts';
import { workflowEditCommands, workflowEditQueries } from './workflow-edit.ts';
import { workflowKitCommands, workflowKitQueries } from './workflow-kit.ts';
import { workflowKitStateCommands, workflowKitStateQueries } from './workflow-kit-state.ts';
import { workflowSuggestCommands } from './workflow-suggest.ts';
import { workflowTrustCommands, workflowTrustQueries } from './workflow-trust.ts';

/** Command: đổi trạng thái (đi qua kernel, trong transaction — INV-03). */
export const ENGINE_COMMANDS = {
  ...sessionCommands,
  ...sessionRunCommands,
  ...chatCommands,
  ...projectCommands,
  ...agentCommands,
  ...appCommands,
  ...decisionCommands,
  ...memoryCommands,
  ...memoryNoteCommands,
  ...humanCommands,
  ...auditCommands,
  ...roleCommands,
  ...workflowTrustCommands,
  ...workflowEditCommands,
  ...workflowKitCommands,
  ...workflowKitStateCommands,
  ...workflowSuggestCommands,
  ...boardCommands,
  ...prFeedbackCommands,
  ...prReviewPostCommands,
  ...attachmentCommands,
} as const;

/** Query: chỉ đọc. Mọi danh sách có `limit` ≤ 500 (INV-11). */
export const ENGINE_QUERIES = {
  ...sessionQueries,
  ...sessionRunQueries,
  ...humanQueries,
  ...iterationQueries,
  ...reviewQueries,
  ...chatQueries,
  ...projectQueries,
  ...agentQueries,
  ...workflowQueries,
  ...workflowTrustQueries,
  ...workflowEditQueries,
  ...workflowKitQueries,
  ...workflowKitStateQueries,
  ...repoOutlineQueries,
  ...appQueries,
  ...decisionQueries,
  ...memoryQueries,
  ...memoryNoteQueries,
  ...auditQueries,
  ...roleQueries,
  ...boardQueries,
  ...prFeedbackQueries,
  ...prReviewPostQueries,
  ...prSourceQueries,
  ...attachmentQueries,
} as const;

export type CommandName = keyof typeof ENGINE_COMMANDS;
export type QueryName = keyof typeof ENGINE_QUERIES;
export type ApiName = CommandName | QueryName;

type AllEndpoints = typeof ENGINE_COMMANDS & typeof ENGINE_QUERIES;
/** Input như client gửi (trước khi áp mặc định). */
export type ApiInput<N extends ApiName> = z.input<AllEndpoints[N]['input']>;
/** Input sau khi parse (handler nhận). */
export type ApiParsedInput<N extends ApiName> = z.output<AllEndpoints[N]['input']>;
export type ApiOutput<N extends ApiName> = z.output<AllEndpoints[N]['output']>;

/** Loại của một tên API; `undefined` = không có (router trả `not_found`). */
export function apiKind(name: string): 'command' | 'query' | undefined {
  if (Object.hasOwn(ENGINE_COMMANDS, name)) return 'command';
  if (Object.hasOwn(ENGINE_QUERIES, name)) return 'query';
  return undefined;
}

/** Cặp schema của một tên API; `undefined` = không có. */
export function apiEndpoint(name: string): Endpoint | undefined {
  const kind = apiKind(name);
  if (kind === 'command') return (ENGINE_COMMANDS as Record<string, Endpoint>)[name];
  if (kind === 'query') return (ENGINE_QUERIES as Record<string, Endpoint>)[name];
  return undefined;
}

/**
 * API engine như renderer thấy qua preload (`window.aidev`) hoặc `createEngineClient` (headless). Input / output
 * validate bằng zod ở cả hai đầu. Lỗi: Promise reject với `ApiFailure` (mã 02 §13).
 */
export interface EngineApi {
  call<N extends ApiName>(name: N, input: ApiInput<N>): Promise<ApiOutput<N>>;
  /** Một kết nối cho cả app (NFR-03); trả hàm huỷ đăng ký. Event tới theo batch đã gộp ≤ 10 lần/s. */
  subscribe<T extends Topic>(topic: T, onEvents: (events: TopicEvent<T>[]) => void): () => void;
}
