#!/usr/bin/env python3
"""Bảng làn Phase 2: in tình hình PR và bảng điều phối (issue #447) trong khoảng 20–30 dòng.

Dùng chung cho 3 phiên (Duet, Ra Soat, Cloud). Python 3.9+, chỉ thư viện chuẩn, chạy được trên Windows và Linux.

    python -I docs/plans/phase2/lane-board.py              # 24 giờ qua, 8 bình luận mới nhất của issue điều phối
    python -I docs/plans/phase2/lane-board.py --since 3h   # chỉ những gì mới trong 3 giờ (cũng nhận 30m, 2d, 2026-12-22T09:00)
    python -I docs/plans/phase2/lane-board.py --self-test  # tự kiểm các hàm xử lý, không gọi mạng

Nguồn dữ liệu: dùng `gh api` nếu máy có `gh` đã đăng nhập; không thì gọi thẳng GitHub REST API (repo công khai nên không cần
token; có biến GH_TOKEN / GITHUB_TOKEN thì dùng). Mỗi lần chạy tốn khoảng 3 lệnh gọi cho mỗi PR đang mở cộng 5; không token thì
GitHub cho 60 lệnh gọi mỗi giờ cho một địa chỉ IP.
"""
import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

REPO = 'muilb/aidev-loom'
ISSUE = 447
INT = 'int/p2-2a'
BASES = (INT, 'main')
API = 'https://api.github.com/'
# Dòng đầu bình luận review trên PR, ví dụ: ## Review Duet cho #438 — head `55f32060` — **Đạt**
REVIEW_RE = re.compile(r'^#*\s*Review\b.*?head\s*`([0-9a-f]{7,40})`.*?\*\*(Đạt|Chưa đạt|Không đạt)\*\*', re.IGNORECASE)
WINDOWS_RE = re.compile(r'^gates\b.*windows', re.IGNORECASE)
FAILED = {'failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale'}
IGNORED = {'skipped', 'neutral'}


# ---------- xử lý dữ liệu (không gọi mạng, có self-test) ----------

def parse_time(s):
    return datetime.fromisoformat(s.replace('Z', '+00:00'))


def parse_since(text, now, tz):
    """'24h', '30m', '2d' tính lùi từ now; hoặc mốc ISO (không ghi múi giờ thì hiểu là giờ của tz)."""
    m = re.fullmatch(r'\s*(\d+)\s*([mhd])\s*', text)
    if m:
        unit = {'m': 'minutes', 'h': 'hours', 'd': 'days'}[m.group(2)]
        return now - timedelta(**{unit: int(m.group(1))})
    t = datetime.fromisoformat(text.strip())
    return t if t.tzinfo else t.replace(tzinfo=tz)


def latest_runs(check_runs):
    """Một check có thể chạy nhiều lần (nhiều sự kiện workflow): giữ lần mới nhất theo id cho mỗi tên."""
    best = {}
    for r in check_runs:
        if r['name'] not in best or r['id'] > best[r['name']]['id']:
            best[r['name']] = r
    return [r for r in best.values() if r.get('conclusion') not in IGNORED]


def ci_state(runs):
    if any(r.get('conclusion') in FAILED for r in runs):
        return 'đỏ'
    if any(r.get('status') != 'completed' for r in runs):
        return 'chạy'
    return 'xanh' if runs else '—'


def ci_summary(check_runs):
    """(CI chung, riêng job gates Windows, tên các check đỏ)."""
    runs = latest_runs(check_runs)
    win = [r for r in runs if WINDOWS_RE.search(r['name'])]
    red = sorted(r['name'] for r in runs if r.get('conclusion') in FAILED)
    return ci_state(runs), ci_state(win), red


def first_line(body):
    for line in (body or '').splitlines():
        if line.strip():
            return line.strip()
    return ''


def review_state(comments, head_sha):
    """Kết quả review mới nhất ghi trên PR; '(head cũ)' khi review cho commit khác head hiện tại."""
    verdict = None
    for c in comments:
        m = REVIEW_RE.search(first_line(c.get('body')))
        if m:
            verdict = m
    if not verdict:
        return '—'
    word = 'đạt' if verdict.group(2).lower() == 'đạt' else 'chưa đạt'
    return word if head_sha.startswith(verdict.group(1)) else word + ' (head cũ)'


def conflict_state(pr):
    if pr.get('mergeable') is False or pr.get('mergeable_state') == 'dirty':
        return 'xung đột'
    if pr.get('mergeable_state') == 'behind':
        return 'sau base'
    return '?' if pr.get('mergeable') is None else 'ok'


def lane_of(pr):
    for lab in pr.get('labels', []):
        if lab['name'].startswith('lane:'):
            return lab['name'][5:]
    m = re.match(r'p2/([^/]+)/', pr['head']['ref'])
    return m.group(1) if m else '-'


def short(text, n):
    text = ' '.join(text.split())
    return text if len(text) <= n else text[:n - 1] + '…'


