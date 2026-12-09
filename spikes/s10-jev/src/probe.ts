// S10 (1): contract thật của profile typesafe — mỗi bước ghi một fixture cho decision-jev/test.
// Chạy: `node spikes/s10-jev/src/probe.ts <bước...>` (không có đối số → liệt kê bước).
import { BASE, callsUsed, raw, recordFixture, show } from './raw.ts';

const SYS = `${BASE.typesafe}/v1/systemone`;
const MODELS = `${BASE.typesafe}/v1/models`;
const FAKE_KEY = 'ts-invalid-key-for-401-probe';

const SUPPORT_STATE = 'Ticket #4411: I was charged twice for my subscription this month and nobody answers my emails. Fix this today!';

type Step = () => Promise<void>;

async function post(name: string, body: unknown, note?: string, model = 'jev-latest'): Promise<void> {
  const full = { model, ...(body as object) };
  const r = await raw('POST', SYS, full, { tag: `probe:${name}` });
  show(name, r);
  recordFixture(name, { method: 'POST', url: SYS, body: full, note }, r);
}

const steps: Record<string, Step> = {
  async models() {
    const r = await raw('GET', MODELS, undefined, { tag: 'probe:models' });
    show('models', r, 4000);
    recordFixture('typesafe-models-200', { method: 'GET', url: MODELS }, r);
  },
  async models401() {
    const r = await raw('GET', MODELS, undefined, { tag: 'probe:models401', auth: FAKE_KEY });
    show('models401', r);
    recordFixture('typesafe-models-401', { method: 'GET', url: MODELS, note: 'khoá giả' }, r, 'fake');
  },
  async noAuth() {
    const r = await raw('GET', MODELS, undefined, { tag: 'probe:noauth', auth: null });
    show('noauth', r);
    recordFixture('typesafe-models-noauth', { method: 'GET', url: MODELS, note: 'không gửi Authorization' }, r, 'none');
  },
  async noul() {
    await post('typesafe-noul-200', { state: SUPPORT_STATE, questions: { is_urgent: { type: 'noul', instructions: 'Is this message urgent?' } } });
  },
  async mixed() {
    await post('typesafe-mixed-200', {
      state: { channel: 'email', customer_tier: 'pro', message: SUPPORT_STATE },
      questions: {
        is_urgent: { type: 'noul', instructions: 'Is this message urgent?', criteria: { true: 'Needs action today', false: 'Can wait' } },
        department: {
          type: 'choice',
          instructions: 'Which team should handle this ticket?',
          criteria: { billing: 'Payments, invoices, refunds', tech: 'Bugs and outages', sales: null, other: 'None of the above' },
        },
        frustration: { type: 'score', instructions: 'How frustrated is the customer?', criteria: ['calm', 'annoyed', 'angry'] },
      },
    });
  },
  async arrayState() {
    await post('typesafe-array-state-200', {
      state: ['Finding: missing null check in parseUser()', 'Diff: + if (!user) return null;'],
      questions: { resolved: { type: 'noul', instructions: 'Does the diff fix the finding?' } },
    });
  },
  async choice1() {
    await post('typesafe-choice-1-option-200', {
      state: SUPPORT_STATE,
      questions: { dept: { type: 'choice', instructions: 'Which team?', criteria: { billing: 'Payments' } } },
    }, 'choice với 1 phương án (biên dưới 02 §5b)');
  },
  async missingQuestions() {
    await post('typesafe-422-missing-questions', { state: SUPPORT_STATE }, 'thiếu trường bắt buộc questions');
  },
  async tooManyOptions() {
    const criteria: Record<string, string> = {};
    for (let i = 0; i < 256; i++) criteria[`o${i}`] = `option ${i}`;
    await post('typesafe-422-256-options', { state: SUPPORT_STATE, questions: { q: { type: 'choice', instructions: 'Pick one', criteria } } }, '256 phương án > 255');
  },
  async score11() {
    const criteria = Array.from({ length: 11 }, (_, i) => `level ${i}`);
    await post('typesafe-422-score-11-levels', { state: SUPPORT_STATE, questions: { q: { type: 'score', instructions: 'Rate', criteria } } }, '11 mức > 10');
  },
  async badModel() {
    await post('typesafe-bad-model', { state: SUPPORT_STATE, questions: { q: { type: 'noul', instructions: 'Is it urgent?' } } }, 'model không tồn tại', 'jev-0.0-nope');
  },
  async pin() {
    // GET /v1/models chỉ trả alias → thử ghim bằng tên bản thật mà response trả về.
    for (const m of ['jev-1.14.0', 'jev-1.14', 'jev-1.13.0', 'jev-preview']) {
      const body = { model: m, state: SUPPORT_STATE, questions: { q: { type: 'noul', instructions: 'Is this message urgent?' } } };
      const r = await raw('POST', SYS, body, { tag: `probe:pin:${m}` });
      show(`pin ${m}`, r, 400);
      if (m === 'jev-1.14.0') recordFixture('typesafe-pinned-model-200', { method: 'POST', url: SYS, body, note: 'ghim bản' }, r);
    }
  },
  async repeat() {
    // Tính tất định: cùng request 3 lần.
    const body = { model: 'jev-latest', state: SUPPORT_STATE, questions: { d: { type: 'choice', instructions: 'Which team should handle this ticket?', criteria: { billing: 'Payments', tech: 'Bugs', sales: 'Pre-sales' } }, u: { type: 'noul', instructions: 'Is this message urgent?' } } };
    for (let i = 0; i < 3; i++) show(`repeat ${i}`, await raw('POST', SYS, body, { tag: 'probe:repeat' }), 400);
  },
  async sys401() {
    const body = { model: 'jev-latest', state: SUPPORT_STATE, questions: { q: { type: 'noul', instructions: 'Is it urgent?' } } };
    const r = await raw('POST', SYS, body, { tag: 'probe:sys401', auth: FAKE_KEY });
    show('sys401', r);
    recordFixture('typesafe-systemone-401', { method: 'POST', url: SYS, body, note: 'khoá giả' }, r, 'fake');
  },
};

async function main(): Promise<void> {
  const want = process.argv.slice(2);
  if (want.length === 0) {
    console.log(`Bước: ${Object.keys(steps).join(', ')}. Đã dùng ${callsUsed()} lần gọi.`);
    return;
  }
  for (const w of want) {
    const s = steps[w];
    if (!s) throw new Error(`Không có bước ${w}`);
    await s();
  }
  console.log(`\nTổng lần gọi đã dùng: ${callsUsed()}`);
}

await main();
