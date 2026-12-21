# F14 — Quyết định có kiểm soát bằng Jev: plan Phase 2

> Trạng thái: draft — chờ Owner duyệt (plan chạm kernel / contracts, 03 §3 bước 3).

Phase 2 theo F14 (header + §7): decision provider `jev` / `fake` / `testkit` lên mức sản phẩm, Decider, step `decide`,
điểm built-in `approval.scope_drift` (gợi ý "vượt phạm vi" trên thẻ duyệt), chế độ shadow (theo project
`decisions.shadow` và theo điểm R22), ngân sách quyết định, eval harness. Quy tắc: R1–R11, R13, R15, R16–R20, R22; R21
(playground) chỉ phần engine. AC Phase 2: AC-14-01…11, 14, 15, 16, 20–25
([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)). Phase 3 (không làm): AC-14-12, 13, 17, 18, 19 — điểm review,
`workflow.route`, ngân sách con và điểm `memory.*`. INV: INV-15, INV-16, INV-17. Tiêu chí thoát 5 (kế hoạch Phase 2 §3):
workflow có `decide` rẽ đúng nhánh với Jev thật, và đi nhánh dự phòng khi tắt Jev / thiếu khoá → task `local`.

Vị trí theo **phương án C** của Q1-F14-1 (Owner, 2026-12-15, ADR-014 §2): lõi `kernel/decider` chỉ giữ registry decision
provider, cổng `DecisionGateway`, lời gọi ghi `decisions` + event + state trong transaction và đếm `budget.decisions`; mọi
phần không cần transaction (dựng state, bảng điểm built-in + `scope_drift`, điều phối 02 §5b, handler, lõi eval) ở package
dịch vụ mới `@aidev/service-decisions` (`packages/services/decisions`, mức 2).

## 1. Module chạm tới

