import {
  ADMIN_SESSION_COOKIE_NAME,
  ADMIN_SESSION_TTL_MS,
  AdminAuthError,
  createSignedAdminSessionCookie,
  extractAdminCredential,
  extractBearerToken,
  validateAdminPasswordPolicy,
  verifySignedAdminSessionCookie,
  type VerifiedAdminPrincipal,
} from './auth/admin-auth';
import { CoordinatorError, GameCoordinator } from './durable-objects/game-coordinator';
import { GameRoom, GameRoomError } from './durable-objects/game-room';
import { QuestionBank, QuestionBankError } from './durable-objects/question-bank';
import type { WorkerEnv } from './env';
import {
  createStudent,
  deactivateAllStudents,
  deleteAllStudents,
  getStudentById,
  importStudents,
  searchStudentsWithMeta,
  setStudentActiveStatus,
  updateStudentDetails,
  type StudentRegistryEntry,
} from './student-registry';
import {
  AdminChangePasswordRequestSchema,
  AdminLoginRequestSchema,
  SafeIdSchema,
  AuthorizedRosterEntrySchema,
  VerifyStudentRequestSchema,
} from './protocol/http-schemas';

export { GameCoordinator, GameRoom, QuestionBank };

const MAX_PUBLIC_HTTP_BODY_BYTES = 16 * 1024; // 16 KB for join/reconnect
const MAX_ADMIN_HTTP_BODY_BYTES = 512 * 1024; // 512 KB for createMatch with up to 500 questions

const textEncoder = new TextEncoder();

function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
    },
  });
}

function errorResponse(code: string, message: string, status: number): Response {
  return jsonResponse({ error: { code, message } }, status);
}

async function parseBoundedJsonBody(
  request: Request,
  maxBytes = MAX_PUBLIC_HTTP_BODY_BYTES,
): Promise<unknown> {
  const contentLength = request.headers.get('Content-Length');
  if (contentLength !== null) {
    const parsedLen = Number(contentLength);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      throw new GameRoomError(
        'PAYLOAD_TOO_LARGE',
        `Request body exceeds ${maxBytes} byte limit`,
        413,
      );
    }
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    throw new GameRoomError('INVALID_JSON', 'Failed to read request body', 400);
  }

  if (textEncoder.encode(rawText).byteLength > maxBytes) {
    throw new GameRoomError(
      'PAYLOAD_TOO_LARGE',
      `Request body exceeds ${maxBytes} byte limit`,
      413,
    );
  }

  try {
    return JSON.parse(rawText);
  } catch {
    throw new GameRoomError('INVALID_JSON', 'Request body must be valid JSON', 400);
  }
}

function getClientIpKey(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP')?.trim();
  if (cfIp) {
    return cfIp;
  }
  const forwarded = request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim();
  if (forwarded) {
    return forwarded;
  }
  return 'anonymous';
}

function parseAllowedOrigins(env: WorkerEnv): ReadonlySet<string> {
  const allowedRaw = env.ALLOWED_ORIGINS?.trim() ?? '';
  return new Set(
    allowedRaw
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
}

function resolveAllowedCorsOrigin(request: Request, env: WorkerEnv): string | null {
  const origin = request.headers.get('Origin')?.trim();
  if (!origin) {
    return null;
  }
  const allowedOrigins = parseAllowedOrigins(env);
  if (allowedOrigins.size === 0) {
    return env.NIMBUS_ENV === 'production' ? null : origin;
  }
  return allowedOrigins.has(origin) ? origin : null;
}

function withCorsHeaders(response: Response, request: Request, env: WorkerEnv): Response {
  if (response.status === 101) {
    return response;
  }
  const allowedOrigin = resolveAllowedCorsOrigin(request, env);
  if (!allowedOrigin) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin', allowedOrigin);
  headers.set('Access-Control-Allow-Credentials', 'true');
  headers.append('Vary', 'Origin');
  headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  headers.set('Access-Control-Max-Age', '600');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function validateWebSocketOrigin(request: Request, env: WorkerEnv): void {
  const origin = request.headers.get('Origin')?.trim();
  if (!origin) {
    return;
  }

  const allowedOrigins = parseAllowedOrigins(env);

  if (allowedOrigins.size === 0) {
    if (env.NIMBUS_ENV === 'production') {
      throw new GameRoomError(
        'ORIGIN_NOT_ALLOWED',
        'WebSocket Origin rejected: ALLOWED_ORIGINS not configured',
        403,
      );
    }
    return;
  }

  if (!allowedOrigins.has(origin)) {
    throw new GameRoomError(
      'ORIGIN_NOT_ALLOWED',
      `WebSocket Origin "${origin}" is not in ALLOWED_ORIGINS`,
      403,
    );
  }
}

function assertAllowedOriginIfPresent(request: Request, env: WorkerEnv): void {
  const origin = request.headers.get('Origin')?.trim();
  if (!origin) {
    return;
  }
  if (!resolveAllowedCorsOrigin(request, env)) {
    throw new GameRoomError(
      'ORIGIN_NOT_ALLOWED',
      `Origin "${origin}" is not in ALLOWED_ORIGINS`,
      403,
    );
  }
}

function buildAdminSessionCookieHeader(params: {
  readonly value: string;
  readonly maxAgeSec: number;
  readonly request: Request;
}): string {
  const url = new URL(params.request.url);
  const origin = params.request.headers.get('Origin')?.trim() ?? '';
  const useCrossOriginCookie = url.protocol === 'https:' || origin.startsWith('https://');
  const parts = [
    `${ADMIN_SESSION_COOKIE_NAME}=${encodeURIComponent(params.value)}`,
    'HttpOnly',
    'Path=/',
    `Max-Age=${params.maxAgeSec}`,
    ...(useCrossOriginCookie ? ['SameSite=None', 'Secure', 'Partitioned'] : ['SameSite=Lax']),
  ];
  return parts.join('; ');
}

async function requireAdminSessionContext(
  request: Request,
  env: WorkerEnv,
  coordinator: DurableObjectStub<GameCoordinator>,
): Promise<{
  readonly principal: VerifiedAdminPrincipal;
  readonly sessionId: string;
  readonly tokenHash: string;
}> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    assertAllowedOriginIfPresent(request, env);
  }
  const cookieValue = extractAdminCredential(request);
  const verifiedCookie = await verifySignedAdminSessionCookie({
    cookieValue,
    secret: env.ADMIN_AUTH_SECRET,
  });
  const session = await coordinator.validateAdminSession({
    sessionId: verifiedCookie.sessionId,
    sessionTokenHash: verifiedCookie.tokenHash,
  });
  if (!session.valid) {
    throw new AdminAuthError(
      'UNAUTHORIZED',
      'Administrator session is invalid or expired. Please sign in again.',
      401,
    );
  }
  return {
    sessionId: session.sessionId,
    tokenHash: verifiedCookie.tokenHash,
    principal: {
      adminId: session.adminId,
      role: 'ADMIN',
      issuedAtMs: session.issuedAtMs,
      expiresAtMs: session.expiresAtMs,
      tokenKey: session.sessionId,
      jti: null,
      sessionId: session.sessionId,
    },
  };
}

