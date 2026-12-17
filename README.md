# NIMBUS
## Real-Time Multiplayer Competition Platform

NIMBUS is a browser-based, installable Progressive Web App (PWA) for conducting live campus competitions. It is designed for the NIMBUS Buildathon 2.0 at RGUKT Ongole.

It provides two competition modes in one application:

1. **Live Quiz** — individual participants answer questions simultaneously. The server evaluates answers, records scores and publishes rankings according to the configured result policy.
2. **Tug of War** — two teams compete by answering questions. Correct answers contribute to team scores and move the live rope toward the leading team.

The application has three main experiences:

- **Student experience:** mobile-first joining, waiting room, live questions, answer submission, reconnect and results.
- **Admin experience:** authentication, competition configuration, question-bank management, student registry, match controls and result publication.
- **Projector/host experience:** large-screen live match status, timers, rope animation, participant information and leaderboards.

NIMBUS is designed around a Cloudflare-first serverless architecture. Amazon DynamoDB is used for completed-match archival, not for synchronous answer processing.

> **Capacity statement:** 300 concurrent participants is the primary planning and documentation example in this repository. It is not a claim that a 300-client production load test has passed. Actual capacity must be established through repeatable load tests and real campus-network measurements.

---

# 1. What NIMBUS offers

## 1.1 Live Quiz

Live Quiz is an individual competition.

Typical workflow:

1. An administrator creates a Live Quiz.
2. The administrator selects a question pack and competition settings.
3. Students open the PWA or scan the match QR code.
4. Students enter their display name and student ID.
5. The server registers each participant and prevents duplicate student IDs within the match.
6. The host starts the match.
7. All connected players receive the active question.
8. Each player submits an answer.
9. The server validates the answer, deadline, participant session and idempotency key.
10. The server persists the accepted answer before acknowledging it.
11. Scores and leaderboard information are calculated according to the selected rules.
12. The host advances or closes questions and publishes results according to the reveal policy.

The server, not the browser, determines whether an answer is valid and what score it earns.

## 1.2 Tug of War

Tug of War is a team competition.

- Two teams: Team A and Team B.
- Maximum five players per team.
- Maximum ten players in one Tug of War match.
- Players answer questions independently.
- The server evaluates answers and updates the authoritative team totals.
- Correct answers contribute points according to the selected scoring profile.
- The host/projector displays the rope position and match progress.
- The winning team is determined by the configured game rules and tie-break policy.

The rope is a visual representation of authoritative server state. A browser animation must never determine the actual winner or score.

## 1.3 Administration

The admin application provides management capabilities for:

- Admin authentication and session management.
- Competition creation and configuration.
- Match lifecycle and host controls.
- Question-pack management.
- Question creation, editing and deletion.
- Question import and export.
- Student registry and roster import.
- Waiting-room management.
- Result visibility and publication.
- Match history and archived results where available.

Supported question-bank workflows include staged import and validation for JSON, CSV and XLSX files. Imports should be previewed and validated before confirmation.

## 1.4 Projector experience

The projector interface is designed for a large display. It presents the live match state, current question or game stage, timers, leaderboard and Tug of War visualization.

The projector is a display client. It does not own match state.

---

# 2. Technology stack

| Layer | Technology | Responsibility |
|---|---|---|
| Frontend | React, TypeScript | Application UI and interaction |
| Build tooling | Vite | Development server and production bundle |
| Styling | Tailwind CSS and project UI components | Responsive visual system |
| PWA | Vite PWA / Workbox | Installable app shell and static assets |
| Static hosting | Cloudflare Pages | Frontend delivery |
| API | Cloudflare Workers | HTTP routes, validation and authentication |
| Live coordination | Cloudflare Durable Objects | Stateful match coordination |
| Live database | Durable Object SQLite | Match state, answers, sessions and events |
| Question library | QuestionBank Durable Object + SQLite | Reusable question packs |
| Student registry | Cloudflare D1 | Persistent student records |
| Archive | Amazon DynamoDB | Completed match and answer history |
| Infrastructure as code | AWS CDK | AWS archive resources and permissions |
| Language | TypeScript | Frontend, Worker and infrastructure code |
| Validation | TypeScript, frontend tests, Jest and Vitest | Static and automated verification |

## 2.1 Why this architecture?

NIMBUS needs low-latency coordination among many browsers without maintaining a permanently running application server.

