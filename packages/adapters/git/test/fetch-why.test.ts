import type { ProcessResult } from '@aidev/contracts';
import { describe, expect, it } from 'vitest';
import { fetchError } from '../src/fetch-why.ts';
import { GitCommandError } from '../src/git.ts';

const failed = (stderr: string, over: Partial<ProcessResult> = {}) =>
  fetchError(new GitCommandError(['fetch'], { outcome: 'exited', exitCode: 128, stdout: '', stderr, ...over } as ProcessResult));

describe('F12 R23: đọc vì sao fetch lỗi (T-10-71)', () => {
  it.each([
    ['login', "fatal: could not read Username for 'https://github.com': terminal prompts disabled"],
    ['login', "remote: Invalid username or token. Password authentication is not supported for Git operations.\nfatal: Authentication failed for 'https://github.com/a/b.git/'"],
    ['login', 'git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.'],
    ['access', "remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found"],
    ['access', 'ERROR: Repository not found.\nfatal: Could not read from remote repository.'],
    ['access', "remote: Permission to a/b.git denied to c.\nfatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 403"],
    ['no_branch', "fatal: couldn't find remote ref refs/heads/main"],
    ['network', "fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com"],
    ['network', 'ssh: connect to host github.com port 22: Connection timed out\nfatal: Could not read from remote repository.'],
    ['network', "fatal: unable to access 'https://github.com/a/b.git/': Recv failure: Connection was reset"],
    ['network', "fatal: unable to access 'https://github.com/a/b.git/': OpenSSL SSL_connect: Connection was aborted in connection to github.com:443"],
    ['other', "error: cannot open '.git/FETCH_HEAD': Permission denied"],
    ['other', "error: cannot lock ref 'refs/remotes/origin/main': Unable to create '/repo/.git/refs/remotes/origin/main.lock': Permission denied"],
    ['other', "fatal: unable to access 'https://x.test/a.git/': SSL certificate problem: self-signed certificate"],
    ['other', 'Host key verification failed.\nfatal: Could not read from remote repository.'],
  ])('%s ← %s', (why, stderr) => {
    expect(failed(stderr).why).toBe(why);
  });

  it('quá giờ → timeout dù stderr có gì; lỗi không phải của git → other', () => {
    expect(failed('fatal: Authentication failed', { outcome: 'timeout', exitCode: null })).toEqual({ why: 'timeout', text: '' });
    expect(fetchError(new Error('khoá repo bận'))).toEqual({ why: 'other', text: '' });
  });

  it('INV-12: dòng git báo được che secret trước khi cắt', () => {
    const key = `ghp_${'a1'.repeat(18)}`;
    const { text } = failed(`fatal: Authentication failed for 'https://dev:${key}@github.com/a/b.git/'`);
    expect(text).not.toContain('ghp_');
    expect(text).toContain('github.com/a/b.git');
    expect(failed(`fatal: ${'x '.repeat(140)}${key}`).text).not.toContain('ghp_');
  });
});
