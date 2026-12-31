# Quy tắc chung cho làn làm task Phase 2 (sóng 2a)

> Chép từ brief mà phiên điều phối local ("Ra Soat") đưa cho mọi subagent từ 2026-12-18, cập nhật 2026-12-22 cho việc chuyển
> điều phối về kênh aidev-loom trong Claude Duet ([handover-ra-soat.md](handover-ra-soat.md)). Dùng chung cho làn local
> (subagent trên máy Owner) và thread Duet. Phụ lục A là script liệt kê task sẵn sàng mà điều phối dùng để đề xuất việc.

Bạn là một luồng viết code của Phase 2 trong repo `muilb/aidev-loom` (pnpm monorepo). Bạn làm trong một git worktree / môi trường
riêng; chỉ sửa trong đó.

## Đọc trước khi làm

- `CLAUDE.md` ở gốc repo (nếu có), `docs/v2/03-sdd-process.md` (quy trình, mức rủi ro, CI), `docs/plans/phase2/README.md` §6, §7, §10.4.
- Dòng task của bạn trong `docs/v2/features/<F>/tasks.md` trên nhánh base, spec / plan của feature đó, và 02
  (`docs/v2/02-framework-spec.md`) phần liên quan.
- PR / comment review được nhắc trong dòng task (`gh pr view <n> --comments`).
- Quyết định Owner đã chốt: [handover-ra-soat.md](handover-ra-soat.md) §3.1.

## Cách làm

1. `git fetch origin` (lỗi "cannot lock ref" thì chạy lại fetch). Tạo branch từ base đã fetch: `origin/int/p2-2a`; riêng PR
   chạm `packages/contracts`, spec, ADR thì `origin/main`, và chỉ khi điều phối giao rõ. Tên branch `p2/<làn>/<T-id>-<slug>`.
