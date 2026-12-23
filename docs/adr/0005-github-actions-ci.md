# ADR-0005: Lightweight GitHub Actions CI for Bun and Node compatibility

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers
- **Amendment (2026-12-24):** Replaced the floating current-stable Bun selection with an exact pin and a deliberate upgrade policy.

## Context

PustakaKu relies on Bun for dependency installation and tests while promising a Node runtime exit. Pull requests need fast, deterministic feedback for both claims. The current tests use temporary directories and in-process requests, so they need no database service or repository secrets.

## Decision

Run one minimal GitHub Actions job on pushes to `main` and pull requests targeting `main`. Grant read-only repository contents permission. Check out the source, install exactly Bun `1.5.0` and Node 22, run `bun install --frozen-lockfile`, execute `bun test`, and check each source file with `for file in src/*.js; do node --check "$file"; done`.

Set `packageManager` to `bun@1.5.0` to match the CI pin and `engines.bun` to `>=1.5.0` to declare the minimum Bun version. Do not track a floating Bun release. Bump the CI and `packageManager` pins together in a dedicated pull request with test evidence and a corresponding update to this ADR.

Include a deterministic Node startup/health/termination smoke test in the Bun test suite. It must use an operating-system-assigned port on loopback, an isolated temporary data directory, an environment with `DATABASE_URL` removed, bounded readiness polling, and guaranteed child-process cleanup including an awaited `SIGKILL` fallback. Keep CI free of deployment steps, external network or database dependencies, and secrets.

## Alternatives considered

### Bun-only CI

This is the smallest workflow but does not verify the documented Node exit path.

### A version and database matrix

A matrix may eventually be useful, but it increases cost and complexity before production MySQL fixtures and supported-version policy exist.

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
- MySQL remains outside CI until a tested integration strategy is selected.

## Verification and follow-up

- Keep tests independent from fixed ports, wall-clock assumptions, inherited database configuration, external networks, and shared files.
- Expand to a database or runtime matrix only when support commitments justify it.
- Record deployment automation or secret use in a new ADR.

## References

- `.github/workflows/ci.yml`
- `test/app.test.js`
- `src/server.js`
- ADR-0001