async function requireAdminPrincipal(
  request: Request,
  env: WorkerEnv,
  coordinator: DurableObjectStub<GameCoordinator>,
): Promise<VerifiedAdminPrincipal> {
  const ctx = await requireAdminSessionContext(request, env, coordinator);
  return ctx.principal;
}

async function requireAdmin(
  request: Request,
  env: WorkerEnv,
  coordinator?: DurableObjectStub<GameCoordinator>,
): Promise<string> {
  const resolvedCoordinator = coordinator ?? getCoordinatorStub(env);
  const principal = await requireAdminPrincipal(request, env, resolvedCoordinator);
  return principal.adminId;
}

function getCoordinatorStub(env: WorkerEnv): DurableObjectStub<GameCoordinator> {
  const ns = env.GAME_COORDINATOR as unknown as DurableObjectNamespace<GameCoordinator>;
  return ns.getByName('global');
}

function getRoomStub(env: WorkerEnv, matchId: string): DurableObjectStub<GameRoom> {
  const ns = env.GAME_ROOM as unknown as DurableObjectNamespace<GameRoom>;
  return ns.getByName(matchId);
}

function getQuestionBankStub(env: WorkerEnv): DurableObjectStub<QuestionBank> {
  if (!env.QUESTION_BANK) {
    throw new QuestionBankError(
      'QUESTION_BANK_NOT_CONFIGURED',
      'QUESTION_BANK Durable Object binding is not configured',
      503,
    );
  }
  const ns = env.QUESTION_BANK as unknown as DurableObjectNamespace<QuestionBank>;
  return ns.getByName('global');
}

function mapError(err: unknown): Response {
  if (err instanceof AdminAuthError) {
    const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
    if (err.retryAfterSec !== undefined) {
      headers['Retry-After'] = String(err.retryAfterSec);
    }
    return Response.json(
      { error: { code: err.code, message: err.message } },
      { status: err.statusCode, headers },
    );
  }
  if (
    err instanceof CoordinatorError ||
    err instanceof GameRoomError ||
    err instanceof QuestionBankError
  ) {
    const cleanMsg = err.message.replace(/^\[[A-Z0-9_]+:\d{3}\]\s*/, '');
    return errorResponse(err.code, cleanMsg, err.statusCode);
  }
  const msg = err instanceof Error ? err.message : 'Internal server error';
  const rpcMatch = /^\[([A-Z0-9_]+):(\d{3})\]\s*(.*)$/.exec(msg);
  if (rpcMatch) {
    return errorResponse(rpcMatch[1], rpcMatch[3], Number(rpcMatch[2]));
  }
  console.error(JSON.stringify({ level: 'error', event: 'worker.unhandled_error', message: msg }));
  return errorResponse('INTERNAL_ERROR', 'Internal server error', 500);
}