| Module / package | Việc | Mức |
|---|---|---|
| `contracts` (N-b) | `with` / output của step `decide` (R16, R17), câu hỏi `choice` / `noul` / `score`, `on_uncertain`; chữ ký `DecisionGateway` (cho khung `StepContext` của T-06-16), `DecisionOutcome`, `DecisionRecord` (bản ghi `service-decisions` giao lõi ghi); `DecisionError.retryable` thêm `transient` (R8, E4); API `decisions.list`, `decisions.status`, `decision.test` (§6 spec); khoá settings `decisions.*` cấp app (profile, model ghim, timeout, `maxStateChars`) và cấp project (`decisions: on\|off`, `decisions.shadow`); `budget.decisions {calls, memoryCalls}`, `usage.decision`; payload `decision_made` / `decision_escalated` (F13 R1) | 2 |
| `providers/decision-testkit` | thêm case 415, 502, 503, `transient` được thử lại, timeout gồm thử lại, message ≤ 200 ký tự không chứa body, `request-id` | 2 |
| `providers/decision-jev` | thử lại `transient` (E4); map 502 / 503 / 415 (R8); lỗi chỉ giữ status + mã + `request-id` + 200 ký tự đầu đã che (ADR-010); model ghim `jev-1.14.0`, tên rút gọn → lỗi cấu hình trước khi gửi (R3, AC-14-20); `status()` bốn trạng thái (R2) | 2 |
| `providers/decision-fake` | chạy đủ bộ testkit mới; kịch bản dùng cho Decider và kịch bản CLI (đếm lần gọi, mock mạng) | 2 |
| `kernel` (lõi) `decider/` | chỉ phần cần transaction / registry (ADR-014 §2): registry decision provider (registry thứ hai, 02 §5b); cổng `DecisionGateway` — khe `StepContext.decide` thay bản rỗng của T-06-16, nhận bản cài của `service-decisions` do `engine-host` nối; `DecisionLedger.stage` ghi một dòng `decisions` + event vào transaction đang mở của kết quả bước / tạo approval / `input.submit` (INV-16); đếm `budget.decisions`, `usage.decision` trong `kernel/budget` | 2 |
| `services/decisions` (mới, `@aidev/service-decisions`) | dựng state (che secret INV-12, ước token theo chữ viết, cắt theo token + ký tự, `truncated`), xáo phương án có seed + `other`, thứ tự chuẩn cho câu hỏi cặp (E7), hash câu hỏi / state; bảng điểm built-in (hằng số ngưỡng + chế độ, ADR-010) + điểm `scope_drift`; điều phối 02 §5b bước 1, 3, 5–8: bật? ràng buộc nhóm? shadow? ngân sách? → memo → gọi provider (không thử lại) → `resolveDecision` → `on_uncertain`; dựng bản ghi + file state + `recordHuman`, giao lõi ghi qua `DecisionLedger`; handler `decisions.list` (Q1-F14-2), `decisions.status`, `decision.test`; lõi eval dùng chung với CLI. Chỉ phụ thuộc `contracts`, `kernel`; đọc cài đặt / ràng buộc nhóm / bảng `decisions` và ghi file state qua port do `engine-host` nối | 2 |
| `steps/decide/` | step type `decide`: `parseConfig` (R17), dựng câu hỏi từ `with`, gọi `ctx.decide`, output R16; `on_uncertain: human` → `ctx.human.requestInput` (enum phương án + xác suất gợi ý, không chọn sẵn), `fail` → `failed: decision_uncertain`, `default` | 1 |
| điểm `approval.scope_drift` (`service-decisions`) | định nghĩa điểm + hàm hỏi; phần approval của F09 (`service-review`, chỗ gọi tuỳ chọn ở T-09-06) gọi qua cổng tuỳ chọn khi tạo approval có `show: [diff]` và project bật Jev (F09 R10), chưa nối → bỏ qua; kết quả chỉ vào payload hiển thị của thẻ duyệt (T-09-08) (R13, E9) | 2 |
| `engine-host` | tạo `JevDecisionProvider` theo settings (profile, model ghim, tên biến khoá), đăng ký `decision-fake` cho test / dry-run vào registry lõi; nối bản cài `service-decisions` vào cổng `DecisionGateway` và các port (`DecisionLedger`, cài đặt, đọc bảng `decisions`, file state); gọi `registerDecisionsHandlers(router)` | 2 |
| `apps/cli` | `aidev-cli decide eval <dataset.jsonl> --point <id>` (R20); chọn provider quyết định giả cho kịch bản headless | 2 |
| `.dependency-cruiser.cjs`, `scripts/size-check.ts`, `CODEOWNERS` | khung package `service-decisions` (quy tắc `services-dag`, trần theo ADR-014 §4, chủ) do T-06-44 tạo cùng 3 package mới khác; kiểm tĩnh INV-15 (AC-14-10) và "chỉ thẻ duyệt đọc `scope_drift`" (AC-14-25) | 2 |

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

// cổng trong StepContext — chữ ký ở T-14-01, nơi khai theo Q2-F06-2 của F06 (khung rỗng T-06-16). Lõi giữ khe
// `StepContext.decide`; bản cài là điều phối của `service-decisions`, `engine-host` nối. Chưa nối → `escalate` cause
// `disabled`. Điểm `approval.scope_drift` chỉ được gọi từ `steps/approval` (T-09-06) qua cổng này; `service-review`
// chỉ gọi `recordHuman` (tuỳ chọn) cho approval loại `decision`, đó là nơi duy nhất ghi `source: human`.
interface DecisionGateway {
  ask(req: DecisionAsk): Promise<DecisionOutcome>;
  /** Người chọn ở thẻ "Cần bạn" → bản ghi `source: human`, cùng transaction với kết quả input (INV-16). */
  recordHuman(pendingId: string, label: string): string;
}

