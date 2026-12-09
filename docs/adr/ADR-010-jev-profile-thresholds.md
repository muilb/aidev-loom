# ADR-010 — Jev: profile mặc định, bản model ghim và ngưỡng ban đầu của điểm built-in
Trạng thái: proposed (rà lại 2026-12-09: thêm A9, E9)      Ngày: 2026-12-09

## Bối cảnh
F14 dùng Jev (TypeSafe) làm decision provider. Ngưỡng của điểm quyết định built-in là hằng số trong code, chỉ đổi bằng ADR kèm báo cáo eval (F14 R5, R20). Spike S10 (01 §9) đo profile `typesafe` bằng API thật; ghi chú và số liệu đầy đủ ở [docs/spikes/S10-jev.md](../spikes/S10-jev.md), báo cáo sinh tự động ở `spikes/s10-jev/results/report.md`.

Số liệu chính (model `jev-1.14.0`, dataset tổng hợp 64 ví dụ/điểm, 26 EN / 19 VI / 19 JA):
- Độ trễ p50 250 ms, p95 643 ms; ≈ 556 input token/câu hỏi (p95 765); output 20–61 token.
- Coverage / độ chính xác khi tự quyết:

| Điểm | @0.7 | @0.8 | @0.85 | @0.9 |
|---|---|---|---|---|
| `approval.scope_drift` | 92,2 % / 98,3 % (1 sai "yes", ca injection) | 82,8 % / 100 % | 81,3 % / 100 % | 71,9 % / 100 % |
| `review.finding_resolved` | 96,9 % / 98,4 % (1 sai "yes") | 95,3 % / 98,4 % | 92,2 % / 98,3 % (1 sai "yes") | 79,7 % / 100 % |
| `review.same_finding` | 98,4 % / 100 % | 92,2 % / 100 % | 82,8 % / 100 % | 71,9 % / 100 % |
| `workflow.route` | 85,9 % / 100 % | 82,8 % / 100 % | 81,3 % / 100 % | 81,3 % / 100 % |

- VI/JA không kém EN về độ chính xác; không thấy thiên lệch theo vị trí phương án.
- Giới hạn: dataset do AI viết, n nhỏ (cận trên 95 % tỉ lệ sai ≈ 5–6 % dù quan sát 0 sai).
- `aimlapi` chưa đo được (đang chờ Owner đặt `AIMLAPI_API_KEY`).

## Phương án

**A. Profile mặc định**
1. `typesafe` trực tiếp (`api.typesafe.ai/v1/systemone`).
   - Ưu: API gốc; đã xác nhận bằng fixture thật; có `GET /v1/models` kiểm khoá không tốn token; ghim được `jev-1.14.0`.
   - Nhược: thêm một nhà cung cấp (TypeSafe) nhận dữ liệu project.
2. `aimlapi` (`api.aimlapi.com/v1/decisions`).
   - Ưu: một tài khoản dùng chung nhiều model.
   - Nhược: chưa xác nhận contract/lỗi/độ trễ; thêm một bên trung gian nhận state; trạng thái khoá qua `/v1/models` chưa rõ.

**B. Ngưỡng ban đầu**
1. Một ngưỡng chung 0.8 cho mọi điểm (mặc định R5).
   - Ưu: đơn giản.
   - Nhược: `finding_resolved` @0.8 vẫn có 1 ca đánh dấu "đã xử lý" sai — đúng hướng rủi ro (finding bị ẩn khỏi vòng review sau).
2. Ngưỡng theo điểm, theo hướng rủi ro của từng điểm (R15), kèm chế độ `shadow` cho điểm review cho tới khi có dữ liệu thật.
   - Ưu: dùng đúng số liệu; điểm chỉ hiển thị được bật sớm.
   - Nhược: thêm hằng số; cần ADR mới khi chuyển `shadow → active`.
3. Ngưỡng 0.95 mọi điểm.
   - Ưu: gần như không sai.
   - Nhược: coverage 30–75 % → phần lớn quyết định rơi về người / mặc định, mất lợi ích.

