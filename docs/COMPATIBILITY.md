# Compatibility matrix (spike, local simulation only)
| Target | Status | Notes |
|---|---|---|
| Hostinger Web App, Hono preset, Bun runtime | supported-with-limitations (unverified) | Primary lane per Rizky 2026-12-23. Needs real Free-plan smoke; MySQL needs paid plan. 120s timeout, no websockets/workers, cron only. |
| Hostinger/any Node 18+ host | supported (local Node 24 smoke) | Exit path: same code via @hono/node-server, no Bun-only APIs in core. |
| Generic cPanel PHP shared hosting | unsupported for this lane | Would need Laravel/CI4 lane (demoted to fallback reference). |
| MySQL/MariaDB | implemented, unverified live | mysql2 store, standard schema; no local MySQL on VM, not yet run against real MySQL. |
| File store (JSON) | simulation only | Local proof/backup shape; NOT production DB path. |
| Redis/workers/websockets | not required | By design. |