// lõi (kernel/decider + kernel/budget) — port lõi cấp cho `service-decisions`; chỉ phần cần transaction
interface DecisionProviderRegistry { register(p: DecisionProvider): void; get(id: string): DecisionProvider | undefined }
interface DecisionLedger {
  /** Gom bản ghi vào bộ đệm của step run đang chạy (gọi được trong `run()` của step, lúc chưa có transaction). Runner ghi
   *  dòng `decisions` + event `decision_made` / `decision_escalated {cause}` trong transaction kết quả bước, hoặc trong
   *  transaction `applyHuman` khi bước trả `waiting` / khi `input.submit` (INV-16). Không có step run đang chạy → lỗi lập trình. */
  stage(rec: DecisionRecord): void;
  /** Tăng `budget.decisions.calls` ngay trước khi gọi provider, sau khi tra memo trượt (02 §5b bước 1 chỉ kiểm còn ngân
   *  sách; lần trúng memo không tính); vượt → 'exhausted', không tăng (R19). */
  reserve(sessionId: string): 'ok' | 'exhausted';
}
// DecisionRecord (contracts): id, sessionId, stepRunId?, point, questionHash, stateHash, statePath, model, source,
// label, probabilities, cause?, error {code, status, requestId, message ≤ 200}?, usage {inputTokens, outputTokens}?
// — `service-decisions` dựng, lõi chỉ ghi (`stage` cộng `usage.decision`).