Cloudflare Workers handle stateless HTTP entry points. Durable Objects provide a single authoritative coordination point for each match. Their SQLite storage keeps match data close to the match coordinator. WebSockets allow the server to push live updates to connected clients.

D1 stores the permanent student registry. DynamoDB stores completed-match archives.

This avoids putting an external database round trip on every live answer submission.

---

# 3. Architecture and data ownership

```text
                   STUDENT / ADMIN / PROJECTOR
                              |
                              v
                       Cloudflare Pages
                       React + Vite PWA
                              |
                   HTTPS / WebSocket
                              |
                              v
                       Cloudflare Worker
                   API / Auth / Validation
                              |
             +----------------+----------------+
             |                |                |
             v                v                v
       GameCoordinator    GameRoom        QuestionBank
       Durable Object     Durable Object  Durable Object
             |                |                |
             v                v                v
        Match registry    SQLite state      SQLite library
                          Answers
                          Sessions
                          Scores
                          Events
                          Archive outbox
             |
             +-----------------------+
                                     |
                                     v
                              Cloudflare D1
                              Student registry

        Completed-match archive (asynchronous)
                         |
                         v
                   Worker archive path
                         |
                         v
                 Amazon DynamoDB
               Matches / Participants /
                      Answers
```

## 3.1 Frontend

The frontend renders the student, admin and projector experiences.

It may maintain temporary UI state, but it must not be trusted for:

- Correctness of an answer.
- Score calculation.
- Remaining time.
- Match status.
- Participant authorization.
- Winner selection.
- Result publication.

The PWA service worker should cache the static application shell and safe static assets. Authenticated APIs, private student information and live game state must not be cached as offline responses.

## 3.2 Cloudflare Worker

The Worker is the HTTP entry point.

Responsibilities include:

- Routing requests.
- Validating request schemas.
- Authenticating admin sessions.
- Validating student session and reconnect flows.
- Applying origin and request controls.
- Resolving the correct Durable Object.
- Returning safe response projections.
- Initiating archive operations where appropriate.

The Worker must not accept client-supplied scores or correctness values as authoritative.

## 3.3 GameCoordinator Durable Object

The GameCoordinator handles global match coordination, including the single-active-match rule and match registry operations.

It prevents competing match-creation requests from creating conflicting active competitions.

## 3.4 GameRoom Durable Object

A GameRoom is the authoritative live engine for one match.

It owns or coordinates:

- Match configuration snapshot.
- Match lifecycle.
- Participant records.
- Session and reconnect-token hashes.
- Current question and round.
- Server-side deadlines.
- Accepted answers.
- Idempotency records.
- Individual scores and team totals.
- Leaderboard state.
- Ordered event sequence.
- Recovery information.
- Durable archive outbox.

The GameRoom uses SQLite transactions for important state transitions. A valid answer is stored before the server acknowledges it.

One match is coordinated by one GameRoom. Separate matches can use separate Durable Objects, allowing horizontal scaling across matches. A single match still has a single authoritative coordinator and must be load-tested at its intended participant count.

## 3.5 QuestionBank Durable Object

QuestionBank stores reusable question-library data.

It supports question-pack and topic management, validation, staged imports and reusable question sets.

A match should use an immutable snapshot of its selected question set. Editing the library later must not silently change an active match.

## 3.6 Cloudflare D1 student registry

D1 is used for permanent student registry information.

The registry is separate from live answer processing. A student record should be validated before being used for roster verification.

Student ID format used by the current application:

- Exactly seven characters.
- Either seven numeric digits, or
- One approved prefix (`O`, `N`, `S` or `R`) followed by six digits.

Examples:

- `1234567`
- `O123456`
- `N123456`
- `S123456`
- `R123456`

A valid format does not prove that the student exists in an authorized roster. Identity verification is a separate operation.

Do not place real student data in source control, sample fixtures, screenshots or public logs.

## 3.7 Amazon DynamoDB archive

DynamoDB stores completed-match archival data.

The current configured AWS region is `ap-southeast-2` (Asia Pacific - Sydney). This is the repository's configured archive region; it is not a claim that it is geographically closest to every participant.

The archive is not on the synchronous answer-submission path.

The intended archive design uses separate logical tables for:

- Matches.
- Participants.
- Answers.

The archive process should be idempotent and retryable. A temporary AWS failure must not delete the authoritative completed result held by the live system.

---

# 4. How one answer travels through NIMBUS

Example: a student submits an answer during Live Quiz.

