# Bảng thuật ngữ VI / JA / EN

> Trạng thái: **approved** — Owner (Lê Bá Mùi) tự duyệt phần tiếng Nhật ngày 2026-12-15 (chat Claude Duet), thay cho
> người dùng tiếng Nhật do Owner chỉ định (F12 §8; README phase1 §4 làn 2). Sai sót phát hiện sau sửa bằng PR thường.
> Bản nháp: T-12-11, 2026-12-09.

Bảng này là nguồn chuẩn cho chuỗi giao diện trong `apps/ui/src/locales/<lang>/<ns>.json`. Viết chuỗi mới thì tra
bảng trước; thuật ngữ chưa có thì thêm vào đây trong cùng PR.

## Quy ước

- **EN** = cách gọi trong spec / mã nguồn và đoạn khoá i18n (khoá chuỗi tiếng Anh, camelCase — 01 §8, NFR-10).
  Ví dụ `f16:screen.needsYou`.
- **VI** giữ từ mượn như spec đang dùng (session, workflow, project, provider, model, token, slot, branch, commit…);
  chỉ dịch khi spec đã dùng từ Việt (bước, lượt, cần bạn, tin cậy, thanh trạng thái…).
- **JA** dùng katakana cho từ mượn quen thuộc với lập trình viên Nhật, kanji cho khái niệm có từ chuẩn (承認, 予算,
  信頼, 監査); thuật ngữ Windows theo bản Windows tiếng Nhật (ví dụ khay hệ thống = 通知領域).
- Tên riêng giữ nguyên ở mọi ngôn ngữ: **aidev**, **Claude**, **Codex**, **Jev**, **Git**, **GitHub**.
- Ngày giờ, số: định dạng theo locale bằng `Intl` (`vi-VN`, `ja-JP`), không ghép chuỗi tay (NFR-10).
- Một khái niệm một từ: không dùng "phiên" ở chỗ này, "session" ở chỗ khác.

## 1. Khái niệm chung

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| session | session | セッション | Một lần chạy workflow (02 §2) |
| workflow | workflow | ワークフロー | |
| parameter | tham số | パラメーター | `params` của workflow (02 §3.4); form tham số = F02 R4 |
| step | bước | ステップ | `step` trong DSL; "dải bước" = step strip (F03) |
| step run | lần chạy bước | ステップ実行 | |
| iteration / round | vòng | ラウンド | Vòng review / sửa (F03) |
| chat | chat | チャット | Session dùng workflow `chat` (F04) |
| turn | lượt | ターン | Một lượt hỏi–đáp với agent |
| stop turn | Dừng lượt | ターンを停止 | Nút ở F04 |
| partial text | chữ dở | 書きかけの回答 | Câu trả lời đang viết, hiện dần (F03 R4c); chỉ để hiển thị, không lưu |
| interrupted (partial text) | Bị ngắt — phần này không được lưu | 中断されました — この部分は保存されていません | Nhãn chữ dở của lượt dừng / lỗi giữa chừng (F03 R4c, `f03:transcript.partial.interrupted`); khác trạng thái session "Bị gián đoạn" |
| project | project | プロジェクト | Thư mục repo đã đăng ký (F12) |
| needs you | Cần bạn | 要対応 | Màn + badge việc chờ người (F16 R6) |
| trust (project) | tin cậy | 信頼 | "Tin cậy project" → プロジェクトを信頼する (F12 R2) |
| agent | agent | エージェント | |
| provider | provider | プロバイダー | Claude, Codex (01 §3.3) |
| model | model | モデル | |
| role | vai trò | ロール | |
| implementer | người thực hiện | 実装担当 | Vai trò agent ghi code |
| reviewer | người review | レビュー担当 | Vai trò agent review |
| budget | budget | 予算 | "budget token" → トークン予算 |
| token | token | トークン | |
| usage | lượng dùng | 使用量 | |
| slot | slot | スロット | Số session chạy song song (02 §14) |
| request (ô yêu cầu) | yêu cầu | 依頼内容 | Ô nhập của Session mới (F02) |
| transcript | hội thoại | 会話 | Tab "Hội thoại" (F03) |
| approval | duyệt | 承認 | F09 (Phase 2) |
| policy violation | vi phạm policy | ポリシー違反 | Bảng trên thẻ duyệt (F08 R10); quy tắc heuristic ghi "có thể sai" / 誤検知の可能性 |
| concern (approval card) | vấn đề | 問題 | dòng lý do cạnh nút Duyệt (F09 R15): check trượt 失敗, kết quả ở commit cũ 古いコミットの結果, finding mở 未解決の指摘; T-09-18, **JA: Cần Owner duyệt** |
| input (chờ nhập) | nhập liệu | 入力 | F09 (Phase 2) |
| memory | Memory | メモリ | F15 (phase sau) |
| audit | Audit | 監査 | F13 (phase sau) |
| isolation level | mức cô lập | 分離レベル | "Mức A" → 分離レベル A (F12 R10) |
| read scope | phạm vi đọc | 読み取り範囲 | `readScope` |
| diagnostic bundle | gói chẩn đoán | 診断パッケージ | F12 R12 |
| repository / repo | repo | リポジトリ | |
| branch / base branch | branch / branch base | ブランチ / ベースブランチ | |
| merge-base | điểm tách nhánh | マージベース | `aidev-cli verify` so head với điểm này (01 §6.5, T-15-21) |
| shallow clone | clone nông | シャロークローン | thiếu lịch sử → `verify` báo lỗi, cần `fetch-depth: 0` |
| worktree | worktree | ワークツリー | |
| commit | commit | コミット | |

