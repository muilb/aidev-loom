// Đoán loại host và dựng link tạo PR (F10 R6b, R6c; T-10-24).
import { describe, expect, it } from 'vitest';
import { prLinkOf, resolvePrHost, samePr, webUrlOf } from '../src/index.ts';

const at = { baseBranch: 'main', branch: 'aidev/dev/1-x' };

describe('webUrlOf', () => {
  it.each([
    ['https://github.com/acme/app.git', 'https://github.com/acme/app'],
    ['https://an:mat-khau@git.example.test:8443/g/sub/app.git/', 'https://git.example.test:8443/g/sub/app'],
    ['git@bitbucket.org:team/app.git', 'https://bitbucket.org/team/app'],
    ['ssh://git@git.example.test:2222/team/app', 'https://git.example.test/team/app'],
    ['D:\\repos\\app.git', null], ['/srv/app.git', null], ['http://git.example.test/a/b', null],
  ])('%s', (remote, web) => expect(webUrlOf(remote)).toBe(web));
});

describe('resolvePrHost', () => {
  it.each([
    ['https://github.com/a/b', 'github'], ['https://ghe.example.test/a/b', 'github'], ['https://gitlab.com/a/b', 'gitlab'],
    ['git@gitlab-nb.example.test:a/b.git', 'gitlab'], ['https://GitLab.example.test:8443/a/b', 'gitlab'], ['https://mygitlabber.test/a/b', 'github'],
    ['git@bitbucket.org:a/b.git', 'bitbucket'], ['/srv/app.git', 'github'],
  ])('AC-10-22, 27: auto đoán %s → %s', (remote, host) => {
    expect([resolvePrHost(undefined, remote), resolvePrHost('auto', remote)]).toEqual([host, host]);
  });

  it('AC-10-20: khai báo thì không đoán', () => {
    expect(resolvePrHost('gitlab', 'https://git.example.test/team/app.git')).toBe('gitlab');
    expect(resolvePrHost('other', 'https://github.com/a/b')).toBe('other');
  });
});

describe('prLinkOf', () => {
  it('AC-10-20, 22, 27: ba host có dạng sẵn', () => {
    expect(prLinkOf({ host: 'github', remoteUrl: 'https://github.com/acme/app', ...at, baseBranch: 'release/bản-1' })).toBe('https://github.com/acme/app/compare/release/b%E1%BA%A3n-1...aidev/dev/1-x?expand=1');
    expect(prLinkOf({ host: 'gitlab', remoteUrl: 'https://git.example.test/team/app.git', ...at })).toBe(
      'https://git.example.test/team/app/-/merge_requests/new?merge_request%5Bsource_branch%5D=aidev%2Fdev%2F1-x&merge_request%5Btarget_branch%5D=main',
    );
    expect(prLinkOf({ host: 'bitbucket', remoteUrl: 'git@bitbucket.org:team/app.git', ...at })).toBe('https://bitbucket.org/team/app/pull-requests/new?source=aidev%2Fdev%2F1-x&dest=main');
  });

  it('AC-10-21: other thay đúng ba chỗ, mã hoá cả `/` và chữ có dấu; không có mẫu → không có link', () => {
    const other = { host: 'other' as const, remoteUrl: 'https://git.example.test/team/app.git', baseBranch: 'release/bản-1', branch: 'aidev/a/7-sua-loi' };
    expect(prLinkOf({ ...other, newUrl: '{web}/pulls/new?from={branch}&to={base}' })).toBe('https://git.example.test/team/app/pulls/new?from=aidev%2Fa%2F7-sua-loi&to=release%2Fb%E1%BA%A3n-1');
    expect(prLinkOf(other)).toBeUndefined();
  });

  it('AC-10-21: thế một lượt; tên nhánh có chữ `{branch}`, `{base}` hay `{web}` không bị thế tiếp', () => {
    const odd = { host: 'other' as const, remoteUrl: 'https://git.example.test/team/app.git', baseBranch: '{branch}', branch: 'a/{base}-{web}' };
    expect(prLinkOf({ ...odd, newUrl: '{web}/new?b={base}&h={branch}' })).toBe('https://git.example.test/team/app/new?b=%7Bbranch%7D&h=a%2F%7Bbase%7D-%7Bweb%7D');
  });

  it('không suy được trang web → không có link, trừ mẫu other có địa chỉ đầy đủ', () => {
    const bare = { remoteUrl: '/srv/app.git', ...at };
    for (const host of ['github', 'gitlab', 'bitbucket'] as const) expect(prLinkOf({ host, ...bare })).toBeUndefined();
    expect(prLinkOf({ host: 'other', newUrl: '{web}/new', ...bare })).toBeUndefined();
    expect(prLinkOf({ host: 'other', newUrl: 'https://git.example.test/new?b={branch}', ...bare })).toBe('https://git.example.test/new?b=aidev%2Fdev%2F1-x');
  });
});

describe('samePr (T-10-60)', () => {
  const PR = 'https://github.com/Acme/web-app/pull/7';
  it.each([PR, `${PR}/`, 'https://GitHub.com/acme/WEB-APP/pull/7'])('%s → cùng PR', (url) => expect([samePr(PR, url), samePr(url, PR)]).toEqual([true, true]));
  it.each(['https://github.com/acme/web-app/pull/70', 'https://github.com/acme/web/pull/7', 'https://ghe.example.test/acme/web-app/pull/7', 'https://github.com/acme/web-app/pull/7/files', ''])(
    '%s → khác PR', (url) => expect([samePr(PR, url), samePr(url, PR)]).toEqual([false, false]));
  it('không phải link PR của GitHub → so nguyên văn', () => {
    const mr = 'https://gitlab.example.test/a/b/-/merge_requests/3';
    expect([samePr(mr, mr), samePr(mr, `${mr}/`)]).toEqual([true, false]);
  });
});