def clean_summary(body):
    """Dòng đầu bình luận điều phối, bỏ dấu markdown."""
    return short(re.sub(r'^[#>\-\s]+|\*\*|__|`', '', first_line(body)), 100)


def pr_line(pr, checks, comments):
    ci, win, red = ci_summary(checks)
    labels = [lab['name'] for lab in pr.get('labels', []) if not lab['name'].startswith('lane:')]
    kind = 'nháp ' if pr.get('draft') else 'Ready'
    line = (f"  #{pr['number']} {lane_of(pr):<3} {kind} CI {ci:<4} · Win {win:<4} · review "
            f"{review_state(comments, pr['head']['sha'])} · {conflict_state(pr)}  {' '.join(labels)}  "
            f"{short(pr['title'], 48)}")
    return [line] + ([f"      check đỏ: {', '.join(red)}"] if red else [])


def fmt_time(s, tz, today=None):
    """Giờ:phút nếu cùng ngày `today` (theo tz), không thì kèm ngày/tháng."""
    t = parse_time(s).astimezone(tz)
    return t.strftime('%H:%M' if today is not None and t.date() == today else '%d/%m %H:%M')


def merged_line(base, pulls, since, tz, today, shown=10):
    """PR merge vào base từ mốc since, mới nhất trước; chỉ in `shown` PR đầu. API trả tối đa len(pulls) PR."""
    done = [p for p in pulls if p.get('merged_at') and parse_time(p['merged_at']) >= since]
    done.sort(key=lambda p: p['merged_at'], reverse=True)
    items = ', '.join(f"#{p['number']} {fmt_time(p['merged_at'], tz, today)}" for p in done[:shown]) or '—'
    more = f', … +{len(done) - shown}' if len(done) > shown else ''
    count = f'≥{len(done)}' if pulls and len(done) == len(pulls) else str(len(done))
    return f"Merge vào {base} ({count}): {items}{more}"


# ---------- gọi GitHub ----------

class Api:
    def __init__(self, mode):
        self.mode = mode if mode != 'auto' else ('gh' if shutil.which('gh') else 'rest')
        self.calls = 0
        self.token = os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')

    def get(self, path):
        self.calls += 1
        if self.mode == 'gh':
            r = subprocess.run(['gh', 'api', path], capture_output=True, text=True, encoding='utf-8', timeout=60)
            if r.returncode == 0:
                return json.loads(r.stdout)
            self.mode = 'rest'  # gh chưa đăng nhập hoặc lỗi: chuyển sang REST cho các lệnh sau
        req = urllib.request.Request(API + path, headers={
            'Accept': 'application/vnd.github+json', 'User-Agent': 'aidev-loom-lane-board',
            **({'Authorization': f'Bearer {self.token}'} if self.token else {})})
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                return json.loads(resp.read().decode('utf-8'))
        except urllib.error.HTTPError as e:
            if e.code in (403, 429):
                sys.exit('GitHub từ chối vì hết lượt gọi API (không token: 60 lệnh/giờ). Đặt GH_TOKEN hoặc chờ rồi chạy lại.')
            raise

    def tail(self, path, total, n):
        """n mục cuối của một danh sách theo trang (bình luận xếp cũ → mới)."""
        if total <= 0:
            return []
        last = (total - 1) // 100 + 1
        items = self.get(f'{path}?per_page=100&page={last}')
        if len(items) < n and last > 1:
            items = self.get(f'{path}?per_page=100&page={last - 1}') + items
        return items[-n:]


