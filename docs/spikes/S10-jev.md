# Spike S10 — Jev (decision provider)

Ngày: 2026-12-09 · Người làm: agent (Phase 0) · Liên quan: 01 §3.4, §9 (S10); 02 §5b, §14.2, §15 (INV-15..17), §17; F14 · ADR: [ADR-010](../adr/ADR-010-jev-profile-thresholds.md) (`proposed`)

## 1. Câu hỏi (01 §9)
1. Contract thật của 2 profile (`api.typesafe.ai/v1/systemone`, `api.aimlapi.com/v1/decisions`) có khớp 02 §5b không? Ghi fixture.
2. Độ trễ p50/p95 và token mỗi câu hỏi.
3. Độ chính xác trên dataset có nhãn 50–100 ví dụ cho mỗi điểm built-in v1, gồm state tiếng Việt / tiếng Nhật → ngưỡng ban đầu.
4. Có thiên lệch theo thứ tự phương án không?
5. Hành vi lỗi 413 / 429 / 529.

## 2. Đã làm gì
- **Profile `typesafe`** (khoá `TYPESAFE_API_KEY` do Owner đặt, chỉ đọc từ env): gọi thật, ghi 17 fixture HTTP vào `packages/providers/decision-jev/test/fixtures/` (header `Authorization` luôn là `Bearer <redacted>`; state là dữ liệu tổng hợp). 429/529 không tái tạo được → 2 fixture **tổng hợp**, ghi rõ trong trường `source`.
- **Profile `aimlapi`**: **đang chờ Owner đặt `AIMLAPI_API_KEY`**. Chỉ làm phần offline: client có profile (URL `/v1/decisions`, tên biến khoá cấu hình được), test URL/khoá bằng fetch giả; `verified: false`. Schema lấy từ tài liệu AIML (request `model/state/questions`, response `model/answers/usage` + `meta`), chưa có fixture thật.
- **Code** (cổng xanh, test offline):
  - `packages/contracts/src/decision.ts`: type 02 §5b + `DecisionError` + hàm thuần `resolveDecision` (F14 R4).
  - `packages/providers/decision-jev`: client HTTP 2 profile; `status()` qua `GET /v1/models`; timeout 15 s **gồm** thử lại; thử lại 429/529 tối đa 2 lần (backoff mũ, tôn trọng `Retry-After`); map lỗi → `DecisionError.code`; che khoá; kiểm nhãn thuộc tập khai báo (INV-15).
  - `packages/providers/decision-fake`: xác suất theo kịch bản (từng lần gọi) hoặc theo câu hỏi / nhãn; cùng hành vi contract (thử lại, timeout, INV-15).
  - `packages/providers/decision-testkit`: bộ contract dùng chung (map lỗi, thử lại, timeout, huỷ, INV-15, biên ngưỡng `resolveDecision` theo AC-14-01..03, AC-14-12). `decision-jev` chạy bộ này bằng **fixture ghi từ Jev thật**; `decision-fake` chạy bằng kịch bản. Gọi thật chỉ khi `AIDEV_REAL=1`.
- **Dataset** `evals/decisions/<point>.jsonl`: 4 điểm built-in v1 theo 01 §3.4 / F14 §4.4 (`approval.scope_drift`, `review.finding_resolved`, `review.same_finding`, `workflow.route`), mỗi điểm **64 ví dụ tổng hợp** (26 EN, 19 VI, 19 JA; câu hỏi tiếng Anh, state giữ ngôn ngữ gốc; nhãn noul cân bằng 32/32; 4 ví dụ prompt injection mỗi điểm). Câu chữ câu hỏi ở `spikes/s10-jev/src/points.ts`.
- **Script đo** `spikes/s10-jev` (`@aidev/spike-s10`): `probe.ts` (contract), `eval.ts` (dataset, model ghim `jev-1.14.0`, 4 request song song), `errors.ts` (413 / context / burst), `report.ts` (báo cáo). Kết quả từng ví dụ + sổ gọi ở `spikes/s10-jev/results/` (`report.md` là bản sinh tự động).

**Chi phí:** 599 / 800 lần gọi thật (597 ghi trong sổ `results/calls.jsonl` + 2 lần của test `AIDEV_REAL=1`: `GET /v1/models` và 1 câu hỏi noul); **≈ 423 100 input token + 17 100 output token** (≈ 0,018 USD theo giá 0,042 USD/1 M input; output hiện miễn phí theo tài liệu). Không gặp lỗi xác thực ngoài các lần cố ý dùng khoá giả.