1. The browser sends a validated WebSocket message to the match.
2. The GameRoom identifies the authenticated participant.
3. It checks the match status.
4. It checks that the submitted question is the active question.
5. It checks the server-side deadline.
6. It checks whether an answer has already been accepted.
7. It validates the submitted option or exact-match answer.
8. It calculates the score using the server's scoring rules.
9. It persists the accepted answer and updates the appropriate state transactionally.
10. It records idempotency information to prevent duplicate scoring.
11. It acknowledges the participant.
12. It marks leaderboard data dirty and coalesces leaderboard broadcasts.
13. The host receives the authoritative leaderboard when the relevant update is flushed.
14. Player clients receive only the result fields permitted by the reveal policy.

A client retry must not award points twice. A duplicate answer must be handled safely.

## 4.1 Timers

The server owns the deadline. Client countdowns are visual estimates based on server timestamps.

A reconnect must not silently extend the question deadline.

## 4.2 Reconnection

The client reconnects using its session/reconnect credentials. The server verifies expiry and revocation, then sends an authoritative snapshot.

The client must restore from server state instead of assuming that its old in-memory state is still correct.

## 4.3 Result reveal

The configured reveal policy controls which score, correctness and leaderboard fields are sent to each role and at what time.

A hidden result must not be leaked through an alternative API or WebSocket message.

---

# 5. Latency and real-time performance

NIMBUS is designed to reduce avoidable latency. No distributed application can promise zero latency.

## 5.1 Latency management techniques

1. **Persistent WebSockets:** avoid opening a new HTTP connection for every answer.
2. **Regional edge entry:** Cloudflare receives requests at its network edge.
3. **Durable Object ownership:** one match has one authoritative state coordinator.
4. **Local transactional state:** live answer validation and persistence occur in the GameRoom's SQLite database.
5. **No synchronous DynamoDB answer writes:** completed-match archival is asynchronous.
6. **Leaderboard coalescing:** multiple answer changes can be combined into fewer full leaderboard broadcasts.
7. **Compact messages:** send only the fields needed by the receiving role.
8. **Reconnect snapshots:** restore state from the server after a network interruption.
9. **Frontend caching:** cache safe static assets, not authenticated game data.
10. **Reduced-motion and visual fallback:** heavy effects should not block answer interaction.

## 5.2 Latency measurement

Measure the following separately:

| Metric | Meaning |
|---|---|
| p50 | Median observed latency |
| p95 | 95% of requests are at or below this value |
| p99 | 99% of requests are at or below this value |
| Join latency | Join request to confirmed registration |
| Answer latency | Submit action to server acknowledgement |
| Broadcast latency | Server event to client receipt |
| Reconnect time | Network restoration to usable game state |
| Host update latency | Accepted answer to host leaderboard update |

Record results from real Android devices and the actual campus Wi-Fi network.

Do not report a latency number without recording the environment, sample count, network, region and test date.

Cloudflare edge ingress does not guarantee that a Durable Object is placed in Mumbai. Location hints are best-effort. Measure the actual round trip from the campus.

---

# 6. Capacity model: 300 concurrent participants

## 6.1 Standard planning example

This repository uses 300 simultaneous participants as its primary planning example.

Assumptions:

- 300 Live Quiz participants.
- 20 questions per participant.
- One accepted answer submission per question.
- One incoming WebSocket application message per answer.
- One initial WebSocket connection per participant.
- No reconnects in the base calculation.
- Host messages, HTTP requests, alarms and other traffic are excluded from the base count.

Calculations:

| Metric | Calculation | Result |
|---|---:|---:|
| Participants | Given | 300 |
| Questions | Given | 20 |
| Answer submissions | 300 × 20 | 6,000 |
| Incoming WebSocket messages | One per answer | 6,000 |
| DO incoming-message request equivalents | 6,000 ÷ 20 | 300 |
| Initial connection requests | 300 participants | 300 |
| Base DO request equivalents | 300 + 300 | 600 |

Cloudflare Durable Objects pricing applies a 20:1 billing ratio to incoming WebSocket messages for request billing. This does not mean only 300 messages are processed: the application still processes all 6,000 incoming messages. Outgoing WebSocket messages are not billed as Durable Object requests, although compute and storage usage still matter.

The 600 figure is an illustrative billing-equivalent baseline, not a complete invoice estimate. It excludes HTTP/API calls, host connections, RPC sessions, alarms, reconnects and other operations.

## 6.2 Higher traffic scenario