def build(api, since, since_given, n_comments, tz, now):
    r = f'repos/{REPO}'
    opened = [p for p in api.get(f'{r}/pulls?state=open&per_page=100') if p['base']['ref'] in BASES]
    out = []
    for base in BASES:
        group = sorted((p for p in opened if p['base']['ref'] == base), key=lambda p: -p['number'])
        out.append(f'PR mở vào {base} ({len(group)})')
        for p in group:
            pr = api.get(f"{r}/pulls/{p['number']}")
            checks = api.get(f"{r}/commits/{pr['head']['sha']}/check-runs?per_page=100")['check_runs']
            comments = api.tail(f"{r}/issues/{p['number']}/comments", pr.get('comments', 0), 100)
            out += pr_line(pr, checks, comments)
    for base in BASES:
        closed = api.get(f'{r}/pulls?state=closed&base={base}&sort=updated&direction=desc&per_page=50')
        out.append(merged_line(base, closed, since, tz, now.astimezone(tz).date()))
    issue = api.get(f'{r}/issues/{ISSUE}')
    if since_given:
        stamp = since.astimezone(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')
        notes = api.get(f'{r}/issues/{ISSUE}/comments?per_page=100&since={stamp}')[-20:]
        out.append(f'Issue #{ISSUE} · {len(notes)} bình luận từ {since.astimezone(tz).strftime("%d/%m %H:%M")}')
    else:
        notes = api.tail(f'{r}/issues/{ISSUE}/comments', issue.get('comments', 0), n_comments)
        out.append(f'Issue #{ISSUE} · {len(notes)} bình luận mới nhất')
    out += [f"  {fmt_time(c['created_at'], tz)} {clean_summary(c['body'])}" for c in notes] or ['  —']
    head = (f"Bảng làn {REPO} · {now.astimezone(tz).strftime('%d/%m %H:%M')} (UTC{tz.utcoffset(None).total_seconds() / 3600:+.0f})"
            f" · nguồn {api.mode} · {api.calls} lệnh gọi · merge tính từ {since.astimezone(tz).strftime('%d/%m %H:%M')}")
    return [head] + out


# ---------- tự kiểm ----------

def self_test():
    tz = timezone(timedelta(hours=7))
    now = datetime(2026, 12, 22, 5, 0, tzinfo=timezone.utc)
    assert parse_since('3h', now, tz) == datetime(2026, 12, 22, 2, 0, tzinfo=timezone.utc)
    assert parse_since('2026-12-22T09:00', now, tz) == datetime(2026, 12, 22, 2, 0, tzinfo=timezone.utc)
    run = lambda i, name, status='completed', concl='success': {'id': i, 'name': name, 'status': status, 'conclusion': concl}
    checks = [run(1, 'gates (windows-latest)', concl='failure'), run(5, 'gates (windows-latest)', 'in_progress', None),
              run(2, 'gates-light (ubuntu-latest)'), run(3, 'e2e packaged (windows-latest)', concl='skipped')]
    assert ci_summary(checks) == ('chạy', 'chạy', []), ci_summary(checks)
    assert ci_summary(checks + [run(6, 'risk-level', concl='failure')]) == ('đỏ', 'chạy', ['risk-level'])
    assert ci_summary([run(1, 'x', concl='skipped')]) == ('—', '—', [])
    review = {'body': '## Review Duet cho #438 — head `55f32060` — **Đạt**\n\nchi tiết'}
    assert review_state([review], '55f320601c15') == 'đạt'
    assert review_state([review], 'aaaa') == 'đạt (head cũ)'
    assert review_state([review, {'body': '## Review Duet cho #438 — head `abc1234` — **Chưa đạt**'}], 'abc1234ff') == 'chưa đạt'
    assert review_state([{'body': 'có chữ Review nhưng không đúng dạng **Đạt**'}], 'x') == '—'
    assert conflict_state({'mergeable': False, 'mergeable_state': 'dirty'}) == 'xung đột'
    assert conflict_state({'mergeable': None, 'mergeable_state': 'unknown'}) == '?'
    assert conflict_state({'mergeable': True, 'mergeable_state': 'blocked'}) == 'ok'
    pr = {'labels': [{'name': 'risk:1'}], 'head': {'ref': 'p2/dY/T-13-15-x'}}
    assert lane_of(pr) == 'dY'
    assert lane_of({**pr, 'labels': [{'name': 'lane:dZ'}]}) == 'dZ'
    assert clean_summary('\n**Từ Duet → Ra Soat:** review #444 đạt\nchi tiết') == 'Từ Duet → Ra Soat: review #444 đạt'
    pulls = [{'number': 1, 'merged_at': '2026-12-22T04:31:46Z'}, {'number': 2, 'merged_at': None},
             {'number': 3, 'merged_at': '2026-12-20T00:00:00Z'}]
    today = now.astimezone(tz).date()
    assert merged_line(INT, pulls, parse_since('24h', now, tz), tz, today) == f'Merge vào {INT} (1): #1 11:31'
    assert merged_line(INT, pulls, parse_since('3d', now, tz), tz, today, shown=1) == f'Merge vào {INT} (2): #1 11:31, … +1'
    assert merged_line(INT, pulls[:1], parse_since('3d', now, tz), tz, today) == f'Merge vào {INT} (≥1): #1 11:31'
    assert fmt_time('2026-12-21T12:46:00Z', tz, today) == '21/12 19:46'
    print('self-test: đạt')


def main(argv=None):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
    ap = argparse.ArgumentParser(description='Bảng làn Phase 2 (PR + issue điều phối).')
    ap.add_argument('--since', help='mốc thời gian: 3h, 30m, 2d hoặc 2026-12-22T09:00 (mặc định 24h)')
    ap.add_argument('--comments', type=int, default=8, help='số bình luận mới nhất của issue điều phối (mặc định 8)')
    ap.add_argument('--source', choices=['auto', 'gh', 'rest'], default='auto', help='nguồn dữ liệu (mặc định auto)')
    ap.add_argument('--tz', type=float, default=7, help='lệch giờ so với UTC khi in giờ (mặc định 7, giờ Việt Nam)')
    ap.add_argument('--self-test', action='store_true', help='tự kiểm các hàm xử lý, không gọi mạng')
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    tz = timezone(timedelta(hours=a.tz))
    now = datetime.now(timezone.utc)
    since = parse_since(a.since or '24h', now, tz)
    print('\n'.join(build(Api(a.source), since, a.since is not None, a.comments, tz, now)))


if __name__ == '__main__':
    main()
