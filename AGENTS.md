# NIMBUS — Agent Development and Operations Rules

This file is the mandatory engineering contract for AI agents and contributors working in this repository. Read it before modifying code.

# 1. Product definition

NIMBUS is a browser-based, installable PWA for real-time campus competitions at RGUKT Ongole.

It provides:
- Live Quiz: individual players compete through synchronized questions and server-authoritative scoring.
- Tug of War: two teams, maximum five players per team, compete through question answers and a live rope visualization.
- Admin experience: authentication, competition configuration, question library, student registry, host controls and result publication.
- Projector experience: large-screen live match display.

The primary planning example is 300 concurrent Live Quiz participants with 20 questions each. This is a planning workload, not a certified capacity benchmark. Never claim that a concurrency target has passed without a repeatable load-test report.

# 2. Architecture — preserve these boundaries

## Frontend
- React + Vite + TypeScript.
- Tailwind CSS and existing project UI components.
- Installable PWA.
- Cloudflare Pages hosting.
- Student, admin and projector interfaces.

## API and realtime
- Cloudflare Workers is the HTTP/API entry point.
- Native WebSockets carry live game messages.
- Cloudflare Durable Objects coordinate state.
- GameCoordinator handles global match coordination and single-active-match rules.
- GameRoom is the authoritative engine for one match.
- QuestionBank owns reusable question packs and question-library operations.

## Data ownership
- GameRoom SQLite: active match state, participants, sessions, answers, scores, events, recovery and archive outbox.
- GameCoordinator SQLite: match registry, coordination and idempotency data.
- QuestionBank SQLite: question packs, topics, questions and versions.
- Cloudflare D1: permanent student registry.
- Amazon DynamoDB: completed-match archive and historical answer records.
- Browser: temporary UI state only.

Do not introduce EC2, Nginx, PM2, Redis, Supabase, Neon, a second live-state database or a replacement architecture without explicit project-owner approval.

Do not move synchronous answer processing into DynamoDB or D1. The live answer path must remain in the authoritative GameRoom.

# 3. Non-negotiable correctness rules

1. The server is authoritative for match state, timers, deadlines, answer validation, correctness, scoring, ranking, team totals and result publication.
2. Never trust client-supplied score, correctness, remaining time, winner or result totals.
3. Validate participant identity/session, match ID, question ID, match status and server deadline.
4. Persist an accepted answer before acknowledging it.
5. Use database constraints and idempotency records to prevent duplicate scoring.
6. Validate all HTTP and WebSocket payloads at trust boundaries.
7. Enforce match isolation.
8. Preserve ordered event sequence and recovery behaviour.
9. A reconnect restores server state; it must not invent or reset progress.
10. A failed archive must not erase a completed live result.
11. Archive retries must be idempotent.
12. Never weaken transactionality, authentication or correctness to improve a benchmark.

# 4. Competition rules

## Live Quiz
- Individual participants.
- Official Competition Mode rules must remain faithful to the approved Buildathon rules.
- Official mode uses the approved question timing and scoring policy.
- The server evaluates answers and determines the leaderboard.
- Result visibility follows the configured reveal policy.
- Do not leak correct answers, explanations, scores or rankings before the policy allows them.

## Tug of War
- Exactly two teams.
- Maximum five players per team.
- Maximum ten players in one match.
- Server-authoritative team score and rope position.
- The rope is only a visualization of server state.
- Preserve the approved scoring and tie-break rules.
- Disconnection follows the configured grace/timeout policy.

## Competition Mode and Custom Mode
- Competition Mode must preserve the official rule set.
- Do not silently expose custom rule changes in Competition Mode.
- Require a clear switch to Custom Mode for non-official settings.
- Keep the mode visible to admins and participants where appropriate.

# 5. Student registry and identifiers

The current accepted student ID format is exactly seven characters:
- Seven numeric digits, or
- Prefix O, N, S or R followed by six numeric digits.

Examples: `1234567`, `O123456`, `N123456`, `S123456`, `R123456`.