If every participant reconnects once and sends another 20 answers due to a retry/replay test, that is not a normal expected gameplay pattern. It is a stress scenario and should be measured separately.

Use load tests to measure:

- Simultaneous joins.
- Connection establishment.
- Answer bursts.
- Duplicate submissions.
- Deadline-boundary submissions.
- Leaderboard coalescing.
- Host broadcast fan-out.
- Reconnect storms.
- Object restart and recovery.
- Database row reads and writes.
- CPU and wall-clock duration.

## 6.3 Capacity statement

The 300-participant scenario is a planning target. It is not a benchmark result.

The application must not be advertised as proven for 300 simultaneous participants until a repeatable test has passed with documented:

- Client count.
- Test duration.
- Question count.
- Answer rate.
- Error rate.
- p50/p95/p99 latency.
- Worker and Durable Object usage.
- Test region and network.
- Recovery behaviour.

The previous 500-participant test timed out. That timeout does not prove that 500 participants are impossible, but it is not a successful capacity result either.

---

# 7. Cost efficiency and service limits

## 7.1 Cost principles

NIMBUS reduces always-on infrastructure cost by using managed services:

- Cloudflare Workers run on demand.
- Durable Objects can hibernate when idle and eligible.
- SQLite state is stored within Durable Objects.
- D1 scales to zero when it is not queried.
- DynamoDB is used for completed-match archival rather than every live answer.
- Cloudflare Pages serves the frontend without a separately managed application server.
- No permanently running EC2 application server, Nginx process or Redis cluster is required by the current architecture.

These choices reduce operational overhead. They do not make the system universally free.

## 7.2 Cloudflare Workers pricing reference

The published Workers Paid standard plan currently starts at USD 5/month and includes 10 million Worker requests/month and 30 million CPU milliseconds/month. Additional usage is charged separately.

The Free plan currently lists 100,000 requests/day and a 10 ms CPU limit per invocation. Free-plan limits are shared according to Cloudflare's account-level rules.

Workers and Pages Functions are billed according to the applicable Workers pricing model.

## 7.3 Durable Objects pricing reference

Published Durable Objects SQLite pricing currently lists:

| Meter | Free plan | Paid plan included |
|---|---:|---:|
| Requests | 100,000/day | 1 million/month |
| Duration | 13,000 GB-s/day | 400,000 GB-s/month |
| SQL rows read | 5 million/day | 25 billion/month |
| SQL rows written | 100,000/day | 50 million/month |
| SQL stored data | 5 GB total | 5 GB-month |

Published overage rates include:

- Requests: USD 0.15 per million.
- Duration: USD 12.50 per million GB-seconds.
- SQL rows read: USD 0.001 per million rows.
- SQL rows written: USD 1.00 per million rows.
- SQL stored data: USD 0.20 per GB-month.

Incoming WebSocket application messages receive the 20:1 request billing ratio. Outgoing WebSocket messages are not billed as request units.

The billing model and limits can change. Always recheck the official pricing pages before budgeting a new event.

## 7.4 Durable Object limits

Published SQLite Durable Object limits include:

- 10 GB maximum storage per individual Durable Object.
- 2 MB maximum combined key/value size for applicable storage operations.
- 32 MiB maximum received WebSocket message size.
- 30 seconds default CPU per request, configurable up to the documented maximum.
- 128 MB Worker memory limit.
- A Durable Object is a single coordination point; a single match does not automatically become multiple independent GameRooms.

A 300-player match must therefore be tested as one real GameRoom workload. Having many Durable Objects in the account does not by itself prove that one GameRoom can handle a particular traffic pattern.

## 7.5 D1 pricing reference

Published D1 pricing currently includes:

| Meter | Free | Paid included |
|---|---:|---:|
| Rows read | 5 million/day | 25 billion/month |
| Rows written | 100,000/day | 50 million/month |
| Stored data | 5 GB total | 5 GB-month |

Published paid overage rates include USD 0.001 per million rows read, USD 1 per million rows written and USD 0.75 per GB-month above the included storage.

D1 is used for the student registry. Do not count every live answer as a D1 write: the GameRoom SQLite database owns live answer state.

## 7.6 AWS DynamoDB pricing model

DynamoDB on-demand billing depends on item size and consistency.

For Standard table class:

- One write request unit covers a standard write up to 1 KB.
- One read request unit covers a strongly consistent read up to 4 KB.
- Eventually consistent reads consume half as many read units.
- Transactional operations consume more units.
- Larger items consume multiple units.
- Secondary indexes and storage add cost.

