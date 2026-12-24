# ADR-0010: One origin guard for every POST

- **Status:** Accepted
- **Date:** 2026-12-24

## Context

`SameSite=Lax` does not withhold a staff session cookie on same-site requests from a sibling subdomain. The logout and theme routes checked origin locally, but other staff routes did not use that check. Login can set a session cookie and installation can create an admin and write initial state, so both also need the guard.

## Decision

Global Hono middleware rejects untrusted POSTs with HTTP 403 before any route handler runs. Every browser signal present must agree: `Sec-Fetch-Site` must be `same-origin`, and `Origin` must exactly match the expected scheme, host and port. Unknown and opaque values (including `none` and `null`, respectively) are denied. With only one signal present, a matching value is sufficient. GET and other methods are unchanged; register new write routes as POST or extend this guard to their methods.

The expected origin is the request URL's origin by default or the exact configured `PUBLIC_ORIGIN` behind a reverse proxy. The app does not trust client-supplied `Forwarded` or `X-Forwarded-*` headers for this check. Proxies must preserve `Origin` and `Sec-Fetch-Site` and must not inject the client opt-in header.

POSTs without either browser header require `X-Pustakaku-Client: 1`. Browser forms cannot set that header; cross-origin scripts would need a successful CORS preflight, which the app does not grant. Keep credentialed CORS closed to untrusted origins, including at the proxy. The opt-in is not authentication and cannot override a denied browser signal. Existing authentication, installer bootstrap, circulation tokens and session-epoch fences remain unchanged.

## Alternatives and consequences

- Trusting a cookie by itself in the absence of both headers cannot distinguish a CLI client from a browser that omits metadata. Existing headerless automation must opt in, and browsers that send neither header cannot submit ordinary forms.
- Trusting `same-origin` over a conflicting `Origin` would hide proxy misconfiguration. Configure a canonical public origin when the URL seen by the app differs; when configured, POSTs from other origins are intentionally unsupported.

## Verification

Route-level tests replay valid requests with sibling-origin metadata and verify no cookie or persisted state changes, including the live session epoch and generation. The same requests succeed with same-origin metadata. Separate tests cover missing, invalid, and contradictory metadata, CLI opt-in, CORS preflight, and the configured origin behind a proxy.
