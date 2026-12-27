# LoadLab

LoadLab measures HTTP responses from its own server. It provides small sequential quick checks for public sites, and paced benchmarks and controlled concurrency for origins whose owners have verified control. It does not run a browser, measure Core Web Vitals, inspect server resources, or establish real-user capacity. Network location, Render cold starts and service resources affect measurements.

## Status and limitations

This implementation is **not yet cleared for public production deployment**. The user has reported successful deployed benchmark and controlled-test workflows; the current changes have been exercised against a local HTTP fixture and mocked verification boundaries, but not retested end to end against a verified public target. Independent security review and more integration coverage are required before accepting public traffic. Quick-check and verification rate limits are per process; run **one Render instance only**. They reset on restart and are not distributed. The database-backed advanced-test lease is shared across instances, but does not make the other limiters distributed. Database outages can interrupt tests and incomplete in-flight measurements since the last snapshot may be lost.

Redirects are never followed. Only ports 80 and 443 and public domain names are accepted; mixed public/private DNS answers fail closed. Response bodies are bounded and not stored or decompressed. The dashboard displays a measured latency chart, not the full collection of requested chart types. Richer chart interactions, TCP/TLS phase timings, configurable retention and dedicated audit logs remain future work. The dashboard supports basic comparison and exports, and the history list is paginated; reports are not automatically deleted. Demo testing uses one real local HTTP request and does not provide benchmark or controlled demo tests.

## Architecture

```text
Browser ── Express + authenticated Socket.io ──> guarded Undici connections ──> target
                         │                          │
                    MongoDB Atlas             measured summaries
```

Existing accounts and historical documents are preserved. The `Target` schema adds an optional `verificationMethod` field. Existing targets without it use file verification. Test documents use the existing optional `type`, `config`, `summary`, and `series` fields. A new `testleases` collection stores a single atomic advanced-test admission lease and cooldown. Do not remove it while a test is running.

## Local setup

1. Install Node.js 24 and have MongoDB available.
2. Run `npm ci` and copy `.env.example` to `.env`.
3. Set `MONGODB_URI`, a long random `SESSION_SECRET`, and `APP_URL=http://localhost:3000`. Do not put credentials in source control.
4. Run `npm start`, visit `http://localhost:3000`, register, and sign in.
5. Try a demo on the overview, or use Quick Check against an authorized public HTTP(S) site.

## Ownership verification

Add the exact origin in Verified Targets, choose a method, and open its instructions. Publish one of the following for the same host:

- File: put the exact token at `/.well-known/loadlab-verification.txt`.
- DNS: publish the shown `_loadlab-verification.<host>` TXT record. DNS controls may be unavailable on shared-hosting subdomains.
- Meta: put the shown `loadlab-verification` meta tag in the HTML document head at `/`.

Verify through the dashboard. Records expire after seven days; revoking rotates the token. Advanced tests recheck verification and public DNS before starting, and check the record remains valid while running. No redirect can extend verification to another origin. DNS ownership verifies control of the hostname; it cannot establish exclusive control of a shared server or individual port.

## Limits and metrics

Quick Check allows one to three sequential GET/HEAD requests, at least one second apart, with per-user/IP/origin and in-process global limits. The fixed built-in demo has successful, delayed, and error endpoints and uses genuine loopback HTTP requests to a hardcoded endpoint guarded by a process secret.

Advanced admission uses one MongoDB lease globally with a 30-second cooldown after a test. Benchmarks use 50 or 100 sequential requests with at least one second between completion and the next request, a 180-second deadline, and a five-second request timeout. Controlled tests permit at most four virtual users, 120 seconds, a 500 ms minimum interval, and 200 requests. Each virtual user waits its configured interval after its previous request completes; across all advanced workers actual dispatch is limited to two per second. During ramp-up, the scheduler uses `max(1, ceil(users × elapsed / ramp-up))`, capped at the configured users. With two users and a ten-second ramp-up, the second becomes eligible just after five seconds. Response times, waiting, ramp-up, rate limiting and scheduler timing all affect the request count: 44 requests in roughly 31 seconds is plausible, not a capacity estimate. A 401, 403, 429, or a 50% error rate after at least ten failures stops an advanced test; quick checks also stop on 401, 403 or 429. A verified record is required for advanced tests; requests do not follow redirects and each response is limited to 1 MiB. Cancellation aborts in-flight requests. If a process dies, stale persisted tests are marked interrupted after the lease expires; snapshots are saved approximately every five seconds.

