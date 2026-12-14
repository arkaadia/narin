import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { and, desc, eq, isNull } from 'drizzle-orm';
import type { PublicUser, User, UserRole } from '../../src/types/ecommerce.ts';
import { getDb } from '../db/pool.ts';
import * as schema from '../db/schema.ts';
import { loadStore } from '../db/store.ts';

export const SESSION_COOKIE_NAME = 'narin_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RUNTIME_HMAC_KEY = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString('hex');

export interface AuthRequest extends Request {
  authUser?: PublicUser;
  authSessionId?: string;
}

interface InMemorySessionRecord {
  id: string;
  tokenHash: string;
  userId: string | null;
  role: UserRole;
  isEnvAdmin: boolean;
  expiresAt: number;
  revokedAt: number | null;
}

// Server-side session store used only when PostgreSQL is unavailable in preview mode
const legacySessionRegistry = new Map<string, InMemorySessionRecord>();

export function sanitizeUser(user: User): PublicUser {
  const { passwordHash: _removed, ...rest } = user;
  return rest;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(derived, expectedBuf);
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHmac('sha256', RUNTIME_HMAC_KEY).update(rawToken).digest('hex');
}

export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function isHttpsRequest(req: Request): boolean {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.COOKIE_SECURE === 'false') return false;
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return req.secure || xfProto === 'https';
}

