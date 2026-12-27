# ADR-0001: Hono + Bun with a Hostinger-first deployment lane

- **Status:** Accepted
- **Date:** 2026-12-23
- **Deciders:** Project maintainers
- **Amendment (2026-12-24):** [ADR-0007](0007-dual-database-sqlite-mariadb.md) allows Bun-only APIs inside the planned SQLite adapter; shared code and the MariaDB/Node lane remain portable.

- **Amendment** [ADR 0019](0019-hosted-runtime.md) makes the prebuilt Node archive the hosted default and restricts JSON to local demos.

## Context

PustakaKu needs a small web application that can be packaged for Hostinger's Web App offering while remaining practical to run and test locally. The current scope does not need workers, WebSockets, Redis, or a client-side application framework. The core must also avoid Bun-only APIs so a conventional Node host remains a usable exit path.

Hostinger's actual free-plan behavior and the MySQL path have not yet been verified in production. The JSON file store is useful for local simulation, but is not the intended production database.

## Decision

Use Hono for HTTP routing and server-rendered HTML. Use Bun as the primary install, test, build, and Hostinger-first runtime. Keep application and storage logic on standard JavaScript and `node:*` APIs. Start the same Hono app with `@hono/node-server` when Bun is unavailable.

Use MySQL/MariaDB through `mysql2` as the intended durable production store. Keep the JSON FileStore for local simulation and deterministic tests. Do not introduce Redis, background workers, WebSockets, or a heavy frontend framework until a demonstrated requirement justifies another ADR.

## Alternatives considered

### Laravel or CodeIgniter on generic cPanel hosting

These fit traditional PHP shared hosting well, but would create another implementation lane and duplicate the current JavaScript prototype. They remain fallback references if Hostinger Web App constraints invalidate this decision.

### Node-only runtime

Node has broad hosting support, but Bun is the selected Hostinger-first lane and gives this small project a single fast package/test/build tool. The Node adapter is retained as an exit path rather than the primary lane.

### Bun-specific application APIs

They could simplify some runtime code, but would remove the Node exit and make core behavior harder to verify across hosts.

## Consequences

### Positive

- One small Hono application serves Bun and Node.
- The application avoids a frontend build pipeline and heavy runtime dependencies.
- Local tests can exercise the FileStore without external infrastructure.
- Node syntax and startup smoke tests guard the portability claim.

### Negative and risks

- Hostinger support remains provisional until tested on a real account.
- MySQL behavior needs integration verification against a real compatible server.
- Server-rendered UI has different interaction constraints than a rich SPA.
- FileStore success does not prove production database behavior.

## Verification and follow-up

- Run the Bun suite and check every source file in CI with `find src scripts -name '*.js' -print0 | xargs -0 -n1 node --check`.
- Run a Node-process health smoke test without fixed ports or external services.
- Keep `docs/COMPATIBILITY.md` honest about verified and unverified targets.
- Create a superseding ADR if production hosting requires PHP, another database, or Bun-only features.

## References

- `src/server.js`
- `src/app.js`
- `src/store.js`
- `docs/COMPATIBILITY.md`
