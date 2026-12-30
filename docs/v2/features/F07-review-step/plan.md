# F07 — Bước `review` (review chéo): plan Phase 3 (approved, Owner duyệt khi gộp plan, 2026-12-30)

Liên quan: [spec F07](spec.md), [tasks](tasks.md), [ADR-003](../../../adr/ADR-003-reviewer-structured-output.md), 02 §3.5, §3.8, §4, §5b, §10.3.
Chạm `contracts`, lõi và package dịch vụ mức 2 → Owner duyệt khi gộp plan, 2026-12-30 (03 §3). Số đo lấy ngày 2026-12-30 trên
`int/p3-board` @ `6f447cd6`.

## 1. Tóm tắt

- **22 task**, mỗi task một PR dưới 400 dòng. 21 task làm được trên máy cloud; một task chạy thật với Claude và Codex cần máy Windows.
- **Mốc dùng được đầu tiên là M1** (T-07-01 … T-07-11): một workflow có bước `review` chạy từ đầu tới cuối, lỗi nặng thì quay về sửa, lặp mãi
  không đổi thì dừng. **M2** thêm giao diện và workflow có sẵn. **M3** thêm Jev, memory, chạy song song và chạy thật.
- Phần lớn nền đã có: vòng đời finding, feedback về bước sửa, thử lại khi sai schema, chọn reviewer khác model. Không thêm thư viện.
- Năm câu ở mục 9 **đã chốt ngày 2026-12-30**. Câu 1 và câu 5 liên quan M1.

| Mốc | Người dùng làm được gì | Task |
|---|---|---|
| M1 | Workflow của project dùng bước `review`; finding nặng quay về `code`; dừng khi kẹt | T-07-01 … T-07-11 |
| M2 | Thấy từng reviewer ở tab Kiểm tra, thấy reviewer nào được chọn ở Xem trước, có workflow sẵn để dùng | T-07-12 … T-07-16 |
| M3 | Jev gợi ý (chỉ ghi lại), memory cho reviewer, nhiều reviewer cùng lúc, chạy thật trên Windows | T-07-17 … T-07-22 |

## 2. Đã có, dùng lại

| Việc | Ở đâu |
|---|---|
| Tạo, mở lại, đóng finding; bỏ qua finding; đưa finding về bước sửa | `packages/services/review/src/findings/` |
| Gửi schema, kiểm lại, thử lại một lần kèm lỗi | `packages/steps/src/agent/output.ts` (`runWithSchema`) |
| Chọn agent theo chuỗi, `diversity`, dự phòng lúc chạy | `packages/services/agents/src/resolve.ts`, `kernel/src/runner/agent-fallback.ts` |
| Diff đã commit, bỏ nội dung file nhạy cảm, che khoá | `packages/engine-host/src/scope-diff.ts` |
| HEAD trước và sau bước sửa ("diff vòng này") | `kernel/src/runner/heads.ts` |
| Chạy tiếp từ một bước đứng trước, kèm ghi chú (dùng sau khi kẹt, R6) | `kernel/src/session/resume.ts` |
| Lý do `review_invalid`, `stuck`; hai điểm Jev `review.*` ở chế độ `shadow` | `contracts/src/session.ts`, `service-decisions/src/points.ts` |
| Tab Kiểm tra, danh sách finding, nút bỏ qua | `apps/ui/src/screens/sessions/checks/`, `session.findings` |

## 3. Chỗ hở so với spec

1. **Hai reviewer báo cùng một lỗi thì mất một lần báo.** Khoá của `finding_occurrences` là (finding, step run), nên dòng thứ hai bị bỏ;
   R5 cần mỗi reviewer một dòng. Sửa bằng migration riêng (mục 6).
2. **Mức nặng nhẹ bị ghi đè bởi lần báo sau.** AC-07-04 cần giữ mức cao hơn trong cùng một bước.
3. **Báo lại một finding đã gộp thì chỉ cộng vào bản đã gộp.** Phải đi theo `merged_into` tới finding được giữ.
4. **`agentSteps()` chỉ nhìn bước `agent`.** Khoảng 20 nơi dùng hàm này để tìm vai trò, `prompt_file`, nội dung cần tin cậy. Bước `review` phải có mặt
   ở những nơi đó, nếu không `criteria_file` và vai trò của reviewer không được kiểm.
