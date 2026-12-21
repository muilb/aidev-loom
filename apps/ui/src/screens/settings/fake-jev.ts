// `decisions.status` và `decision.test` giả cho dev server và test UI (F12 R18): không gọi Jev. Engine thật:
// `service-decisions/src/handlers.ts` (T-14-11).
import { BUILTIN_DECISION_POINTS, DEFAULT_DECISIONS_APP_SETTINGS, type AppSettings, type ApiOutput, type DecisionsStatus } from '@aidev/contracts';

export function createFakeJev(settings: () => AppSettings, over: Partial<DecisionsStatus> = {}) {
  const status = (): DecisionsStatus => {
    const { profile, keyEnv, model } = settings().decisions ?? DEFAULT_DECISIONS_APP_SETTINGS;
    return {
      provider: 'jev',
      profile,
      keyEnv,
      model,
      key: 'missing',
      usageDay: { calls: 3, inputTokens: 4200, outputTokens: 0 },
      usageMonth: { calls: 41, inputTokens: 61_500, outputTokens: 0 },
      points: BUILTIN_DECISION_POINTS.map((point) => ({ point, threshold: null, mode: 'shadow', auto30d: 0, escalated30d: 0 })),
      ...over,
    };
  };
  const test = (): ApiOutput<'decision.test'> => ({
    status: 'answered',
    model: status().model,
    probabilities: { yes: 0.98, no: 0.02 },
    confidence: null,
    score: null,
    outcome: 'accept',
    label: 'yes',
    latencyMs: 1234,
    usage: { inputTokens: 57, outputTokens: 0 },
    truncated: false,
  });
  return { handlers: { 'decisions.status': status, 'decision.test': test } };
}