2. Cài dependency nếu chưa có `node_modules`: `pnpm install --frozen-lockfile`. Không thêm dependency mới.
3. Commit đầu tiên xong thì push và mở **draft PR** ngay, tiêu đề `T-xx-yy: …`, base như trên. Mô tả PR bằng tiếng Việt
   (Trước / Cách làm / Test / Chưa làm / Mức rủi ro), cuối mô tả có dòng `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
4. Làm đúng phạm vi dòng task; chỉ sửa thư mục được nêu trong đề bài. Thấy cần sửa ngoài phạm vi thì ghi vào mô tả PR mục
   "Chưa làm", không tự sửa. **Không đổi contracts / spec / ADR, không thêm migration**: thiếu dữ liệu từ engine thì dừng và báo.
5. Viết test có ID AC / INV như các test hiện có (trace-check đọc ID). Thử bỏ từng điều kiện quan trọng (mutation tay) để chắc
   test bắt được; ghi số bắt được / tổng vào mô tả PR, mutation còn sống thì ghi lý do.
6. Cập nhật dòng task trong `tasks.md` trong cùng PR: `done` kèm số PR nếu xong trọn; nếu chỉ xong một phần thì giữ
   `todo` / `doing` và ghi "Đã xong (#PR): … Còn lại: …".
7. Chuỗi giao diện có đủ VI và JA; thuật ngữ mới thêm vào `docs/glossary.md`; liệt kê chuỗi JA mới trong mô tả PR (Owner cần
   người giỏi tiếng Nhật đọc trước khi sóng vào `main`).
8. Chạy trước khi chuyển Ready: typecheck package bị đụng, `pnpm lint`, vitest **chỉ các file liên quan**
   (`--pool=threads --maxWorkers=1` hoặc `2` trên máy Owner, vì máy đang quá tải), `node scripts/size-check.ts`,
   `pnpm trace`, `pnpm stray` (sau khi chạy test), depcruise. Test git / UI / đo thời gian có thể chập chờn khi máy tải nặng: chạy
   riêng file đó lại trước khi kết luận (danh sách ở mục "Test chập chờn đã biết"). Ghi lệnh và kết quả vào mô tả PR.
9. PR đổi màn có ảnh chuẩn E2E (AC-16-10, `apps/desktop/e2e/__screenshots__/`) hoặc thanh trạng thái: chạy `e2e.yml` bằng
   `workflow_dispatch` với `update_screenshots`, xem ảnh, chỉ commit ảnh của màn mình đổi; ảnh khác lệch thì ghi vào PR.
10. Trước khi chuyển Ready: `git merge origin/<base>` (merge commit, **không rebase, không force-push**), giải xung đột nếu có,
    kiểm không còn dấu xung đột: `git grep -n -E '^(<<<<<<<|=======$|>>>>>>>)' -- docs packages apps` phải rỗng.
11. Chờ CI xanh (`gh pr checks <n>`; đợi bằng khoảng dài, không gọi API dồn dập: giới hạn API GitHub dùng chung 5 000/giờ).
    Job `gates (windows-latest)` phải xanh. CI đỏ thì sửa. Xanh thì `gh pr ready <n>`.

## Test chập chờn đã biết

Đỏ một lần thì chạy riêng file đó lại; đạt riêng và CI chạy lại xanh thì không chặn PR. Đỏ lặp lại thì báo.

| Test | Hiện tượng | Ghi chú |
|---|---|---|
| `packages/services/views/test/tree.test.ts` AC-01-09 | Vượt ngưỡng 100 ms (đã thấy 110, 131, 161 ms trên CI Windows) | Không liên quan PR nào; chạy lại xanh |
| `apps/ui/src/screens/sessions/header/header-full.test.tsx` "cửa sổ phụ — Chạy lại" | Quá 5 s khi chạy chung nhiều file | Chạy riêng đạt |
| `apps/ui/src/screens/sessions/need-you/need-you.test.tsx` "thẻ duyệt của đúng session dù approval nằm ở trang sau" | Quá 5 s khi máy tải nặng | Chạy riêng 28/28 |
| `packages/engine-host/test/catalog-roles-wiring*` | 2 ca hết giờ 20 s khi chạy chung | Chạy riêng 4/4 |
| `packages/adapters/git/test/clean-diff.test.ts` | Git chậm làm chạm trần đầu ra | Đã sửa lỗi thật ở #416, #426; đỏ lại thì là lỗi mới |
| vitest pool `forks` trên máy Owner | Worker không khởi động khi máy quá tải | Dùng `--pool=threads --maxWorkers=1` |
| `packages/engine-host/test/memory-index.test.ts` AC-15-26 (dựng lần đầu) | Vượt ngưỡng 3 s (4,9 và 5,6 s, hai lần liền trên CI Windows của #768, 2026-12-29) | Bảy lượt CI khác cùng ngày 1,1–1,9 s; chạy riêng trên máy cả test 0,8–1,0 s, nhánh PR và bản gốc như nhau. Nghi máy CI quá tải, chưa chứng minh được |

## Không được làm

- Không merge, không approve PR, không push thẳng vào `main` / `int/p2-2a`, không xoá branch, không đóng PR, không mở PR thứ hai
  cho cùng task.
- Không dùng `git stash` trần, không `git reset --hard` trên branch đã push, không force-push.
- Máy Owner: hook chặn chạy Python qua heredoc; viết script ra file rồi chạy `python -I <file>`.
- Không đưa khoá / token / dữ liệu thật vào repo.

## Commit

Message tiếng Việt, ngắn, có mã task. Cuối message:

```
Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
```

## Bảng điều phối và kiểm tra nhanh

Ba phiên (Duet, Ra Soat, Cloud) phối hợp qua issue [#447 "Điều phối làn Phase 2"](https://github.com/muilb/aidev-loom/issues/447):
mẫu bình luận, quy tắc (repo công khai: không ghi chi tiết bảo mật, khoá, đường dẫn máy cá nhân) và nhãn `lane:<làn>`,
`can-review`, `review-dat`, `san-sang-merge`, `cho-owner` ghi trong thân issue. Khi bắt đầu một lượt làm việc, chạy:

```
python -I docs/plans/phase2/lane-board.py            # PR mở vào int/main, merge 24 giờ qua, 8 bình luận mới nhất của #447
python -I docs/plans/phase2/lane-board.py --since 3h # chỉ những gì mới từ mốc này
```

Script chỉ dùng thư viện chuẩn Python 3.9+, chạy được trên Windows và Linux; dùng `gh api` nếu có, không thì gọi GitHub REST
API không cần token (60 lệnh gọi/giờ, mỗi lần chạy khoảng 3 lệnh mỗi PR mở + 5). `--self-test` tự kiểm các hàm xử lý.
Kết quả review ghi trên PR với dòng đầu `` ## Review Duet cho #<số> — head `<sha>` — **Đạt** `` (hoặc `**Chưa đạt**`) để script đọc.

## Báo cáo cuối

Ghi **trong mô tả PR** (để điều phối ở bất kỳ đâu cũng đọc được) và gửi cho phiên đã giao việc:
URL PR, head SHA, trạng thái CI, mức rủi ro, mutation tay, những gì đã xong / còn lại, việc chưa kiểm được trên bản đóng gói /
Windows thật, quyết định nào cần Owner, lệnh test đã chạy và kết quả. Ngắn gọn, tiếng Việt.

## Phụ lục A: liệt kê task Phase 2 sẵn sàng

Lưu thành file (ví dụ `remain.py` ở thư mục tạm, không commit), chạy `python -I remain.py origin/int/p2-2a` từ gốc repo. In số task
theo feature và trạng thái, task `doing` kèm phần "Còn lại", task `todo` đã đủ phụ thuộc (sẵn sàng giao), task `todo` còn chờ.

```python
import sys; sys.stdout.reconfigure(encoding="utf-8")
import subprocess, re, collections
ref = sys.argv[1]
files = [f for f in subprocess.run(['git','ls-tree','-r','--name-only',ref,'docs/v2/features'],capture_output=True,text=True,encoding='utf-8').stdout.split() if f.endswith('tasks.md')]
rows = {}
for f in files:
    txt = subprocess.run(['git','show',f'{ref}:{f}'],capture_output=True,text=True,encoding='utf-8').stdout
    for line in txt.splitlines():
        m = re.match(r'\|\s*(T-\d\d-\d\d[a-z]?)\s*\|', line)
        if not m: continue
        c = [x.strip() for x in line.strip().strip('|').split('|')]
        if len(c) >= 8:
            rows[m.group(1)] = dict(desc='|'.join(c[1:-6]), deps=c[-5], lane=c[-4], env=c[-3], lvl=c[-2], st=c[-1], f=f.split('/')[3][:3])
        else:
            rows[m.group(1)] = dict(desc=c[1], deps=c[3] if len(c)>3 else '', lane=c[-2] if len(c)>2 else '', env='p1', lvl='', st=c[-1], f=f.split('/')[3][:3])
