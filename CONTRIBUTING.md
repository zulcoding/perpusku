# Contributing

## Local checks

Install the locked dependencies and run the same core checks as CI:

```sh
bun install --frozen-lockfile
bun test
find src scripts -name '*.js' -print0 | xargs -0 -n1 node --check
```

For a release check, run `bun run release`, then `node scripts/check-release.js` with `TEST_MARIADB_URL` set to an empty disposable database. The command installs a synthetic library in that database and leaves the test data in place. Never point a test command at a real installation.

Tests must be deterministic: use temporary directories, operating-system-assigned ports, bounded waits, and guaranteed process cleanup. Do not depend on external networks, shared local state, production data, or committed secrets.

## Architecture Decision Records

Architecture decisions are versioned in [`docs/adr/`](docs/adr/). **Every pull request that makes or changes an architecture decision must add or update the relevant ADR in that same pull request.** This includes durable changes to runtime/hosting, system boundaries, storage, security, integrations, or deployment strategy.

Copy [`docs/adr/template.md`](docs/adr/template.md) for a new decision, use the next sequential number, and update the ADR index. If a decision replaces an earlier one, mark the earlier ADR as superseded and cross-link both records.

## Security and data

- Never commit passwords, API keys, cookies, production backups, or environment files containing secrets.
- Preserve installer locking, optional bootstrap-secret checks, authenticated administrative APIs, and backup validation.
- Keep demo/sample data explicitly labeled and separate from claims about persisted operational features.
- Do not deploy or perform a live installation as part of routine development verification.