5. **Snapshot giữ một agent cho mỗi vai trò.** Hai reviewer cùng vai trò `reviewer` cần hai agent khác nhau trong một bước.
6. **Số thứ tự lượt đếm từ các lượt đã ghi xong.** Hai lượt cùng lúc trong một bước sẽ trùng số và trùng tệp transcript, nên `parallel: true` cần
   sửa lõi. Task này để cuối; trước đó file khai `parallel: true` bị báo lỗi, không âm thầm chạy tuần tự.
7. **Codex từ chối schema (400) chưa có fixture.** AC-07-19 cần phân biệt với lỗi mạng.

## 4. Cách chạy một bước `review`

```
đọc commit cần review ─► đọc diff, context ở đúng commit đó
      ─► (Jev) finding nào có vẻ đã xử lý
      ─► từng reviewer: prompt ─► lượt read-only có schema ─► sai thì thử lại 1 lần
      ─► gộp finding ─► (Jev) cặp chưa chắc ─► so ngưỡng ─► passed / failed
lõi, trong transaction kết quả: ghi finding ─► xét kẹt ─► goto hoặc dừng
```

- Bước `review` **không ghi DB**. Nó đọc qua cổng mới `ctx.review` và trả finding trong `StepResult`, như bước `check`.
- `checkedSha` là HEAD lúc bước bắt đầu. Mọi thứ đưa vào prompt đọc ở commit này, không đọc working tree (AC-07-14).
- Finding trả về luôn là kết quả gộp của **mọi** reviewer. Một reviewer lỗi thì cả bước lỗi, và không finding nào bị đóng nhầm.
- Mỗi reviewer có agent riêng trong snapshot, khoá `<bước>#<thứ tự>`. Thứ tự chọn: implementer trước, rồi từng reviewer; reviewer sau phải khác
  model với implementer và với reviewer trước.

```ts
// contracts/src/review.ts — thêm một cổng vào StepGateways (step.ts); engine-host nối
export interface ReviewGateway {
  /** Commit được review (HEAD lúc bước bắt đầu) và commit gốc của session. */
  target(): Promise<{ checkedSha: string; baseSha: string; round: { from: string; to: string } | null }>;
  /** Diff đã cắt theo trần; file nhạy cảm chỉ có tên. */
  diff(from: string, to: string, maxChars: number, signal?: AbortSignalLike): Promise<{ text: string; truncated: boolean }>;
  /** File khớp mẫu ở `sha`, trong phạm vi đọc của project; `dropped` = file nhạy cảm bị bỏ. */
  files(sha: string, patterns: readonly string[], maxChars: number, signal?: AbortSignalLike):
    Promise<{ files: { path: string; text: string | null; chars: number }[]; dropped: string[] }>;
  /** Finding `open` / `reopened` của bước này, có id. */
  open(): readonly Finding[];
  /** Hàm thuần của `service-findings`: gộp, bỏ `ref` sai, so ngưỡng. */
  merge(reviews: readonly ReviewReport[], threshold: ReviewThreshold): ReviewMerge;
}
```

Output của bước theo spec §6. Chi tiết `with`, output và `ReviewMerge`: `contracts/src/review.ts` (T-07-01).

## 5. Module chạm tới và ai sửa file nào

| Module | Việc | Dòng thêm (ước) |
|---|---|---|
| `packages/contracts` | schema `with` và output của `review`; `ReviewGateway`; hàm liệt kê vai trò và prompt file cho cả `agent` và `review`; query `session.reviews` | 450 |
| `packages/adapters/store` | migration (số kế tiếp lúc gộp, dự kiến 013) | 40 |
| `packages/adapters/git` | đọc nhiều file theo mẫu ở một commit | 120 |
| `packages/services/findings` (**mới**, câu 1) | phần finding chuyển từ `service-review`; gộp, ngưỡng, xét kẹt, `session.reviews` | 283 chuyển + 405 |
| `packages/kernel` | chọn agent cho từng reviewer; dừng khi kẹt; số thứ tự lượt khi chạy song song | 170 |
| `packages/steps/src/review` (mới) | bước `review`: prompt, chạy, thử lại | 420 |
| `packages/services/workflow-catalog` | thay hàm tìm vai trò và prompt file bằng hàm chung của `contracts` | 0 |
| `packages/engine-host` | `review-source.ts` nối cổng | 180 |
| `packages/providers/provider-codex` | phân biệt lỗi schema bị từ chối | 40 |
| `apps/ui` | thẻ reviewer, chữ vi và ja | 350 |
| `workflows/` | workflow và prompt có sẵn (câu 2) | 90 |