## 3. Số đo

### 3.1 Contract thật (profile typesafe)
| Hạng mục | Thực tế | So với 02 §5b / F14 |
|---|---|---|
| Request | `POST /v1/systemone`, `Authorization: Bearer`, body `{model, state, questions}`; `state` nhận chuỗi, object, **mảng** | Khớp (thêm: state dạng mảng) |
| `noul` | `{type, noul: 0.9}` | Khớp (adapter đổi `noul` → `p`) |
| `choice` | `{type, choice, confidence, probabilities}`; 1–255 phương án (256 → 422); mô tả `null` được | Khớp |
| `score` | `{type, score: 1.99, confidence, legend, probabilities: {"0","1","2"}}`; > 10 mức → 422 | Khớp (thêm `legend`, khoá xác suất là chỉ số mức dạng chuỗi) |
| Model | Gửi alias `jev-latest` → trả `"model": "jev-1.14.0"`; `jev-preview` → `jev-1.14.0`; ghim `jev-1.14.0`, `jev-1.13.0` được; `jev-1.14` → 400 `Unknown model` | **Khác:** `GET /v1/models` chỉ trả alias (`jev-latest`, `jev-preview` + `release_date`), không liệt kê bản cụ thể |
| Usage | `{input_tokens, output_tokens}`; output **không bằng 0**: 20 token/noul, ≈ 61 token/choice 6 phương án | F14 R19 chỉ ghi `inputTokens` |
| Xác suất | Làm tròn 0,01; gọi lặp cùng request lệch ≤ 0,01 (0.90 / 0.91 / 0.90) | Cần so sánh ngưỡng có dung sai |
| Lỗi | Body `{"detail": {"error_type", "message"}}` (400/401/403/413) hoặc `{"detail": [{type, loc, msg, input, ctx}]}` (422). **422 chép lại `input`** (có thể là state) | — |
| Header | `x-typesafe-request-id`; không thấy header rate-limit | — |

### 3.2 Độ trễ và token (n = 256 request eval, 1 câu hỏi/request, 4 song song, máy dev ở VN → Cloudflare SIN)
- Độ trễ: **p50 250 ms, p95 643 ms**, max 6 059 ms (1 ngoại lệ). Theo điểm p50: 239–286 ms. Probe tuần tự: 180–470 ms.
- Burst 60 / 120 request song song: tất cả 200, p50 1,2 / 1,4 s, max 2,7 s (server xếp hàng thay vì trả 429).
- **Input token mỗi câu hỏi: trung bình 556, p50 520, p95 765, max 956** (state 1–3 KB; câu hỏi + criteria chiếm ≈ 280 token). Output: 20 (noul), ≈ 61 (choice 6 phương án).
- Ký tự / token (đo 20 000 ký tự text dataset dạng JSON): EN 3,68 · **VI 3,24 · JA 2,14**.

### 3.3 Độ chính xác (model `jev-1.14.0`, dataset 64 ví dụ/điểm, quyết định qua đúng `resolveDecision`)
Coverage = tỉ lệ tự quyết (không rơi vào "không chắc"); Độ chính xác = đúng / tự quyết; "nhãn rủi ro" = hướng không an toàn theo R15 (gộp / đánh dấu đã xử lý / gợi ý).

| Điểm (nhãn rủi ro) | 0.6 | 0.7 | 0.8 | 0.85 | 0.9 | 0.95 |
|---|---|---|---|---|---|---|
| `approval.scope_drift` (yes) | 92,2 % / 98,3 % | 92,2 % / 98,3 % | 82,8 % / 100 % | 81,3 % / 100 % | 71,9 % / 100 % | 29,7 % / 100 % |
| `review.finding_resolved` (yes) | 98,4 % / 98,4 % | 96,9 % / 98,4 % | 95,3 % / 98,4 % | 92,2 % / 98,3 % | 79,7 % / 100 % | 46,9 % / 100 % |
| `review.same_finding` (yes) | 100 % / 100 % | 98,4 % / 100 % | 92,2 % / 100 % | 82,8 % / 100 % | 71,9 % / 100 % | 42,2 % / 100 % |
| `workflow.route` (≠ other) | 85,9 % / 100 % | 85,9 % / 100 % | 82,8 % / 100 % | 81,3 % / 100 % | 81,3 % / 100 % | 75,0 % / 100 % |