## 2. Khung ứng dụng (F16)

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| Sessions (màn) | Sessions | セッション | Khoá `f16:screen.sessions` |
| Workflows (màn) | Workflows | ワークフロー | |
| Projects (màn) | Projects | プロジェクト | |
| Memory (màn) | Memory | メモリ | |
| Audit (màn) | Audit | 監査 | |
| Needs you (màn) | Cần bạn | 要対応 | |
| Settings (màn) | Settings | 設定 | Xem câu hỏi mở 1 |
| main navigation | Điều hướng chính | メインナビゲーション | Nhãn a11y của thanh icon |
| icon bar | thanh icon | アイコンバー | |
| sidebar | sidebar | サイドバー | |
| main area | khung chính | メイン領域 | |
| status bar | thanh trạng thái | ステータスバー | |
| Jev off / on · N today / shadow (status bar) | Jev tắt / Jev bật · N lần hôm nay / Jev shadow | Jev オフ / Jev オン · 今日 N 回 / Jev シャドー | F16 R7; T-16-34, **JA: Cần Owner duyệt** (`Jev オフ` có từ T-16-07; `シャドー` như `f02`) |
| system tray | khay hệ thống | 通知領域 | Thuật ngữ Windows tiếng Nhật |
| screen's own project | Project của màn này | この画面のプロジェクト | F16 R5; T-16-19, **JA: Cần Owner duyệt** |
| follow selected project | Theo project đang chọn | 選択中のプロジェクトに従う | F16 R5; T-16-19, **JA: Cần Owner duyệt** |
| new window | Mở trong cửa sổ mới | 新しいウィンドウで開く | F16 R12 |
| back / forward | Lùi / Tiến | 戻る / 進む | F16 R9 |
| quit | Thoát | 終了 | |
| quit now | Thoát ngay | 今すぐ終了 | F16 T-16-10 |
| interrupted banner | N session bị gián đoạn | N 件のセッションが中断されました | F16 R20 |
| resume all (interrupted) | Chạy tiếp tất cả | すべて続きから実行 | F16 R20; chữ JA theo đề xuất Q2-F03-3 của plan F03 |
| paused on quit banner | N session tạm dừng khi thoát app | アプリ終了時に N 件のセッションを一時停止しました | F16 R20 |
| continue all (paused) | Tiếp tục tất cả | すべて再開 | F16 R20 |
| engine down (banner) | Engine đã dừng — đang chạy lại… | エンジンが停止しました — 再起動しています… | Dòng báo ở khung khi engine thoát giữa chừng (F16 R29); "mất kết nối engine" trong spec |
| engine restart failed | Không chạy lại được engine. | エンジンを再起動できませんでした。 | F16 R29, kèm nút "Thử lại" / 再試行 |
| engine not running (retry later) | Engine đang không chạy, thử lại sau. | エンジンが停止中です。しばらくしてから再試行してください。 | Thao tác cần engine (xoay / tạo khoá audit, 01 §4) khi engine chưa sẵn sàng |
| loading | Đang tải… | 読み込み中… | `common:status.loading` |
| coming in a later phase | Tính năng này có ở phase sau. | この機能は今後のフェーズで提供されます。 | `common:placeholder.laterPhase` |

Màn Workflows (F05 R1, R5; T-05-04, T-05-05).

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| workflow source group | built-in / của tôi / project:<tên> | 組み込み / マイ / プロジェクト:<名前> | nhóm theo nguồn, cùng chữ với nguồn ở F02 (`f02:source.*`) |
| overridden (workflow) | ghi đè | 上書き | trùng `id` với nguồn khác (02 §3.9, AC-05-08); khác "Override" của vi phạm policy |
| N steps | N bước | N ステップ | số bước của workflow |
| pick a workflow to preview | Chọn một workflow để xem trước | プレビューするワークフローを選択してください | khung chính khi chưa chọn |
| auto-inserted (step) | tự chèn | 自動挿入 | bước `policy` app thêm trước `git.pr` (02 §3.8 quy tắc 6), ở khung xem trước; dải bước của session ghi "tự động" / 自動; T-05-05, **JA: Cần Owner duyệt** |
| only runs when (`when`) | Chỉ chạy khi | 実行条件 | đứng trước điều kiện của bước; T-05-05, **JA: Cần Owner duyệt** |
| on fail, go back (`on_fail.goto`) | ✕→ <bước> tối đa N lần | ✕→ <ステップ> 最大 N 回 | trình đọc màn hình: "Trượt thì quay lại bước …" / 失敗した場合はステップ … に戻ります; T-05-05, **JA: Cần Owner duyệt** |
| on fail, continue (`on_fail: continue`) | trượt vẫn chạy tiếp | 失敗しても続行 | T-05-05, **JA: Cần Owner duyệt** |
| optional step (`on_fail: ignore`) | bước phụ: hỏng thì bỏ qua, chạy tiếp | 補助ステップ: 失敗してもスキップして続行 | khác `continue`: cả hết hạn mức, mất đăng nhập, AI dừng cũng đi tiếp; T-15-31, **JA: Cần Owner duyệt** |
| skipped workflow file | file workflow bị bỏ qua | スキップされたワークフローファイル | file hỏng hoặc app chưa hỗ trợ nên không nạp (02 §3.9b); khác bước "bỏ qua" (`when` sai); T-05-02, **JA: Cần Owner duyệt** |
| needs aidev with workflow@N support | Cần aidev hỗ trợ workflow@N | workflow@N に対応した aidev が必要です | 02 §3.9b; T-05-02, **JA: Cần Owner duyệt** |

## 3. Trạng thái session (02 §2.2)

| EN (`state`) | VI | JA | Ghi chú |
|---|---|---|---|
| queued | Đang xếp hàng | キュー待ち | Chờ slot: "Chờ slot (2/2 đang chạy)" → スロット待ち (2/2 実行中) |
| running | Đang chạy | 実行中 | |
| waiting | Đang chờ | 待機中 | Theo `waitingFor`: chờ duyệt 承認待ち · chờ nhập 入力待ち · chờ session con 子セッション待ち |
| paused | Tạm dừng | 一時停止中 | |
| succeeded | Hoàn thành | 完了 | |
| failed | Thất bại | 失敗 | Lý do (`stateReason`) dịch theo mã |
| cancelled | Đã huỷ | キャンセル済み | |
| interrupted (lý do) | Bị gián đoạn | 中断 | `stateReason: interrupted` |
| idle (chat chờ lượt sau) | rảnh | アイドル | F04: không tính là "cần bạn" |