Request time uses a monotonic clock from dispatch until the response body is consumed or the request fails. TTFB is the interval until response headers arrive, and download time is the remaining response-consumption interval when the body completes. This works with both reused and new connections but does not separate TCP or TLS phases. DNS time is measured for the pre-test resolution, separately from request duration; pooled connections may be reused and no per-request connection timing is claimed. Success means HTTP 2xx with a fully consumed response; network failures and non-2xx responses count as errors. Completed includes cancelled operations; success and error rates exclude cancellations. Bytes include received partial data from cancelled operations and status distribution includes any received response status. Average requests/sec is non-cancelled completed requests divided by elapsed seconds. Current requests/sec is non-cancelled completions since the previous update divided by the actual monotonic interval between updates; it is not a whole-test average. For example, 50 completed requests over 63.7 seconds average approximately 0.785 requests/sec even if the latest interval shows about 1 request/sec. Older stored reports retain their original throughput fields. Percentiles use the nearest-rank method on non-cancelled measured durations, including failures; cancellations have no latency sample, and tail percentiles carry a small-sample warning below 100 observations.

## API and storage

Testing and report routes require a session; registration, login, and logout are session entry/exit routes. The main routes are `GET /api/limits`, `POST /api/quick-check`, `POST /api/demo`, `GET|POST /api/targets`, `POST /api/targets/:id/verify`, `POST /api/targets/:id/revoke`, `DELETE /api/targets/:id`, `POST /api/tests`, `POST /api/tests/:id/stop`, `GET /api/tests`, `GET|DELETE /api/tests/:id`, `GET /api/tests/:id/export?format=json|csv`, and `GET /api/tests/compare?a=...&b=...`. Writes require a matching browser origin. Socket subscriptions are checked against the signed-in owner. Targets and reports are scoped to the user ID. Mongoose indexes support owner/date queries; target-URL substring searches can still require a scan. No automatic retention policy deletes existing data: for the Atlas free tier, review and manually delete unneeded reports periodically after exporting them. Individual test samples are bounded by backend request budgets.

## Manual release checklist

- Sign in with an existing account and register a disposable account; verify logout and unauthenticated API rejection.
- On a domain you control, verify file, TXT and meta methods separately; remove each token and confirm revalidation fails, and check revoke and expiry.
- Run a small verified benchmark and controlled test, stop each, refresh during a run, and compare the final report and JSON/CSV values.
- Interrupt a disposable local test by stopping the server and confirm it becomes interrupted after the lease expires; check that no further traffic is generated.
- Confirm two users cannot view, subscribe to, export or delete each other's records; check hostile origins and private destinations are rejected.
- Recheck Render configuration, recent dependency advisories, rate limits, one-instance deployment and available Atlas storage before deciding on any public release.

## Tests

`npm test` runs unit tests and controlled local HTTP fixtures; optional database and application integration tests are skipped unless their environment variables are set. To run them against a **disposable local** MongoDB and a separately running local LoadLab instance:

```sh
TEST_MONGODB_URI=mongodb://127.0.0.1:27017/loadlab_test \
TEST_APP_MONGODB_URI=mongodb://127.0.0.1:27017/loadlab_app_test \
TEST_APP_URL=http://localhost:3000 npm test
```

Set the local application's `MONGODB_URI` to the same disposable database as `TEST_APP_MONGODB_URI`. These tests create local test accounts and records. Never point the test variables at a production database or service. They do not generate automated traffic to unrelated public websites. Run `npm audit` to check current vulnerability information.

## Render deployment

`render.yaml` retains a single Node 24 web service, `npm ci`, `npm start`, and `/health`. Set `MONGODB_URI`, `SESSION_SECRET`, and `APP_URL` in Render. Set `APP_URL` to the LoadLab service's HTTPS address, not the address of a website being tested; Render supplies `PORT`. API writes require the browser's origin to match the host and protocol of the request. Atlas must allow the service to connect. Do not use the ephemeral Render filesystem for persistence. Deploy only after completing the outstanding security review and verified-target end-to-end testing described above.
