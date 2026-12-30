// Phần dùng chung của các nhóm ca trong bộ kiểm provider.
import type { AgentProvider, AgentRunInput } from '@aidev/contracts';

export type TurnSpec = { provider: AgentProvider; input?: Partial<Omit<AgentRunInput, 'signal'>> };

export interface ContractCase {
  name: string;
  run(): Promise<void>;
  timeoutMs?: number;
}

/** Phần khai báo mà nhóm ca nào cũng dùng. */
export interface BaseHarness {
  /** Input cơ bản (cwd, model, profile, limits) — không có signal. */
  input(over?: Partial<Omit<AgentRunInput, 'signal'>>): Omit<AgentRunInput, 'signal'>;
  /** Lượt thường. */
  basic(): { provider: AgentProvider };
}
