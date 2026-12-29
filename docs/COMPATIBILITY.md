# Hosting compatibility

| Target | Status | Notes |
|---|---|---|
| Prebuilt Node ZIP | Verified locally on Node 24 | Node 22 is the CI target. Run `npm start` or `node server.cjs` in the extracted directory. |
| Bun 1.5.0 | Source and build toolchain | Install with the frozen lockfile. Run the source with `bun run start:bun`. |
| MariaDB 10.11 | Primary integration target | Tests cover migrations, concurrent writers, catalog projections, restore and package startup. Requires InnoDB and permission to create and alter tables. |
| MySQL 8.4 | Local packaged workflow tested | Validate provider authentication and TLS settings. The local test used a trusted server public key on loopback. |
| [Hostinger Web App](https://www.hostinger.com/id/web-app-hosting) with managed MySQL | Candidate for the hosted pilot | Follow the [Indonesian guide](PANDUAN-HOSTING.md). A real account redeploy is still required. |
| [Hostinger Free](https://www.hostinger.com/support/hostinger-free-plan-limits-and-whats-included/) | No bundled MySQL | Its included PocketBase service is unsupported. The app would need a separate compatible database. |
| [alwaysdata Free](https://help.alwaysdata.com/en/docs/admin-billing/billing/public-cloud-prices/) | Unverified noncommercial candidate | Confirm eligibility, [Node website](https://help.alwaysdata.com/en/docs/web-hosting/languages/nodejs/configuration/) and [MariaDB](https://help.alwaysdata.com/en/docs/web-hosting/databases/mariadb/) on the selected account. Test memory and latency. |
| [DomaiNesia Nimbus Go](https://www.domainesia.com/hosting/) | Unverified Indonesian candidate | Check the Node application panel, startup command and SQL permissions. |
| PHP-only accounts and GitHub Pages | Unsupported | The application requires a server-side JavaScript runtime. |
| SQLite | Planned | Needs the adapter and a private persistent directory. |
| JSON | Local demo only | One process on loopback. Never use a deployment directory for live data. |

The application needs no Redis, background worker, cron job or WebSocket service. Schedule independent database backups at the hosting provider. Validate a restore and test real scanners and printers before first use.
