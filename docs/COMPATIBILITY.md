# Compatibility matrix (spike, local simulation only)
| Target | Status | Notes |
|---|---|---|
| Hostinger Web App, Hono preset, Bun runtime | supported-with-limitations (unverified) | Primary lane per Rizky 2026-12-23. Needs real Free-plan smoke; MySQL needs paid plan. 120s timeout, no websockets/workers, cron only. |
| Hostinger/any Node 18+ host | supported (local Node 24 smoke) | Exit path: same code via @hono/node-server, no Bun-only APIs in core. |
| SQLite | planned, not implemented | [ADR-0007](adr/0007-dual-database-sqlite-mariadb.md) requires Bun and persistent private storage for this adapter. |
| Generic cPanel PHP shared hosting | unsupported for this lane | Would need Laravel/CI4 lane (demoted to fallback reference). |
| MySQL/MariaDB | MariaDB 10.11 integration; production unverified | `mysql2` store with MariaDB 10.11 storage checks in CI. Other versions and Hostinger production are unverified. |
| File store (JSON) | simulation only | Local proof/backup shape; NOT production DB path. |
| Redis/workers/websockets | not required | By design. |