For example, a standard 2.5 KB item write consumes 3 write request units because writes are rounded up in 1 KB increments.

A strongly consistent 10 KB item read consumes 3 read request units because reads are rounded up in 4 KB increments.

These examples explain unit consumption, not the final AWS bill. The final amount depends on the current ap-southeast-2 price, item size, indexes, storage, backup settings and request volume.

## 7.7 Example archive workload

Suppose one event has 300 participants and 20 questions.

- Participant records: up to 300.
- Answer records: up to 6,000.
- Match summary: one logical match record.
- Total logical records: approximately 6,301 before any chunking, metadata or indexes.

This is a record-count illustration. It is not a DynamoDB write-unit estimate because actual item sizes and archive write implementation determine WRU consumption.

Use the AWS Pricing Calculator with measured item sizes and expected event frequency before committing to a monthly AWS budget.

## 7.8 Example monthly event volume

Assume four events per month, each with 300 participants and 20 questions.

- Participants per month: 4 × 300 = 1,200 participant participations.
- Answer records per month: 4 × 300 × 20 = 24,000 answer records.
- Match summaries per month: 4.

This is a small logical archive workload compared with a continuously active high-volume application. Actual charges still depend on table storage, item sizes, indexes, reads, writes and backups.

## 7.9 Cost disclaimer

No exact monthly bill can be honestly calculated from participant count alone.

A real estimate needs:

- Cloudflare plan.
- Number of events per month.
- Duration of each event.
- Worker request count.
- CPU milliseconds.
- Durable Object GB-seconds.
- SQLite rows read and written.
- D1 row reads/writes and stored data.
- DynamoDB item sizes, writes, reads, indexes and storage.
- Logging, monitoring and backup configuration.

Use dashboard usage and invoices after load testing. Configure spending alerts and limits where available.

---

# 8. Repository structure

```text
NIMBUS/
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── lib/
│   │   ├── pages/
│   │   └── ...
│   ├── package.json
│   └── package-lock.json
│
├── worker/
│   ├── src/
│   │   ├── auth/
│   │   ├── durable-objects/
│   │   ├── aws/
│   │   ├── archive/
│   │   └── worker-entry.ts
│   ├── migrations/
│   ├── test/
│   ├── wrangler.toml
│   └── package.json
│
├── infra/
│   ├── bin/
│   ├── lib/
│   ├── test/
│   └── package.json
│
├── tests/
│   └── dynamodb/
│
├── docs/
├── .github/
│   └── workflows/
├── AGENTS.md
├── README.md
├── package.json
└── package-lock.json
```

Important directories:

- `frontend/src/pages/`: route-level screens.
- `frontend/src/components/`: reusable UI and game components.
- `frontend/src/lib/`: API client, validation and shared frontend logic.
- `worker/src/worker-entry.ts`: Worker HTTP entry point.
- `worker/src/durable-objects/`: GameCoordinator, GameRoom and QuestionBank.
- `worker/src/auth/`: authentication and session logic.
- `worker/src/aws/`: AWS configuration and clients.
- `worker/src/archive/`: archive persistence and retry logic.
- `worker/migrations/`: D1 migrations.
- `infra/`: AWS CDK definitions.
- `docs/`: architecture and operational documentation.

---

# 9. Requirements

## 9.1 Software

Install:

- Git.
- Node.js 22.x.
- npm compatible with the Node installation.
- A modern browser.
- Cloudflare account for remote deployment.
- AWS account and configured credentials only for AWS infrastructure and archive operations.

Check:

```bash
node --version
npm --version
git --version
```

## 9.2 Clone the repository

The following example clones the Playful UI development branch:

```bash
git clone --branch feat/nimbus-playful-light-ui \
  https://github.com/mvishnuvardhan2229-dotcom/NIMBUS.git

cd NIMBUS
```

If the final stable branch is selected later, replace the branch name with `main`.

## 9.3 Install dependencies

From the repository root:

```bash
npm ci

cd worker
npm ci

cd ../infra
npm ci

cd ..
```

The root npm workspace installs the frontend workspace. Worker and infrastructure dependencies are installed separately.

Do not use `npm install` casually on a release checkout when reproducibility matters. Prefer `npm ci` with committed lockfiles.

---

# 10. Run locally

Local development uses separate frontend and Worker processes.