**Trần dòng (không nâng trần nào):**

| Package | Hiện tại | Sau F07 | Cách giữ |
|---|---|---|---|
| `service-review` | 598 / 600 | ~320 / **400** (hạ trần) | tách phần finding ra (câu 1) |
| `service-findings` | — | ~690 / 800, đã gồm phần Jev của M3 | package mới, ADR-027. Chuyển 283 dòng; thêm gộp và ngưỡng 150, xét kẹt 40, `session.reviews` 100, mỗi reviewer một lần báo 25, phần Jev 90 |
| `kernel` | 7 867 / 9 000 | ~8 040 | còn chỗ |
| `service-workflow-catalog` | 990 / 1 000 | F07 thêm 0 dòng | luật kiểm mới và khai báo `review` đều ở `contracts`. Trước T-05-18 thì F07 cộng F05 lên khoảng 994; T-05-18 vào trước nên chỉ còn phần của F05, trần và chỗ trống do plan F05 lo |
| `service-decisions` | 845 / 900 | 845 | không sửa, nếu Owner chọn A ở câu 3 |
| `service-views` | 1 393 / 1 400 | 1 393 | `session.reviews` đặt ở `service-findings`, không mở rộng `session.checks` |

**Chia file với F05 (editor workflow, Máy mạnh làm):**

| File | Ai sửa |
|---|---|
| Bảng loại bước, dòng khai báo `review` | F07 (T-07-09), thêm vào chỗ mới ở `contracts` sau khi T-05-18 dời bảng |
| `contracts/src/review*.ts` (schema `with` của `review`) | F07 (T-07-01) |
| Phần còn lại của `service-workflow-catalog`, kể cả tách package nếu F05 cần | F05 |
| Form sửa bước `review` trong editor | F05, chỉ đọc schema của T-07-01 |

