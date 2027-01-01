# F13 — Audit và lịch sử: plan Phase 2 (draft, chờ Owner duyệt)

Liên quan: [kế hoạch Phase 2](../../../plans/phase2/README.md) (§4 phạm vi AC, §6 luồng `G` sóng 2b, §10 hai môi trường),
[ADR-013](../../../adr/ADR-013-kernel-split.md) (§2 phạm vi `service-views`, §4 ngân sách LOC), [spec F13](spec.md).
Chạm `contracts`, `kernel`, `engine-host` và viết vào package dịch vụ mức 2 `service-audit` (khung do T-06-44 tạo) → Owner duyệt (03 §3).

## 1. Phạm vi Phase 2

AC Phase 2 ([Theo phase, spec §7](spec.md#7-tiêu-chí-chấp-nhận)): AC-13-01, AC-13-02, AC-13-03, AC-13-04, AC-13-05,
AC-13-08, AC-13-12, AC-13-13, AC-13-14. Rule Phase 2 (spec §4): R1 đủ, R4 (xác minh), R5 (màn Audit), R6 (xuất), R7
(báo cáo usage), R8 (lọc quyết định), R9 (giữ và dọn dữ liệu).

Điểm bắt đầu (Phase 1 đã merge):

| Đã có | Task | Ở đâu |
|---|---|---|
| Ghi event: chuỗi hash + HMAC theo `key_id`, transaction + outbox (INV-03), payload ≤ 8 KB, danh sách đóng `DOMAIN_EVENT_TYPES` | T-04-06 | `packages/kernel/src/events/event-log.ts`, `chain.ts`; `contracts/api/session-views.ts` |
| Lõi xác minh theo lô qua mọi khoá (`createVerifier`, `verifyEvents`, lý do gãy, `truncated` nhờ neo, `macUnverified`); chưa có lệnh `audit.verify` | T-04-06, T-16-12 | `packages/kernel/src/events/verify.ts` (116 dòng) |
| Neo mỗi 100 event và khi tắt, ghi nối `logs/audit-anchors.log` | T-04-06 | `packages/engine-host/src/engine.ts` (`anchorFileSink`) |
| Keyring `audit-keys.json` bằng `safeStorage`, bridge `window.aidev.audit`, `key_rotated` / `key_reset` | T-16-12, T-12-13, T-16-17 | `apps/desktop/src/main/audit-keys.ts`, `audit.ts`; engine giữ keyring trong `EventLog` |
| Màn Audit là trang "có ở phase sau" | T-16-03 | `apps/ui/src/screens/audit/index.tsx`; ảnh chuẩn `vi-audit.png`, `ja-audit.png` của `phase1-exit.e2e.ts` |

Phần còn thiếu so với spec: lệnh `audit.verify` chạy nền (tiến độ, huỷ), đọc neo từ file, `audit.list`, `usage.report`,
`audit.export`, dọn dữ liệu, màn Audit. `DOMAIN_EVENT_TYPES` còn thiếu `memory_consolidate_skipped` so với R1.

**R1 đủ.** Event mới của Phase 2 (`approval_*`, `check_result`, `policy_*`, `decision_*`, `memory_*`, `loop_iteration`,
`finding_*`, `pushed`, `pr_created`…) do feature sở hữu ghi: F09, F08, F14, F15, F10, F06 và luồng A. F13 không tự ghi
event của feature khác. Phần F13 làm cho R1:
- `contracts` (M0): thêm `memory_consolidate_skipped` vào danh sách đóng; khai báo kiểu payload theo từng loại event cho
  các loại R1 nêu trường (`DomainEventPayloads`). Lõi gõ `EventInput` theo kiểu đó để emitter sai trường bị lỗi lúc
  biên dịch (T-13-02, không thêm kiểm lúc chạy).
- Test hồi quy sau khi `implement` chạy được với fake agent + fake decision: mọi event thuộc danh sách đóng, payload khớp
  schema, ≤ 8 KB, `agent_turn` không có text (T-13-12).
- AC-13-08: đối chiếu bảng `decisions` của F14 với event `decision_made` / `decision_escalated` (INV-16) và phần Jev của
  báo cáo usage (T-13-09, T-13-13).
- `audit_exported` (R6) và `data_cleanup` (R9) do F13 ghi. `budget_changed` ghi ở lõi: phần F04 R9 đã có từ T-04-12,
  phần resume thuộc F03 resume (luồng A). F13 viết test AC-13-13 (T-13-14).

## 2. Vị trí code: lõi hay package dịch vụ mới

ADR-013 §2 (Owner duyệt 2026-12-15): `service-views` (mức 1) chỉ giữ query / read model, ở đây là `audit.list` và
`usage.report`. Xác minh chuỗi (R4), xuất JSONL kèm transcript đã che secret (R6), giữ và dọn dữ liệu (R9) đặt ở lõi
hoặc ở một package dịch vụ mức 2.

### 2.1 Ước lượng số dòng

Code `src`, không tính test; suy luận từ code Phase 1 cùng loại (`events/verify.ts`, `diagnostics`).

| Phần | Nội dung | Dòng |
|---|---|---|
| Bộ chạy job nền dùng chung | một job mỗi loại, tiến độ gộp ≤ 10 lần/s, huỷ, kết quả qua topic, registrar | ~80 |
| R4 `audit.verify` | chạy theo lô tới `maxId` lúc bắt đầu, nhường event loop, đọc neo qua port, ánh xạ kết quả; dùng lại `createVerifier` đã có | ~150 |
| R6 `audit.export` | ghi luồng có backpressure, file tạm + đổi tên, kèm transcript (đọc từng tệp lượt, che secret lại), event `audit_exported`; dùng lại truy vấn lọc của `audit.list` | ~180 |
| R9 dọn dữ liệu | quét theo trang, xem trước + `planId`, nén gzip nguyên tử, xoá thân transcript, xoá file phiên SDK qua provider, event `data_cleanup`, chạy nền khi rảnh | ~330 |
| Tổng R4 + R6 + R9 | | **~740** |
| Phần bắt buộc ở lõi dù chọn cách nào | `EventLog.verifier()` (khoá không ra khỏi lõi), đọc transcript `.jsonl.gz`, gõ `EventInput` theo payload, vài export | ~35 |

Read model ở `service-views` (không tính vào bảng trên): `audit.list` + hàm dựng truy vấn lọc ~110, `usage.report` ~170.
`service-views` từ 312 lên khoảng 590 dòng (trần 1 400 theo ADR-014, còn phần F03 Phase 2).

### 2.2 So sánh

| | A. Lõi `kernel` (`kernel/src/audit/`) | B. Package mới `@aidev/service-audit` (`packages/services/audit`) |
|---|---|---|
| Dòng thêm vào lõi | ~775 (740 + 35) | ~35 |
| Vừa trần lõi? | Owner nâng trần lõi lên 6 000 (2026-12-15, ADR-014), lõi Phase 2 dự kiến khoảng 5 100 kể cả F13 theo B (ADR-014 §3); thêm ~740 dòng của A đưa lõi lên khoảng 5 840, quá ngưỡng cảnh báo 90 % (5 400) và gần sát trần | Có; lõi chỉ thêm ~35 dòng |
| Cần ADR | ADR-014 đã đặt R4, R6, R9 ở `service-audit`; chọn A phải sửa ADR-014 | ADR-014 đã đặt trần `service-audit` 1 000 (ADR-013 §4: trần ngoài bảng §4 cần ADR) |
| Mức rủi ro | 2 | 2 (`packages/services/*` trừ `views`) |
| Ranh giới | Lõi phình thêm phần không phải điều phối | Khớp mô hình ADR-013: lõi giữ khoá và chuỗi, package giữ job xác minh, xuất, dọn; khoá audit không rời lõi |
| Phụ thuộc | Lõi không import được `service-views` (`kernel-no-services`), nên hàm dựng truy vấn lọc phải nằm trong lõi | `service-audit` dùng `service-views` (truy vấn lọc), `service-settings` (khoá giữ dữ liệu), `service-diagnostics` (che secret như gói chẩn đoán); ADR mới ghi cột "Phụ thuộc được phép" |

**Đã chốt: B** (Owner 2026-12-15, ADR-014, PR #152), package `@aidev/service-audit`, trần **1 000** dòng (dự kiến ~740, cảnh báo 90 % ở 900). Bảng task viết theo B.

Đòn bẩy dự phòng khi tổng lõi Phase 2 vượt 6 000 (trần Owner chốt 2026-12-15, ADR-014): dời `events/verify.ts` (116 dòng) sang `service-audit`, lõi chỉ export
thêm `computeHash`, `computeMac`, `rotationProof`, `parsePayload`, `safeEqualHex`. Đổi lại phải dời test AC-13-10,
AC-13-11, AC-13-15 khỏi lõi. Không làm mặc định.

## 3. Module chạm tới

| Module | Việc |
|---|---|
| `contracts` (M0, luồng N-b) | xem §6 |
| `adapters/store` migration 003 (N-b) | index cho `audit.list` và `usage.report` (§5) |
| `kernel` (lõi) | `events/event-log.ts`: `EventLog.verifier(anchors)` dựng `Verifier` bằng keyring trong lõi; `EventInput` gõ payload theo loại. `runner/transcript.ts`: `listTurnFiles` / `readTurn` đọc cả `<stepRunId>-<turn>.jsonl.gz` (T-13-02) |
| `packages/services/audit` (mới, `@aidev/service-audit`) | bộ chạy job nền, `audit.verify`, `audit.export`, `audit.cancel`, `data.cleanupPreview` / `data.cleanup`, chạy nền khi rảnh; `registerAuditHandlers(router, ports)` |
| `packages/services/views` | `audit.list`, `auditEventQuery(filter)` (export cho `service-audit`), `usage.report` (agent_turns, Jev, Memory) |
| `packages/services/diagnostics` | gói chẩn đoán đọc được transcript đã nén (T-13-02) |
| `engine-host` | nối `registerAuditHandlers`; port đọc neo `logs/audit-anchors.log` (bỏ dòng hỏng); port slot để biết app rảnh |
| `scripts/size-check.ts`, `.dependency-cruiser.cjs`, `CODEOWNERS` | trần `service-audit` (1 000), quy tắc `services-dag` cho `service-audit`: do T-06-44 (N-b, PR #148) tạo cùng khung package, gồm cạnh tới `service-views`, `service-settings`, `service-diagnostics` (ADR-014 §2) |
| `apps/ui/src/screens/audit/**` | màn Audit: lọc + danh sách, xác minh, xuất, báo cáo usage, điều hướng tới session và thẻ quyết định |
| `apps/ui/src/locales/{vi,ja}/f13.json`, `docs/glossary.md` | namespace riêng của F13; thuật ngữ mới thêm vào bảng thuật ngữ trong cùng PR |
| `apps/desktop/e2e/` | E2E màn Audit; ảnh chuẩn `vi-audit.png`, `ja-audit.png` sinh lại trên runner Windows trong PR của T-13-15 (cách chung, Owner chốt 2026-12-15) |

## 4. Interface mới (rút gọn)

```ts
// contracts/api/audit.ts (M0)
type AuditFilter = {
  projectId?: Id; sessionId?: Id; types?: DomainEventType[];          // ≤ 50 loại; nhóm `decision_*` = 2 loại
  actor?: EventActor | 'agent';                                        // 'agent' = mọi agent:<role>
  from?: Timestamp; to?: Timestamp;
};
type AuditEventView = DomainEventView & { session: { seq: number; title: string; projectId: Id | null } | null };
// query
'audit.list': ({ filter, cursor?, limit? /* ≤ 200 */ }) => Page<AuditEventView>;      // id giảm dần, INV-11
'usage.report': ({ groupBy: 'project' | 'workflow' | 'provider' | 'day', range: { from, to } }) => UsageReport;
'data.cleanupPreview': ({}) => CleanupPlan;                                     // câu hỏi Q3
// command (chạy nền; kết quả qua topic `audit`)
'audit.verify': ({}) => { jobId: string };
'audit.export': ({ filter, path, includeTranscripts }) => { jobId: string };  // path tuyệt đối, chưa tồn tại
'audit.cancel': ({ jobId }) => { cancelled: boolean };                        // câu hỏi Q2
'data.cleanup': ({ planId }) => { jobId: string };

type VerifyResult =
  | { status: 'ok'; count: number; lastId: number; macUnverified: number }
  | { status: 'broken'; count: number; brokenAt: number; reason: BreakReason }  // 7 lý do, câu hỏi Q8
  | { status: 'truncated'; count: number; lastId: number; anchorId: number };
type AuditJobEvent = {                                                          // topic `audit`
  type: 'job'; jobId: string; kind: 'verify' | 'export' | 'cleanup';
  state: 'running' | 'done' | 'cancelled' | 'failed';
  progress: { done: number; total: number };
  result?: VerifyResult | { path: string; count: number; bytes: number; auditRecorded: boolean } | { kinds: CleanupKindResult[] };
  error?: { code: ApiErrorCode; message: string };
};
type UsageRow = { key: string; turns: number; budgetTokens: number; input: number; output: number;
  cacheRead: number; cacheWrite: number; costUsd: number | null; turnsWithoutCost: number };
type UsageReport = { rows: UsageRow[] /* ≤ 500 */; total: UsageRow;
  jev: { byPoint: { point: string; calls: number; inputTokens: number;
         sources: Record<'jev' | 'human' | 'default' | 'memo', number>; p50Ms: number | null; p95Ms: number | null }[] };
  memory: { injectTokensEst: number; readTokensEst: number; consolidateTokens: number;
            decisionTokens: number; shareOfBudgetTokens: number | null } };
type CleanupKind = 'transcript_gzip' | 'transcript_purge' | 'sdk_session';
type CleanupPlan = { planId: string; expiresAt: Timestamp; kinds: { kind: CleanupKind; items: number; bytes: number }[] };
type CleanupKindResult = { kind: CleanupKind; items: number; bytes: number; skipped: number };

// kernel
interface EventLog { /* … Phase 1 … */ verifier(anchors: readonly Pick<AuditAnchor, 'id' | 'hash'>[]): Verifier }
type EventInput<T extends DomainEventType = DomainEventType> =
  { type: T; actor: EventActor; sessionId?: string | null; payload?: DomainEventPayloads[T] };

// service-audit
function registerAuditHandlers(router: KernelRouter, ports: {
  anchors: { read(): AuditAnchor[] };          // engine-host đọc logs/audit-anchors.log, bỏ dòng hỏng
  home: string; providers: ProviderRegistry;    // file phiên SDK qua cổng của provider (F06 R17)
  idle: { onIdle(cb: () => void): () => void }; // chạy nền khi rảnh
}): void;
```

Định dạng file xuất (R6): mỗi dòng một JSON. Dòng event `{"kind":"event", id, ts, sessionId, type, actor, payload, keyId,
hashPrev, hash, mac}` theo `id` tăng dần (giữ hash và mac để kiểm ngoài app). Khi kèm transcript, sau phần event là các
dòng `{"kind":"transcript", sessionId, stepRunId, turn, ts, item}` theo từng session có trong bộ lọc, đọc lần lượt từng tệp
lượt và che secret lại (câu hỏi Q9).

## 5. Dữ liệu / migration

Không có bảng mới. Migration 003 (luồng N-b) thêm index:
- `events(type, id)`: lọc theo loại không quét cả bảng (AC-13-04 với chuỗi lớn);
- `events(ts)`: lọc theo khoảng thời gian;
- `agent_turns(started_at)`: `usage.report` theo khoảng thời gian.

Lọc theo project nối `sessions` qua `events.session_id` (index `sessions(project_id, updated_at)` đã có). Event không có
session (`settings_changed`, `project_*`, `key_*`…) có `projectId` trong payload khi liên quan project; bộ lọc project
gồm cả các event đó qua `json_extract`, giới hạn trong trang.

Transcript đã nén: `<stepRunId>-<turn>.jsonl.gz` cùng thư mục, không đổi cột `agent_turns.transcript_path`. Thân
transcript đã xoá theo tuỳ chọn R9: tệp lượt không còn (câu hỏi Q10).

Khoá settings mới (M0; `service-settings` kiểm giá trị; UI ở F12 R14b): `retention.purgeTranscripts = {enabled: false,
days: 90}`. Ngưỡng nén 7 ngày cố định theo R9.

## 6. Contract cần ở M0

Luồng N-b làm trong T-13-21 (mục 1, 2, 3, 4, 6); mục 5 thuộc T-06-15 (PR #148):
1. `contracts/api/audit.ts`: schema `.strict()` cho `audit.list`, `usage.report`, `audit.verify`, `audit.export`,
   `audit.cancel`, `data.cleanupPreview`, `data.cleanup` (§4); `BreakReason`, `VerifyResult`, `CleanupKind`, `UsageReport`.
2. Topic `audit` (`AuditJobEventSchema`) trong `topics.ts`.
3. `DOMAIN_EVENT_TYPES` thêm `memory_consolidate_skipped`; `DomainEventPayloads` (kiểu payload theo loại cho các loại R1
   nêu trường, gồm `data_cleanup {kind, items, bytes}`, `audit_exported {filter, count, includeTranscripts}`,
   `budget_changed {from, to, reason}`).
4. Khoá settings `retention.purgeTranscripts`.
5. Provider contract (phần F06 R17): port đo và xoá file phiên SDK, khai báo ở T-06-15, provider cài ở T-06-43 (PR #148).
6. Migration 003: ba index ở §5, T-13-21 thêm vào cùng file của T-06-08 trước khi phát hành.

Mục 1, 2, 4 cần sửa 02 §11, §12 (câu hỏi Q2, Q3); phiên spec sửa 02 trước M0.

## 7. Số dòng dự kiến thêm vào lõi `kernel`

**Khoảng 35 dòng** theo đề xuất B (dải 30–45): `EventLog.verifier()` ~10, đọc `.jsonl.gz` ~15, `EventInput` gõ payload
~5, export ~5. Theo cách A: khoảng 775 dòng (lõi sẽ vượt trần 6 000 Owner chốt 2026-12-15).

## 8. Chiến lược test

| Tầng | Nội dung |
|---|---|
| Unit `service-audit` | bộ chạy job (một job mỗi loại, gộp tiến độ, huỷ giải phóng chỗ), ánh xạ kết quả verify, đọc neo (dòng hỏng, file thiếu), định dạng file xuất, che secret transcript (khoá giả), plan dọn hết hạn hoặc sai `planId` → `conflict` |
| Kịch bản engine (`engine-host`, thư mục tạm, DB file) | AC-13-01: sửa payload + tính lại toàn chuỗi hash không có khoá → `broken` (`mac_mismatch`). AC-13-02: 105 event, tắt engine (neo 100 và 105), xoá 5 event cuối (bỏ trigger) → `truncated` sau 100. Xuất kèm transcript → `audit_exported` (AC-13-13). Dọn: session ghim không vào plan, xoá đúng các mục đã xem trước, nén ghi một `data_cleanup` mỗi lượt, hai loại xoá (thân transcript, phiên SDK) ghi một `data_cleanup` mỗi lô 20 mục (`CLEANUP_BATCH`, T-13-22) để mất điện giữa chừng thì các lô đã xoá vẫn có dấu vết, tổng các event khớp số đã dọn, event không bị xoá, transcript đã nén vẫn đọc được qua `session.transcript` và gói chẩn đoán |
| Read model `service-views` | AC-13-04: lọc `policy_override` trong tháng → đúng các lần, kèm lý do; phân trang không trùng, không sót. AC-13-05: tổng theo project khớp `SUM` trên `agent_turns`. AC-13-14: lượt Codex có `cost_usd_estimate = NULL` → `costUsd` không cộng lượt đó, `turnsWithoutCost` đúng. Jev và Memory chạy trên dữ liệu giả (không cần tài khoản thật) |
| Hồi quy R1 | T-13-12 (danh sách đóng, payload, 8 KB), T-13-13 (INV-16) |
| UI (Vitest + Testing Library, engine giả) | lọc, "Tải thêm", tiến độ và Huỷ, ba dạng kết quả verify, "—" và "chưa gồm N lượt", nhãn "ước lượng"; `i18n-check` cho `f13` |
| E2E bản đóng gói | T-13-19 trên runner `windows-latest`; ảnh chuẩn màn Audit của `phase1-exit.e2e.ts` sinh lại trong PR của T-13-15 |

**Đo bộ nhớ (AC-13-03, AC-13-12).** Test chạy trong suite Vitest thường: ở job `gates` của CI (`windows-latest`,
`pnpm test:coverage`) và trên Linux khi luồng chạy ở Duet. Không sửa cấu hình Vitest hay CI:
- Mỗi AC một file test (process worker riêng của Vitest). DB SQLite là file trong thư mục tạm, không dùng `:memory:`
  (DB trong RAM tính vào bộ nhớ của tiến trình).
- Dựng dữ liệu bằng helper test: ghi dòng `events` đã niêm phong (`sealRow`, khoá test) theo lô 10 000 dòng mỗi
  transaction, không đi qua `emit` từng event. 1 000 000 event cho AC-13-12; 100 000 event + transcript giả cho
  AC-13-03. Dựng xong mới lấy mốc.
- Gọi GC trước khi lấy mốc: bật `--expose-gc` ngay trong test bằng `v8.setFlagsFromString` + `vm.runInNewContext('gc')`.
  Mốc gồm `heapUsed + external + arrayBuffers` và `rss` của `process.memoryUsage()`.
- Lấy mẫu mỗi 25 ms bằng `setInterval` (chạy được vì job nhường event loop giữa các lô) và tại mỗi lần báo tiến độ;
  lấy đỉnh trừ mốc. `heapUsed` gồm cả rác chưa dọn, nên mẫu vượt ngưỡng thì gọi GC rồi đo lại: còn vượt mới tính (T-13-29). Khẳng định cả hai số dưới ngưỡng của AC (100 MB cho verify, 50 MB cho xuất) và in ra log để theo dõi.
- Cùng test kiểm tiến độ tăng dần tới `total`, huỷ giữa chừng (job `cancelled`, không có kết quả, file tạm của bản xuất
  bị xoá), và engine vẫn trả lời một query khác trong lúc job chạy.
- Timeout riêng cho hai file này: dựng 1 000 000 event mất cỡ chục giây, coverage làm chậm thêm.

## 9. Phụ thuộc chéo (mã task nhóm engine, PR #148)

- T-14-06, T-14-11 (Decider ghi `decisions` + event `decision_*`, `decisions.list`): AC-13-08, phần Jev của R7, R8 "Xem state đã gửi".
- T-15-12 (`memory_usage`, R47): cột Memory của R7.
- T-06-13, T-06-14 (resume, budget workflow): AC-13-13 phần resume.
- T-03-17, T-03-20 (thẻ quyết định R11, tab Sự kiện R7): R5 bấm event mở session, R8.
- T-06-15, T-06-43 (file phiên SDK, F06 R17): R9. T-06-15 khai báo port `deleteSessionFiles`, T-06-43 cài ở provider-claude và provider-codex; T-13-10 phụ thuộc T-06-43.
- T-12-41 (Settings › Chung R14b, nút "Dọn ngay", AC-12-34 phần UI): F12 dùng `data.cleanupPreview` / `data.cleanup` và
  khoá `retention.purgeTranscripts`; F13 làm engine + test.
- T-09-02, T-09-03 (event approval), T-08-05, T-08-08 (event check / policy), T-14-08 (step `decide`): nguồn event cho
  test hồi quy R1.

## 10. Rủi ro

| Rủi ro | Giảm thiểu |
|---|---|
| Verify và xuất chạy lâu trên luồng chính của engine (better-sqlite3 đồng bộ) làm UI chậm | Mỗi lô 500 dòng rồi nhường event loop (`setImmediate`); test kiểm engine vẫn trả lời query trong lúc job chạy. Chưa cần `worker_threads` |
| Event và neo mới ghi trong lúc verify | Chốt `maxId` và đọc file neo một lần lúc bắt đầu job; neo ghi sau đó không vào lần kiểm này, nên không báo `truncated` sai |
| Nén transcript làm hỏng chỗ đọc khác (F03 xem, trích đoạn khi mất phiên SDK, gói chẩn đoán) | T-13-02 sửa mọi chỗ đọc (`listTurnFiles` / `readTurn`, gói chẩn đoán) trước khi bật nén; T-13-11 phụ thuộc T-13-02 |
| T-13-02 sửa `runner/transcript.ts`, thư mục của luồng A | Thay đổi nhỏ; đề xuất qua phiên điều phối để xếp thứ tự merge với luồng A (kế hoạch §10.4 mục 4) |
| Xoá nhầm lịch sử Claude Code / Codex của dev | Chỉ xoá `sdkSessionId` có trong `agent_turns`, qua cổng của provider (F06 R17); test với thư mục phiên giả có cả phiên không do aidev ghi |
| Xem trước và xoá lệch nhau (AC-12-34) | `data.cleanup` chỉ nhận `planId` của bản xem trước còn hạn; mục đã đổi từ lúc xem trước (được ghim, chạy tiếp) thì bỏ qua và đếm vào `skipped` |
| Test 1 000 000 event chậm trên CI Windows có coverage | Dựng dữ liệu theo lô; nếu file test vượt khoảng 2 phút, đề xuất tách job riêng (sửa `ci.yml`, mức 2) qua phiên điều phối |
| Ảnh chuẩn màn Audit lệch giữa các lần chạy vì danh sách event khác nhau | Phần đổi theo lần chạy (`<time>`, số event, id) đánh `data-volatile`; chụp ở trạng thái mặc định (chưa mở báo cáo, chưa chạy verify) |
| `service-views` gần trần khi thêm cả F03 Phase 2 | F13 dự kiến ~280 dòng; phiên điều phối cộng với số của plan F03 |

## 11. Câu hỏi mở cho Owner

1. **Vị trí R4, R6, R9 (đã đóng).** Owner chọn tách package dịch vụ (2026-12-15): `@aidev/service-audit` mức 2, trần 1 000,
   phụ thuộc được phép `service-views`, `service-settings`, `service-diagnostics` (ADR-014, PR #152). Lõi chỉ thêm khoảng 35 dòng.
2. **Huỷ job và báo tiến độ.** 02 §11 ghi `audit.verify()` "chạy nền, huỷ được" nhưng không có lệnh huỷ hay topic tiến
   độ. Đề xuất thêm command `audit.cancel({jobId})` và topic `audit` (dùng chung cho verify, xuất, dọn); sửa 02 §11.
3. **API dọn dữ liệu chưa có trong 02 §11.** Đề xuất query `data.cleanupPreview()` → `{planId, expiresAt, kinds}` và
   command `data.cleanup({planId})`; khoá settings `retention.purgeTranscripts {enabled, days}` vào 02 §12. F12 dùng hai
   lệnh này cho nút "Dọn ngay".
4. **Phạm vi xem trước "Dọn ngay".** F12 R14b liệt kê dung lượng cả worktree và cache check (F10, F08); F13 R9 chỉ có
   transcript và file phiên SDK. Đề xuất: Phase 2 `data.cleanupPreview` gồm ba loại của F13 R9; worktree và cache check giữ
   nút riêng ở tab project (F12 R3d, F10 R9). Cách khác: thêm cổng `CleanupSource` để F10, F08 đăng ký loại của mình (thêm
   khoảng 25 dòng ở `service-audit`).
5. **Chạy nền khi rảnh (đã đóng).** R9 đòi mọi lần xoá có xem trước và xác nhận. Owner chốt 2026-12-24 theo đề xuất (đã
   làm ở T-13-11, #595): chạy nền chỉ nén gzip (ghi `data_cleanup` `kind: transcript_gzip`, `actor=system`); xoá thân
   transcript và file phiên SDK chỉ qua "Dọn ngay". "Rảnh" là không có session `running` trong 5 phút, tối đa một lần mỗi
   24 giờ. Khoá audit không ghi được thì không nén.
6. **Xuất khi khoá audit không ghi được.** R4b nói xuất vẫn chạy; R1 và AC-13-13 đòi event `audit_exported`. Đề xuất: vẫn
   xuất, không ghi event, kết quả có `auditRecorded: false` và UI ghi rõ bản xuất này không có trong lịch sử audit.
7. **Chọn file xuất.** R6 nói "file người dùng chọn"; bridge desktop chỉ có `dialog.pickFolder` (01 §4). Đề xuất A: chọn
   thư mục, UI ghép tên `aidev-audit-<thời điểm>.jsonl` và gửi `path` (không sửa 01, không có task desktop); `path` đã tồn
   tại → `conflict`. Cách B: thêm `window.aidev.dialog.saveFile` (sửa 01 §4, thêm một task `apps/desktop` mức 2 khoảng
   60 dòng trước T-13-16).
8. **Lý do gãy chuỗi.** R4 liệt kê 5 lý do; code Phase 1 (T-04-06) có thêm `chain_broken` (xoá hoặc chèn giữa chuỗi) và
   `anchor_mismatch` (hash ở neo khác DB). Đề xuất: giữ đủ 7 lý do trong contract và sửa câu R4 cho khớp.
9. **Định dạng file xuất** (§4). Đề xuất một file JSONL: dòng event trước, dòng transcript sau theo session; dòng event giữ
   `hash` và `mac` để kiểm ngoài app.
10. **Thân transcript đã xoá theo tuỳ chọn R9.** F03 cần biết để hiện "đã xoá theo chính sách giữ dữ liệu" thay vì
    transcript trống. Đề xuất `session.transcript` trả thêm cờ `purged` khi `agent_turns` có lượt mà tệp không còn
    (contract của F03, đưa vào M0 nếu Owner đồng ý).

## Phase 3 — giao diện theo issue #447 (draft, chờ Owner duyệt)

Thứ tự, component dùng chung, test và rủi ro: [plan F16, phần Phase 3](../F16-app-shell/plan.md#phase-3--giao-diện-theo-issue-447-draft-chờ-owner-duyệt). Phần riêng của F13:

- **A (T-13-25), R5 — bộ lọc Audit ở sidebar.** `AuditFilters` chuyển vào `ScreenSidebar` của màn Audit (màn này chưa có nội dung
  sidebar), khung chính chỉ còn danh sách event, "Xác minh chuỗi", "Xuất JSONL", "Báo cáo usage". State bộ lọc
  (`AuditDraft`, `filter.ts`) giữ nguyên. Sidebar thành lớp phủ (`useLayoutMode`, dưới 1 100 px) → đầu màn có nút "Bộ lọc (N)"
  mở sidebar; N đếm từ `AuditDraft`. Test phải sửa: `test/f13-audit-screen.test.tsx` (tìm nhóm "Bộ lọc" theo role, vị trí đổi
  không làm vỡ), `e2e/audit-policy-override.e2e.ts`; ảnh `vi/ja-audit.png` đổi ở G.
- `MemoryFilters` đang có bản sao cùng kiểu `.au-field`. A không gộp hai bản để giữ PR nhỏ; ghi lại để làm khi chạm Memory.
- Không đổi contracts, engine hay `service-audit`.