## 10.1 Configure local Worker secrets

The Worker reads local secrets from a gitignored `worker/.dev.vars` file or encrypted Cloudflare Worker secrets.

Never commit `.dev.vars`.

Do not copy production credentials into an untrusted laptop. For local development, use dedicated development credentials and development-only DynamoDB tables, or disable archive integration if the code path supports a safe local configuration.

The local file must contain only the variables required by the current Worker implementation. Check `.dev.vars.example` or the current Worker environment types before creating it.

Never put secrets in frontend `.env` variables prefixed with `VITE_`. Those variables can be included in the browser bundle.

## 10.2 Start the Worker

Terminal 1:

```bash
cd NIMBUS/worker

XDG_CONFIG_HOME=/tmp npx wrangler dev \
  --local \
  --ip 127.0.0.1 \
  --port 8787
```

The Worker package currently does not define an npm `dev` script. Use Wrangler directly as shown.

Local mode uses local development resources. Do not add `--remote` when intending to test locally.

## 10.3 Start the frontend

Terminal 2:

```bash
cd NIMBUS

VITE_API_BASE_URL=http://127.0.0.1:8787 \
npm run dev --workspace=nimbus-frontend -- \
  --host 127.0.0.1 --port 3000 --strictPort
```

Open:

http://127.0.0.1:3000

Keep both terminals running.

## 10.4 Check Worker health

Terminal 3:

```bash
curl -i http://127.0.0.1:8787/health
```

A successful response should return HTTP 200 and a JSON health payload.

A health response confirms that the Worker responds. It does not prove that admin authentication, D1, Durable Objects, AWS archival or gameplay all work.

## 10.5 Local D1 migrations

Inspect migration status:

```bash
cd NIMBUS/worker

XDG_CONFIG_HOME=/tmp npx wrangler \
  d1 migrations list nimbus-students --local
```

Apply local migrations only when needed:

```bash
XDG_CONFIG_HOME=/tmp npx wrangler \
  d1 migrations apply nimbus-students --local
```

Do not use `--remote` for local testing.

---

# 11. Run checks and tests

From the repository root:

```bash
npm run typecheck
npm run build
npm --prefix frontend run test
npm --prefix worker run build
npm --prefix worker run test:unit
npm --prefix worker run test:do
```

Infrastructure:

```bash
cd infra
npm run build
npm test
npm run synth
```

The complete Worker test command runs Jest and Durable Object Vitest tests:

```bash
cd worker
npm test
```

Some Durable Object tests can be resource-intensive. Run focused tests while developing and reserve the full suite for a deliberate validation run.

A passing TypeScript build does not prove runtime correctness. A passing unit test does not prove real-network latency or concurrent capacity.

---

# 12. Functional acceptance checklist

Before a production release, verify:

## Admin

- [ ] Admin login succeeds.
- [ ] Invalid credentials are rejected.
- [ ] Session expiry and logout work.
- [ ] Password change works if enabled.
- [ ] Unauthorized admin endpoints reject requests.

## Competition management

- [ ] Create a competition.
- [ ] Edit permitted settings.
- [ ] Delete/cancel a competition safely.
- [ ] Only one active match is permitted when required.
- [ ] Official Competition Mode rules remain protected.

## Question bank

- [ ] Create, edit and delete question packs.
- [ ] Add and edit questions.
- [ ] JSON import works.
- [ ] CSV import works.
- [ ] XLSX import works.
- [ ] Invalid rows are shown before confirmation.
- [ ] Duplicate questions are handled.
- [ ] Exact-match answer normalization behaves as intended.

## Student registry

- [ ] Student ID format validation works.
- [ ] Roster import maps student ID and roll number to separate fields.
- [ ] Duplicate student IDs are handled.
- [ ] D1 reads and writes succeed.
- [ ] No real student data is exposed in logs.

## Live Quiz

- [ ] QR and join link work.
- [ ] Duplicate join is handled.
- [ ] Match starts correctly.
- [ ] All players receive the active question.
- [ ] Invalid and late answers are rejected.
- [ ] Duplicate answer retries do not award duplicate points.
- [ ] Scoring and tie-break rules are correct.
- [ ] Leaderboard updates follow reveal policy.
- [ ] Reconnect restores authoritative state.

## Tug of War

- [ ] Team A and Team B work.
- [ ] Maximum five players per team is enforced.
- [ ] Maximum ten total players is enforced.
- [ ] Correct answers update the correct team.
- [ ] Rope visualization reflects server state.
- [ ] Tie-break behaviour is correct.
- [ ] Disconnection and timeout behaviour work.

