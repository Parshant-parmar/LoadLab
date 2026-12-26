# LoadLab

LoadLab measures HTTP responses from its own server. It provides small sequential quick checks for public sites, and paced benchmarks and controlled concurrency for origins whose owners have verified control. It does not run a browser, measure Core Web Vitals, inspect server resources, or establish real-user capacity. Network location, Render cold starts and service resources affect measurements.

## Status and limitations

This Phase 2 implementation adds the workflows described below, but **is not yet cleared for public production deployment**. The advanced runner has been exercised with a real local HTTP fixture and mocked verification boundaries, but a complete end-to-end verified external-target run has not been performed. Independent security review and more integration coverage are required before accepting public traffic. Quick-check and verification rate limits are per process; run **one Render instance only**. They reset on restart and are not distributed. The database-backed advanced-test lease is shared across instances, but does not make the other limiters distributed.

Redirects are never followed. Only ports 80 and 443 and public domain names are accepted; mixed public/private DNS answers fail closed. Response bodies are bounded and not stored or decompressed. The dashboard displays a measured latency chart, not the full collection of requested chart types. Chart tooltips, richer comparison graphs, per-request TTFB for advanced tests, TCP/TLS timings, configurable retention and dedicated audit logs remain future work. The dashboard supports basic comparison and exports, and the history list is paginated; reports are not automatically deleted. Demo testing uses one real local HTTP request and does not provide concurrent demo tests.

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

Advanced admission uses one MongoDB lease globally with a 30-second cooldown after a test. Benchmarks use 50 or 100 sequential requests with at least one second between them, a 180-second deadline, and a five-second request timeout. Controlled tests permit at most four virtual users, 120 seconds, a 500 ms minimum interval, and 200 requests. Across advanced workers actual dispatch is limited to two per second. A 401, 403, 429, or a 50% error rate after at least ten failures stops the test. A verified record is required; requests do not follow redirects and each response is limited to 1 MiB. Cancellation aborts in-flight requests. If a process dies, stale persisted tests are marked interrupted after the lease expires; snapshots are saved approximately every five seconds.

Request time uses a monotonic clock from dispatch until the response body is consumed. TTFB is the interval until response headers arrive, and download time is the remaining response-consumption interval when available. DNS time is measured separately for Quick Check. TCP and TLS timings are unavailable. Success means HTTP 2xx with a fully consumed response; failed network requests and non-2xx responses count as errors. Cancelled requests are excluded from success and error rate denominators. RPS is completed requests divided by elapsed seconds. Percentiles use the nearest-rank method on non-cancelled measured durations, including failures, and tail percentiles carry a small-sample warning below 100 observations.

## Tests

`npm test` runs unit tests and controlled local HTTP fixtures; optional database and application integration tests are skipped unless their environment variables are set. To run them against a **disposable local** MongoDB and a separately running local LoadLab instance:

```sh
TEST_MONGODB_URI=mongodb://127.0.0.1:27017/loadlab_test \
TEST_APP_URL=http://localhost:3000 npm test
```

These tests create local test accounts and records. Never point the test variables at a production database or service. They do not generate automated traffic to unrelated public websites. Run `npm audit` to check current vulnerability information.

## Render deployment

`render.yaml` retains a single Node 24 web service, `npm ci`, `npm start`, and `/health`. Set `MONGODB_URI`, `SESSION_SECRET`, and `APP_URL` in Render. Set `APP_URL` to the LoadLab service's HTTPS address, not the address of a website being tested; Render supplies `PORT`. API writes require the browser's origin to match the host and protocol of the request. Atlas must allow the service to connect. Do not use the ephemeral Render filesystem for persistence. Deploy only after completing the outstanding security review and verified-target end-to-end testing described above.