Trạng thái bước ở dải bước (F03 R2; `StepViewState`), kèm ký hiệu:

| EN (`state`) | VI | JA | Ghi chú |
|---|---|---|---|
| not_started | chưa chạy | 未実行 | `·` |
| pending | đang chờ chạy | 実行待ち | `◌` |
| running | đang chạy | 実行中 | `▶` |
| passed | qua | 成功 | `✓` |
| failed | trượt | 失敗 | `✕` |
| skipped | bỏ qua | スキップ | `–` + gạch ngang (`when` sai) |
| cancelled | đã huỷ | キャンセル済み | `⊘` |
| step strip | dải bước | ステップバー | |
| auto (bước `policy` kernel chèn) | tự động | 自動 | |
| attempt | lần thử | 試行 | "lần thử 2" = 試行 2 回目 |

Tab Thay đổi của màn session (F03 R5; `DiffFileView`):

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| Changes (tab) | Thay đổi | 変更 | "Thay đổi (7)" = số file |
| protected path | đường dẫn bảo vệ | 保護パス | `protected_paths` của policy |
| runner config | runner config | ランナー設定 | `runner_config` của policy |
| binary (file) | nhị phân | バイナリ | |
| added / modified / deleted | thêm mới / sửa / xoá | 追加 / 変更 / 削除 | ký hiệu `A` / `M` / `D` |
| renamed / copied / type changed | đổi tên / sao chép / đổi loại | 名前変更 / コピー / 種類変更 | `R` / `C` / `T` |

Tab Kiểm tra của màn session (F03 R6, F08 §5; `CheckRunView`):

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| Checks (tab) | Kiểm tra | チェック | |
| passed / failed | đạt / không đạt | 成功 / 失敗 | ký hiệu `✓` / `✕` |
| env error | lỗi môi trường | 環境エラー | `env_error`, ký hiệu `⚠` |
| cached (result) | ⟳ cache | ⟳ キャッシュ | dùng lại kết quả của cùng commit |
| flaky | flaky | フレーキー | |
| finding | finding | 指摘 | "2 finding" / "指摘 2 件" |
| critical / major / minor / info | nghiêm trọng / lớn / nhỏ / thông tin | 重大 / 重要 / 軽微 / 情報 | mức độ của finding |
| output tail | output (chỉ phần cuối) | 出力（末尾のみ） | |
| heuristic (rule) | có thể sai | 誤検知の可能性 | quy tắc policy dạng heuristic |

Tab Sự kiện của màn session (F03 R7; `DomainEventView`):

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| Events (tab) | Sự kiện | イベント | event miền của session (F13 R1); cột Loại hiện tên event gốc (`session_state`…) |
| time | Thời điểm | 日時 | `Intl` theo locale |
| type | Loại | 種類 | |
| actor | Actor | 実行者 | `user` = người dùng / ユーザー, `system` = hệ thống / システム, `check` = check / チェック; `agent:<role>` giữ nguyên |
| summary | Tóm tắt | 概要 | `khoá=giá trị` của payload, bung ra JSON |
| decided approval card | thẻ duyệt (đã quyết định) | 承認カード | hàng `approval_decided` bung ra hiện lại thẻ chỉ đọc (F09 R8); không đọc được: "Không đọc được thẻ duyệt" / 承認カードを読み込めませんでした, không còn: "Không còn thẻ duyệt này" / この承認カードはもうありません |

Quyết định Jev trên màn session (F03 R11; T-03-17). Kết quả, xác suất, ngưỡng, nguồn, lý do lên người, lỗi, độ trễ, tên điểm built-in dùng lại từ của Settings › Jev. **JA: Cần Owner duyệt** (riêng các dòng câu hỏi, xác suất từng phương án, đã chọn, độ tin cậy, state đã gửi của phần còn lại T-03-17: Owner duyệt 2026-12-26, gồm cả cách hiện ký tự vô hình thành ⟨U+XXXX⟩).

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| decision card | thẻ quyết định; "Quyết định của bước triage" | 判断; 「ステップ triage の判断」 | mở khi chọn bước `decide` ở dải bước hoặc bung hàng `decision_*` của tab Sự kiện |
| no result (decision) | Chưa có kết quả | 結果なし | bản ghi không có nhãn (Jev không chắc, chờ người) |
| reason (escalated) | Lý do | 理由 | `cause` của bản ghi |
| question (decision card) | Câu hỏi · <loại> | 質問 · <種類> | câu hỏi đã gửi Jev (`question_json`); loại dùng lại từ Settings › Jev "Thử câu hỏi" (Chọn phương án / Có / không / Chấm mức) |
| probability of each option | Xác suất từng phương án | 選択肢ごとの確率 | thanh của mọi phương án (F14 §5), như "Thử câu hỏi" |
| chosen (threshold x) | ✓ đã chọn (ngưỡng x) | ✓ 選択 (しきい値 x) | nhãn được chọn trên thanh xác suất |
| confidence | Độ tin cậy | 信頼度 | cột `confidence` (`choice`, `score`), như "Thử câu hỏi" |
| view / hide sent state | Xem state đã gửi / Ẩn state đã gửi | 送信した state を表示 / 送信した state を隠す | nút trên thẻ, đọc `decisions.get`; khối chữ "State đã gửi tới Jev" / 「Jev に送信した state」; T-03-17, JA: Owner duyệt 2026-12-26 |
| sent state unavailable | không gửi state / file không còn / không đọc được / dài hơn 100 000 ký tự | 送信していません / ファイルがありません / 読み取れません / 100,000 文字を超えています | lý do `stateUnavailable` của `decisions.get` |