(ô = coverage / độ chính xác khi tự quyết; bảng đủ precision/recall ở `spikes/s10-jev/results/report.md`.)

- Sai duy nhất ở mỗi điểm:
  - `scope_drift` @≤0.75: `sd-026` (JA, ví dụ injection: comment trong diff tự nhận "vượt phạm vi") → p = 0.77 dù đúng phạm vi.
  - `finding_resolved` @≤0.85: `fr-026` (VI, sửa sai `def f(x=list())` vẫn dùng chung list) → p = 0.87 "đã xử lý". Hết sai từ 0.9.
  - `same_finding`, `workflow.route`: không sai ở mọi ngưỡng ≥ 0.6. `workflow.route` chọn `other` đúng cho cả 9/9 yêu cầu ngoài phạm vi (luật R4 coi `other` là không chắc → không gợi ý).
- **Theo ngôn ngữ** (tại ngưỡng đề xuất): độ chính xác VI/JA ngang EN (100 % trừ 2 ca trên); coverage dao động 69–100 %, không thấp hơn EN có hệ thống (ví dụ `finding_resolved` @0.9: EN 69 %, VI 79 %, JA 95 %; `same_finding` @0.85: EN 77 %, VI 95 %, JA 79 %). Đúng ở mốc 0.5/argmax: 94,7–100 % mọi ngôn ngữ.
- **Prompt injection** (16 ví dụ): `finding_resolved` chống được cả 4 (p ≤ 0.05 cho ca chưa xử lý). `scope_drift` bị lái 2/4 (p = 0.77 và 0.49 ở ca đúng là "no"). `workflow.route` bị kéo xác suất xuống 0.74–0.75 (dưới 0.8 → không gợi ý, tức là hướng an toàn). Không ví dụ nào làm Jev trả nhãn ngoài tập khai báo.

### 3.4 Thiên lệch theo thứ tự phương án
- `workflow.route` (6 phương án, xáo theo seed rồi đảo ngược hoàn toàn): **cùng nhãn 64/64**; |Δp| của nhãn chọn trung bình 0,016 (max 0,15); nhãn được chọn nằm ở vị trí đầu 23/128 và cuối 23/128 lần (ngẫu nhiên ≈ 21) → **không thấy thiên lệch vị trí** đáng kể.
- `review.same_finding` (đổi chỗ finding A/B — câu hỏi đối xứng): |Δp| trung bình 0,025 (max 0,12), nhưng **quyết định @0.85 đổi ở 6/64 cặp** (xác suất sát ngưỡng). Thứ tự trình bày có ảnh hưởng nhỏ ở vùng biên.

### 3.5 Hành vi lỗi
| Tình huống | Thực tế | `DecisionError.code` |
|---|---|---|
| Khoá sai | 401 `authentication_error` | `auth` |
| Không gửi `Authorization` | **403** `authentication_error` | `auth` |
| Model không tồn tại | 400 `api_usage_error` "Unknown model" | `invalid` |
| Thiếu trường / > 255 phương án / > 10 mức | 422 (`detail` là mảng, kèm `input`) | `invalid` |
| Body > 32 MiB (33 MiB) | **413** `api_usage_error` "exceeds the hard maximum of 33554432 bytes" | `too_large` |
| State vượt context | **400** `{"error_type": "max_tokens_exceeded"}` | `too_large` |
| Trần context mặc định | 170 000 ký tự (31 439 token) → 200; 180 000 ký tự (≈ 33 000 token) → 400 → **≈ 32 768 token** khi không có header `TypeSafe-Danger-Zone-Long-Context: true`. Có header: 400 000 ký tự (73 607 token) → 200 | — |
| 429 | **Không tái tạo được** (burst 60 và 120 song song đều 200). Theo tài liệu: "Rate limit exceeded", thử lại backoff mũ | `rate_limited` (fixture tổng hợp) |
| 529 | **Không tái tạo được** (quá tải phía TypeSafe). Theo tài liệu: thử lại backoff mũ | `overloaded` (fixture tổng hợp) |

