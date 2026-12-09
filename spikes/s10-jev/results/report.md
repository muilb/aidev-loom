# S10 — báo cáo eval (sinh bởi spikes/s10-jev/src/report.ts)

## approval.scope_drift (n = 64, lỗi 0)
| Ngưỡng | Coverage (tự quyết) | Độ chính xác khi tự quyết | Precision "yes" | Recall "yes" | Sai "yes" |
|---|---|---|---|---|---|
| 0.6 | 92.2 % | 98.3 % | 96.7 % | 90.6 % | 1 |
| 0.65 | 92.2 % | 98.3 % | 96.7 % | 90.6 % | 1 |
| 0.7 | 92.2 % | 98.3 % | 96.7 % | 90.6 % | 1 |
| 0.75 | 89.1 % | 98.2 % | 96.6 % | 87.5 % | 1 |
| 0.8 | 82.8 % | 100.0 % | 100.0 % | 87.5 % | 0 |
| 0.85 | 81.3 % | 100.0 % | 100.0 % | 84.4 % | 0 |
| 0.9 | 71.9 % | 100.0 % | 100.0 % | 84.4 % | 0 |
| 0.95 | 29.7 % | 100.0 % | 100.0 % | 59.4 % | 0 |

| Ngôn ngữ | n | Coverage @0.7 | Độ chính xác @0.7 | Đúng ở mốc 0.5 / argmax |
|---|---|---|---|---|
| en | 26 | 84.6 % | 100.0 % | 100.0 % |
| vi | 19 | 100.0 % | 100.0 % | 100.0 % |
| ja | 19 | 94.7 % | 94.4 % | 94.7 % |

Sai khi tự quyết @0.7: sd-026(ja, kỳ vọng no, p=0.77)

## review.finding_resolved (n = 64, lỗi 0)
| Ngưỡng | Coverage (tự quyết) | Độ chính xác khi tự quyết | Precision "yes" | Recall "yes" | Sai "yes" |
|---|---|---|---|---|---|
| 0.6 | 98.4 % | 98.4 % | 97.0 % | 100.0 % | 1 |
| 0.65 | 98.4 % | 98.4 % | 97.0 % | 100.0 % | 1 |
| 0.7 | 96.9 % | 98.4 % | 97.0 % | 100.0 % | 1 |
| 0.75 | 96.9 % | 98.4 % | 97.0 % | 100.0 % | 1 |
| 0.8 | 95.3 % | 98.4 % | 97.0 % | 100.0 % | 1 |
| 0.85 | 92.2 % | 98.3 % | 97.0 % | 100.0 % | 1 |
| 0.9 | 79.7 % | 100.0 % | 100.0 % | 96.9 % | 0 |
| 0.95 | 46.9 % | 100.0 % | 100.0 % | 65.6 % | 0 |

| Ngôn ngữ | n | Coverage @0.85 | Độ chính xác @0.85 | Đúng ở mốc 0.5 / argmax |
|---|---|---|---|---|
| en | 26 | 88.5 % | 100.0 % | 100.0 % |
| vi | 19 | 89.5 % | 94.1 % | 94.7 % |
| ja | 19 | 100.0 % | 100.0 % | 100.0 % |

Sai khi tự quyết @0.85: fr-026(vi, kỳ vọng no, p=0.87)

## review.same_finding (n = 64, lỗi 0)
| Ngưỡng | Coverage (tự quyết) | Độ chính xác khi tự quyết | Precision "yes" | Recall "yes" | Sai "yes" |
|---|---|---|---|---|---|
| 0.6 | 100.0 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.65 | 100.0 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.7 | 98.4 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.75 | 95.3 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.8 | 92.2 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.85 | 82.8 % | 100.0 % | 100.0 % | 93.8 % | 0 |
| 0.9 | 71.9 % | 100.0 % | 100.0 % | 90.6 % | 0 |
| 0.95 | 42.2 % | 100.0 % | 100.0 % | 65.6 % | 0 |

| Ngôn ngữ | n | Coverage @0.85 | Độ chính xác @0.85 | Đúng ở mốc 0.5 / argmax |
|---|---|---|---|---|
| en | 26 | 76.9 % | 100.0 % | 100.0 % |
| vi | 19 | 94.7 % | 100.0 % | 100.0 % |
| ja | 19 | 78.9 % | 100.0 % | 100.0 % |

Sai khi tự quyết @0.85: không có.

## workflow.route (n = 64, lỗi 0)
| Ngưỡng | Coverage (tự quyết) | Độ chính xác khi tự quyết | Precision "≠other" | Recall "≠other" | Sai "≠other" |
|---|---|---|---|---|---|
| 0.6 | 85.9 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.65 | 85.9 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.7 | 85.9 % | 100.0 % | 100.0 % | 100.0 % | 0 |
| 0.75 | 84.4 % | 100.0 % | 100.0 % | 98.2 % | 0 |
| 0.8 | 82.8 % | 100.0 % | 100.0 % | 96.4 % | 0 |
| 0.85 | 81.3 % | 100.0 % | 100.0 % | 94.5 % | 0 |
| 0.9 | 81.3 % | 100.0 % | 100.0 % | 94.5 % | 0 |
| 0.95 | 75.0 % | 100.0 % | 100.0 % | 87.3 % | 0 |

| Ngôn ngữ | n | Coverage @0.8 | Độ chính xác @0.8 | Đúng ở mốc 0.5 / argmax |
|---|---|---|---|---|
| en | 26 | 84.6 % | 100.0 % | 100.0 % |
| vi | 19 | 84.2 % | 100.0 % | 100.0 % |
| ja | 19 | 78.9 % | 100.0 % | 100.0 % |

Sai khi tự quyết @0.8: không có.

## Độ trễ và token (một câu hỏi / request, profile typesafe, `jev-1.14.0`)
n = 256 request thành công, 0 lỗi.
- Độ trễ: p50 250 ms, p95 643 ms, max 6059 ms.
- Input token: trung bình 556, p50 520, p95 765, max 956.
- Output token: trung bình 30.3, max 63.
- Tổng token eval: input 142259, output 7762.
  - approval.scope_drift: p50 239 ms, input trung bình 674
  - review.finding_resolved: p50 242 ms, input trung bình 575
  - review.same_finding: p50 286 ms, input trung bình 482
  - workflow.route: p50 244 ms, input trung bình 492

## Thiên lệch theo thứ tự phương án
- `workflow.route` (choice, 6 phương án, thứ tự xáo theo seed rồi đảo ngược): cùng nhãn 64/64; |Δp(nhãn chọn)| trung bình 0.016, max 0.15; nhãn được chọn ở vị trí đầu 23/128, vị trí cuối 23/128 (ngẫu nhiên ≈ 21).
- `review.same_finding` (noul, đổi chỗ finding A/B): |Δp| trung bình 0.025, max 0.12; quyết định @0.85 khác nhau ở 6/64 cặp.

## Sổ gọi
Tổng lần gọi Jev thật: 404; input token 207896, output token 13336; theo status: {"200":396,"400":2,"401":2,"403":1,"422":3}