## Projector and archive

- [ ] Projector displays authoritative state.
- [ ] Host refresh/reconnect works.
- [ ] Results are published only under the configured policy.
- [ ] Completed match is archived.
- [ ] Archive retry is idempotent.
- [ ] DynamoDB failure does not destroy the live result.

## Performance

- [ ] Test simultaneous joins.
- [ ] Test answer bursts.
- [ ] Test reconnect storms.
- [ ] Record p50, p95 and p99.
- [ ] Record Worker and Durable Object usage.
- [ ] Test on campus Wi-Fi and representative Android devices.
- [ ] Record test date, region, client count and errors.

---

# 13. Deployment overview

Production deployment is a controlled sequence, not a single build command.

1. Confirm the release commit and clean Git working tree.
2. Confirm frontend, Worker and infrastructure checks.
3. Confirm Cloudflare production bindings and secrets.
4. Confirm D1 production migration status.
5. Confirm AWS account, region, DynamoDB tables and IAM policy.
6. Deploy or verify AWS archive infrastructure.
7. Deploy the Worker.
8. Apply only reviewed and pending production D1 migrations.
9. Deploy the frontend to Cloudflare Pages.
10. Verify CORS, health, authentication and all critical API routes.
11. Run a controlled production smoke test using test accounts and test match data.
12. Verify DynamoDB archival.
13. Monitor errors, latency and usage.
14. Keep a rollback plan for the frontend and Worker release.

Never run production migrations or deploy a Worker from a dirty working tree without reviewing the exact code being deployed.

Never use production student records for load tests.

---

# 14. Environment and configuration

The main Worker configuration is:

```text
worker/wrangler.toml
```

It defines:

- Worker entry point.
- Compatibility settings.
- Durable Object bindings.
- Durable Object migration tags.
- D1 bindings.
- Environment-specific variables.
- Allowed origins.

Current named environments:

- `dev`
- `staging`
- `production`

The current configured AWS archive region is:

```text
ap-southeast-2
```

The current production D1 database name is:

```text
nimbus-students
```

Review `worker/wrangler.toml` before deploying. Ensure that each environment has all required bindings and the correct allowed origins.

Secrets must be supplied through Cloudflare encrypted secrets or gitignored local development files. Never commit:

- AWS access key ID.
- AWS secret access key.
- Admin authentication secret.
- Passwords.
- Session tokens.
- Private student roster data.

---

# 15. Cross-platform setup

NIMBUS is a web application. Students do not need to install a native Android, Windows or macOS application to participate. They can use a modern browser and optionally install the PWA.

## 15.1 Linux

Install Git and Node.js 22.x using a trusted package manager or Node version manager.

Then:

```bash
git clone --branch feat/nimbus-playful-light-ui \
  https://github.com/mvishnuvardhan2229-dotcom/NIMBUS.git

cd NIMBUS
npm ci
cd worker && npm ci
cd ../infra && npm ci
```

Run the Worker and frontend using the commands in Section 10.

## 15.2 Windows

Install:

- Git for Windows.
- Node.js 22.x.
- PowerShell or Windows Terminal.

Clone:

```powershell
git clone --branch feat/nimbus-playful-light-ui https://github.com/mvishnuvardhan2229-dotcom/NIMBUS.git

cd NIMBUS
npm ci

cd worker
npm ci

cd ..\infra
npm ci

cd ..
```

Start the Worker in one PowerShell terminal:

```powershell
cd worker
$env:XDG_CONFIG_HOME = "$env:TEMP\nimbus-wrangler"
npx wrangler dev --local --ip 127.0.0.1 --port 8787
```

Start the frontend in another PowerShell terminal:

```powershell
$env:VITE_API_BASE_URL = "http://127.0.0.1:8787"
npm run dev --workspace=nimbus-frontend -- --host 127.0.0.1 --port 3000 --strictPort
```

If local Wrangler or SQLite dependencies differ by Windows environment, use WSL2 with a supported Linux distribution for the backend development workflow.

## 15.3 macOS

Install Git and Node.js 22.x.

Clone and install:

```bash
git clone --branch feat/nimbus-playful-light-ui \
  https://github.com/mvishnuvardhan2229-dotcom/NIMBUS.git

cd NIMBUS
npm ci
cd worker && npm ci
cd ../infra && npm ci
```