Do not collapse student ID, attendance number, class roll number or serial number into one field. Preserve their distinct meanings in import/export and database mapping.

A syntactically valid ID is not proof of roster identity. Verify against the authorized registry where required.

Do not put real student data in fixtures, screenshots, logs or source control.

# 6. Authentication and security

- Admin access must be authenticated on the server.
- Use the current password/session design and secure cookie settings.
- Validate session expiry and revocation.
- Keep admin tokens and secrets out of localStorage, sessionStorage, URLs, logs and browser bundles.
- Do not add credentials to VITE_ variables.
- Do not expose AWS credentials to the frontend.
- Use encrypted Cloudflare Worker secrets for deployed credentials.
- Use gitignored `.dev.vars` only for local development.
- Restrict CORS to intended origins.
- Keep PWA caching away from authenticated APIs and live game state.
- Enforce payload-size limits, rate limits and authorization.
- Avoid logging student IDs, session tokens, passwords or secret values.

Never print or request a user to paste a secret into chat or source control.

# 7. Realtime performance

The design target is a 300-participant planning workload, with 20 questions as the standard documentation example.

For 300 players × 20 questions:
- 6,000 answer submissions.
- 6,000 incoming WebSocket application messages if one message is sent per answer.
- Durable Object incoming WebSocket request billing uses a 20:1 ratio, so this example represents 300 incoming-message request equivalents.
- Add 300 initial WebSocket connection requests, before host/API/RPC/alarm/reconnect traffic.
- The resulting 600 is an illustrative request-billing baseline, not a complete bill or a performance benchmark.

Keep these concepts separate:
- Actual messages processed.
- Billable request equivalents.
- SQLite rows read and written.
- Compute duration.
- CPU time.
- WebSocket fan-out.
- Network latency.

Performance principles:
1. Keep gameplay on persistent WebSockets where appropriate.
2. Keep the GameRoom authoritative.
3. Do not synchronously call DynamoDB for each answer.
4. Use compact role-specific message projections.
5. Coalesce leaderboard broadcasts.
6. Avoid rebuilding and broadcasting the full leaderboard for every answer.
7. Keep heavy visuals off the answer interaction path.
8. Support reduced motion and mobile fallbacks.
9. Preserve reconnect and recovery semantics.
10. Measure p50, p95 and p99 using realistic clients and campus networks.

Never promise zero latency or guaranteed Mumbai Durable Object placement. Location hints are best-effort.

Do not claim 300 or 500 player capacity without a repeatable test report including concurrency, workload, errors, p50/p95/p99, region, device/network and usage metrics.

# 8. Cost and provider limits

Keep service responsibilities cost-efficient:
- Cloudflare Pages for frontend delivery.
- Workers for API and authentication.
- Durable Objects for live match coordination.
- D1 for permanent student registry.
- DynamoDB for completed-match archive.

Do not add always-on infrastructure without an explicit cost/reliability justification.

The following provider values are reference points, not hard-coded application limits. Recheck official pricing before a release:
- Workers Paid standard plan has a published USD 5/month starting price and included request/CPU allocations.
- Durable Objects SQLite Paid includes published request, duration, row-read, row-write and storage allocations.
- Incoming WebSocket message billing uses the published 20:1 request ratio.
- SQLite Durable Objects have a published 10 GB per-object storage limit.
- D1 has separate row-read, row-write and storage pricing.
- DynamoDB on-demand capacity is based on item size, consistency and read/write request units.

Do not calculate AWS cost from participant count alone. Account for item size, indexes, request units, backups, storage and region.

In documentation, distinguish:
- Published provider limits.
- Estimated workload calculations.
- Measured application performance.
- Actual billed usage.

Never present an estimate as a measured result.

# 9. Engineering practices

