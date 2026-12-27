# ADR-0005: Lightweight GitHub Actions CI for Bun and Node compatibility

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers
- **Amendments (2026-12-24):** Pinned Bun exactly with a deliberate upgrade policy. Added job-local MariaDB verification for [ADR-0007](0007-dual-database-sqlite-mariadb.md).

- **Release checks** [ADR 0019](0019-hosted-runtime.md) adds a standalone Node package test and a workflow artifact after the SQL suite.

## Context

PustakaKu relies on Bun for dependency installation and tests while promising a Node runtime exit. Pull requests need fast, deterministic feedback for both claims. The file-backed and Node smoke tests use temporary directories; SQL behavior also needs verification with a real database and no repository secrets.

## Decision

Run one minimal GitHub Actions job on pushes to `main` and pull requests targeting `main`. Grant read-only repository contents permission. Check out the source, install exactly Bun `1.5.0` and Node 22, run `bun install --frozen-lockfile`, execute `bun test`, and check each source file with `find src scripts -name '*.js' -print0 | xargs -0 -n1 node --check`.

Set `packageManager` to `bun@1.5.0` to match the CI pin and `engines.node` to `>=22` for the hosted runtime. Do not track a floating Bun release. Bump the CI and `packageManager` pins together in a dedicated pull request with test evidence and a corresponding update to this ADR.

Include a deterministic Node startup/health/termination smoke test in the Bun test suite. It must use an operating-system-assigned port on loopback, an isolated temporary data directory, an environment with `DATABASE_URL` removed, bounded readiness polling, and guaranteed child-process cleanup including an awaited `SIGKILL` fallback. Keep CI free of deployment steps, external databases, and repository secrets.

In the same job, start a health-checked `mariadb:10.11` service with disposable credentials. Require a real connection and version query, then run the shared storage characterization with `TEST_MARIADB_URL` set. Locally, that characterization skips explicitly if the URL is unset; when set, it requires an empty disposable database and fails on connection or test errors.

## Alternatives considered

### Bun-only CI

This is the smallest workflow but does not verify the documented Node exit path.

### A version and database matrix

A matrix may eventually be useful, but one MariaDB service covers the current database target without multiplying CI jobs.

### Deployment from CI

Automatic deployment is outside the current local-prototype scope and would require credentials, environment protections, rollback policy, and another decision.

## Consequences

### Positive

- Every main-branch change and pull request receives consistent checks.
- Frozen installation catches lockfile drift.
- Node syntax and process smoke tests make portability regressions visible.
- CI requires no privileged token or application secret.

### Negative and risks

- The Hostinger Bun version is unverified; the CI pin does not establish which Bun version runs on the host or prove compatibility there.
- The pinned Bun version misses upstream fixes until the pin is deliberately bumped.
- Syntax and startup checks are not a full Node-specific functional suite.
- MariaDB 10.11 coverage does not establish compatibility with other MySQL/MariaDB versions or production hosting.

## Verification and follow-up

- Keep tests independent from fixed ports, wall-clock assumptions, inherited application database configuration, external services, and shared files.
- Expand to a database or runtime matrix only when support commitments justify it.
- Record deployment automation or secret use in a new ADR.

## References

- `.github/workflows/ci.yml`
- `test/app.test.js`
- `src/server.js`
- ADR-0001
