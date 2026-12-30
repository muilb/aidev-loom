Look at these points in particular:

- **Behaviour:** wrong results at the edges (empty, very large, repeated or concurrent input), errors that are swallowed, resources that are not released.
- **Existing callers:** a changed function, format or default that code elsewhere in the repository still uses the old way. Search for the callers before you decide.
- **Security:** input that reaches a shell, a path, a query or a page without being checked; secrets in code, logs or test data.
- **Tests:** each changed behaviour has a test that would fail without the change. A test that was removed or weakened needs a clear reason.
- **Conventions:** rules written in this repository, such as `CLAUDE.md`, `AGENTS.md` or a contributing guide.

Do not report formatting, naming taste or anything a linter already checks. The plan in the context is guidance: a different solution that still does what the request asks for is not a problem.