- Inspect the current implementation before changing it.
- Preserve existing APIs and data contracts unless a deliberate migration is planned.
- Prefer small, reviewable changes.
- Use TypeScript strict types and explicit domain types.
- Validate external data with the existing schema-validation patterns.
- Keep database writes transactional where correctness requires them.
- Use parameterized SQL.
- Add indexes based on measured query patterns.
- Keep migrations versioned and forward-safe.
- Never silently discard invalid import rows.
- Preserve accessibility, keyboard interaction and mobile responsiveness.
- Support reduced motion.
- Avoid adding dependencies for functionality already available in the project.
- Keep package lockfiles synchronized.
- Never modify production data as part of a test.

# 10. Testing requirements

For relevant changes, run:
- Frontend typecheck.
- Frontend unit tests.
- Frontend production build.
- Worker TypeScript build.
- Relevant Worker Jest tests.
- Relevant Durable Object Vitest tests.
- Infrastructure build/tests/synth when infrastructure changes.
- Functional browser checks for changed workflows.

For capacity-related changes, run a repeatable load test. Do not weaken tests, increase timeouts indefinitely or reduce security checks just to obtain a green result.

A build passing is not proof of runtime correctness. Unit tests passing is not proof of production readiness.

# 11. Environment and deployment safety

Named Worker environments:
- dev
- staging
- production

Before deployment, verify:
- Correct Worker name and environment.
- Durable Object bindings and migration tags.
- D1 binding and database ID.
- D1 migration status.
- Allowed origins.
- Worker secrets.
- AWS region and table names.
- IAM permissions.
- Pages project and API base URL.
- Archive retry and recovery path.

The configured AWS archive region is currently `ap-southeast-2`. Do not silently change it.

Never point local tests at production by default.

Never run a production D1 migration, delete production data, rotate credentials, change IAM permissions, or deploy without an explicit approved release plan.

Do not run destructive Git commands:
- No `git reset --hard`.
- No `git clean -fd`.
- No blind force push.
- No blind branch overwrite.
- No unreviewed merge or rebase that discards local changes.

Preserve uncommitted user work. Inspect `git status` and `git diff` before staging.

Never stage `.dev.vars`, credentials, real student rosters or generated private data.

# 12. Local development commands

Install root/frontend dependencies:

```bash
npm ci
```

Install Worker dependencies:

```bash
cd worker
npm ci
```

Install infrastructure dependencies:

```bash
cd infra
npm ci
```

Start local Worker:

```bash
cd worker
XDG_CONFIG_HOME=/tmp npx wrangler dev --local --ip 127.0.0.1 --port 8787
```

The Worker package currently has no `dev` npm script. Use Wrangler directly.

Start frontend in another terminal:

```bash
cd NIMBUS
VITE_API_BASE_URL=http://127.0.0.1:8787 npm run dev --workspace=nimbus-frontend -- --host 127.0.0.1 --port 3000 --strictPort
```

Check health:

```bash
curl -i http://127.0.0.1:8787/health
```

Inspect local D1 migrations:

```bash
cd worker
XDG_CONFIG_HOME=/tmp npx wrangler d1 migrations list nimbus-students --local
```

Apply local migrations only when necessary:

```bash
XDG_CONFIG_HOME=/tmp npx wrangler d1 migrations apply nimbus-students --local
```

Do not add `--remote` to local commands.

# 13. Documentation requirements

Keep README.md accurate and useful to a new developer.

Keep this file accurate for future agents.

When implementation changes:
- Update architecture documentation.
- Update API and data contracts when changed.
- Update setup commands if scripts change.
- Update environment variable documentation.
- Update capacity calculations only when assumptions or measurements change.
- Mark unverified features and performance clearly.
- Do not leave old authentication, student ID or infrastructure descriptions after implementation changes.

# 14. Completion report

After each work stage, report:
1. What changed.
2. Files changed.
3. Tests and commands run.
4. Results.
5. Remaining risks.
6. Whether any production resource or data was changed.

Do not claim deployment, commit, push, migration, test or verification success unless the relevant operation actually succeeded.

The priority is correctness, recoverability, security, predictable latency and low operating cost—not superficial green test output.