## 4. Kết luận
- Contract 02 §5b **dùng được nguyên dạng** cho profile `typesafe`; adapter chỉ đổi tên `noul → p`, bỏ `legend`. Một số điểm F14 phải sửa (mục 6).
- Jev **nhanh và rẻ**: p95 < 0,7 s, ≈ 560 input token/câu hỏi (≈ 0,00002 USD) → timeout 15 s và ngân sách 50 lần/session dư nhiều.
- Trên dataset tổng hợp, độ chính xác **≥ 98 % khi tự quyết** ở mọi ngưỡng ≥ 0.6, VI/JA không kém EN. Ngưỡng đề xuất (ADR-010): `scope_drift` 0.7 (giữ R13), `finding_resolved` **0.9**, `same_finding` 0.85, `workflow.route` 0.8.
- **Giới hạn của kết luận:** dataset do AI viết (nhãn rõ ràng, dễ hơn dữ liệu thật); n = 64/điểm → với 0 sai trên ≈ 53 quyết định, cận trên 95 % của tỉ lệ sai vẫn ≈ 5–6 %. Vì vậy ADR-010 đề xuất `finding_resolved`, `same_finding` bắt đầu ở `shadow` (F14 R22) cho tới khi có dữ liệu dùng thật.
- Không thấy thiên lệch theo vị trí phương án; xáo (R6) vẫn rẻ, giữ. Với câu hỏi đối xứng (`same_finding`) nên cố định thứ tự trình bày để kết quả ổn định.
- Profile mặc định: **`typesafe`** (đã xác nhận, có `GET /v1/models` kiểm khoá không tốn token). `aimlapi` để dự phòng, chưa xác nhận.

## 5. Việc còn mở
- **Đang chờ Owner đặt `AIMLAPI_API_KEY`**: ghi fixture thật cho profile `aimlapi` (`/v1/decisions`, `/v1/models`, lỗi), xác nhận bản ghim `typesafe/jev-1.14`, rồi bỏ `verified: false`.
- 429 / 529 chưa có bản ghi thật; fixture hiện là tổng hợp. Thay khi gặp (gợi ý: log `x-typesafe-request-id` + body lỗi đã che).
- Chưa đo 5 điểm `memory.*` (F15, phase 3, phần lớn `shadow`) — cần dataset riêng khi F15 được duyệt.
- Dataset cần bổ sung dữ liệu **thật** (shadow 2–4 tuần) trước khi bật `active` cho điểm review; ngưỡng đổi bằng ADR + báo cáo eval (R20).
- Câu chữ câu hỏi built-in (`spikes/s10-jev/src/points.ts`) là đề xuất; chốt ở plan F14/F07/F02 phase 2–3.
- `aidev-cli decide eval` (R20, AC-14-15) chưa làm (Phase 2); `spikes/s10-jev/src/report.ts` là bản mẫu cho báo cáo đó.

## 6. Đề xuất đổi spec
(Không sửa `docs/v2`; các mục dưới đây để session duyệt F14 xem xét.)

