# ADR 0019 · Hosted runtime and a portable Node release

**Accepted** · Amends [ADR 0001](0001-hono-bun-hostinger-first.md), [ADR 0005](0005-github-actions-ci.md) and the rollout plan in [ADR 0007](0007-dual-database-sqlite-mariadb.md).

## Context

A new release directory does not contain the previous deployment's files. An installation on the JSON store can appear to disappear when the host switches directories. Some shared hosts have no Bun or shell access. The design must work with an existing SQL account and an application control panel.

## Decision

Build one CommonJS server with the locked Bun toolchain and distribute a ZIP with a minimal Node manifest, third-party notices and the Indonesian hosting guide. Use Node 22 or 24 for the archive. Keep Bun for source development, testing and optional source runtime. The deployable program needs no package downloads. CI verifies installation, a real loan, restart from a separate extraction, return and recovery against a disposable database.

The executable defaults to hosted mode, independent of the host's NODE_ENV. Require a MySQL URL and an exact HTTPS public origin. Migrate under the existing database lock before listening. Reject missing settings, a missing administrator or an incomplete installation. Require an installer code of at least 16 characters for a fresh database. Claim the unique configuration row in the installation transaction. Never clear preexisting rows to perform a first install. Retire the bootstrap variable on the host after installing. Reopening the installer with an empty database will then require an explicit setup step.

Use the public HTTPS origin when marking the staff cookie Secure behind a reverse proxy. Hosted staff sign-ins have a signed 12-hour expiry. Upgrading requires a fresh login. Keep origin checks, staff write fences, the restore revision and explicit global logout. Keep the sample import and JSON files in loopback-only demos with PERPUSKU_DEMO=1. Reject demo mode when a database or production NODE_ENV is supplied.

## Alternatives and consequences

A source-only build puts runtime selection and dependency installation on every host. Including the Node interpreter would make the upload platform-specific. The single server bundle requires rebuilding to update a library dependency. SQL is a hosting prerequisite. A managed PocketBase account does not implement this storage contract.

## Verification

See [runtime tests](../../test/runtime.test.js), [database setup and import tests](../../test/item-import.test.js) and [package verification](../../scripts/check-release.js). Test the actual account's domain, migration permissions and redeploy behavior before the first real loan.
