# F14 — Quyết định có kiểm soát bằng Jev: plan Phase 2

> Trạng thái: draft — chờ Owner duyệt (plan chạm kernel / contracts, 03 §3 bước 3).

Phase 2 theo F14 (header + §7): decision provider `jev` / `fake` / `testkit` lên mức sản phẩm, Decider trong lõi, step
`decide`, điểm built-in `approval.scope_drift` (gợi ý "vượt phạm vi" trên thẻ duyệt), chế độ shadow (theo project
`decisions.shadow` và theo điểm R22), ngân sách quyết định, eval harness. Quy tắc: R1–R11, R13, R15, R16–R20, R22; R21
(playground) chỉ phần engine. AC Phase 2: AC-14-01…11, 14, 15, 16, 20–25
([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Phase 3 (không làm): AC-14-12, 13, 17, 18, 19 — điểm review,
`workflow.route`, ngân sách con và điểm `memory.*`. INV: INV-15, INV-16, INV-17. Tiêu chí thoát 5 (kế hoạch Phase 2 §3):
workflow có `decide` rẽ đúng nhánh với Jev thật, và đi nhánh dự phòng khi tắt Jev / thiếu khoá → task `local`.

Vị trí phần cài đặt (dựng state, bảng điểm built-in, handler) theo **phương án B** ở §4, chờ Q1-F14-1. Nếu Owner chọn A,
các task giữ nguyên, chỉ đổi thư mục từ `service-decisions` sang `kernel/decider`.

## 1. Module chạm tới

| Module / package | Việc | Mức |
|---|---|---|
| `contracts` (N-b) | `with` / output của step `decide` (R16, R17), câu hỏi `choice` / `noul` / `score`, `on_uncertain`; chữ ký `DecisionGateway` (cho khung `StepContext` của T-06-16), `DecisionOutcome`; `DecisionError.retryable` thêm `transient` (R8, E4); API `decisions.list`, `decisions.status`, `decision.test` (§6 spec); khoá settings `decisions.*` cấp app (profile, model ghim, timeout, `maxStateChars`) và cấp project (`decisions: on\|off`, `decisions.shadow`); `budget.decisions {calls, memoryCalls}`, `usage.decision`; payload `decision_made` / `decision_escalated` (F13 R1) | 2 |
| `providers/decision-testkit` | thêm case 415, 502, 503, `transient` được thử lại, timeout gồm thử lại, message ≤ 200 ký tự không chứa body, `request-id` | 2 |
| `providers/decision-jev` | thử lại `transient` (E4); map 502 / 503 / 415 (R8); lỗi chỉ giữ status + mã + `request-id` + 200 ký tự đầu đã che (ADR-010); model ghim `jev-1.14.0`, tên rút gọn → lỗi cấu hình trước khi gửi (R3, AC-14-20); `status()` bốn trạng thái (R2) | 2 |
| `providers/decision-fake` | chạy đủ bộ testkit mới; kịch bản dùng cho Decider và kịch bản CLI (đếm lần gọi, mock mạng) | 2 |
| `kernel` (lõi) `decider/` | registry decision provider (registry thứ hai, 02 §5b); nối `DecisionGateway` thật vào `StepContext.decide` (khung rỗng do T-06-16 tạo); điều phối 02 §5b bước 1, 3, 5–8: bật? ràng buộc nhóm? shadow? ngân sách? → memo → gọi provider (không thử lại) → `resolveDecision` → `on_uncertain`; ghi `decisions` + event cùng transaction với kết quả bước (INV-16); đếm `budget.decisions` | 2 |
| `services/decisions` (đề xuất, Q1-F14-1) | dựng state (che secret INV-12, ước token theo chữ viết, cắt theo token + ký tự, `truncated`), xáo phương án có seed + `other`, thứ tự chuẩn cho câu hỏi cặp (E7), hash câu hỏi / state; bảng điểm built-in (hằng số ngưỡng + chế độ, ADR-010); handler `decisions.list`, `decisions.status`, `decision.test`; lõi eval dùng chung với CLI | 2 |
| `steps/decide/` | step type `decide`: `parseConfig` (R17), dựng câu hỏi từ `with`, gọi `ctx.decide`, output R16; `on_uncertain: human` → `ctx.human.requestInput` (enum phương án + xác suất gợi ý, không chọn sẵn), `fail` → `failed: decision_uncertain`, `default` | 1 |
| điểm `approval.scope_drift` | hỏi khi tạo approval có `show: [diff]` và project bật Jev (F09 R10); kết quả chỉ vào payload hiển thị của thẻ duyệt (T-09-08) (R13, E9) | 2 |
| `engine-host` | tạo `JevDecisionProvider` theo settings (profile, model ghim, tên biến khoá), đăng ký `decision-fake` cho test / dry-run, nối Decider vào runtime, đăng ký registrar handler | 2 |
| `apps/cli` | `aidev-cli decide eval <dataset.jsonl> --point <id>` (R20); chọn provider quyết định giả cho kịch bản headless | 2 |
| `.dependency-cruiser.cjs` | kiểm tĩnh INV-15 (AC-14-10) và "chỉ thẻ duyệt đọc `scope_drift`" (AC-14-25) | 2 |

Ngoài phạm vi file này: thẻ quyết định trong dải bước / tab Sự kiện (F03 R11, AC-03-09); thẻ "Cần bạn" có thanh xác suất
và dòng Jev trên thẻ duyệt (F09 R10, R11, AC-09-08, AC-09-09); Settings › Jev và bật Jev theo project (F12 R18–R21,
AC-12-14…17, 26); báo cáo usage Jev (F13 R7, AC-13-08). F14 cung cấp engine + API cho các màn đó.

## 2. Interface

```ts
// contracts (N-b) — bổ sung decision.ts
interface DecideConfig {                       // `with` của step decide (R16, R17)
  state: string;                               // template đã render
  question: { type: 'choice'; instructions: string; options: Record<string, string | null>; other?: boolean }
          | { type: 'noul'; instructions: string; criteria?: { true: string; false: string } }
          | { type: 'score'; instructions: string; levels: string[] };   // 2–10 mức
  threshold?: number;                          // [0.6, 0.99], mặc định 0.8
  min_confidence?: number;                     // score, mặc định 0.5
  on_uncertain: 'human' | 'fail' | { default: string };
}
interface DecideOutput { label: string; probability: number | null; probabilities: Record<string, number>;
  confidence?: number; score?: number; source: DecisionSource; decisionId: string }
type DecisionSource = 'jev' | 'human' | 'default' | 'memo';
type EscalateCause = 'uncertain' | 'error' | 'timeout' | 'disabled' | 'budget' | 'shadow';   // F13 R1

interface DecisionAsk {                        // một câu hỏi, dùng cho step và điểm built-in
  point: string;                               // 'step:<stepId>' hoặc id điểm built-in (F14 §4.4)
  state: StateParts;                           // dữ liệu engine đã có (R10); service dựng + che + cắt
  question: Question; rule: DecisionRule;      // resolveDecision (đã có)
  onUncertain: 'human' | 'fail' | { default: string } | 'safe';  // 'safe' = hướng an toàn của điểm built-in (R15)
  subject?: { type: string; id: string };      // ví dụ ('approval', <id>)
  pair?: [string, string];                     // câu hỏi so hai đối tượng cùng vai trò → thứ tự chuẩn (E7)
}
type DecisionOutcome =
  | { kind: 'decided'; label: string; source: 'jev' | 'default' | 'memo'; decisionId: string; answer?: Answer }
  | { kind: 'escalate_human'; cause: EscalateCause; hints?: Record<string, number>; pendingId: string }
  | { kind: 'failed'; reason: 'decision_uncertain'; decisionId: string };

// cổng trong StepContext — chữ ký ở T-14-01, nơi khai theo Q2-F06-2 của F06 (khung rỗng T-06-16); lõi nối bản thật
interface DecisionGateway {
  ask(req: DecisionAsk): Promise<DecisionOutcome>;
  /** Người chọn ở thẻ "Cần bạn" → bản ghi `source: human`, cùng transaction với kết quả input (INV-16). */
  recordHuman(pendingId: string, label: string): string;
}
// lõi gọi phần cài đặt qua cổng do engine-host nối (phương án B)
interface DecisionSupport {
  buildState(parts: StateParts, limits: StateLimits): { text: string; hash: string; truncated: boolean };
  prepare(q: Question, pair?: [string, string]): { question: Question; questionHash: string; seed: number | null };
  builtin(point: string): BuiltinPoint | undefined;   // { threshold, mode: 'active' | 'shadow', safeLabel }
}
```

## 3. Dữ liệu / migration

- Bảng `decisions` và các index (gồm index memo `(session_id, step_run_id, question_hash, state_hash, model)`) nằm trong
  migration 003 (T-06-08) — không tạo migration riêng.
- State đã che ghi ở `sessions/<id>/decisions/<decisionId>.json`; bảng chỉ giữ `state_hash` + `state_path` (02 §10.1).
- Lỗi provider: chỉ `error_code` + HTTP status + `request-id` + ≤ 200 ký tự `message` đã che (R8, ADR-010); không body.
- Snapshot session ghi profile + model ghim của decision provider; mỗi bản ghi lưu `response.model` (R3).
- `sessions.budget_json` thêm `decisions {calls, memoryCalls}`, `sessions.usage_json` thêm `decision {calls, inputTokens,
  outputTokens}` (02 §14.2) — chỉ đổi schema JSON trong `contracts`, không đổi cột.

## 4. Ngân sách LOC

Ước lượng theo kích thước code Phase 0 / Phase 1 tương tự (`provider-registry.ts` 111 dòng, `budget` 88 dòng,
`decision-jev/client.ts` 158 dòng):

| Phần | Dòng | Phương án A (tất cả ở lõi) | Phương án B (đề xuất) |
|---|---|---|---|
| registry decision provider | ~50 | lõi | lõi |
| cổng `DecisionGateway` + nối `StepContext.decide` | ~40 | lõi | lõi |
| điều phối 02 §5b (bật / shadow / ngân sách / memo / gọi / resolve / `on_uncertain`) | ~150 | lõi | lõi |
| ghi `decisions` + event + state file cùng transaction, memo, `recordHuman` | ~90 | lõi | lõi |
| đếm `budget.decisions`, `usage.decision` | ~25 | lõi | lõi |
| dựng state (che, ước token, cắt), xáo + `other`, thứ tự chuẩn, hash | ~150 | lõi | `service-decisions` |
| bảng điểm built-in + điểm `scope_drift` | ~70 | lõi | `service-decisions` |
| handler `decisions.list / status`, `decision.test`, lõi eval | ~160 | lõi | `service-decisions` |
| **Thêm vào lõi `kernel`** | | **≈ 735** | **≈ 355** |

- Lõi sau tách ≈ 3 452 / 4 000 (ADR-013 §4), chỗ trống ≈ 550 cho **mọi** feature Phase 2 (runner đầy đủ, approval,
  guard script…). Phương án A một mình đã vượt chỗ trống; phương án B vẫn dùng khoảng 2/3. Vì vậy plan đề xuất "lõi chỉ
  giữ port + điều phối" (ADR-013 §4) và ghi Q1-F14-1. Phương án C (lõi chỉ giữ cổng và lời gọi ghi trong transaction,
  ≈ 120 dòng; điều phối cũng sang `service-decisions`) ghi trong câu hỏi để Owner so.
- `service-decisions` (phương án B): ≈ 380 dòng; package mới cần trần bằng ADR (ADR-013 §4). Đề xuất trần 800.
- `steps/decide`: ≈ 220 dòng (trần một step type 300, 01 §3.2). `decision-jev`: +≈ 60. `decision-testkit`: +≈ 80.
  `apps/cli` (eval): ≈ 150. `engine-host`: ≈ 60.

## 5. Test

- **Contract** (`decision-testkit`, chạy cho `decision-jev` bằng fixture và cho `decision-fake`): mã lỗi theo bảng R8
  (AC-14-21), 429 hai lần rồi 200 trong ≤ 15 s (AC-14-05), không lọt khoá / body vào message, nhãn ngoài tập → `internal`
  (INV-15).
- **Unit** dựng state: chuỗi `ghp_…`, `sk-…` đã che (AC-14-07); JA 70 000 ký tự cắt còn ≤ 28 000 token, EN 60 000 ký tự
  chỉ cắt theo ký tự (AC-14-22); xáo có seed (AC-14-14); cặp (A, B) / (B, A) cùng request (AC-14-23).
- **Lõi** (Decider + store tạm + `decision-fake`): ngưỡng, `other`, `noul` (AC-14-01…03, AC-14-24), thiếu khoá
  (AC-14-04), Decider không gọi lại (AC-14-05), `decisions: off` → 0 lần gọi provider (AC-14-06), memo khi resume
  (AC-14-08), một dòng `decisions` + event cùng transaction (AC-14-11), lần gọi thứ 51 (AC-14-16). Tên test chứa
  `INV-16`, `INV-17`.
- **Step** `decide`: bộ test contract step type (abort, timeout, output đúng schema); `threshold: 0.5` → lỗi validate
  (AC-14-09).
- **Kiểm tĩnh**: luật dependency-cruiser + test quét tham chiếu (AC-14-10, AC-14-25), tên test chứa `INV-15`.
- **Kịch bản headless** (`aidev-cli`, `provider-fake` + `decision-fake`, mock mạng): workflow fixture có `decide` đi mọi
  nhánh — `jev`, `memo`, `human`, `default`, `fail`, lỗi `auth`, tắt Jev, thiếu khoá, shadow, hết ngân sách (tiêu chí
  thoát 4 phần quyết định).
- **CLI eval**: dataset 100 dòng với `decision-fake` → báo cáo đủ ngưỡng 0.6…0.95 (AC-14-15).
- **Thật (`local`)**: cùng workflow fixture với `TYPESAFE_API_KEY` thật (tiêu chí thoát 5); không đặt khoá trên CI (Q6),
  không commit state hay log thật.

## 6. Rủi ro

- Lõi chật (§4): nếu Owner chọn A, tổng dự kiến của các plan Phase 2 gần như chắc vượt 4 000.
- `scope_drift` bị injection lái (E9): kiểm tĩnh AC-14-25 là cổng; kết quả chỉ vào payload hiển thị, không vào `when`,
  policy hay điểm khác.
- Dữ liệu rời máy (INV-17): mặc định off; thứ tự kiểm "bật? → ràng buộc nhóm → shadow → ngân sách" đặt trước mọi lần dựng
  state, test bằng mock mạng ở cả lõi lẫn kịch bản CLI.
- `aimlapi` vẫn `verified: false` (ADR-010): Phase 2 chỉ chạy thật với `typesafe`; `aimlapi` chỉ có test fixture tài liệu.
- AC-14-23 nêu `review.same_finding` (điểm Phase 3): Phase 2 cài thứ tự chuẩn chung cho mọi câu hỏi cặp và khai bảng
  điểm built-in đủ hằng số (gồm `review.same_finding`, `shadow`, chưa có nơi gọi) để test; nơi gọi thật do F07 Phase 3.
- Tiêu chí thoát 5 dùng workflow fixture với `provider-fake` cho bước agent và Jev thật cho `decide` (không thêm workflow
  built-in, không cần tài khoản Claude); nếu Owner muốn kiểm trên `implement.yaml` thì cần luồng A thêm bước `decide`.

## 7. Câu hỏi mở cho Owner

- **Q1-F14-1** — Đặt Decider thế nào trong lõi (ADR-013 §4)? A: tất cả ở lõi (≈ 735 dòng thêm vào lõi). B (đề xuất): lõi
  giữ registry + cổng + điều phối + ghi transaction (≈ 355), phần cài đặt sang package mới `@aidev/service-decisions`
  (≈ 380, trần đề xuất 800, cần ADR). C: lõi chỉ giữ cổng + lời gọi ghi trong transaction (≈ 120), điều phối cũng sang
  `service-decisions`. B và C cần phiên spec soạn ADR thêm trần package mới; phụ thuộc được phép của `service-decisions`
  đề xuất: chỉ `contracts`, `kernel`.
- **Q1-F14-2** — `decisions.list` là read model: đặt handler ở `service-views` (mức 1, ADR-013 §2) hay cùng
  `service-decisions` (mức 2)? Đề xuất: cùng `service-decisions` để một chỗ biết bảng `decisions`, chấp nhận mức 2.
- **Q1-F14-3** — Chỗ gọi `approval.scope_drift` lúc tạo approval nằm trong phần approval của lõi (F09, luồng D). F14 chỉ
  cung cấp định nghĩa điểm + hàm hỏi; F09 gọi và đưa kết quả vào payload thẻ. Owner xác nhận cách chia này (task F14
  phụ thuộc T-09-02, T-09-08)?
