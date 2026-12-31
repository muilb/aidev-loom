// T-04-41: hết hạn mức thì lỗi mang giờ dùng lại được, và không bị coi là giới hạn tốc độ (thử lại vô ích) khi SDK báo thêm `rate_limit`.
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { mapMessage, newTurnState } from '../src/map.ts';

const NOW = 1_800_000_000_000;
const msg = (m: Record<string, unknown>) => ({ session_id: 's', uuid: 'u', parent_tool_use_id: null, ...m }) as unknown as SDKMessage;
const limit = (seconds: number) => msg({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: NOW / 1000 + seconds, rateLimitType: 'five_hour' } });
const assistant = msg({ type: 'assistant', error: 'rate_limit', message: { id: 'm', content: [], usage: { input_tokens: 0, output_tokens: 0 } } });
const retry = msg({ type: 'system', subtype: 'api_retry', attempt: 1, max_retries: 10, retry_delay_ms: 0, error_status: 429, error: 'rate_limit' });
const result = (text: string) => msg({ type: 'result', subtype: 'success', is_error: true, result: text, usage: { input_tokens: 0, output_tokens: 0 }, errors: [] });

function outcome(...messages: SDKMessage[]) {
  const st = newTurnState(false, { now: () => NOW });
  for (const m of messages) mapMessage(m, st);
  return st.terminal;
}

describe('provider-claude: hết hạn mức và giờ dùng lại được (T-04-41)', () => {
  const HIT = "You've hit your limit";
  const quota = { code: 'quota', retryable: false, availableAt: NOW + 3 * 3_600_000 };

  it('mở lại sau 3 giờ → quota kèm giờ, dù `rate_limit` tới trước hay sau', () => {
    expect(outcome(limit(3 * 3600), result(HIT))).toMatchObject(quota);
    expect(outcome(limit(3 * 3600), assistant, retry, result(HIT))).toMatchObject(quota);
    expect(outcome(assistant, limit(3 * 3600), result(HIT))).toMatchObject(quota);
  });

  it('mở lại sau 60 giây → vẫn chờ đúng 60 giây rồi thử lại', () => {
    const end = outcome(limit(60), assistant, result('limit'));
    expect(end).toMatchObject({ code: 'rate_limited', retryable: true, retryAfterMs: 60_000 });
    expect(end).not.toHaveProperty('availableAt');
  });

  it('không có giờ: văn bản nói hết hạn mức → quota; chỉ báo 429 → rate_limited', () => {
    const end = outcome(assistant, result(HIT));
    expect(end).toMatchObject({ code: 'quota', retryable: false });
    expect(end).not.toHaveProperty('availableAt');
    expect(outcome(assistant, result('API Error: 429'))).toMatchObject({ code: 'rate_limited', retryable: true });
  });
});