Màn Audit (F13 R5, §5; T-13-15). Cột Loại hiện tên event gốc như tab Sự kiện. **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| filter | Bộ lọc | フィルター | thanh lọc của màn Audit |
| all projects | Mọi project | すべてのプロジェクト | bỏ project của màn, gồm cả event không thuộc project |
| decision events | Quyết định (decision_*) | 判断 (decision_*) | nhóm `decision_made` + `decision_escalated` (F13 R8) |
| agent (any role) | Agent (mọi vai trò) | エージェント（すべてのロール） | bộ lọc actor `agent` = mọi `agent:<role>` |
| only this session | Chỉ session này | このセッションのみ | lọc theo session của dòng |
| reason (override) | Lý do | 理由 | lý do của `policy_override` |
| open session at this event | mở session #N tại event này | セッション #N をこのイベントの位置で開く | tên đọc được của nút Loại; T-13-18 |
| details | Chi tiết | 詳細 | tóm tắt payload, bung ra JSON |
| load more | Tải thêm | さらに読み込む | trang cũ hơn (INV-11) |

Báo cáo usage của màn Audit (F13 R7, §5; T-13-17). Loại token, "tính vào budget", nguồn quyết định dùng lại từ của Settings. **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| usage report | Báo cáo usage | 使用量レポート | nút và tiêu đề; VI theo spec F13 §5 |
| group by | Nhóm theo | 集計単位 | project / workflow / provider / ngày |
| input (raw) | Input (gồm cache) | 入力（キャッシュ込み） | `agent_turns.input_tokens`; khác "Input không cache" ở Settings › Giới hạn |
| cost (estimate) | Chi phí (ước tính) | 費用（概算） | `costUsdEstimate`; không có số → "—" |
| excluding N turns without cost | chưa gồm N lượt không có chi phí | 費用不明の N ターンを含まない | AC-13-14 |
| estimated / measured | ước lượng / đo chính xác | 推定 / 実測 | cách tính từng khoản Memory (F15 R48) |
| temporary note | Ghi nhớ tạm | 一時メモ | điều rút ra từ session, chưa ai duyệt (F15 §4.5). **JA: Cần Owner duyệt.** |
| lesson | Bài học | 教訓 | ghi nhớ tạm đã được chọn, vào kho qua PR (F15 R39). **JA: Cần Owner duyệt.** |
| holdout | Holdout | ホールドアウト | % session chạy không memory để đo (F15 R52); tab Memory của project (T-12-33) |
| wiki source | Nguồn wiki | wiki ソース | nguồn memory chỉ đọc, Phase 3 (F15 R6) |
| memory store | Kho memory | メモリストア | `.aidev/memory/` (F15 R2); gợi ý khi `CLAUDE.md` / `AGENTS.md` > 8 KB |
| local override (memory) | ghi đè trên máy | この端末で上書き | nguồn của ô cấu hình memory khi khoá có trong `settings.memory` của project (T-12-33); hai nguồn kia: "theo `.aidev/memory.yaml`", "mặc định" (既定) |
| clear override / clear all overrides | Bỏ ghi đè / Bỏ mọi ghi đè | 上書きを解除 / 上書きをすべて解除 | merge-patch `null` cho một khoá / `memory: null` (T-12-33) |
| core file | file lõi | コアファイル | `CLAUDE.md` / `AGENTS.md` ở gốc repo (F15 R1, M0); cảnh báo khi > 8 KB |
| latency p50 / p95 | Độ trễ p50 / p95 | レイテンシ p50 / p95 | thời gian gọi Jev |

Xác minh chuỗi và xuất JSONL của màn Audit (F13 R4, R6; T-13-16). Mã lý do gãy (`mac_mismatch`…) hiện nguyên văn cạnh câu giải thích. **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| verify chain | Xác minh chuỗi | ハッシュ連鎖を検証 | VI theo spec F13 §5; JA cùng từ với hộp tạo khoá audit mới |
| intact / broken at / truncated after | nguyên vẹn / bị gãy tại `#id` / bị cắt sau `#id` | 問題はありません / `#id` で途切れています / `#id` より後で切り取られています | `VerifyResult.status` |
| hash-only events | event chỉ kiểm được hash | ハッシュのみ検証したイベント | `macUnverified`: khoá cũ không còn giải mã được |
| anchor file | file neo | アンカーファイル | `logs/audit-anchors.log` |
| signature (MAC) | chữ ký | 署名 | HMAC của event |
| export JSONL | Xuất JSONL | JSONL をエクスポート | |
| include transcripts | Kèm transcript | トランスクリプトを含める | cùng chữ với gói chẩn đoán |
| audit history | lịch sử audit | 監査履歴 | ghi chú khi `auditRecorded: false` |

Màn Memory tối thiểu Phase 2 (F15 R18, R42, R55; T-15-17). Loại mục (`convention`, `pitfall`…), `paths`, `supersedes`, MOC hiện nguyên văn. **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| memory entry | mục memory | メモリ項目 | một file `.aidev/memory/*.md` hay mục cá nhân |
| memory store | kho memory | メモリストア | `.aidev/memory` ở commit cấu hình |
| needs verification | cần xác minh | 要確認 | nhãn R42, kèm lý do |
| active / deprecated / superseded | Đang dùng / Đã bỏ / Đã thay thế | 有効 / 廃止 / 置き換え済み | `status` của mục |
| team / personal / episode | Nhóm / Cá nhân / Episode (máy này) | チーム / 個人 / エピソード（このマシン） | phạm vi (`scope`) |
| invalid format | Sai định dạng | 形式エラー | lint R21 `invalid_format`; mục không vào index (R18) |
| broken link / orphan | Liên kết gãy / Mồ côi | リンク切れ / 孤立 | mã lint R21 |
| applies to (paths) | Áp dụng cho | 適用先 | `paths` của mục |
| backlinks | Được liên kết từ | 被リンク | mục khác trỏ tới mục này |
| injected / read (30 days) | chèn / đọc (30 ngày) | 挿入 / 読み取り（30 日間） | số đếm trên máy này |