p2 = {t: r for t, r in rows.items() if r['env'] != 'p1'}
cnt = collections.Counter((r['f'], r['st'].split()[0] if r['st'] else '?') for r in p2.values())
feats = sorted({r['f'] for r in p2.values()})
print('== counts (phase2 rows)')
for f in feats:
    print(f, {s: n for (ff, s), n in cnt.items() if ff == f})
print('== statuses seen', collections.Counter(r['st'][:12] for r in p2.values()))
def pend(r):
    deps = re.findall(r'T-\d\d-\d\d[a-z]?', r['deps'])
    return [d for d in deps if rows.get(d, {}).get('st') != 'done']
print('== doing')
for t, r in sorted(p2.items()):
    if r['st'].startswith('doing'):
        d = r['desc']
        i = d.find('Còn lại')
        print(f"{t} [{r['lane']}/{r['env']}/m{r['lvl']}] {d[:110]} || {d[i:i+330] if i >= 0 else '-'}")
print('== todo ready')
for t, r in sorted(p2.items()):
    if r['st'].startswith('todo') and not pend(r):
        print(f"{t} [{r['lane']}/{r['env']}/m{r['lvl']}] deps={r['deps'][:60]} :: {r['desc'][:140]}")
print('== todo blocked')
for t, r in sorted(p2.items()):
    if r['st'].startswith('todo') and pend(r):
        print(f"{t} [{r['lane']}/{r['env']}] wait={pend(r)} :: {r['desc'][:90]}")
print('== other statuses')
for t, r in sorted(p2.items()):
    if not (r['st'].startswith('todo') or r['st'].startswith('doing') or r['st'].startswith('done')):
        print(t, r['st'][:80], '::', r['desc'][:80])
```

Lưu ý: dòng task có `|` trong mô tả làm lệch cột ở vài dòng (ví dụ T-03-15 từng hiện là "todo ready" sau khi đã `done`); đọc lại
dòng task gốc trước khi giao.
