# LoadLab

LoadLab is a small, browser-based HTTP-level performance tester for websites and APIs that a user has verified they control. It sends genuine HTTP requests from its Node.js service and computes every displayed metric from those response measurements. It is deliberately not a browser benchmark, a server-monitoring agent, or an unrestricted stress-testing service.

## Architecture

```text
Browser dashboard ─Socket.io→ Express + sessions → bounded Undici load engine → verified public target
                                  │                         │
                                MongoDB ← compact summaries, time series, and reports
```

The browser only submits configurations and renders results. The backend validates configuration, verifies ownership, revalidates destination DNS, executes requests, aggregates metrics, and retains summaries.

## Features

- Account registration/login with scrypt password hashes and HTTP-only sessions.
- Ownership verification through `/.well-known/loadlab-verification.txt`; verification lasts seven days.
- Public-address-only destination validation, credential-free HTTP(S), no redirects, DNS validation at validation and connection time.
- Bounded async virtual users using Undici connections, timeouts, cancellation, response-body measurement, and bounded response sizes.
- Live socket updates, compact live chart surface, history, and rule-based observations.
- Conservative limits: 12 VUs, 300 seconds, 3,000 attempts, 2 concurrent tests globally, and one active test per account.

## Run locally

```bash
cp .env.example .env
npm install
npm test
npm start
```

Set `MONGODB_URI` to a MongoDB Atlas connection string and set a long random `SESSION_SECRET`. Visit `http://localhost:3000`. Localhost and private destinations are intentionally blocked, so use a publicly reachable development host when testing the verification flow.

## Target verification

Add the target origin, then publish the supplied exact token as text at:

```text
https://your-host/.well-known/loadlab-verification.txt
```

Press Verify. LoadLab fetches that fixed path with the same SSRF protections used by the test engine. The target must remain publicly routable; destinations are checked again before testing and during DNS lookup for connections.

## Measurement semantics

Request duration spans dispatch through complete consumption of the response body and uses Node’s monotonic `performance.now()`. Success is HTTP 2xx. Success and error rates use `completed - cancelled` as their denominator; cancelled operations are preserved separately. RPS is completed requests divided by elapsed test time. P50/P90/P95/P99 use the nearest-rank percentile of retained measured durations. No values are invented: empty measurements show `N/A`.

Each virtual user is an asynchronous request-producing task, not a human, a browser, or an OS thread. It completes its current request before waiting for the configured interval. Consequently, results say something about HTTP responses from this service’s network location; they do not establish real-user capacity or diagnose CPU, memory, database, or other internal target bottlenecks.

## Deployment

Push this repository to GitHub and create a Render Blueprint (or Web Service) using `render.yaml`. Configure `MONGODB_URI` and `SESSION_SECRET` in Render’s environment settings. Render supplies `PORT`; the service binds `0.0.0.0:$PORT` and exposes `/health`. Render plan limits, regional networking, and restarts can affect capacity and measurements. Persistent history is stored in MongoDB, not the Render filesystem.

## Tests

`npm test` runs Node’s built-in test runner for percentile/rate behavior and public-address filtering. Before a production release, add integration tests against a separately hosted controlled public fixture, including verification expiry, connection cancellation, database ownership, socket authorization, and graceful shutdown.

## Limitations and next work

This first version intentionally supports GET/HEAD only. It does not issue browser-rendered traffic, follow redirects, or capture TTFB (Undici’s request API does not expose a portable precise TTFB here). The current dashboard includes live metrics and a chart container but not the full report export/comparison feature set described in the original aspirational brief. Those items should be added only with similarly strong target authorization and test coverage.