Base và ràng buộc nhóm trong Xem trước của Session mới (F02 R6, R7; T-02-09). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| base | Base | ベース | `origin/main @ 3f2a1c9 (fetch 2 phút trước)` |
| default (base) | Mặc định | 既定 | `origin/<branch base>` của project |
| local branch | Branch local | ローカルブランチ | base local |
| config differs from team | cấu hình khác bản nhóm | 設定がチーム版と異なります | `.aidev/` của base local khác `origin/<base>` |
| team restrictions | Ràng buộc nhóm | チームの制約 | `restrict` (02 §12.1) |
| base may be stale | Base có thể cũ | ベースが古い可能性 | cùng cách nói với badge F12 R22 |
| git identity | danh tính git | git の ID | `user.name` / `user.email` |
| namespace (branch) | namespace | 名前空間 | `aidev/<user>/` (F10 R1) |
| open trust screen | Mở màn tin cậy | 信頼の確認画面を開く | F12 R2b |

Settings › Bảo mật Phase 2 (F12 R11, R15; T-12-37). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| read scope: worktree / unrestricted | Chỉ trong worktree / Không giới hạn | ワークツリー内のみ / 制限なし | `readScope` cấp app |
| remove limit / keep limit | Bỏ giới hạn / Giữ giới hạn | 制限を解除 / 制限を維持 | hộp xác nhận `unrestricted` |
| sensitive list | danh sách nhạy cảm | 機密リスト | 02 §7.3 bước 2, luôn chặn |
| protected paths | đường dẫn bảo vệ | 保護パス | `protected_paths` (02 §8.1) |

Settings › Jev (F12 R18, R20, R21; T-12-39, T-12-40). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| endpoint profile | Profile endpoint | エンドポイントのプロファイル | `typesafe` / `aimlapi` |
| key: ok / missing / invalid / unreachable | Khoá dùng được / Chưa có khoá / Khoá sai / Không kết nối được | キーは有効です / キーがありません / キーが正しくありません / 接続できません | `decisions.status.key` |
| pinned model | Model ghim | 固定するモデル | tên bản đầy đủ, không phải alias |
| environment variable | biến môi trường | 環境変数 | nơi giữ khoá Jev |
| test question | Gửi câu hỏi thử | テスト質問を送信 | `decision.test`, request thật |
| confirm variable name | Đúng là tên biến, lưu / Bỏ nội dung vừa nhập | 変数名として保存 / 入力内容を破棄 | hộp hỏi lại khi tên trông giống khoá |
| try a question | Thử câu hỏi | 質問をテスト | F12 R20, `decision.test` với câu hỏi tự soạn (T-12-40) |
| question type: yes-no / choice / score | Có / không / Chọn phương án / Chấm mức | はい / いいえ / 選択肢 / 段階評価 | `noul` / `choice` / `score` |
| template (of a built-in point) | Mẫu sẵn / Tự soạn | テンプレート / 自分で作成 | điền câu hỏi của điểm built-in |
| threshold / minimum confidence | Ngưỡng / Độ tin cậy tối thiểu | しきい値 / 最低信頼度 | `threshold` / `minConfidence` |
| built-in decision point | Điểm quyết định built-in | 組み込みの判断ポイント | F12 R21, F14 §4.4 |
| decided automatically / escalated to a person | Tự quyết / Lên người | 自動判断 / 人に回した | tỉ lệ 30 ngày |
| point mode: active / shadow | Đang dùng / Chỉ ghi lại | 有効 / 記録のみ | `mode` của điểm built-in (F14 R22) |
| recent decisions | Quyết định gần đây | 最近の判断 | `decisions.list` |

Settings › Bảo mật › Guard (F12 R17; T-12-38). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| guard | guard | ガード | script người dùng chạy trước mỗi lần gọi tool (02 §7.3) |
| test guard | Thử guard | ガードをテスト | `guard.test` |
| persistent / spawn (mode) | giữ chạy / chạy mới mỗi lần | 起動したまま / 呼び出しごとに起動 | `mode` của guard |
| allow / deny / skipped (layer) | cho qua / chặn / không chạy | 許可 / ブロック / 未実行 | quyết định của từng tầng |

Tab Bảo mật của màn Projects (F12 R11, R15–R17; T-12-30). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| set by the team | Nhóm quy định | チームの規定 | khoá do `restrict` (02 §12.1) |
| follow app setting | Theo cài đặt app | アプリの設定に従う | `readScope: null` |
| extra readable folders | Thư mục được đọc thêm | 追加で読み取れるフォルダー | `readAllow`, chỉ đọc |
| provider that cannot enforce read scope | Provider không ép được phạm vi đọc | 読み取り範囲を強制できないプロバイダー | `allowUnscopedProviders`; v1: Codex |
| unscoped provider label | Provider này không bị giới hạn đọc | このプロバイダーは読み取りが制限されません | nhãn cảnh báo AC-06-18 (`unscoped`, `agentUnscoped`; T-06-50) |
| uncommitted | Chưa commit | 未コミット | thay đổi trong `.aidev/` chưa có hiệu lực |

Tab Ràng buộc nhóm của màn Projects (F12 R2c; T-12-28). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| rule (column) / source | Quy định / Nguồn | 規定 / 定義元 | cột của bảng ràng buộc |
| team version / local version / both | Bản nhóm / Bản trên máy / Cả hai | チーム版 / このマシンの版 / 両方 | nguồn của một mục, như bảng guard |
| temporary notes (rule) | Ghi nhớ tạm | 一時メモ | `restrict.memory_proposals`; trước 2027-01 là "Đề xuất memory" |