export function setSessionCookie(res: Response, req: Request, rawToken: string) {
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(rawToken)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(res: Response, req: Request) {
  const https = isHttpsRequest(req);
  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
  ];
  if (https) {
    parts.push('Secure', 'SameSite=None', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export async function createServerSession(
  params: {
    userId: string | null;
    role: UserRole;
    isEnvAdmin?: boolean;
    req: Request;
    usePostgres: boolean;
  },
): Promise<{ sessionId: string; rawToken: string }> {
  // Always rotate/revoke any existing cookie session to prevent session fixation
  await revokeSessionFromRequest(params.req, params.usePostgres);

  const sessionId = `ses-${crypto.randomUUID()}`;
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  if (params.usePostgres) {
    const db = getDb();
    await db.insert(schema.sessions).values({
      id: sessionId,
      tokenHash,
      userId: params.isEnvAdmin ? null : params.userId,
      role: params.role,
      isEnvAdmin: Boolean(params.isEnvAdmin),
      ipAddress: params.req.ip || '',
      userAgent: String(params.req.headers['user-agent'] || '').slice(0, 200),
      expiresAt,
      revokedAt: null,
    });
  } else {
    legacySessionRegistry.set(tokenHash, {
      id: sessionId,
      tokenHash,
      userId: params.userId,
      role: params.role,
      isEnvAdmin: Boolean(params.isEnvAdmin),
      expiresAt: expiresAt.getTime(),
      revokedAt: null,
    });
  }

  return { sessionId, rawToken };
}

export async function revokeSessionFromRequest(req: Request, usePostgres: boolean): Promise<void> {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return;
  const tokenHash = hashSessionToken(rawToken);

  if (usePostgres) {
    const db = getDb();
    await db
      .update(schema.sessions)
      .set({ revokedAt: new Date() })
      .where(eq(schema.sessions.tokenHash, tokenHash));
  } else {
    const rec = legacySessionRegistry.get(tokenHash);
    if (rec) rec.revokedAt = Date.now();
  }
}

export async function resolveSessionUser(
  req: Request,
  usePostgres: boolean,
): Promise<{ user: PublicUser; sessionId: string } | null> {
  const cookies = parseCookies(req.headers.cookie);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);

  if (usePostgres) {
    const db = getDb();
    const [ses] = await db
      .select()
      .from(schema.sessions)
      .where(and(eq(schema.sessions.tokenHash, tokenHash), isNull(schema.sessions.revokedAt)));
    if (!ses || ses.expiresAt.getTime() <= Date.now()) return null;

    if (ses.isEnvAdmin && ses.role === 'admin') {
      return {
        sessionId: ses.id,
        user: {
          id: 'env-admin',
          mobile: '09000000000',
          email: 'admin@narin-atelier.ir',
          fullName: 'مدیر ارشد نارین',
          role: 'admin',
          createdAt: ses.createdAt.toISOString(),
        },
      };
    }

    if (!ses.userId) return null;
    const [userRow] = await db.select().from(schema.users).where(eq(schema.users.id, ses.userId));
    if (!userRow || !userRow.isActive) return null;
    return {
      sessionId: ses.id,
      user: {
        id: userRow.id,
        mobile: userRow.mobile,
        email: userRow.email,
        fullName: userRow.fullName,
        role: userRow.role,
        createdAt: userRow.createdAt.toISOString(),
      },
    };
  }

  const rec = legacySessionRegistry.get(tokenHash);
  if (!rec || rec.revokedAt !== null || rec.expiresAt <= Date.now()) return null;

  if (rec.isEnvAdmin && rec.role === 'admin') {
    return {
      sessionId: rec.id,
      user: {
        id: 'env-admin',
        mobile: '09000000000',
        email: 'admin@narin-atelier.ir',
        fullName: 'مدیر ارشد نارین',
        role: 'admin',
        createdAt: new Date().toISOString(),
      },
    };
  }
  const db = loadStore();
  const user = db.users.find((u) => u.id === rec.userId);
  return user ? { sessionId: rec.id, user: sanitizeUser(user) } : null;
}

export function requireCsrfProtection(req: Request, res: Response, next: NextFunction) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();

  const origin = req.headers.origin;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (origin) {
    try {
      const originHost = new URL(origin).host.toLowerCase();
      if (host && originHost !== host) {
        return res.status(403).json({ error: 'درخواست نامعتبر (CSRF origin mismatch).' });
      }
      return next();
    } catch {
      return res.status(403).json({ error: 'هدر Origin نامعتبر است.' });
    }
  }

  // When Origin header is absent (e.g., same-origin fetch or automated test), require X-Requested-With
  if (req.headers['x-requested-with'] === 'XMLHttpRequest') {
    return next();
  }
  return res.status(403).json({ error: 'هدر امنیتی X-Requested-With الزامی است.' });
}

export function normalizeIranMobile(raw: string): string | null {
  const digits = raw.replace(/[\s\-()]/g, '').replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  if (/^09\d{9}$/.test(digits)) return digits;
  if (/^\+989\d{9}$/.test(digits)) return '0' + digits.slice(3);
  if (/^989\d{9}$/.test(digits)) return '0' + digits.slice(2);
  return null;
}

// OTP Challenge Store (persists in PostgreSQL otp_challenges when PG is active)
interface OtpChallengeMem {
  codeHash: string;
  expiresAt: number;
  attempts: number;
}
const otpChallengesMem = new Map<string, OtpChallengeMem>();

export function isSmsGatewayConfigured(): boolean {
  return Boolean(process.env.KAVENEGAR_API_KEY?.trim());
}

export async function createOtpChallenge(mobile: string, usePostgres: boolean): Promise<{
  sentViaSms: boolean;
  sandboxCode?: string;
  expiresInSeconds: number;
  notice: string;
}> {
  const code = String(crypto.randomInt(100000, 999999));
  const codeHash = crypto.createHmac('sha256', RUNTIME_HMAC_KEY).update(`${mobile}:${code}`).digest('hex');
  const expiresAt = new Date(Date.now() + 180_000);

  if (usePostgres) {
    const db = getDb();
    await db.insert(schema.otpChallenges).values({
      id: `otp-${crypto.randomUUID().slice(0, 8)}`,
      mobile,
      codeHash,
      attempts: 0,
      expiresAt,
      consumedAt: null,
    });
  } else {
    otpChallengesMem.set(mobile, { codeHash, expiresAt: expiresAt.getTime(), attempts: 0 });
  }

  const apiKey = process.env.KAVENEGAR_API_KEY?.trim();
  if (apiKey) {
    try {
      const url = new URL(`https://api.kavenegar.com/v1/${encodeURIComponent(apiKey)}/verify/lookup.json`);
      url.searchParams.set('receptor', mobile);
      url.searchParams.set('token', code);
      url.searchParams.set('template', process.env.KAVENEGAR_OTP_TEMPLATE?.trim() || 'narin-otp');
      const resp = await fetch(url.toString(), { method: 'GET' });
      if (resp.ok) {
        return {
          sentViaSms: true,
          expiresInSeconds: 180,
          notice: 'کد تأیید به شماره موبایل شما پیامک شد.',
        };
      }
    } catch (err) {
      console.error('SMS OTP dispatch failed:', err);
    }
  }

  return {
    sentViaSms: false,
    sandboxCode: code,
    expiresInSeconds: 180,
    notice: 'سرویس پیامک زنده (KAVENEGAR_API_KEY) تنظیم نشده است؛ کد آزمایشی برای تست جریان احراز هویت نمایش داده می‌شود.',
  };
}

export async function verifyOtpChallenge(
  mobile: string,
  code: string,
  usePostgres: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const cleanCode = code.trim().replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)));
  const candidateHash = crypto.createHmac('sha256', RUNTIME_HMAC_KEY).update(`${mobile}:${cleanCode}`).digest('hex');

  if (usePostgres) {
    const db = getDb();
    const [entry] = await db
      .select()
      .from(schema.otpChallenges)
      .where(and(eq(schema.otpChallenges.mobile, mobile), isNull(schema.otpChallenges.consumedAt)))
      .orderBy(desc(schema.otpChallenges.createdAt))
      .limit(1);

    if (!entry) return { ok: false, error: 'کد تأییدی برای این شماره ثبت نشده یا منقضی شده است.' };
    if (Date.now() > entry.expiresAt.getTime()) {
      await db.update(schema.otpChallenges).set({ consumedAt: new Date() }).where(eq(schema.otpChallenges.id, entry.id));
      return { ok: false, error: 'کد تأیید منقضی شده است. لطفاً دوباره درخواست دهید.' };
    }
    if (entry.attempts >= 5) {
      await db.update(schema.otpChallenges).set({ consumedAt: new Date() }).where(eq(schema.otpChallenges.id, entry.id));
      return { ok: false, error: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است.' };
    }

    await db
      .update(schema.otpChallenges)
      .set({ attempts: entry.attempts + 1 })
      .where(eq(schema.otpChallenges.id, entry.id));

    const ok = crypto.timingSafeEqual(Buffer.from(candidateHash, 'hex'), Buffer.from(entry.codeHash, 'hex'));
    if (!ok) return { ok: false, error: 'کد تأیید واردشده نادرست است.' };

    await db.update(schema.otpChallenges).set({ consumedAt: new Date() }).where(eq(schema.otpChallenges.id, entry.id));
    return { ok: true };
  }

  const entry = otpChallengesMem.get(mobile);
  if (!entry) return { ok: false, error: 'کد تأییدی برای این شماره ثبت نشده یا منقضی شده است.' };
  if (Date.now() > entry.expiresAt) {
    otpChallengesMem.delete(mobile);
    return { ok: false, error: 'کد تأیید منقضی شده است. لطفاً دوباره درخواست دهید.' };
  }
  if (entry.attempts >= 5) {
    otpChallengesMem.delete(mobile);
    return { ok: false, error: 'تعداد تلاش‌های ناموفق بیش از حد مجاز است.' };
  }
  entry.attempts += 1;
  const ok = crypto.timingSafeEqual(Buffer.from(candidateHash, 'hex'), Buffer.from(entry.codeHash, 'hex'));
  if (!ok) return { ok: false, error: 'کد تأیید واردشده نادرست است.' };
  otpChallengesMem.delete(mobile);
  return { ok: true };
}

