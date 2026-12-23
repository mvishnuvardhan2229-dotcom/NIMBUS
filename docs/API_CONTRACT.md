# NIMBUS API Contract

Status: Implementation-aligned contract overview. The executable request/response schemas and protocol definitions live in `frontend/src/contracts/api.ts`, `worker/src/protocol/http-schemas.ts`, and `worker/src/protocol/ws-protocol.ts`; use those files and their tests as the source of truth for exact field names and wire formats.

## Principles
- All authoritative mutations are validated by the Worker/GameRoom.
- Admin endpoints require authenticated admin authorization.
- Student endpoints require a match-scoped participant session token.
- Validate all input with runtime schemas.
- Use request/command IDs for idempotent admin commands and answer submissions.
- Never accept client-calculated score, correctness, or authoritative timestamps.
- WebSocket messages are versioned and scoped to one match/session.

## Admin API groups
- Authentication/session bootstrap.
- Question topics and question CRUD.
- Question set create/update/version/duplicate.
- Import preview, validation report, and explicit import confirmation.
- Match create/configure/snapshot.
- Waiting room open/lock/reopen and participant management.
- Start, pause, resume, next-question, end, cancel, and publish-results commands.
- Live participant/connection status and leaderboard snapshot.
- Completed match and archive status.

## Student API groups
- Resolve join link / match availability.
- Join the waiting room with a display name and a valid campus student ID: either seven numeric digits or one of `O`, `N`, `S`, or `R` followed by six digits. Input is normalized to uppercase.
- Reconnect using a match-scoped session token.
- Fetch current game state.
- Submit an answer with question ID, selected option ID, and idempotency key.
- Retrieve own permitted result/history after publication.

## Realtime events
Server -> clients:
- match.waiting, match.started, match.paused, match.resumed, match.ended.
- participant.joined, participant.disconnected, participant.reconnected, participant.removed.
- question.opened, answer.accepted, leaderboard.updated, results.published.
- archive.status (admin only).

Client -> server:
- player.ready, player.answer, player.heartbeat (if needed).
- admin.start, admin.pause, admin.resume, admin.next, admin.end, admin.cancel, admin.publish.
Every admin command includes a command ID and expected state/version to reject stale or duplicate commands.

## Error model
Use stable machine-readable codes, including:
- UNAUTHORIZED, FORBIDDEN, NOT_FOUND, MATCH_CLOSED, REGISTRATION_LOCKED.
- INVALID_STUDENT_ID_FORMAT, DUPLICATE_STUDENT_ID, INVALID_SESSION.
- QUESTION_NOT_ACTIVE, ANSWER_DEADLINE_PASSED, ANSWER_ALREADY_ACCEPTED.
- INVALID_COMMAND_VERSION, RATE_LIMITED, INTERNAL_ERROR.

Do not reveal correct answers before the configured reveal policy permits it.