Run the Worker and frontend using Section 10.

## 15.4 Running on another laptop

For a second laptop to access a developer's local frontend, the developer must intentionally expose the development server on a reachable private network interface and configure the Worker origin allowlist appropriately.

Do not expose an unauthenticated development Worker to the public internet.

For a real event, use the deployed Cloudflare Pages URL and production Worker. Participants should not depend on the developer's laptop remaining online.

---

# 16. Security and privacy

- Admin authentication must be enforced on protected endpoints.
- Use secure, HttpOnly session cookies where the implementation requires them.
- Validate session expiry and revocation.
- Do not trust client scores, answer correctness or deadlines.
- Use idempotency for answer submissions and host commands.
- Validate every API and WebSocket payload.
- Enforce match isolation.
- Apply request and message size limits.
- Apply rate limiting and abuse controls.
- Restrict CORS to intended origins.
- Keep secrets out of source control and browser bundles.
- Never cache private APIs in the PWA service worker.
- Avoid exposing student IDs in public broadcasts.
- Use synthetic test data for automated tests.
- Keep production and development resources separate.
- Review dependency advisories before each release.

---

# 17. Monitoring and troubleshooting

## Frontend cannot reach Worker

Check:

- Worker process is running.
- `VITE_API_BASE_URL` points to the correct Worker.
- Browser Network tab shows the expected API host.
- CORS permits the frontend origin.
- The Worker health route responds.

## Worker reports missing bindings

Check the active Wrangler environment and `worker/wrangler.toml`.

Verify Durable Object bindings, D1 binding and required secrets. Do not fix production problems by copying production secrets into local files.

## D1 query fails

Check:

- Correct database binding.
- Migration status.
- Environment selection.
- Schema version.
- Local versus remote database selection.

## WebSocket disconnects

Check:

- WebSocket URL.
- Browser Network WebSocket frames.
- Authentication handshake.
- Token expiry.
- Close code and reconnect backoff.
- Worker and Durable Object logs.

## Slow leaderboard

Check:

- Number of accepted answers.
- Leaderboard rebuild frequency.
- Coalescing window.
- SQLite row reads.
- Broadcast payload size.
- Number of connected clients.
- p95 and p99 processing times.

Do not weaken answer correctness or transactional persistence to improve a benchmark.

## Archive failure

Check:

- AWS region.
- IAM permissions.
- Table names.
- Worker secrets.
- Archive outbox state.
- Retry count and last error.
- DynamoDB item size and key design.

The live result must remain recoverable if the archive is temporarily unavailable.

---

# 18. Known limitations and honest status

The following statements must remain accurate:

- A successful build is not proof of production readiness.
- A successful health check is not proof that all product features work.
- A unit test is not a real campus-network load test.
- 300 concurrent participants is the primary planning example, not a certified benchmark.
- The earlier 500-participant Durable Object stress test timed out and needs separate investigation.
- Cloudflare does not guarantee Mumbai Durable Object placement.
- AWS archive costs depend on actual item sizes and access patterns.
- Published service limits and prices can change.
- Browser/device/network behaviour must be tested with the intended event hardware.

Update this section when new load tests and production evidence are available.

---

# 19. Official references

Always verify current prices and limits from the provider documentation.

- Cloudflare Workers pricing: https://developers.cloudflare.com/workers/platform/pricing/
- Cloudflare Workers limits: https://developers.cloudflare.com/workers/platform/limits/
- Durable Objects pricing: https://developers.cloudflare.com/durable-objects/platform/pricing/
- Durable Objects limits: https://developers.cloudflare.com/durable-objects/platform/limits/
- D1 pricing: https://developers.cloudflare.com/d1/platform/pricing/
- Wrangler documentation: https://developers.cloudflare.com/workers/wrangler/
- Cloudflare Pages: https://developers.cloudflare.com/pages/
- AWS DynamoDB pricing: https://aws.amazon.com/dynamodb/pricing/
- DynamoDB on-demand capacity: https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/on-demand-capacity-mode.html
- AWS Pricing Calculator: https://calculator.aws/

---

# 20. Project status

NIMBUS is an actively developed real-time competition platform.

The repository contains the frontend, Worker, Durable Object game engine, D1 student registry integration, DynamoDB archive implementation and AWS CDK infrastructure.

For a release, use the validated Git commit and the deployment checklist above. Do not infer production readiness from the existence of code or infrastructure definitions alone.