T-05-18 vào trước T-07-01 (Duet chốt ở #748), nên dòng `review` chỉ thêm một lần.

## 6. Dữ liệu

**Migration dự kiến 013** (`013_review.ts`; lấy số kế tiếp lúc gộp, vì 011 thuộc F10 và 012 thuộc F17): dựng lại `finding_occurrences`, thêm cột `reporter TEXT NOT NULL DEFAULT ''`, khoá mới
`(finding_id, step_run_id, reporter)`. `reporter` là khoá của reviewer trong bước; check và policy để rỗng. Dữ liệu cũ chép nguyên.
Không cột nào khác đổi: `merged_into`, `resolved_by`, `checked_sha` đã có từ migration 003.

**ADR-027** viết trong PR của T-07-03, chỉ nói việc tách package.

## 7. Quyết định trong plan (không cần Owner chọn)

- Diff và `context.files` dùng chung danh sách nhạy cảm và cách che khoá của `scope-diff.ts`: file nhạy cảm chỉ có tên.
- Trần: diff toàn bộ 200 000 ký tự, `context` 60 000 (theo spec); diff vòng này 60 000. Phần bị cắt có ghi "[đã cắt]".
- Kẹt chỉ xét khi bước **trượt ngưỡng** hai lần liên tiếp với cùng tập finding còn mở. Finding nhẹ còn lại khi bước đã đạt không tính là kẹt.
- Sau khi kẹt, session chạy tiếp được: người dùng bỏ qua finding rồi chạy lại bước `review`, hoặc chọn chạy lại từ `code` kèm ghi chú. Cả hai cách
  này đã có trong lõi. Sửa tay trong worktree rồi chạy lại `review` thì chưa được: lõi đòi HEAD đúng commit engine đã ghi (02 §2.5), F07 không đổi
  luật đó.
- Jev (nếu Q-F07-3 chọn A): 10 lần mỗi vòng dùng cho finding cần hỏi "đã xử lý chưa" trước, còn lại mới hỏi cặp trùng; finding nặng hỏi trước. Phần
  vượt 10 coi như Jev không chắc. Chạm hạn 50 lần mỗi session thì bước chạy như Jev tắt (AC-07-09), lý do `budget` ghi trong bảng `decisions` như
  mọi câu hỏi hết hạn hiện nay.
- Hàng `review` trong bảng bước ở màn Workflows thuộc F07 (T-07-14). F05 chỉ làm ô soạn.
- F05 chạy thử bằng bước giả: bước review giả khi trượt trả cùng một finding để thấy được `stuck` (F05 làm, sau T-07-11).
- Luật "bước `review` cần vai trò gốc `reviewer`" (02 §3.8 quy tắc 8) kiểm ở `validateWorkflow`, nên áp cho mọi nơi nạp file (AC-12-22).

## 8. Rủi ro

| Rủi ro | Cách giảm |
|---|---|
| Sót một nơi dùng `agentSteps()`, làm `criteria_file` của repo không qua bước tin cậy | T-07-02 đổi hết một lượt, có test: đổi `criteria_file` thì phải tin cậy lại |
| Tách package làm vỡ transaction ghi finding | T-07-03 chỉ di chuyển code; test cũ chạy nguyên |
| Reviewer tốn nhiều token (diff 200 000 ký tự mỗi vòng) | tính vào ngân sách session như mọi lượt; T-07-22 đo chi phí thật |
| Máy chỉ đăng nhập một hãng, không có reviewer khác model | báo rõ lúc tạo session (AC-07-11); Xem trước ghi lý do từng mục bị bỏ (AC-07-10) |
| Ngưỡng Jev không đúng với dữ liệu thật | hai điểm giữ `shadow`; đổi sang `active` cần ADR kèm báo cáo eval (F14 R20) |

## 9. Các câu đã chốt

Cả năm câu theo **A**. Owner chọn Q-F07-1, 2, 3, 5 ngày 2026-12-30; Q-F07-4 theo đề xuất của plan, không hỏi riêng.

| Câu | Hỏi | Các cách | Đề xuất và lý do | Chặn |
|---|---|---|---|---|
| **Q-F07-1** | `service-review` còn 2 dòng trống. Lấy chỗ ở đâu? | **A.** Tách phần finding thành `service-findings` (trần 800), hạ trần `service-review` từ 600 xuống 400. **B.** Tách phần duyệt ra, giữ finding ở lại | **Owner chọn 2026-12-30:** **A.** Hai phần hiện không gọi nhau. F07 chỉ thêm vào phần finding, nên phần duyệt không bị đụng tới | T-07-03 trở đi |
| **Q-F07-2** | Workflow có sẵn nào dùng bước `review`? | **A.** Thêm `implement-review`, giữ nguyên `implement`. **B.** Thêm bước `review` vào `implement`. **C.** Không có sẵn, dev tự khai trong project | **Owner chọn 2026-12-30:** **A.** `implement` đang chạy tốt với một model; B làm mọi session tốn thêm token, và máy chỉ có một model sẽ không tạo được session | T-07-15 |
| **Q-F07-3** | Hỏi Jev từng finding hay gộp một lần gửi? Spec R5, R9 ghi "một request" | **A.** Mỗi finding hoặc mỗi cặp một lần hỏi, tối đa 10 lần mỗi vòng review tính chung cả hai loại câu; sửa spec. **B.** Gộp một lần gửi như spec, thêm khoảng 60 dòng vào `service-decisions` | **Owner chọn 2026-12-30:** **A.** Ngưỡng 0,85 và 0,9 đo trên từng câu riêng, gộp lại thì phải đo lại. A không sửa `service-decisions` (845 / 900). Đổi lại, tốn nhiều lần gọi hơn trong hạn 50 lần mỗi session | T-07-17, T-07-18 |
| **Q-F07-4** | Khi Jev được phép tự đánh dấu "có vẻ đã xử lý", nhãn hiện lúc nào? | **A.** Ghi cùng kết quả của bước; nhãn thấy sau khi review xong. **B.** Ghi ngay trước khi reviewer chạy; nhãn thấy trong lúc chờ | **Theo đề xuất của plan, Owner duyệt khi gộp plan, không hỏi riêng:** **A.** Giữ quy tắc mọi kết quả bước ghi trong một transaction. Hiện Jev chỉ ghi lại để đo, chưa đánh dấu gì, nên chưa ai thấy khác biệt | T-07-17 |
| **Q-F07-5** | Một bước tối đa mấy reviewer? Spec không ghi | **A.** 3. **B.** 5 | **Owner chọn 2026-12-30:** **A.** Mỗi reviewer phải khác model nhau, thêm một reviewer là thêm một lượt đọc cả diff. Nâng sau dễ hơn hạ | T-07-01 |

**T-07-22 chạy thật** hai session trên Windows với tài khoản Claude và Codex (tốn token), sau khi M2 xong: **Chưa chọn, hỏi khi tới lúc thử.**