// service-decisions — phần cài đặt không cần transaction (nội bộ package)
//   buildState(parts, limits) → { text, hash, truncated }; prepare(q, pair?) → { question, questionHash, seed };
//   builtin(point) → { threshold, mode: 'active' | 'shadow', safeLabel }; createDecisionGateway(ports) → DecisionGateway;
//   registerDecisionsHandlers(router) — `decisions.list`, `decisions.status`, `decision.test`.
```

## 3. Dữ liệu / migration

- Bảng `decisions` và các index (gồm index memo `(session_id, step_run_id, question_hash, state_hash, model)`) nằm trong
  migration 003 (T-06-08) — không tạo migration riêng.
- State đã che ghi ở `sessions/<id>/decisions/<decisionId>.json`; bảng chỉ giữ `state_hash` + `state_path` (02 §10.1).
- Lỗi provider: chỉ `error_code` + HTTP status + `request-id` + ≤ 200 ký tự `message` đã che (R8, ADR-010); không body.
  02 §10.1 hiện chỉ có cột `error_code` cho bảng `decisions` — xem Q1-F14-5.
- Snapshot session ghi profile + model ghim của decision provider; mỗi bản ghi lưu `response.model` (R3).
- `sessions.budget_json` thêm `decisions {calls, memoryCalls}`, `sessions.usage_json` thêm `decision {calls, inputTokens,
  outputTokens}` (02 §14.2) — chỉ đổi schema JSON trong `contracts`, không đổi cột.

## 4. Ngân sách LOC

Ước lượng theo kích thước code Phase 0 / Phase 1 tương tự (`provider-registry.ts` 111 dòng, `budget` 88 dòng,
`decision-jev/client.ts` 158 dòng). Chia theo phương án C (ADR-014 §2):

| Phần | Dòng | Nơi |
|---|---|---|
| registry decision provider | ~40 | lõi `kernel/decider` |
| cổng `DecisionGateway`: khe `StepContext.decide`, bản `disabled` khi chưa nối | ~20 | lõi `kernel/decider` |
| `DecisionLedger.stage`: ghi `decisions` + event vào transaction đang mở | ~40 | lõi `kernel/decider` |
| đếm `budget.decisions` (`reserve`), cộng `usage.decision` | ~20 | lõi `kernel/budget` |
| dựng state (che, ước token, cắt), xáo + `other`, thứ tự chuẩn, hash | ~150 | `service-decisions` |
| bảng điểm built-in + điểm `scope_drift` | ~70 | `service-decisions` |
| điều phối 02 §5b (bật / ràng buộc nhóm / shadow / ngân sách / memo / gọi / resolve / `on_uncertain`) | ~150 | `service-decisions` |
| dựng bản ghi, file state qua port, memo, `recordHuman` | ~85 | `service-decisions` |
| handler `decisions.list / status`, `decision.test`, lõi eval | ~160 | `service-decisions` |
| **Thêm vào lõi `kernel`** | **≈ 120** | |
| **`@aidev/service-decisions` (mới)** | **≈ 615** | |

- **Lõi**: trần `@aidev/kernel` là **6 000** dòng, cố định (Owner, 2026-12-15, ADR-014 §1); tổng lõi dự kiến cuối
  Phase 2 của mọi plan ≈ 5 100 (ADR-014 §3). F14 thêm ≈ 120 (T-14-15 ≈ 100, T-14-07 ≈ 20).
- **`service-decisions`**: ≈ 615 dòng (T-14-04 ≈ 190, T-14-05 ≈ 150, T-14-06 ≈ 85, T-14-10 ≈ 30, T-14-11 ≈ 160 gồm lõi
  eval). Trần **900** theo ADR-014 §4 (≈ 68 %, đã duyệt); khung package và trần trong
  `scripts/size-check.ts` do T-06-44 (N-b) tạo.
- Ngoài lõi và package mới: `steps/decide` ≈ 220 dòng (trần một step type 300, 01 §3.2); `decision-jev` +≈ 60;
  `decision-testkit` +≈ 80; `apps/cli` (eval) ≈ 150; `engine-host` ≈ 60.

## 5. Test

- **Contract** (`decision-testkit`, chạy cho `decision-jev` bằng fixture và cho `decision-fake`): mã lỗi theo bảng R8
  (AC-14-21), 429 hai lần rồi 200 trong ≤ 15 s (AC-14-05), không lọt khoá / body vào message, nhãn ngoài tập → `internal`
  (INV-15).
- **Unit** dựng state: chuỗi `ghp_…`, `sk-…` đã che (AC-14-07); JA 70 000 ký tự cắt còn ≤ 28 000 token, EN 60 000 ký tự
  chỉ cắt theo ký tự (AC-14-22); xáo có seed (AC-14-14); cặp (A, B) / (B, A) cùng request (AC-14-23).
- **Điều phối** (`service-decisions` + lõi thật + store tạm + `decision-fake`): ngưỡng, `other`, `noul` (AC-14-01…03,
  AC-14-24), thiếu khoá (AC-14-04), Decider không gọi lại (AC-14-05), `decisions: off` → 0 lần gọi provider (AC-14-06),
  memo khi resume (AC-14-08), lần gọi thứ 51 (AC-14-16). Tên test chứa `INV-17`.
- **Lõi** (`kernel/decider`, store tạm): `stage` ghi một dòng `decisions` + event cùng transaction với kết quả bước, rollback
  thì không còn dòng nào, gọi ngoài transaction → lỗi (AC-14-11); cổng chưa nối → `disabled`. Tên test chứa `INV-16`.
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

- Lõi vượt trần: F14 chỉ thêm ≈ 120 dòng vào lõi; tổng dự kiến cuối Phase 2 ≈ 5 100 / 6 000 (ADR-014 §3), dưới mức cảnh
  báo 5 400. Phần còn lại nằm ở `service-decisions` (≈ 615 / 900 đề xuất).
- Ranh giới lõi / dịch vụ: điều phối ở `service-decisions` mà INV-16 cần ghi cùng transaction với kết quả bước. Cách giữ:
  dịch vụ không ghi store, chỉ đưa `DecisionRecord` cho `DecisionLedger.stage` của lõi; test lõi ép gọi ngoài transaction
  → lỗi. Đọc cài đặt / ràng buộc nhóm / bảng `decisions` qua port của `engine-host` (dịch vụ không import `adapters`).
- `scope_drift` bị injection lái (E9): kiểm tĩnh AC-14-25 là cổng; kết quả chỉ vào payload hiển thị, không vào `when`,
  policy hay điểm khác.
- Dữ liệu rời máy (INV-17): mặc định off; thứ tự kiểm "bật? → ràng buộc nhóm → shadow → ngân sách" đặt trước mọi lần dựng
  state, test bằng mock mạng ở cả `service-decisions` lẫn kịch bản CLI.
- `aimlapi` vẫn `verified: false` (ADR-010): Phase 2 chỉ chạy thật với `typesafe`; `aimlapi` chỉ có test fixture tài liệu.
- AC-14-23 nêu `review.same_finding` (điểm Phase 3): Phase 2 cài thứ tự chuẩn chung cho mọi câu hỏi cặp và khai bảng
  điểm built-in đủ hằng số (gồm `review.same_finding`, `shadow`, chưa có nơi gọi) để test; nơi gọi thật do F07 Phase 3.
- Tiêu chí thoát 5 dùng workflow fixture với `provider-fake` cho bước agent và Jev thật cho `decide` (không thêm workflow
  built-in, không cần tài khoản Claude); nếu Owner muốn kiểm trên `implement.yaml` thì cần luồng A thêm bước `decide`.

## 7. Câu hỏi mở cho Owner

- **Q1-F14-1** — Đã chốt (Owner, 2026-12-15, ADR-014): phương án C. Lõi chỉ giữ registry decision provider, cổng
  `DecisionGateway`, lời gọi ghi `decisions` + event + state trong transaction và đếm `budget.decisions` (≈ 120 dòng); điều
  phối 02 §5b và mọi phần không cần transaction ở package mới `@aidev/service-decisions` (mức 2, ≈ 615 dòng, trần
  900 ở ADR-014 §4). Phụ thuộc được phép: chỉ `contracts`, `kernel`.
- **Q1-F14-2** — Đã chốt (Owner, 2026-12-15, ADR-014): `decisions.list` đặt cùng `service-decisions` (một chỗ biết bảng
  `decisions`, mức 2), không ở `service-views`.
- **Q1-F14-3** — Đã chốt theo ranh giới ADR-014 §2 (phần approval của F09 sang `service-review`): F14 cung cấp định nghĩa
  điểm `approval.scope_drift` + hàm hỏi trong `service-decisions`; chỗ gọi duy nhất là `steps/approval` (T-09-06) qua
  `ctx.decide` (chưa nối thì bỏ qua), kết quả vào payload thẻ, bản ghi gom vào step run và ghi trong transaction tạo
  approval; T-14-10 nối và kiểm AC-09-08 / AC-09-09, phụ thuộc T-09-06.
- **Q1-F14-4** — 02 §5b còn ghi "Decider (trong `kernel`)", trong khi ADR-014 §2 dời phần điều phối sang
  `service-decisions` (lõi giữ registry, cổng, `DecisionLedger`). Việc của phiên spec: sửa câu đó trong 02 (cùng Q10-F06-10
  cho vòng đời finding).

- **Q1-F14-5** — Bảng `decisions` ở 02 §10.1 chỉ có `error_code`, trong khi R8 (lưu HTTP status, `request-id` và tối
  đa 200 ký tự `message` đã che), T-14-06 (ghi các trường đó) và `decisions.list` (hiển thị) cần thêm chỗ lưu, và event
  `decision_escalated {cause}` cần `cause` trên bản ghi để `decisions.list` lọc / hiển thị. Sửa 02 nên cần Owner duyệt.
  Đề xuất: thêm các cột cho phép null `error_status`, `error_request_id`, `error_message`, `cause` bằng `ALTER TABLE …
  ADD COLUMN` ở một migration sau migration 003 (không đổi dòng cũ, không cần backfill), phiên spec ghi vào 02 §10.1.
  Nếu chốt trước khi migration 003 merge, bốn cột thêm thẳng vào 003, không cần migration mới.
  Chặn T-14-06 phần lưu lỗi tới khi chốt.
  **Owner chốt 2026-12-21: làm theo đề xuất**, bằng migration 006 (02 §10.1); lõi ghi bốn cột khi `DecisionLedger.stage`.
- **Bước bị huỷ hoặc engine tắt giữa lượt** (T-14-15) — quyết định đã `stage` nhưng bước không có kết quả thì không được
  ghi, kể cả khi đã gọi Jev và tốn token (INV-16: bản ghi chỉ ghi cùng transaction với kết quả bước). Owner chấp nhận
  2026-12-21.
- **Cổng chưa nối** (T-14-15) — `ctx.decide` khi chưa nối luôn trả `escalate_human` cause `disabled`, không xét
  `on_uncertain`: lõi không dựng được bản ghi mà nhánh dự phòng cần. Owner chấp nhận 2026-12-21.

Không còn câu hỏi mở của F14 về ngân sách lõi hay nơi đặt. Trần `service-decisions` (900) theo ADR-014 §4 đã được Owner
duyệt cùng ADR.
