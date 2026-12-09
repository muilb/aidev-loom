// Phát lại fixture HTTP ghi từ Jev thật (S10) — không cần mạng.
import fs from 'node:fs';
import path from 'node:path';
import type { ContractStep, DecisionHarness, HttpCase } from '@aidev/decision-testkit';
import { createJevProvider } from '../src/index.ts';

export const FAKE_KEY = 'unit-test-key-0123456789abcdef';

export interface Fixture {
  request: { method: string; url: string; body?: unknown; headers: Record<string, string> };
  response: { status: number; headers: Record<string, string>; body: unknown };
}

export function fixture(name: string): Fixture {
  return JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', `${name}.json`), 'utf8')) as Fixture;
}

export function listFixtures(): string[] {
  return fs.readdirSync(path.join(import.meta.dirname, 'fixtures')).map((f) => f.replace(/\.json$/, ''));
}

const HTTP_FIXTURE: Record<Exclude<HttpCase, 500>, string> = {
  401: 'typesafe-systemone-401',
  403: 'typesafe-models-noauth',
  400: 'typesafe-bad-model',
  413: 'typesafe-413-body-too-large',
  max_tokens: 'typesafe-400-max-tokens',
  422: 'typesafe-422-missing-questions',
  429: 'synthetic-429',
  529: 'synthetic-529',
};

export interface Reply {
  status: number;
  headers: Record<string, string>;
  body: unknown;
}

export function replyFor(step: ContractStep): Reply | 'hang' {
  if (step.kind === 'hang') return 'hang';
  if (step.kind === 'http') {
    if (step.case === 500) return { status: 500, headers: {}, body: 'Internal Server Error' };
    const f = fixture(HTTP_FIXTURE[step.case]);
    return { status: f.response.status, headers: f.response.headers, body: f.response.body };
  }
  const f = fixture('typesafe-mixed-200');
  const body = structuredClone(f.response.body) as { answers: { department: { choice: string; probabilities: Record<string, number> } } };
  if (step.kind === 'foreign_label') {
    body.answers.department.choice = 'legal';
    body.answers.department.probabilities = { legal: 0.97, billing: 0.03 };
  }
  return { status: 200, headers: f.response.headers, body };
}

export interface SentRequest {
  url: string;
  method: string;
  headers: Record<string, string>;
  body?: string;
}

/** fetch giả: mỗi lần gọi lấy reply kế tiếp. */
export function replayFetch(replies: (Reply | 'hang')[], sent: SentRequest[] = []) {
  return async (url: string, init: { method: string; headers: Record<string, string>; body?: string; signal: AbortSignal }) => {
    sent.push({ url, method: init.method, headers: init.headers, body: init.body });
    const r = replies[sent.length - 1] ?? replies.at(-1);
    if (!r || r === 'hang') {
      return new Promise<never>((_, reject) => {
        if (init.signal.aborted) reject(init.signal.reason);
        init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true });
      });
    }
    const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
    return { status: r.status, headers: { get: (n: string) => r.headers[n.toLowerCase()] ?? null }, text: async () => text };
  };
}

export const jevHarness: DecisionHarness = {
  secret: FAKE_KEY,
  create(steps, opts) {
    const sent: SentRequest[] = [];
    const provider = createJevProvider({
      env: opts.withKey === false ? {} : { TYPESAFE_API_KEY: FAKE_KEY },
      fetch: replayFetch(steps.map(replyFor), sent),
      timeoutMs: opts.timeoutMs,
      backoffBaseMs: 10,
    });
    return { provider, calls: () => sent.length };
  },
};
