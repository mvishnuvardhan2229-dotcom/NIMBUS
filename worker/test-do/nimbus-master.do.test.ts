import {
  env,
  runDurableObjectAlarm,
  runInDurableObject,
  SELF,
} from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { GameRoom } from '../src/durable-objects/game-room';
import { WS_PROTOCOL_VERSION } from '../src/protocol/ws-protocol';
import { adminHeaders } from './test-admin-auth';

function makeQuizQuestions(timeLimitSec: number, count: number, basePoints = 500) {
  return Array.from({ length: count }, (_, idx) => ({
    questionId: `q_m_${idx + 1}`,
    orderIndex: idx,
    prompt: `Master Question ${idx + 1}`,
    options: [
      { optionId: 'a', label: 'Option A' },
      { optionId: 'b', label: 'Option B' },
    ],
    correctOptionId: 'a',
    explanation: `Option A is correct for Q${idx + 1}.`,
    timeLimitSec,
    basePoints,
  }));
}

async function sendHostCommand(
  matchId: string,
  headers: HeadersInit,
  command: Record<string, unknown>,
) {
  return SELF.fetch(`http://localhost/api/matches/${matchId}/commands`, {
    method: 'POST',
    headers,
    body: JSON.stringify(command),
  });
}

async function connectWsAuth(
  matchId: string,
  credentials: { sessionToken?: string; reconnectToken?: string },
) {
  const resp = await SELF.fetch(`http://localhost/api/matches/${matchId}/ws`, {
    headers: { Upgrade: 'websocket', Origin: 'http://localhost:5173' },
  });
  expect(resp.status).toBe(101);
  const ws = resp.webSocket!;
  const messages: Array<Record<string, any>> = [];
  const waiters: Array<{
    predicate: (msg: Record<string, any>) => boolean;
    resolve: (msg: Record<string, any>) => void;
    reject: (err: Error) => void;
    timer: ReturnType<typeof setTimeout>;
  }> = [];

  ws.accept();
  ws.addEventListener('message', (evt) => {
    const msg = JSON.parse(String(evt.data)) as Record<string, any>;
    for (let i = 0; i < waiters.length; i++) {
      if (waiters[i].predicate(msg)) {
        const w = waiters.splice(i, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
        return;
      }
    }
    messages.push(msg);
  });

  const nextMessage = (
    predicate: (msg: Record<string, any>) => boolean,
    timeoutMs = 5_000,
  ) => {
    const idx = messages.findIndex(predicate);
    if (idx >= 0) {
      return Promise.resolve(messages.splice(idx, 1)[0]);
    }
    return new Promise<Record<string, any>>((resolve, reject) => {
      const timer = setTimeout(() => {
        const seen = messages.map((m) => `${m.type}:${JSON.stringify(m)}`).join(' | ');
        reject(new Error(`Timed out waiting for WS message (seen: ${seen})`));
      }, timeoutMs);
      waiters.push({ predicate, resolve, reject, timer });
    });
  };

  ws.send(
    JSON.stringify({
      protocolVersion: WS_PROTOCOL_VERSION,
      messageId: `hello_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      matchId,
      type: 'auth.hello',
      role: 'PLAYER',
      ...credentials,
    }),
  );

  const authMsg = await nextMessage((m) => m.type === 'auth.validated');
  const snapshot = await nextMessage((m) => m.type === 'reconnect.snapshot');
  return { ws, messages, nextMessage, authMsg, snapshot };
}

describe('NIMBUS Master Implementation — Phases 3 to 11 (Miniflare DO Integration)', () => {
  it('enforces OPEN and MATCH_ROSTER verification modes on /verify-student and /join with anti-tamper protection', async () => {
    const headers = await adminHeaders();

    // 1. MATCH_ROSTER mode: only authorized roster students can verify & join; tampering rejected
    const rosterCreate = await SELF.fetch('http://localhost/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: 'req_verify_roster_01',
        title: 'Roster Verified Match',
        gameType: 'LIVE_QUIZ',
        mode: 'COMPETITION',
        resultRevealPolicy: 'AFTER_ADMIN_PUBLISH',
        questions: makeQuizQuestions(60, 2),
        config: {
          verificationMode: 'MATCH_ROSTER',
          authorizedRoster: [
            {
              studentId: 'O210101',
              fullName: 'Ananya Reddy',
              rollNumber: '12',
              branch: 'CSE',
              section: 'A',
            },
          ],
        },
      }),
    });
    expect(rosterCreate.status).toBe(201);
    const { match: rosterMatch } = (await rosterCreate.json()) as { match: { matchId: string } };
    const rosterMatchId = rosterMatch.matchId;

    await sendHostCommand(rosterMatchId, headers, { commandId: 'vr_open', command: 'OPEN_LOBBY' });

    const pubRes = await SELF.fetch(`http://localhost/api/matches/${rosterMatchId}/public-status`);
    const pubData = (await pubRes.json()) as { verificationMode: string; progressionMode: string };
    expect(pubData.verificationMode).toBe('MATCH_ROSTER');
    expect(pubData.progressionMode).toBe('INDEPENDENT');

    // Authorized student verifies successfully
    const verifyOk = await SELF.fetch(`http://localhost/api/matches/${rosterMatchId}/verify-student`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId: 'o210101' }),
    });
    expect(verifyOk.status).toBe(200);
    const verifyOkJson = (await verifyOk.json()) as {
      verified: boolean;
      canJoin: boolean;
      allowManualEntry: boolean;
      identitySource: string;
      student: { fullName: string; branch: string; section: string; rollNumber: string };
    };
    expect(verifyOkJson.verified).toBe(true);
    expect(verifyOkJson.canJoin).toBe(true);
    expect(verifyOkJson.allowManualEntry).toBe(false);
    expect(verifyOkJson.identitySource).toBe('MATCH_ROSTER');
    expect(verifyOkJson.student.fullName).toBe('Ananya Reddy');
    expect(verifyOkJson.student.branch).toBe('CSE');

    // Unauthorized student is rejected cleanly with no manual bypass
    const verifyNo = await SELF.fetch(`http://localhost/api/matches/${rosterMatchId}/verify-student`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ studentId: 'O219999' }),
    });
    expect(verifyNo.status).toBe(200);
    const verifyNoJson = (await verifyNo.json()) as {
      verified: boolean;
      canJoin: boolean;
      allowManualEntry: boolean;
      reasonCode: string;
    };
    expect(verifyNoJson.verified).toBe(false);
    expect(verifyNoJson.canJoin).toBe(false);
    expect(verifyNoJson.allowManualEntry).toBe(false);
    expect(verifyNoJson.reasonCode).toBe('ROSTER_NOT_AUTHORIZED');

    // Tampered branch on /join is rejected authoritatively
    const tamperedJoin = await SELF.fetch(`http://localhost/api/matches/${rosterMatchId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'O210101',
        displayName: 'Ananya Reddy',
        branch: 'ECE',
      }),
    });
    expect(tamperedJoin.status).toBe(403);

    // Legitimate join succeeds and marks identityVerified = true
    const goodJoin = await SELF.fetch(`http://localhost/api/matches/${rosterMatchId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'O210101',
        displayName: 'Ananya Reddy',
      }),
    });
    expect(goodJoin.status).toBe(201);
    const goodJoinJson = (await goodJoin.json()) as {
      identityVerified: boolean;
      identitySource: string;
      branch: string;
    };
    expect(goodJoinJson.identityVerified).toBe(true);
    expect(goodJoinJson.identitySource).toBe('MATCH_ROSTER');
    expect(goodJoinJson.branch).toBe('CSE');

    await sendHostCommand(rosterMatchId, headers, {
      commandId: 'vr_cancel',
      command: 'CANCEL_MATCH',
    });

    // 2. OPEN mode: unknown Student ID allows manual entry and clearly marks it MANUAL / unverified
    const openCreate = await SELF.fetch('http://localhost/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: 'req_verify_open_01',
        title: 'Open Match',
        gameType: 'LIVE_QUIZ',
        mode: 'COMPETITION',
        resultRevealPolicy: 'AFTER_ADMIN_PUBLISH',
        questions: makeQuizQuestions(60, 2),
        config: { verificationMode: 'OPEN' },
      }),
    });
    expect(openCreate.status).toBe(201);
    const { match: openMatch } = (await openCreate.json()) as { match: { matchId: string } };
    await sendHostCommand(openMatch.matchId, headers, { commandId: 'vo_open', command: 'OPEN_LOBBY' });

    const verifyOpen = await SELF.fetch(
      `http://localhost/api/matches/${openMatch.matchId}/verify-student`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: 'O210555' }),
      },
    );
    expect(verifyOpen.status).toBe(200);
    const verifyOpenJson = (await verifyOpen.json()) as {
      verified: boolean;
      canJoin: boolean;
      allowManualEntry: boolean;
    };
    expect(verifyOpenJson.verified).toBe(false);
    expect(verifyOpenJson.canJoin).toBe(true);
    expect(verifyOpenJson.allowManualEntry).toBe(true);

    const openJoin = await SELF.fetch(`http://localhost/api/matches/${openMatch.matchId}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        studentId: 'O210555',
        displayName: 'Manual Guest',
        branch: 'MECH',
      }),
    });
    expect(openJoin.status).toBe(201);
    const openJoinJson = (await openJoin.json()) as {
      identityVerified: boolean;
      identitySource: string;
    };
    expect(openJoinJson.identityVerified).toBe(false);
    expect(openJoinJson.identitySource).toBe('MANUAL');

    await sendHostCommand(openMatch.matchId, headers, {
      commandId: 'vo_cancel',
      command: 'CANCEL_MATCH',
    });
  });

  it('runs Independent Per-Question Live Quiz: players advance independently, alarms expire only overdue player, and immediate individual results hide global rank until PUBLISH_RESULTS', async () => {
    const headers = await adminHeaders();
    const createRes = await SELF.fetch('http://localhost/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: 'req_indep_per_q_01',
        title: 'Independent Per-Question Quiz',
        gameType: 'LIVE_QUIZ',
        mode: 'COMPETITION',
        resultRevealPolicy: 'AFTER_ADMIN_PUBLISH',
        questions: makeQuizQuestions(60, 2),
      }),
    });
    expect(createRes.status).toBe(201);
    const { match } = (await createRes.json()) as { match: { matchId: string } };
    const matchId = match.matchId;

    await sendHostCommand(matchId, headers, { commandId: 'ipq_open', command: 'OPEN_LOBBY' });

    const join1 = (await (
      await SELF.fetch(`http://localhost/api/matches/${matchId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: '2100001', displayName: 'Fast Student' }),
      })
    ).json()) as { participantId: string; sessionToken: string; reconnectToken: string };

    const join2 = (await (
      await SELF.fetch(`http://localhost/api/matches/${matchId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: '2100002', displayName: 'Slow Student' }),
      })
    ).json()) as { participantId: string; sessionToken: string; reconnectToken: string };

    const p1 = await connectWsAuth(matchId, { sessionToken: join1.sessionToken });
    const p2 = await connectWsAuth(matchId, { sessionToken: join2.sessionToken });

    await sendHostCommand(matchId, headers, { commandId: 'ipq_start', command: 'START_MATCH' });

    const p1Q1 = await p1.nextMessage((m) => m.type === 'question.delivered');
    const p2Q1 = await p2.nextMessage((m) => m.type === 'question.delivered');
    expect(p1Q1.question.questionId).toBe('q_m_1');
    expect(p2Q1.question.questionId).toBe('q_m_1');

    // Host NEXT_QUESTION must be rejected in independent mode
    const badNext = await sendHostCommand(matchId, headers, {
      commandId: 'ipq_bad_next',
      command: 'NEXT_QUESTION',
    });
    expect(badNext.status).toBe(409);

    // P1 submits Q1 -> immediately receives Q2 with a fresh 60s timer while P2 stays on Q1!
    p1.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'm_p1_q1',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_1',
        selectedOptionId: 'a',
        idempotencyKey: 'idem_p1_q1',
      }),
    );
    const p1Ack1 = await p1.nextMessage((m) => m.type === 'answer.accepted');
    expect(p1Ack1.nextQuestion.questionId).toBe('q_m_2');
    expect(p1Ack1.nextQuestionDeadlineAtMs).toBeGreaterThan(Date.now() + 50_000);
    expect(p1Ack1.participantCompleted).toBe(false);

    // Reconnect P2 using rotated reconnectToken to verify P2 is still on Q1 and P2's timer was NOT reset
    const p2Reconnect = await connectWsAuth(matchId, { reconnectToken: p2.authMsg.reconnectToken });
    expect(p2Reconnect.snapshot.currentQuestion.questionId).toBe('q_m_1');
    expect(p2Reconnect.snapshot.activeRound.deadlineAtMs).toBe(p2Q1.deadlineAtMs);

    // P1 submits Q2 (final question) -> P1 automatically finishes!
    p1.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'm_p1_q2',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_2',
        selectedOptionId: 'a',
        idempotencyKey: 'idem_p1_q2',
      }),
    );
    const p1Ack2 = await p1.nextMessage((m) => m.type === 'answer.accepted');
    expect(p1Ack2.participantCompleted).toBe(true);
    expect(p1Ack2.finishReason).toBe('COMPLETED_ALL');
    const p1FinishedMsg = await p1.nextMessage((m) => m.type === 'player.finished');
    expect(p1FinishedMsg.attemptedCount).toBe(2);
    expect(p1FinishedMsg.unansweredCount).toBe(0);

    // Immediately after finishing (while match is still IN_PROGRESS and NOT published):
    // P1 sees OWN full result & review, but rank === null, winners === [], leaderboard === []!
    const p1ImmediateRes = await SELF.fetch(`http://localhost/api/matches/${matchId}/my-results`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: join1.sessionToken }),
    });
    expect(p1ImmediateRes.status).toBe(200);
    const p1Immediate = (await p1ImmediateRes.json()) as {
      globalPublished: boolean;
      revealed: boolean;
      answersRevealed: boolean;
      myResult: { scoreMilli: number; correctCount: number; rank: number | null; studentId: string };
      winners: unknown[];
      leaderboard: unknown[];
      review: Array<{ questionId: string; isCorrect: boolean; correctOptionId: string }>;
    };
    expect(p1Immediate.revealed).toBe(true);
    expect(p1Immediate.answersRevealed).toBe(true);
    expect(p1Immediate.globalPublished).toBe(false);
    expect(p1Immediate.myResult.studentId).toBe('2100001');
    expect(p1Immediate.myResult.correctCount).toBe(2);
    expect(p1Immediate.myResult.scoreMilli).toBeGreaterThan(1_000_000);
    expect(p1Immediate.myResult.rank).toBeNull();
    expect(p1Immediate.winners).toEqual([]);
    expect(p1Immediate.leaderboard).toEqual([]);
    expect(p1Immediate.review.length).toBe(2);

    // Simulate P2's Q1 deadline expiring via DO alarm -> ONLY P2 advances to Q2 with unanswered=1
    const roomId = env.GAME_ROOM.idFromName(matchId);
    const roomStub = env.GAME_ROOM.get(roomId);
    await runInDurableObject(roomStub, async (_inst: GameRoom, state) => {
      state.storage.sql.exec(
        'UPDATE participants SET current_question_deadline_at_ms = ? WHERE participant_id = ?',
        Date.now() - 1_000,
        join2.participantId,
      );
      await state.storage.setAlarm(Date.now() + 10);
    });
    await runDurableObjectAlarm(roomStub);

    const p2Q2 = await p2Reconnect.nextMessage((m) => m.type === 'question.delivered');
    expect(p2Q2.question.questionId).toBe('q_m_2');

    // P2 answers Q2 correctly and finishes
    p2Reconnect.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'm_p2_q2',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_2',
        selectedOptionId: 'a',
        idempotencyKey: 'idem_p2_q2',
      }),
    );
    const p2Ack2 = await p2Reconnect.nextMessage((m) => m.type === 'answer.accepted');
    expect(p2Ack2.participantCompleted).toBe(true);

    // Admin ends match and publishes results -> global rank, topThree, and leaderboard are revealed!
    await sendHostCommand(matchId, headers, { commandId: 'ipq_end', command: 'END_MATCH' });
    await sendHostCommand(matchId, headers, { commandId: 'ipq_pub', command: 'PUBLISH_RESULTS' });

    const p1Pub = (await (
      await SELF.fetch(`http://localhost/api/matches/${matchId}/my-results`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionToken: join1.sessionToken }),
      })
    ).json()) as {
      globalPublished: boolean;
      myResult: { rank: number };
      topThree: Array<{ participantId: string; rank: number }>;
      leaderboard: Array<{ participantId: string; rank: number }>;
    };
    expect(p1Pub.globalPublished).toBe(true);
    expect(p1Pub.myResult.rank).toBe(1);
    expect(p1Pub.topThree.length).toBe(2);
    expect(p1Pub.topThree[0].participantId).toBe(join1.participantId);
    expect(p1Pub.leaderboard[1].participantId).toBe(join2.participantId);

    p1.ws.close(1000, 'done');
    p2.ws.close(1000, 'done');
    p2Reconnect.ws.close(1000, 'done');
  });

  it('supports Whole-Quiz Timer navigation, answer modification, and individual Finish My Attempt without affecting other players', async () => {
    const headers = await adminHeaders();
    const createRes = await SELF.fetch('http://localhost/api/matches', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        requestId: 'req_whole_quiz_nav_01',
        title: 'Whole Quiz Nav & Finish',
        gameType: 'LIVE_QUIZ',
        mode: 'CUSTOM',
        resultRevealPolicy: 'AFTER_ADMIN_PUBLISH',
        questions: makeQuizQuestions(60, 3, 100),
        config: {
          customConfig: {
            scoringProfile: 'ACCURACY_ONLY',
            wholeQuizTimerSec: 180,
          },
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { match } = (await createRes.json()) as { match: { matchId: string } };
    const matchId = match.matchId;

    await sendHostCommand(matchId, headers, { commandId: 'wq_open', command: 'OPEN_LOBBY' });

    const j1 = (await (
      await SELF.fetch(`http://localhost/api/matches/${matchId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: '2200001', displayName: 'Navigator One' }),
      })
    ).json()) as { participantId: string; sessionToken: string; reconnectToken: string };

    const j2 = (await (
      await SELF.fetch(`http://localhost/api/matches/${matchId}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: '2200002', displayName: 'Still Playing Two' }),
      })
    ).json()) as { participantId: string; sessionToken: string };

    const s1 = await connectWsAuth(matchId, { sessionToken: j1.sessionToken });
    const s2 = await connectWsAuth(matchId, { sessionToken: j2.sessionToken });

    await sendHostCommand(matchId, headers, { commandId: 'wq_start', command: 'START_MATCH' });
    const s1Q1 = await s1.nextMessage((m) => m.type === 'question.delivered');
    const commonDeadline = s1Q1.deadlineAtMs;

    // Submit wrong answer 'b' on Q1, navigate to Q3, navigate back to Q1 and change answer to 'a'!
    s1.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'wq_a1_wrong',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_1',
        selectedOptionId: 'b',
        idempotencyKey: 'idem_wq_1_wrong',
      }),
    );
    await s1.nextMessage((m) => m.type === 'answer.accepted');

    s1.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'wq_nav_2',
        matchId,
        type: 'player.navigate',
        questionIndex: 2,
      }),
    );
    const navQ3 = await s1.nextMessage((m) => m.type === 'question.delivered');
    expect(navQ3.question.questionId).toBe('q_m_3');
    expect(navQ3.deadlineAtMs).toBe(commonDeadline); // Timer NEVER resets on navigation!

    // Navigate back to Q1 and change answer to 'a'
    s1.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'wq_nav_0',
        matchId,
        type: 'player.navigate',
        questionIndex: 0,
      }),
    );
    await s1.nextMessage((m) => m.type === 'question.delivered');

    s1.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'wq_a1_fix',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_1',
        selectedOptionId: 'a',
        idempotencyKey: 'idem_wq_1_fix',
      }),
    );
    await s1.nextMessage((m) => m.type === 'answer.accepted');

    // Reconnect restores quizQuestions & updated savedAnswers
    const s1Re = await connectWsAuth(matchId, { reconnectToken: s1.authMsg.reconnectToken });
    expect(s1Re.snapshot.timerMode).toBe('WHOLE_QUIZ');
    expect(s1Re.snapshot.quizQuestions.length).toBe(3);
    expect(s1Re.snapshot.savedAnswers.q_m_1.selectedOptionId).toBe('a');

    // P1 clicks "Finish My Attempt" via HTTP /finish (leaving Q2 & Q3 unanswered)
    const finRes = await SELF.fetch(`http://localhost/api/matches/${matchId}/finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: j1.sessionToken }),
    });
    expect(finRes.status).toBe(200);
    const finJson = (await finRes.json()) as {
      alreadyFinished: boolean;
      finishReason: string;
      attemptedCount: number;
      correctCount: number;
      wrongCount: number;
      unansweredCount: number;
      scoreMilli: number;
    };
    expect(finJson.alreadyFinished).toBe(false);
    expect(finJson.finishReason).toBe('MANUAL_FINISH');
    expect(finJson.attemptedCount).toBe(1);
    expect(finJson.correctCount).toBe(1);
    expect(finJson.wrongCount).toBe(0);
    expect(finJson.unansweredCount).toBe(2);
    expect(finJson.scoreMilli).toBe(100_000);

    // Repeated /finish is idempotent
    const finRes2 = await SELF.fetch(`http://localhost/api/matches/${matchId}/finish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionToken: j1.sessionToken }),
    });
    expect(((await finRes2.json()) as { alreadyFinished: boolean }).alreadyFinished).toBe(true);

    // Late answer from P1 is rejected with ATTEMPT_ALREADY_FINISHED
    s1Re.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'wq_late_p1',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_2',
        selectedOptionId: 'a',
        idempotencyKey: 'idem_wq_late_p1',
      }),
    );
    const rej = await s1Re.nextMessage((m) => m.type === 'answer.rejected');
    expect(rej.reasonCode).toBe('ATTEMPT_ALREADY_FINISHED');

    // Meanwhile P2 is completely unaffected and can still answer Q1!
    s2.ws.send(
      JSON.stringify({
        protocolVersion: WS_PROTOCOL_VERSION,
        messageId: 'wq_p2_q1',
        matchId,
        type: 'player.answer',
        questionId: 'q_m_1',
        selectedOptionId: 'a',
        idempotencyKey: 'idem_wq_p2_q1',
      }),
    );
    const s2Ack = await s2.nextMessage((m) => m.type === 'answer.accepted');
    expect(s2Ack.questionId).toBe('q_m_1');

    await sendHostCommand(matchId, headers, { commandId: 'wq_end', command: 'END_MATCH' });

    s1.ws.close(1000, 'done');
    s1Re.ws.close(1000, 'done');
    s2.ws.close(1000, 'done');
  });
});