async function handleHttpOrWsRoute(request: Request, env: WorkerEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname;

  if (request.method === 'GET' && path === '/health') {
    return jsonResponse({
      ok: true,
      service: 'nimbus-realtime-worker',
      environment: env.NIMBUS_ENV ?? 'dev',
      region: env.AWS_REGION ?? 'ap-southeast-2',
    });
  }

  const coordinator = getCoordinatorStub(env);

      // Single-administrator password authentication lifecycle routes
      if (request.method === 'POST' && path === '/api/admin/login') {
        assertAllowedOriginIfPresent(request, env);
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        const parsed = AdminLoginRequestSchema.safeParse(body);
        if (!parsed.success) {
          return errorResponse('UNAUTHORIZED', 'Invalid administrator credentials.', 401);
        }

        const signedSession = await createSignedAdminSessionCookie({
          secret: env.ADMIN_AUTH_SECRET,
        });
        const outcome = await coordinator.authenticateAdminPassword({
          password: parsed.data.password,
          clientIp: getClientIpKey(request),
          sessionId: signedSession.sessionId,
          sessionTokenHash: signedSession.tokenHash,
          sessionTtlMs: ADMIN_SESSION_TTL_MS,
        });

        if (!outcome.ok) {
          const headers: Record<string, string> = {
            'Cache-Control': 'no-store',
            Pragma: 'no-cache',
          };
          if (outcome.retryAfterSec !== undefined) {
            headers['Retry-After'] = String(outcome.retryAfterSec);
          }
          return Response.json(
            { error: { code: outcome.code, message: outcome.message } },
            { status: outcome.statusCode, headers },
          );
        }

        const maxAgeSec = Math.max(1, Math.floor((outcome.expiresAtMs - outcome.issuedAtMs) / 1000));
        const setCookie = buildAdminSessionCookieHeader({
          value: signedSession.cookieValue,
          maxAgeSec,
          request,
        });
        return Response.json(
          {
            authenticated: true,
            admin: {
              adminId: outcome.adminId,
              role: outcome.role,
              issuedAtMs: outcome.issuedAtMs,
              expiresAtMs: outcome.expiresAtMs,
              sessionId: outcome.sessionId,
            },
          },
          {
            status: 200,
            headers: {
              'Cache-Control': 'no-store',
              Pragma: 'no-cache',
              'Set-Cookie': setCookie,
            },
          },
        );
      }

      if (request.method === 'GET' && path === '/api/admin/me') {
        assertAllowedOriginIfPresent(request, env);
        const principal = await requireAdminPrincipal(request, env, coordinator);
        return jsonResponse({
          authenticated: true,
          admin: {
            adminId: principal.adminId,
            role: principal.role,
            issuedAtMs: principal.issuedAtMs,
            expiresAtMs: principal.expiresAtMs,
            sessionId: principal.sessionId ?? null,
          },
        });
      }

      if (request.method === 'GET' && path === '/api/admin/bootstrap') {
        assertAllowedOriginIfPresent(request, env);
        const principal = await requireAdminPrincipal(request, env, coordinator);
        const bank = env.QUESTION_BANK ? getQuestionBankStub(env) : null;
        const [dashboard, packs] = await Promise.all([
          coordinator.getDashboardSnapshot(100),
          bank ? bank.listPacks().catch(() => []) : Promise.resolve([]),
        ]);
        return jsonResponse({
          authenticated: true,
          admin: {
            adminId: principal.adminId,
            role: principal.role,
            issuedAtMs: principal.issuedAtMs,
            expiresAtMs: principal.expiresAtMs,
            sessionId: principal.sessionId ?? null,
          },
          matches: dashboard.matches,
          activeMatch: dashboard.activeMatch,
          packs,
        });
      }

      if (request.method === 'POST' && path === '/api/admin/change-password') {
        assertAllowedOriginIfPresent(request, env);
        const sessionCtx = await requireAdminSessionContext(request, env, coordinator);
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        const parsed = AdminChangePasswordRequestSchema.safeParse(body);
        if (!parsed.success) {
          const firstIssue = parsed.error.issues[0]?.message ?? 'Invalid password change request.';
          return errorResponse('VALIDATION_ERROR', firstIssue, 400);
        }
        const policyCheck = validateAdminPasswordPolicy(parsed.data.newPassword);
        if (!policyCheck.ok) {
          return errorResponse('VALIDATION_ERROR', policyCheck.message, 400);
        }

        const outcome = await coordinator.changeAdminPassword({
          sessionId: sessionCtx.sessionId,
          sessionTokenHash: sessionCtx.tokenHash,
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
        });
        if (!outcome.ok) {
          return errorResponse(outcome.code, outcome.message, outcome.statusCode);
        }

        const clearCookie = buildAdminSessionCookieHeader({
          value: '',
          maxAgeSec: 0,
          request,
        });
        return Response.json(
          {
            ok: true,
            passwordChanged: true,
            sessionsInvalidated: true,
          },
          {
            status: 200,
            headers: {
              'Cache-Control': 'no-store',
              Pragma: 'no-cache',
              'Set-Cookie': clearCookie,
            },
          },
        );
      }

      if (request.method === 'POST' && path === '/api/admin/logout') {
        assertAllowedOriginIfPresent(request, env);
        const rawCookie = extractAdminCredential(request);
        let revoked = false;
        if (rawCookie) {
          try {
            const verifiedCookie = await verifySignedAdminSessionCookie({
              cookieValue: rawCookie,
              secret: env.ADMIN_AUTH_SECRET,
            });
            revoked = await coordinator.revokeAdminSession({
              sessionId: verifiedCookie.sessionId,
              sessionTokenHash: verifiedCookie.tokenHash,
            });
          } catch {
            // Even if cookie is expired or malformed, still clear the session cookie.
          }
        }
        const clearCookie = buildAdminSessionCookieHeader({
          value: '',
          maxAgeSec: 0,
          request,
        });
        return Response.json(
          { ok: true, revoked },
          {
            status: 200,
            headers: {
              'Cache-Control': 'no-store',
              Pragma: 'no-cache',
              'Set-Cookie': clearCookie,
            },
          },
        );
      }

      // POST /api/matches -> create match (Admin only)
      if (request.method === 'POST' && path === '/api/matches') {
        const adminId = await requireAdmin(request, env);
        const body = await parseBoundedJsonBody(request, MAX_ADMIN_HTTP_BODY_BYTES);
        const result = await coordinator.createMatch({
          adminId,
          payload: body as Parameters<GameCoordinator['createMatch']>[0]['payload'],
        });
        return jsonResponse(result, result.idempotentReplay ? 200 : 201);
      }

      // GET /api/matches/active -> get active match (Admin only)
      if (request.method === 'GET' && path === '/api/matches/active') {
        await requireAdmin(request, env);
        const active = await coordinator.getActiveMatch();
        return jsonResponse({ activeMatch: active });
      }

      // GET /api/matches -> list matches (Admin only)
      if (request.method === 'GET' && path === '/api/matches') {
        await requireAdmin(request, env);
        const matches = await coordinator.listMatches(100);
        return jsonResponse({ matches });
      }

      // DELETE /api/matches -> delete all non-active competitions safely (Admin only)
      if (request.method === 'DELETE' && path === '/api/matches') {
        await requireAdmin(request, env);
        const result = await coordinator.deleteAllMatches();
        return jsonResponse(result);
      }

      // Public standalone Student ID directory lookup (allows verifying ID in D1 before knowing a Match Code)
      if (request.method === 'POST' && path === '/api/students/lookup') {
        if (!env.STUDENT_REGISTRY) {
          return errorResponse(
            'STUDENT_REGISTRY_NOT_CONFIGURED',
            'The campus Student Registry is not provisioned in this environment yet.',
            503,
          );
        }
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        const parsed = VerifyStudentRequestSchema.safeParse(body);
        if (!parsed.success) {
          return errorResponse(
            'INVALID_STUDENT_ID_FORMAT',
            parsed.error.issues.map((i) => i.message).join('; '),
            400,
          );
        }
        const record = await getStudentById(env, parsed.data.studentId);
        if (!record) {
          return jsonResponse({
            matchId: 'directory',
            verificationMode: 'PERMANENT_REGISTRY',
            verified: false,
            canJoin: false,
            allowManualEntry: true,
            identitySource: null,
            reasonCode: 'NOT_FOUND',
            message:
              'Student ID is not available in the campus directory yet. Contact your Admin to add your details.',
            student: null,
          });
        }
        if (!record.isActive) {
          return jsonResponse({
            matchId: 'directory',
            verificationMode: 'PERMANENT_REGISTRY',
            verified: false,
            canJoin: false,
            allowManualEntry: false,
            identitySource: null,
            reasonCode: 'STUDENT_INACTIVE',
            message:
              'This Student ID is currently marked inactive in the campus directory. Ask your Admin to reactivate it.',
            student: null,
          });
        }
        return jsonResponse({
          matchId: 'directory',
          verificationMode: 'PERMANENT_REGISTRY',
          verified: true,
          canJoin: true,
          allowManualEntry: false,
          identitySource: 'PERMANENT_REGISTRY',
          message: 'Student ID found in the campus directory.',
          student: {
            studentId: record.studentId,
            fullName: record.fullName,
            rollNumber: record.rollNumber ?? null,
            branch: record.branch ?? null,
            section: record.section ?? null,
          },
        });
      }

      // Permanent campus student registry (D1; never stored in realtime Durable Objects).
      if (path === '/api/admin/students') {
        const adminId = await requireAdmin(request, env);
        if (!env.STUDENT_REGISTRY) {
          return errorResponse(
            'STUDENT_REGISTRY_NOT_CONFIGURED',
            'The permanent student registry is not provisioned in this environment yet.',
            503,
          );
        }
        if (request.method === 'GET') {
          const query = url.searchParams.get('q') ?? '';
          const branch = url.searchParams.get('branch') ?? '';
          const section = url.searchParams.get('section') ?? '';
          const rawStatus = url.searchParams.get('status') ?? 'all';
          const status =
            rawStatus === 'active' || rawStatus === 'inactive' ? rawStatus : 'all';
          const meta = await searchStudentsWithMeta(env, {
            query,
            branch,
            section,
            status,
            limit: 150,
          });
          return jsonResponse(meta);
        }
        if (request.method === 'POST') {
          const body = await parseBoundedJsonBody(request, MAX_ADMIN_HTTP_BODY_BYTES);
          if (!body || typeof body !== 'object' || !Array.isArray((body as { entries?: unknown }).entries)) {
            return errorResponse('INVALID_STUDENT_IMPORT', 'Expected an entries array.', 400);
          }
          const rawEntries = (body as { entries: unknown[] }).entries;
          if (rawEntries.length < 1 || rawEntries.length > 1000) {
            return errorResponse('INVALID_STUDENT_IMPORT', 'Import must contain between 1 and 1000 rows.', 400);
          }
          const parsedEntries = rawEntries.map((entry) => AuthorizedRosterEntrySchema.safeParse(entry));
          const invalidIndex = parsedEntries.findIndex((entry) => !entry.success);
          if (invalidIndex >= 0) {
            const issue = parsedEntries[invalidIndex];
            return errorResponse('INVALID_STUDENT_IMPORT', `Invalid student row ${invalidIndex + 1}: ${issue.success ? '' : issue.error.issues[0]?.message ?? 'Invalid row'}`, 400);
          }
          const entries = parsedEntries.map((entry) => (entry as { success: true; data: StudentRegistryEntry }).data);
          try {
            const result = await importStudents(env, adminId, entries);
            return jsonResponse({ result }, 201);
          } catch (err) {
            const message = err instanceof Error ? err.message : '';
            if (message.startsWith('INVALID_STUDENT_') || message.startsWith('DUPLICATE_STUDENT_ID:') || message === 'STUDENT_IMPORT_SIZE_INVALID') {
              return errorResponse('INVALID_STUDENT_IMPORT', message, 400);
            }
            throw err;
          }
        }
      }

      if (path === '/api/admin/students/manual' && request.method === 'POST') {
        await requireAdmin(request, env);
        if (!env.STUDENT_REGISTRY) return errorResponse('STUDENT_REGISTRY_NOT_CONFIGURED', 'The permanent student registry is not provisioned in this environment yet.', 503);
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        const parsed = AuthorizedRosterEntrySchema.safeParse(body);
        if (!parsed.success) return errorResponse('VALIDATION_ERROR', parsed.error.issues[0]?.message ?? 'Invalid student details.', 400);
        try {
          const student = await createStudent(env, parsed.data);
          return jsonResponse({ student }, 201);
        } catch (err) {
          const message = err instanceof Error ? err.message : '';
          if (message.includes('UNIQUE constraint failed') || message.includes('students.student_id')) {
            return errorResponse('STUDENT_ALREADY_EXISTS', 'This Student ID already exists. Edit the existing record instead.', 409);
          }
          if (message.startsWith('INVALID_STUDENT_')) return errorResponse('VALIDATION_ERROR', message, 400);
          throw err;
        }
      }

      if (path === '/api/admin/students/bulk' && request.method === 'POST') {
        await requireAdmin(request, env);
        if (!env.STUDENT_REGISTRY) return errorResponse('STUDENT_REGISTRY_NOT_CONFIGURED', 'The permanent student registry is not provisioned in this environment yet.', 503);
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse('VALIDATION_ERROR', 'Bulk operation details are required.', 400);
        const input = body as Record<string, unknown>;
        if (input.action === 'deactivate') {
          if (input.confirmation !== 'DEACTIVATE STUDENTS') return errorResponse('CONFIRMATION_REQUIRED', 'Type DEACTIVATE STUDENTS to confirm this operation.', 400);
          const affectedRows = await deactivateAllStudents(env);
          return jsonResponse({ action: 'deactivate', affectedRows });
        }
        if (input.action === 'delete') {
          if (input.confirmation !== 'DELETE STUDENTS') return errorResponse('CONFIRMATION_REQUIRED', 'Type DELETE STUDENTS to confirm permanent deletion.', 400);
          const affectedRows = await deleteAllStudents(env);
          return jsonResponse({ action: 'delete', affectedRows });
        }
        return errorResponse('VALIDATION_ERROR', 'Action must be deactivate or delete.', 400);
      }

      const studentStatusRoute = /^\/api\/admin\/students\/([^/]+)$/.exec(path);
      if (studentStatusRoute && request.method === 'PUT') {
        await requireAdmin(request, env);
        if (!env.STUDENT_REGISTRY) return errorResponse('STUDENT_REGISTRY_NOT_CONFIGURED', 'The permanent student registry is not provisioned in this environment yet.', 503);
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return errorResponse('VALIDATION_ERROR', 'Student details object is required.', 400);
        const input = body as Record<string, unknown>;
        const editableFields = new Set(['fullName', 'rollNumber', 'branch', 'section']);
        if (Object.keys(input).some((key) => !editableFields.has(key))) {
          return errorResponse('VALIDATION_ERROR', 'Only full name, roll number, branch, and section can be edited. Student ID and status are immutable here.', 400);
        }
        if (typeof input.fullName !== 'string') return errorResponse('VALIDATION_ERROR', 'Full name is required.', 400);
        for (const field of ['rollNumber', 'branch', 'section'] as const) {
          if (field in input && typeof input[field] !== 'string') {
            return errorResponse('VALIDATION_ERROR', `${field} must be a string.`, 400);
          }
        }
        try {
          const student = await updateStudentDetails(env, decodeURIComponent(studentStatusRoute[1]), {
            fullName: input.fullName,
            ...(typeof input.rollNumber === 'string' ? { rollNumber: input.rollNumber } : {}),
            ...(typeof input.branch === 'string' ? { branch: input.branch } : {}),
            ...(typeof input.section === 'string' ? { section: input.section } : {}),
          });
          if (!student) return errorResponse('NOT_FOUND', 'Student record not found.', 404);
          return jsonResponse({ student });
        } catch (err) {
          const message = err instanceof Error ? err.message : '';
          if (message.startsWith('INVALID_STUDENT_')) return errorResponse('VALIDATION_ERROR', message, 400);
          throw err;
        }
      }

      if (studentStatusRoute && request.method === 'PATCH') {
        await requireAdmin(request, env);
        if (!env.STUDENT_REGISTRY) {
          return errorResponse(
            'STUDENT_REGISTRY_NOT_CONFIGURED',
            'The permanent student registry is not provisioned in this environment yet.',
            503,
          );
        }
        const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
        const isActive =
          body && typeof body === 'object' && typeof (body as { isActive?: unknown }).isActive === 'boolean'
            ? (body as { isActive: boolean }).isActive
            : null;
        if (isActive === null) {
          return errorResponse('VALIDATION_ERROR', 'Boolean isActive is required.', 400);
        }
        try {
          const updated = await setStudentActiveStatus(env, decodeURIComponent(studentStatusRoute[1]), isActive);
          if (!updated) {
            return errorResponse('NOT_FOUND', 'Student record not found.', 404);
          }
          return jsonResponse({ student: updated });
        } catch (err) {
          const message = err instanceof Error ? err.message : '';
          if (message.startsWith('INVALID_STUDENT_ID:')) {
            return errorResponse('INVALID_STUDENT_ID_FORMAT', 'Invalid Student ID format.', 400);
          }
          throw err;
        }
      }

      // Question Bank routes (Admin only): /api/question-packs and /api/question-packs/:packId
      if (path === '/api/question-packs') {
        const adminId = await requireAdmin(request, env);
        const bank = getQuestionBankStub(env);
        if (request.method === 'GET') {
          const packs = await bank.listPacks();
          return jsonResponse({ packs });
        }
        if (request.method === 'POST') {
          const body = await parseBoundedJsonBody(request, MAX_ADMIN_HTTP_BODY_BYTES);
          const pack = await bank.upsertPack({ adminId, payload: body });
          return jsonResponse({ pack }, 201);
        }
        if (request.method === 'DELETE') {
          const active = await coordinator.getActiveMatch();
          if (active) {
            return errorResponse(
              'ACTIVE_MATCH_EXISTS',
              `Cannot delete all question packs while competition "${active.title}" (${active.status}) is active. End or cancel it first.`,
              409,
            );
          }
          const result = await bank.deleteAllPacks();
          return jsonResponse(result);
        }
      }

      const packRoute = /^\/api\/question-packs\/([^/]+)$/.exec(path);
      if (packRoute) {
        const packId = packRoute[1];
        if (!SafeIdSchema.safeParse(packId).success) {
          return errorResponse('INVALID_IDENTIFIER', 'Invalid packId format', 400);
        }
        const adminId = await requireAdmin(request, env);
        const bank = getQuestionBankStub(env);
        if (request.method === 'GET') {
          const pack = await bank.getPack(packId);
          if (!pack) {
            return errorResponse('NOT_FOUND', 'Question pack not found', 404);
          }
          return jsonResponse({ pack });
        }
        if (request.method === 'PUT') {
          const body = await parseBoundedJsonBody(request, MAX_ADMIN_HTTP_BODY_BYTES);
          const packObj =
            body && typeof body === 'object' ? { ...(body as Record<string, unknown>), packId } : body;
          const pack = await bank.upsertPack({ adminId, payload: packObj });
          return jsonResponse({ pack });
        }
        if (request.method === 'DELETE') {
          const deleted = await bank.deletePack(packId);
          return jsonResponse(deleted);
        }
      }

      // Match-scoped routes: /api/matches/:matchId/...
      const matchRoute = /^\/api\/matches\/([^/]+)(?:\/(.+))?$/.exec(path);
      if (matchRoute) {
        const matchId = matchRoute[1];
        const subPath = matchRoute[2] ?? '';

        if (!SafeIdSchema.safeParse(matchId).success) {
          return errorResponse('INVALID_IDENTIFIER', 'Invalid matchId format', 400);
        }

        // WebSocket upgrade: GET /api/matches/:matchId/ws
        if (request.method === 'GET' && subPath === 'ws') {
          if (url.searchParams.has('sessionToken') || url.searchParams.has('reconnectToken')) {
            return errorResponse(
              'QUERY_TOKEN_FORBIDDEN',
              'Session and reconnect tokens must not be passed in URL query parameters; authenticate via auth.hello',
              400,
            );
          }
          validateWebSocketOrigin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          return getRoomStub(env, matchId).fetch(request);
        }

        // Public status: GET /api/matches/:matchId/public-status
        if (request.method === 'GET' && subPath === 'public-status') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const snapshot = await getRoomStub(env, matchId).getEngineSnapshot();
          return jsonResponse({
            matchId: snapshot.matchId,
            title: snapshot.title,
            gameType: snapshot.gameType,
            mode: snapshot.mode,
            status: snapshot.status,
            questionCount: snapshot.questionCount,
            ...(snapshot.questionDistributionMode
              ? { questionDistributionMode: snapshot.questionDistributionMode }
              : {}),
            ...(snapshot.uniqueAllocationSummary
              ? { uniqueAllocationSummary: snapshot.uniqueAllocationSummary }
              : {}),
            rosterVerificationRequired: Boolean(snapshot.rosterVerificationRequired),
            usePermanentStudentRegistry: Boolean(snapshot.usePermanentStudentRegistry),
            verificationMode: snapshot.verificationMode ?? 'OPEN',
            lobbyLocked: Boolean(snapshot.lobbyLocked),
            allowTeamSwitch: Boolean(snapshot.allowTeamSwitch),
            ...(snapshot.teamAName ? { teamAName: snapshot.teamAName } : {}),
            ...(snapshot.teamBName ? { teamBName: snapshot.teamBName } : {}),
            ...(snapshot.teamAColor ? { teamAColor: snapshot.teamAColor } : {}),
            ...(snapshot.teamBColor ? { teamBColor: snapshot.teamBColor } : {}),
            ...(snapshot.announcement ? { announcement: snapshot.announcement } : {}),
            timerMode: snapshot.timerMode ?? 'PER_QUESTION',
            ...(snapshot.wholeQuizTimerSec != null
              ? { wholeQuizTimerSec: snapshot.wholeQuizTimerSec }
              : {}),
            ...(snapshot.scoringProfile ? { scoringProfile: snapshot.scoringProfile } : {}),
            ...(snapshot.maxParticipants !== undefined
              ? { maxParticipants: snapshot.maxParticipants }
              : {}),
            progressionMode: snapshot.progressionMode ?? 'INDEPENDENT',
            resultsPublished: snapshot.resultsPublished,
            resultRevealPolicy: snapshot.resultRevealPolicy,
            allowAnswerChange: snapshot.allowAnswerChange ?? false,
          });
        }

        // Student ID verification check: POST /api/matches/:matchId/verify-student
        if (request.method === 'POST' && subPath === 'verify-student') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const verified = await getRoomStub(env, matchId).verifyStudentForJoin(
            body,
            getClientIpKey(request),
          );
          return jsonResponse(verified);
        }

        // Join match: POST /api/matches/:matchId/join
        if (request.method === 'POST' && subPath === 'join') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const joined = await getRoomStub(env, matchId).joinParticipant(
            body,
            getClientIpKey(request),
          );
          return jsonResponse(joined, 201);
        }

        // Student individual attempt finish: POST /api/matches/:matchId/finish
        if (request.method === 'POST' && subPath === 'finish') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const bearer = extractBearerToken(request);
          let body: Record<string, unknown> = {};
          try {
            const parsed = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
            if (parsed && typeof parsed === 'object') {
              body = parsed as Record<string, unknown>;
            }
          } catch (err) {
            if (!bearer) {
              throw err;
            }
          }
          const finishPayload =
            bearer && !body.sessionToken && !body.reconnectToken
              ? { ...body, sessionToken: bearer }
              : body;
          const finished = await getRoomStub(env, matchId).finishParticipantHttp(finishPayload);
          return jsonResponse(finished);
        }

        // Reconnect: POST /api/matches/:matchId/reconnect
        if (request.method === 'POST' && subPath === 'reconnect') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const reconnected = await getRoomStub(env, matchId).reconnectWithToken(
            body,
            getClientIpKey(request),
          );
          return jsonResponse(reconnected);
        }

        // Admin status: GET /api/matches/:matchId
        if (request.method === 'GET' && subPath === '') {
          await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const snapshot = await getRoomStub(env, matchId).getEngineSnapshot();
          return jsonResponse({ registry: registered, engine: snapshot });
        }

        // Admin safe match deletion: DELETE /api/matches/:matchId
        if (request.method === 'DELETE' && subPath === '') {
          await requireAdmin(request, env);
          const deleted = await coordinator.deleteMatch(matchId);
          return jsonResponse(deleted);
        }

        // Admin participant management view: GET /api/matches/:matchId/participants
        if (request.method === 'GET' && subPath === 'participants') {
          await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const room = getRoomStub(env, matchId);
          const [data, engine] = await Promise.all([room.getAdminParticipants(), room.getEngineSnapshot()]);
          return jsonResponse({
            matchId,
            gameType: engine.gameType,
            status: engine.status,
            maxParticipants: engine.maxParticipants ?? 200,
            summary: {
              total: data.summary.total,
              connected: data.summary.connected,
              disconnected: data.summary.disconnected,
              revoked: data.summary.revoked,
              teamACount: data.summary.teamA,
              teamBCount: data.summary.teamB,
              rejectedAttempts: data.rejectedAttempts.length,
            },
            participants: data.participants.map((participant) => ({
              participantId: participant.participantId,
              studentId: participant.studentId,
              displayName: participant.displayName,
              rollNumber: participant.rollNumber,
              branch: participant.branch,
              section: participant.section,
              identityVerified: participant.identityVerified,
              identitySource: participant.identitySource,
              teamId: participant.teamId,
              joinedAtMs: participant.joinedAtMs,
              finishedAtMs: participant.finishedAtMs,
              finishReason: participant.finishReason,
              currentStepIndex: participant.currentStepIndex,
              scoreMilli: participant.scoreMilli ?? 0,
              totalAnswerTimeMs: participant.totalAnswerTimeMs ?? 0,
              correctCount: participant.correctCount ?? 0,
              wrongCount: participant.wrongCount ?? 0,
              unansweredCount: participant.unansweredCount ?? 0,
              tabSwitchCount: participant.visibilityChangeCount,
              connectionStatus: participant.revoked ? 'REVOKED' : participant.connected ? 'CONNECTED' : 'DISCONNECTED',
              removed: participant.removed,
              lastSeenAtMs: participant.disconnectedAtMs,
            })),
            // Keep the established admin API field while exposing the clearer alias.
            rejectedAttempts: data.rejectedAttempts,
            rejectedJoinAttempts: data.rejectedAttempts,
          });
        }

        // Player self team switch in Waiting Room: POST /api/matches/:matchId/switch-team
        if (request.method === 'POST' && subPath === 'switch-team') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) return errorResponse('NOT_FOUND', 'Match not found', 404);
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const res = await getRoomStub(env, matchId).switchOwnTeamHttp(body);
          return jsonResponse(res);
        }

        // Editable Waiting Room config across ALL modes: PATCH /api/matches/:matchId/lobby-config
        if (request.method === 'PATCH' && subPath === 'lobby-config') {
          const adminId = await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) return errorResponse('NOT_FOUND', 'Match not found', 404);
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const res = await getRoomStub(env, matchId).updateLobbyConfig({ adminId, rawBody: body });
          if (res.snapshot.title && res.snapshot.title !== registered.title) {
            await coordinator.syncMatchTitle(matchId, res.snapshot.title);
          }
          return jsonResponse(res);
        }

        // Admin move participant between teams: POST /api/matches/:matchId/participants/:participantId/move-team
        const participantMoveRoute = /^participants\/([^/]+)\/move-team$/.exec(subPath);
        if (participantMoveRoute && request.method === 'POST') {
          const adminId = await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) return errorResponse('NOT_FOUND', 'Match not found', 404);
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const teamId =
            body && typeof body === 'object' && ((body as { teamId?: unknown }).teamId === 'A' || (body as { teamId?: unknown }).teamId === 'B')
              ? ((body as { teamId: 'A' | 'B' }).teamId)
              : null;
          if (!teamId) return errorResponse('VALIDATION_ERROR', 'teamId must be A or B', 400);
          const participantId = decodeURIComponent(participantMoveRoute[1]);
          const res = await getRoomStub(env, matchId).moveWaitingRoomParticipant({
            adminId,
            participantId,
            teamId,
          });
          return jsonResponse(res);
        }

        const participantRemovalRoute = /^participants\/([^/]+)\/(remove|restore)$/.exec(subPath);
        if (participantRemovalRoute && request.method === 'POST') {
          const adminId = await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) return errorResponse('NOT_FOUND', 'Match not found', 404);
          const participantId = decodeURIComponent(participantRemovalRoute[1]);
          const result = participantRemovalRoute[2] === 'remove'
            ? await getRoomStub(env, matchId).removeWaitingRoomParticipant({ adminId, participantId })
            : await getRoomStub(env, matchId).restoreWaitingRoomParticipant({ adminId, participantId });
          return jsonResponse(result);
        }

        // Admin host session bootstrap: POST /api/matches/:matchId/host-session
        if (request.method === 'POST' && subPath === 'host-session') {
          const adminId = await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const hostSession = await getRoomStub(env, matchId).createHostSession(adminId);
          return jsonResponse(hostSession, 201);
        }

        // Admin session revocation: POST /api/matches/:matchId/sessions/revoke
        if (request.method === 'POST' && subPath === 'sessions/revoke') {
          const adminId = await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const revoked = await getRoomStub(env, matchId).revokeSession({ adminId, body });
          return jsonResponse(revoked);
        }

        // Admin host lifecycle command: POST /api/matches/:matchId/commands
        if (request.method === 'POST' && subPath === 'commands') {
          const adminId = await requireAdmin(request, env);
          const body = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
          const cmdResult = await coordinator.routeHostCommand({
            matchId,
            adminId,
            command: body as Parameters<GameCoordinator['routeHostCommand']>[0]['command'],
          });
          return jsonResponse(cmdResult);
        }

        // Admin archive outbox status: GET /api/matches/:matchId/archive-status
        if (request.method === 'GET' && subPath === 'archive-status') {
          await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const outbox = await getRoomStub(env, matchId).getArchiveOutboxStatus();
          return jsonResponse({ outbox });
        }

        // Admin manual archive retry: POST /api/matches/:matchId/archive-retry
        if (request.method === 'POST' && subPath === 'archive-retry') {
          await requireAdmin(request, env);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const room = getRoomStub(env, matchId);
          const flushResult = await room.flushArchiveOutbox();
          const outbox = await room.getArchiveOutboxStatus();
          return jsonResponse({ flushResult, outbox });
        }

        // Admin match results & standings: GET /api/matches/:matchId/results
        if (request.method === 'GET' && subPath === 'results') {
          await requireAdmin(request, env, coordinator);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const results = await getRoomStub(env, matchId).getAdminMatchResults();
          return jsonResponse(results);
        }

        // Admin roster verification summary: GET /api/matches/:matchId/roster-status
        if (request.method === 'GET' && subPath === 'roster-status') {
          await requireAdmin(request, env, coordinator);
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const rosterStatus = await getRoomStub(env, matchId).getAdminRosterStatus();
          return jsonResponse(rosterStatus);
        }

        // Student authenticated personal results & question review: POST /api/matches/:matchId/my-results
        if (request.method === 'POST' && subPath === 'my-results') {
          const registered = await coordinator.getMatchStatus(matchId);
          if (!registered) {
            return errorResponse('NOT_FOUND', 'Match not found', 404);
          }
          const bearer = extractBearerToken(request);
          let body: Record<string, unknown> = {};
          try {
            const parsed = await parseBoundedJsonBody(request, MAX_PUBLIC_HTTP_BODY_BYTES);
            if (parsed && typeof parsed === 'object') {
              body = parsed as Record<string, unknown>;
            }
          } catch (err) {
            if (!bearer) {
              throw err;
            }
          }
          const resultPayload = bearer && !body.sessionToken && !body.reconnectToken
            ? { ...body, sessionToken: bearer }
            : body;
          const myResults = await getRoomStub(env, matchId).getParticipantResults(resultPayload);
          return jsonResponse(myResults);
        }
      }

  return errorResponse('NOT_FOUND', 'Route not found', 404);
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    if (request.method === 'OPTIONS') {
      const origin = request.headers.get('Origin')?.trim();
      const allowedOrigin = resolveAllowedCorsOrigin(request, env);
      if (origin && !allowedOrigin) {
        return errorResponse(
          'ORIGIN_NOT_ALLOWED',
          `Origin "${origin}" is not in ALLOWED_ORIGINS`,
          403,
        );
      }
      return withCorsHeaders(new Response(null, { status: 204 }), request, env);
    }

    const tStart = Date.now();
    try {
      const response = await handleHttpOrWsRoute(request, env);
      const finalRes = withCorsHeaders(response, request, env);
      if (env.NIMBUS_ENV !== 'production' && finalRes.status !== 101) {
        const cloned = new Response(finalRes.body, finalRes);
        cloned.headers.set('Server-Timing', `worker;dur=${Date.now() - tStart}`);
        return cloned;
      }
      return finalRes;
    } catch (err) {
      const errRes = withCorsHeaders(mapError(err), request, env);
      if (env.NIMBUS_ENV !== 'production') {
        const cloned = new Response(errRes.body, errRes);
        cloned.headers.set('Server-Timing', `worker;dur=${Date.now() - tStart}`);
        return cloned;
      }
      return errRes;
    }
  },
};