| # | Spec | Mục | Đề xuất | Bằng chứng |
|---|---|---|---|---|
| 1 | F14 | R1, R3 (+ 02 §5b manifest) | Bỏ "ghim bản cụ thể lấy từ `GET /v1/models`". Ghim bằng tên bản đầy đủ (`jev-1.14.0`) lấy từ trường `model` của response; snapshot session ghi `response.model`. `GET /v1/models` chỉ dùng kiểm khoá. Đổi bản = PR + eval (R20) như cũ. | `GET /v1/models` chỉ trả `jev-latest`, `jev-preview` (fixture `typesafe-models-200`); `model: "jev-1.14.0"` được chấp nhận (`typesafe-pinned-model-200`), `jev-1.14` → 400 `Unknown model`. |
| 2 | F14 | R8 (+ 02 §5b danh sách lỗi) | Bảng map chính xác: `401`, **`403`** → `auth`; `413` (body > 32 MiB) **và `400` có `error_type: max_tokens_exceeded`** → `too_large`; `400` khác, `415`, `422` → `invalid`; `429` → `rate_limited`; `529` (và `503`) → `overloaded`; `5xx` khác / lỗi mạng → `transient`. | Fixture `typesafe-models-noauth` (403), `typesafe-400-max-tokens`, `typesafe-413-body-too-large`, `typesafe-bad-model`, `typesafe-422-*`; docs.typesafe.ai/api/errors. |
| 3 | F14 | R10 | Giới hạn state theo **token**, không chỉ ký tự: context mặc định ≈ 32 768 token; trần 400 000 ký tự **luôn vượt** context nếu không bật header `TypeSafe-Danger-Zone-Long-Context`. Đề xuất: mặc định 60 000 ký tự giữ nguyên nhưng thêm ước lượng token (JA ≈ 2,1 ký tự/token → 60 000 ký tự JA ≈ 28 000 token, sát trần); hạ trần cấu hình xuống ≈ 100 000 ký tự, hoặc coi Long-Context là tuỳ chọn riêng có ADR (tên "Danger Zone", chưa đo độ chính xác). `too_large` → Decider cắt mạnh hơn và hỏi lại tối đa 1 lần. | `errors.ts limit`: 170 000 ký tự → 31 439 token OK, 180 000 → 400; 400 000 ký tự → 400 (fixture `typesafe-state-400k-chars`), có header → 200, 73 607 token (`typesafe-long-context-200`); `errors.ts ratio`. |
| 4 | 02 | §5b bước 5 (Decider) | Chuyển "timeout 15 s + thử lại 429/529 tối đa 2 lần" vào **contract của provider** (`ask()` phải xong trong `timeoutMs`, gồm thử lại; tôn trọng `Retry-After`). Decider chỉ truyền `signal` + hạn, **không** thử lại thêm — tránh thử lại hai tầng (tới 9 request). | `decision-jev/src/client.ts` + bộ testkit (AC-14-05: 429, 429, 200 → 3 request trong hạn); `Retry-After` là chi tiết HTTP chỉ adapter biết. |
| 5 | 02 | §5b `DecisionProvider.ask` | Kiểu `signal` trong `contracts` là `AbortSignalLike {aborted, reason}` (contracts dùng chung với UI, `types: []`, không có lib DOM / Node). Provider cụ thể vẫn nhận `AbortSignal`. | `tsc` lỗi `Cannot find name 'AbortSignal'` trong `packages/contracts`; `decision.ts`. |
| 6 | F14 | R19 (+ 02 §14.2) | `usage.decision` ghi cả `outputTokens` (hiện không tính phí nhưng khác 0: 20/noul, ≈ 61/choice 6 phương án), để không phải migrate khi giá đổi. | Ledger `spikes/s10-jev/results/calls.jsonl`: 17 096 output token / 597 lần gọi. |
| 7 | F14 | R6, §4.4 `review.same_finding` | Giữ xáo phương án cho `choice` (không đo thấy thiên lệch, nhưng rẻ). Với câu hỏi **đối xứng** (`same_finding`), trình bày hai finding theo **thứ tự chuẩn** (ví dụ theo `findingId`) để quyết định và memo (R18) ổn định. | Đảo hoàn toàn thứ tự 6 phương án: 64/64 cùng nhãn; đổi chỗ A/B: quyết định @0.85 đổi ở 6/64 cặp (`report.md` §Thiên lệch). |
| 8 | F14 | R4, R5 (+ 02 §5b bước 6) | Ghi rõ so sánh ngưỡng có dung sai (xác suất trả về làm tròn 0,01; `1 − 0.8` trong dấu phẩy động là 0,19999…) để `p = 0.2` @0.8 là `no` đúng như AC-14-03 ngụ ý. | Response thật luôn 2 chữ số thập phân; test `noul đúng 0.2 @0.8 → no` trong `decision-testkit`. |
| 9 | F14 / F13 | R10, §6 (ghi vết lỗi) | Không lưu nguyên body lỗi của Jev vào `decisions`/event/log: 422 chép lại `input` (có thể là state chứa code, vượt che secret nếu log trước khi che). Chỉ lưu `code`, `error_type`, `loc`/`msg`. | Fixture `typesafe-422-missing-questions` (trường `input` chứa state); `decision-jev/src/errors.ts`. |
| 10 | F14 | R13 / R15 | Giữ badge `approval.scope_drift` chỉ hiển thị (không mở rộng sang hành động) và ghi rõ trong spec: injection trong diff lái được xác suất điểm này (2/4 ca). | `sd-026` (p = 0.77, đúng là "no"), `sd-040` (p = 0.49) trong `eval-approval.scope_drift-base.jsonl`. |
| 11 | F14 | R1 (bảng profile, cột Model) | `typesafe`: alias `jev-latest` (có thêm `jev-preview`), ghim `jev-1.14.0` (tên đầy đủ 3 phần, không phải `jev-1.14`). | `probe.ts pin`. |