export async function getAdminBootstrapStatus(usePostgres: boolean): Promise<{
  hasAdmin: boolean;
  envPasscodeConfigured: boolean;
}> {
  const envPasscodeConfigured = Boolean(process.env.ADMIN_PASSCODE?.trim());
  if (usePostgres) {
    const db = getDb();
    const admins = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.role, 'admin')).limit(1);
    return { hasAdmin: admins.length > 0, envPasscodeConfigured };
  }
  const db = loadStore();
  return { hasAdmin: db.users.some((u) => u.role === 'admin'), envPasscodeConfigured };
}

export function createAuthMiddlewares(getUsePostgres: () => boolean) {
  const optionalAuth = async (req: AuthRequest, _res: Response, next: NextFunction) => {
    try {
      const resolved = await resolveSessionUser(req, getUsePostgres());
      if (resolved) {
        req.authUser = resolved.user;
        req.authSessionId = resolved.sessionId;
      }
    } catch (err) {
      console.error('Session resolution error:', err);
    }
    next();
  };

  const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const resolved = await resolveSessionUser(req, getUsePostgres());
      if (!resolved) {
        return res.status(401).json({ error: 'لطفاً ابتدا وارد حساب کاربری خود شوید.' });
      }
      req.authUser = resolved.user;
      req.authSessionId = resolved.sessionId;
      next();
    } catch (err) {
      console.error('Auth middleware error:', err);
      res.status(401).json({ error: 'نشست شما معتبر نیست.' });
    }
  };

  const requireAdmin = async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
      const resolved = await resolveSessionUser(req, getUsePostgres());
      if (!resolved || resolved.user.role !== 'admin') {
        return res.status(403).json({ error: 'دسترسی محدود به مدیران فروشگاه است.' });
      }
      req.authUser = resolved.user;
      req.authSessionId = resolved.sessionId;
      next();
    } catch (err) {
      console.error('Admin middleware error:', err);
      res.status(403).json({ error: 'دسترسی غیرمجاز.' });
    }
  };

  return { optionalAuth, requireAuth, requireAdmin };
}