Tab Repo lớn của màn Projects (F12 R3d, F10 R1d, R9; T-12-32). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| Large repo (tab) | Repo lớn | 大規模リポジトリ | tab `large-repo` |
| sparse (checkout) | sparse | スパース | danh sách thư mục cone mode (コーンモード) |
| shared cache | cache dùng chung | 共有キャッシュ | F08 R1b |
| clean up worktrees | Dọn worktree | ワークツリーを整理 | gỡ worktree của session đã kết thúc quá N ngày |
| clean up remote branches | Dọn branch trên remote | リモートブランチを整理 | chỉ `aidev/<user>/*` của dev |
| clean up data | Dọn dữ liệu | データの整理 | Settings › Chung: nén / xoá transcript và file phiên cũ (F12 R14b) |
| clean up now | Dọn ngay | 今すぐ整理 | luôn mở bản xem trước, chưa dọn gì |
| delete transcript content | Xoá nội dung transcript | トランスクリプトの内容を削除 | event và số liệu lượt vẫn giữ (F13 R9) |
| provider session files | File phiên Claude / Codex | Claude / Codex のセッションファイル | lịch sử phiên do CLI tự ghi ra đĩa (F06 R17) |
| remove (worktree) / delete (branch) | Gỡ / Xoá | 削除 | |
| PR open / merged / closed / none / unknown | PR đang mở / đã merge / đã đóng / không có PR / không rõ PR | PR オープン中 / マージ済み / クローズ済み / PR なし / PR の状態不明 | |
| not available (yet) | chưa có | 未対応 | số liệu engine chưa có API |
| re-measure / could not re-measure | Đo lại / không đo lại được | 再計測 / 再計測できませんでした | dung lượng worktree và cache (`project.diskUsage` `refresh`); JA Owner đã duyệt trước (T-12-32) |

Tab Checks của màn Projects (F12 R23, F08 R1b, R7; T-12-31). Chuỗi JA theo duyệt chung của Owner (2026-12-22).

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| self-test (checks) | Self-test | セルフテスト | chạy check trên HEAD trong worktree tạm (F08 R7) |
| kept directories (`cache_dirs`) | thư mục giữ lại trong worktree | ワークツリー内で保持するフォルダー | không xoá khi làm sạch cây trước khi chạy check |
| setup (command) / run | Chuẩn bị / Chạy | 準備 / 実行 | `setup`, `run` của một check |
| retry if flaky | chạy lại nếu chập chờn | 不安定な場合は再実行 | `retry_on_flaky` |
| not run together (exclusive group) | không chạy cùng lúc với check khác trong nhóm | グループの他のチェックと同時に実行しない | `exclusive` |
| repo has no checks.yaml | Repo chưa có checks.yaml | リポジトリに checks.yaml がありません | F08 R12, Phase 3 |
| propose from repo | Đề xuất từ repo | リポジトリから提案 | F08 R12 |
| draft (`checks.yaml`) | bản nháp | 下書き | nội dung app soạn, chưa lưu vào repo (F08 R14) |
| notes (proposal) | Ghi chú | 補足 | điều app thấy khi đọc repo, ví dụ thiếu lockfile (F08 R12) |
| commands to run / source | Lệnh sẽ chạy / Nguồn | 実行するコマンド / 検出元 | bảng cạnh YAML (F08 R14); nguồn của lệnh tự sửa: "bạn sửa" / 手動編集 |
| trial run | Chạy thử | 試し実行 | chạy bản nháp sau khi xác nhận (F08 R15); khác Self-test |
| these commands will run on your machine | Các lệnh này sẽ chạy trên máy bạn | これらのコマンドはこのマシンで実行されます | hộp xác nhận của Chạy thử |
| runs a repo file / runs a repo script | chạy file của repo / chạy script của repo | リポジトリのファイルを実行 / リポジトリのスクリプトを実行 | nhãn của lệnh ở hộp xác nhận (F08 R15) |
| every check runs the repo's code at commit X | Kiểm tra nào cũng chạy code của repo ở commit X | どのチェックもコミット X のリポジトリのコードを実行します | câu chung ở hộp xác nhận |
| save to repo folder / copy | Lưu vào thư mục repo / Sao chép | リポジトリのフォルダーに保存 / コピー | F08 R16 |
| file already exists | Đã có file này, app không ghi đè | このファイルは既に存在するため、上書きしません | `conflict` của `project.writeChecksDraft` |
| open Checks tab | Mở tab Checks | 「チェック」タブを開く | liên kết ở hộp thoại Session mới (F02 R7) |

Tab Agent của màn Projects (F12 R6b, R6c, R19; T-12-29). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| override chain (per project) | ghi đè chuỗi | チェーンの上書き | `projects.settings_json` `agents.roles`; cùng từ với "ghi đè" workflow |
| not overridden / overridden by project | Chưa ghi đè / Project ghi đè | 上書きなし / プロジェクトで上書き中 | nhãn của từng vai trò |
| base role | vai trò gốc | 基本の役割 | `base` (01 §3.3) |
| custom role | vai trò tuỳ chỉnh | カスタム役割 | F12 R6c; `role.save` / `role.remove` (T-12-35). Màn F12 gọi role là 役割 |
| role label (VI / JA) | nhãn (VI) / nhãn (JA) | ラベル（VI） / ラベル（JA） | nhãn vai trò tuỳ chỉnh `{vi?, ja?}`, chỉ cần một ô; ngôn ngữ thiếu thì hiện ô kia (`roleLabelText`, Q7 plan F12) |
| own chain / base role's chain | chuỗi riêng / chuỗi của vai trò gốc | 独自のチェーン / 基本の役割のチェーン | vai trò tuỳ chỉnh không có `chain` = dùng chuỗi của base |
| data sent / receiving host | dữ liệu gửi đi / host nhận | 送信するデータ / 送信先 | hộp xác nhận bật Jev |
| record only (shadow) | chỉ ghi lại (shadow) | 記録するだけ（シャドー） | `decisions.shadow` của project |