## Quyết định
(Đề xuất — chờ Owner duyệt cùng lượt ADR Phase 2.)
- **Profile mặc định `typesafe`**, model ghim **`jev-1.14.0`** (alias `jev-latest` chỉ dùng trong playground R21). `aimlapi` là dự phòng, `verified: false` cho tới khi có fixture thật.
- **Ngưỡng ban đầu (phương án B2):**

| Điểm | Loại | Ngưỡng | Chế độ ban đầu | Lý do |
|---|---|---|---|---|
| `approval.scope_drift` | noul | **0.7** (badge cam khi p ≥ 0.7, "Đúng phạm vi" khi p ≤ 0.3 — giữ R13) | `active` | Chỉ hiển thị, không chặn; @0.7: coverage 92 %, chính xác 98 %; sai duy nhất là ca injection theo hướng "vượt phạm vi" (người duyệt xem kỹ hơn — vô hại). |
| `review.finding_resolved` | noul | **0.9** | `shadow` | Hướng rủi ro là "đã xử lý". @0.85 còn 1 ca sai (p = 0.87); @0.9: 0 sai, coverage 80 %, recall "đã xử lý" 97 %. |
| `review.same_finding` | noul | **0.85** | `shadow` | 0 sai ở mọi ngưỡng; giữ 0.85 (AC-14-12) vì đổi chỗ A/B làm quyết định @0.85 đổi ở 6/64 cặp sát biên. |
| `workflow.route` | choice (+ `other`) | **0.8** | `active` | Chỉ gợi ý chip (F02 R10); 0 sai; coverage 83 %; `other` luôn là không chắc. |
| `memory.*` (5 điểm) | — | chưa đặt | `shadow` (theo F14 §4.4) | Chưa có dataset (F15 chưa duyệt). |

- Chuyển `shadow → active` cho 2 điểm review: ADR mới, kèm eval trên dataset có thêm ví dụ từ dữ liệu thật (2–4 tuần shadow) và đạt: độ chính xác của nhãn rủi ro ≥ 98 % với coverage ≥ 70 %.
- **Ghi vết lỗi Jev (đề xuất A9):** không lưu nguyên body lỗi vào event, transcript hay log — 422 của TypeSafe chép lại `input`, tức có thể chứa state của project. Chỉ lưu `status`, `DecisionError.code`, `request-id` và tối đa 200 ký tự đầu của `message` sau khi đã che secret. Fixture lỗi trong repo (`decision-jev/test/fixtures/typesafe-422-*.json`) giữ body đầy đủ vì chỉ chứa input tổng hợp; fixture ghi từ dữ liệu thật phải làm sạch theo quy tắc này.
- **`scope_drift` chỉ hiển thị (E9):** không chặn hay tự duyệt dựa trên điểm này, vì injection trong diff lái được 2/4 ca thử.

## Hệ quả
- Có hằng số ngưỡng theo điểm trong code (kernel, phase 2–3) thay vì một ngưỡng chung; mỗi lần đổi bản model (`jev-1.14.0` → bản sau) phải chạy lại `evals/decisions/*.jsonl` (R20).
- Hai điểm review không tiết kiệm được gì cho tới khi chuyển `active` (vẫn tốn lần gọi trong ngân sách, F14 R19) — đổi lại tránh ẩn finding chưa sửa dựa trên dataset tổng hợp.
- Cái mất đi: không có đường dự phòng tự động sang `aimlapi` khi TypeSafe lỗi (cần Owner đặt khoá và đổi profile trong Settings).
- Dữ liệu project gửi tới TypeSafe khi project bật Jev (INV-17, mặc định tắt) — không đổi so với F14.
- Phụ thuộc các đề xuất đổi spec trong ghi chú S10 §6 (ghim bằng `response.model`, map 403/400 `max_tokens_exceeded`, giới hạn state theo token).