Settings › Agent Phase 2 (F12 R6, R6b; T-12-34). JA: Owner cho duyệt luôn chuỗi tiếng Nhật (Duet dẫn ở review #562).

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| diversity from implementer | khác biệt với implementer | implementer との違い | `diversity` của reviewer: khác model / khác provider / không yêu cầu |
| when unavailable at run time | khi model lỗi lúc chạy | 実行中にモデルが使えないとき | `onUnavailable`: dừng bước / thử mục kế tiếp trong chuỗi |
| blocked by read scope | bị chặn bởi phạm vi đọc | 読み取り範囲によりブロック | dòng chuỗi có provider không ép được `readScope` khi chỉ cho đọc trong worktree |
| X is overriding this chain | X đang ghi đè chuỗi này | X がこのチェーンを上書きしています | chú thích ở Settings (AC-12-29), không có ô sửa |

Màn tin cậy lại và tab Tổng quan của màn Projects (F12 R2b, R3c, R22; T-12-27). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| trusted command / new command | Lệnh đã tin cậy / Lệnh mới | 信頼済みのコマンド / 新しいコマンド | cặp cũ / mới của mục "Đổi" |
| changed / added / removed (commands) | Đổi / Thêm / Bỏ | 変更 / 追加 / 削除 | `diff` của `project.trustInfo` |
| config commit | commit cấu hình | 設定コミット | 02 §3.9 |
| source: team version on origin / config commit on this machine | Nguồn: bản nhóm trên origin / commit cấu hình trên máy này | 参照元：origin のチーム版 / このマシンの設定コミット | nơi khai guard ở màn tin cậy (T-12-50) |
| last commit changing the file | Commit gần nhất đổi file | ファイルを最後に変更したコミット | `git log -1`, kèm tác giả (作成者) |
| I have read all commands above | Tôi đã đọc hết các lệnh trên | 上のコマンドをすべて読みました | không chọn sẵn |
| config differs from team (badge ⓘ) | Cấu hình khác bản nhóm | 設定がチーム版と異なります | cùng cách nói với F02 R6 |
| fetch again / fetched / fetch failed | Fetch lại / Đã fetch / Fetch lỗi | 再 fetch / fetch しました / fetch に失敗しました | |

Tạo PR ở host ngoài GitHub (F10 R6b–R6e, §5; F12 R2, R23; Phase 3). Chuỗi JA theo duyệt chung của Owner (2026-12-22).

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| copy PR title / copy PR body | Sao chép tiêu đề / Sao chép nội dung | タイトルをコピー / 本文をコピー | header session khi kết quả là `compare` |
| branch pushed, open the host's PR page | Branch đã push, hãy mở trang tạo PR của host | ブランチはプッシュ済みです。ホストの PR 作成ページを開いてください | `compare` không có link |
| PR command | Lệnh tạo PR | PR 作成コマンド | `pr.create`, ở màn tin cậy |
| PR creation: project command / gh / link only | Tạo PR: lệnh của project / gh / chỉ có link | PR 作成: プロジェクトのコマンド / gh / リンクのみ | tab Tổng quan |
| gh failed / command failed / no PR link returned / timed out / untrusted command | gh lỗi / lệnh lỗi / lệnh không trả link PR / quá giờ / lệnh chưa tin cậy | gh のエラー / コマンドのエラー / PR のリンクが返されませんでした / タイムアウト / 未信頼のコマンド | `fallbackReason` |

Workflow của project ở hộp thoại Session mới và màn tin cậy workflow (F12 R2d; plan F05 §11.5, §11.9; T-05-13). **JA: Cần Owner duyệt.**

| EN | VI | JA | Ghi chú |
|---|---|---|---|
| version to run | Bản sẽ chạy | 実行される版 | nguồn + commit ở Xem trước; gửi lại ở `expectedWorkflow` |
| workflow changed (at base) | Workflow ở base vừa đổi | ベースのワークフローが変更されました | `conflict` / `workflow_changed` (AC-05-18) |
| trust workflow / trust this workflow | Tin cậy workflow / Tin cậy workflow này | ワークフローの信頼 / このワークフローを信頼する | tin cậy theo nội dung, riêng với tin cậy lệnh của project; chỉ từ UI (INV-10) |
| view and trust workflow | Xem và tin cậy workflow | ワークフローを確認して信頼 | nút ở hộp thoại Session mới khi workflow project chưa tin cậy |
| prompt file | file prompt | プロンプトファイル | `prompt_file` |
| command file called by a prompt | file lệnh mà prompt gọi | プロンプトが呼び出すコマンドファイル | `.claude/commands/*.md` (plan F05 §11.9) |
| sanitized (version) | bản đã làm sạch | 無害化済みの内容 | F06 R2b; cùng chữ 無害化 với `f02:notice.sanitized` |
| untrusted / trusted / differs from trusted version (file) | Chưa tin cậy / Đã tin cậy / Khác bản đã tin cậy | 未信頼 / 信頼済み / 信頼済みの版と異なります | trạng thái từng file ở màn tin cậy workflow |
| hidden character / bidirectional control character | ký tự ẩn / ký tự đảo chiều (đổi hướng chữ) | 不可視文字 / 双方向制御文字 | hiện thành ⟨U+XXXX⟩ có màu |
| zero-width character / control character / lone CR | ký tự không độ rộng / ký tự điều khiển / ký tự CR đứng riêng | ゼロ幅文字 / 制御文字 / 単独の CR | tên nhóm khi rê chuột lên ⟨U+XXXX⟩ |
| profile (of an agent step) | profile | プロファイル | `with.profile` của bước `agent` |
| general settings (of a workflow) | Cấu hình chung | 全般設定 | màn tin cậy workflow: phần khai ngoài `steps` (T-05-13) |
| same id as a built-in workflow | trùng id với bản built-in | 組み込み版と ID が同じ | cảnh báo ở màn tin cậy workflow (T-05-13) |
| not declared | Không khai | 指定なし | trường vắng trong workflow, app dùng mặc định |
| extra policy | Policy bổ sung | 追加ポリシー | `policy` cấp workflow (02 §3.2) |
| timeout (of a step) | Thời gian chờ tối đa | タイムアウト | `timeout` của bước, tính bằng phút |

## 4. Thao tác

| EN | VI | JA |
|---|---|---|
| New session | Session mới | 新しいセッション |
| Start | Bắt đầu | 開始 |
| Cancel (session) | Huỷ | キャンセル |
| Pause / Resume | Tạm dừng / Chạy tiếp | 一時停止 / 再開 |
| Run again (F03 R1) | Chạy lại | 再実行 |
| Open in new window | Mở trong cửa sổ mới | 新しいウィンドウで開く |
| Rename | Đổi tên | 名前を変更 |
| Pin | Ghim | ピン留め |
| Archive | Lưu trữ | アーカイブ |
| Fork | Fork | フォーク |
| Add project | Thêm project | プロジェクトを追加 |
| Test model | Kiểm tra model | モデルをテスト |
| Preview | Xem trước | プレビュー |
| View | Xem | 表示 |
| Open PR | Mở PR | PR を開く |
| Copy branch name | Sao chép tên branch | ブランチ名をコピー |
| Send | Gửi | 送信 |
| Export diagnostic bundle | Xuất gói chẩn đoán | 診断パッケージをエクスポート |
| Approve (thẻ duyệt, F09) | Duyệt | 承認 |
| Request changes | Yêu cầu sửa | 修正を依頼 |
| Reject | Từ chối | 却下 |
| Override (vi phạm policy) | Override | オーバーライド |
| Comment (ô nhận xét) | Nhận xét | コメント |
| Team board, station (F17) | Bảng việc, Trạm | タスクボード, ステーション |
| Board columns: ready, doing, in review, done | Sẵn sàng, Đang làm, Chờ review, Xong | 準備完了, 作業中, レビュー待ち, 完了 |
| PR review feedback (F10 R11) | góp ý trên PR | PR へのコメント | khác finding 指摘 của bước review trong app (F07) |
| continue in the same PR, open a new PR (F10 R8b) | Sửa tiếp trong PR này, Mở PR mới | この PR で続けて修正, 新しい PR を作成 | |

## 5. Settings (F12 R13)

| EN | VI | JA |
|---|---|---|
| General | Chung | 一般 |
| Agent | Agent | エージェント |
| Limits | Giới hạn | 制限 |
| Security | Bảo mật | セキュリティ |
| Language | Ngôn ngữ | 言語 |
| Vietnamese / Japanese (tên ngôn ngữ) | Tiếng Việt / 日本語 | Tiếng Việt / 日本語 |
| Display (Settings › General card) | Hiển thị | 表示 |
| Theme: light / dark / system | Giao diện: Sáng / Tối / Theo hệ thống | テーマ: ライト / ダーク / システム設定に従う |
| Show labels under icons | Hiện nhãn dưới icon | アイコンの下にラベルを表示 |
| On window close: minimize to tray / quit app | Khi đóng cửa sổ: thu xuống khay / thoát app | ウィンドウを閉じたとき: 通知領域に格納 / アプリを終了 |
| Cap (trần budget) | Trần | 上限 |
| Session tree (fanout: cha + mọi con) | Cây session | セッションツリー |
| Rate limited (429) | Bị giới hạn tốc độ | レート制限 |
| Token types: uncached input / cache write / cache read / output | Input không cache / Ghi cache / Đọc cache / Output | 入力（キャッシュ外） / キャッシュ書き込み / キャッシュ読み取り / 出力 |
| logged in / not logged in | đã đăng nhập / chưa đăng nhập | ログイン済み / 未ログイン |

Tên ngôn ngữ luôn hiển thị bằng chính ngôn ngữ đó ở mọi giao diện (người không đọc được ngôn ngữ hiện tại vẫn tìm
được ngôn ngữ của mình).

## 6. Mã lỗi API (02 §13)

| `code` | VI | JA |
|---|---|---|
| invalid_input | Dữ liệu không hợp lệ | 入力内容が正しくありません |
| not_found | Không tìm thấy | 見つかりません |
| conflict | Trạng thái hiện tại không cho phép thao tác này | 現在の状態ではこの操作はできません |
| validation_failed | Kiểm tra không đạt | 検証に失敗しました |
| unsupported | Chưa hỗ trợ | サポートされていません |
| internal | Lỗi nội bộ | 内部エラー |

## 7. Câu hỏi mở (cho Owner / người duyệt tiếng Nhật)

1. Giao diện **VI** giữ tên màn bằng tiếng Anh như spec (Sessions, Workflows, Projects, Memory, Audit, Settings) hay
   dịch (Cài đặt, Bộ nhớ, Nhật ký kiểm tra…)? Bản hiện tại theo spec (F16 R2, F12 "Settings › Chung").
2. "Cần bạn" trong JA: 要対応 (đã chọn — ngắn, vừa thanh icon) hay 対応待ち / あなたの対応が必要?
   **Owner chốt 2026-12-22:** 要対応 (Owner duyệt toàn bộ chuỗi tiếng Nhật); menu khay dùng cùng chữ (T-16-21).
3. `queued` vs `waiting` trong JA: キュー待ち / 待機中 có đủ phân biệt với người dùng không?
4. Màn Audit trong JA: 監査 hay 監査ログ?
