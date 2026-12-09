import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

// Load Firebase client project ID safely for ID token verification (requires no IAM role)
let firebaseProjectId = '';
try {
  const serverDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(serverDir, 'firebase-applet-config.json'),
    path.resolve(serverDir, '..', 'firebase-applet-config.json'),
  ];
  for (const cfgPath of candidates) {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as { projectId?: string };
      if (parsed.projectId && parsed.projectId !== 'remixed-project-id') {
        firebaseProjectId = parsed.projectId;
        break;
      }
    }
  }
} catch {
  firebaseProjectId = '';
}

const adminAuth = (() => {
  if (!firebaseProjectId) return null;
  const app = getApps().length ? getApp() : initializeApp({ projectId: firebaseProjectId });
  return getAuth(app);
})();

// Signing secret kept exclusively in server memory / env (never exposed to browser)
const SESSION_SIGNING_SECRET =
  process.env.ADMIN_SESSION_SECRET && process.env.ADMIN_SESSION_SECRET.length >= 16
    ? process.env.ADMIN_SESSION_SECRET
    : crypto.randomBytes(32).toString('hex');

interface PasscodeRecord {
  salt: string;
  hashHex: string;
}

// In-memory scrypt store for claimed/rotated runtime passcodes when ADMIN_PASSCODE is unset or rotated
let claimedPasscodeHash: PasscodeRecord | null = null;
let runtimeOverrideHash: PasscodeRecord | null = null;

// Lockout & token revocation tracking in server memory
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const attemptMap = new Map<string, { failures: number; lockedUntil: number }>();
const revokedJtis = new Set<string>();

function hashPasscode(passcode: string): PasscodeRecord {
  const salt = crypto.randomBytes(16).toString('hex');
  const hashHex = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return { salt, hashHex };
}

function verifyPasscodeRecord(passcode: string, record: PasscodeRecord): boolean {
  const derived = crypto.scryptSync(passcode, record.salt, 64);
  const expected = Buffer.from(record.hashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function verifyEnvPasscode(candidate: string, envValue: string): boolean {
  const a = crypto.createHash('sha256').update(candidate).digest();
  const b = crypto.createHash('sha256').update(envValue).digest();
  return crypto.timingSafeEqual(a, b);
}

function getEnvPasscode(): string {
  return (process.env.ADMIN_PASSCODE || '').trim();
}

function checkEffectivePasscode(candidate: string): boolean {
  const envPass = getEnvPasscode();
  if (envPass) {
    if (runtimeOverrideHash) {
      return verifyPasscodeRecord(candidate, runtimeOverrideHash);
    }
    return verifyEnvPasscode(candidate, envPass);
  }
  if (claimedPasscodeHash) {
    return verifyPasscodeRecord(candidate, claimedPasscodeHash);
  }
  return false;
}

function getClientKey(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  const ip = Array.isArray(forwarded)
    ? forwarded[0]
    : typeof forwarded === 'string'
      ? forwarded.split(',')[0]
      : req.ip;
  return (ip || 'local').trim();
}

function getLockoutState(clientKey: string): { lockedOut: boolean; retryAfterSeconds: number } {
  const entry = attemptMap.get(clientKey);
  if (!entry) return { lockedOut: false, retryAfterSeconds: 0 };
  const remaining = entry.lockedUntil - Date.now();
  if (remaining > 0) {
    return { lockedOut: true, retryAfterSeconds: Math.ceil(remaining / 1000) };
  }
  if (entry.lockedUntil > 0 && remaining <= 0) {
    attemptMap.delete(clientKey);
  }
  return { lockedOut: false, retryAfterSeconds: 0 };
}

function recordFailedAttempt(clientKey: string): {
  failures: number;
  lockedOut: boolean;
  retryAfterSeconds: number;
} {
  const prev = attemptMap.get(clientKey) || { failures: 0, lockedUntil: 0 };
  const nextFailures = prev.failures + 1;
  const lockedUntil = nextFailures >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0;
  attemptMap.set(clientKey, { failures: nextFailures, lockedUntil });
  return {
    failures: nextFailures,
    lockedOut: lockedUntil > 0,
    retryAfterSeconds: lockedUntil > 0 ? Math.ceil(LOCKOUT_MS / 1000) : 0,
  };
}

interface AdminSessionPayload {
  jti: string;
  uid: string;
  email: string;
  iat: number;
  exp: number;
}

function signAdminSession(uid: string, email: string): { token: string; expiresAt: number } {
  const now = Date.now();
  const exp = now + 8 * 60 * 60 * 1000;
  const payload: AdminSessionPayload = {
    jti: crypto.randomUUID(),
    uid,
    email,
    iat: now,
    exp,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  return { token: `${payloadB64}.${sigB64}`, expiresAt: exp };
}

function verifyAdminSession(authHeader?: string): AdminSessionPayload | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const raw = authHeader.slice(7).trim();
  const parts = raw.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_SECRET)
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8')) as AdminSessionPayload;
    if (!parsed.exp || parsed.exp <= Date.now()) return null;
    if (!parsed.jti || revokedJtis.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}

const OWNER_ADMIN_EMAIL = 'sikarwardevraj44@gmail.com';

async function resolveCallerIdentity(
  firebaseIdToken?: unknown
): Promise<{ uid: string; email: string; emailVerified: boolean }> {
  if (typeof firebaseIdToken === 'string' && firebaseIdToken.length > 20 && adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(firebaseIdToken);
      return {
        uid: decoded.uid,
        email: (decoded.email || '').toLowerCase(),
        emailVerified: Boolean(decoded.email_verified),
      };
    } catch {
      return { uid: '', email: '', emailVerified: false };
    }
  }
  return { uid: '', email: '', emailVerified: false };
}

function isOwnerIdentity(identity: { email: string; emailVerified: boolean }): boolean {
  return identity.emailVerified && identity.email.toLowerCase() === OWNER_ADMIN_EMAIL;
}

async function resolveFirebaseBearerIdentity(
  req: Request
): Promise<{ identity: { uid: string; email: string } | null; reason?: string }> {
  const bodyToken = typeof req.body?.firebaseIdToken === 'string' ? req.body.firebaseIdToken.trim() : '';
  const customHeaderRaw = req.headers['x-firebase-id-token'];
  const headerToken =
    typeof customHeaderRaw === 'string'
      ? customHeaderRaw.trim()
      : Array.isArray(customHeaderRaw)
        ? (customHeaderRaw[0] || '').trim()
        : '';
  const authHeader = req.headers.authorization;
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';

  const token = bodyToken || headerToken || bearerToken;
  if (!token || token.length < 20) {
    return { identity: null, reason: 'Authenticated Firebase ID token required to mint permanent IDs.' };
  }
  if (!adminAuth) {
    return { identity: null, reason: 'Firebase project configuration is missing on the server.' };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return { identity: { uid: decoded.uid, email: decoded.email || '' } };
  } catch (err) {
    console.error('verifyIdToken failed for /api/ids/mint:', err instanceof Error ? err.message : String(err));
    return { identity: null, reason: 'Could not verify your sign-in session. Please refresh or sign in again.' };
  }
}

const ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const mintedIdsCache = new Set<string>();

export function generateCryptoUniqueId(entityType: 'user' | 'network' | 'crew'): string {
  const prefix = entityType === 'user' ? 'TON' : entityType === 'network' ? 'NET' : 'CREW';
  for (let attempt = 0; attempt < 25; attempt++) {
    const bytes = crypto.randomBytes(6);
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    }
    const code = `${prefix}-${suffix}`;
    if (!mintedIdsCache.has(code)) {
      mintedIdsCache.add(code);
      return code;
    }
  }
  const extra = crypto.randomBytes(4).toString('hex').toUpperCase().slice(0, 6);
  const fallbackCode = `${prefix}-${extra}`;
  mintedIdsCache.add(fallbackCode);
  return fallbackCode;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  app.post('/api/ids/mint', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({
          error: reason || 'Authenticated Firebase ID token required to mint permanent IDs.',
        });
        return;
      }

      const rawType = typeof req.body?.entityType === 'string' ? req.body.entityType.trim() : '';
      if (rawType !== 'user' && rawType !== 'network' && rawType !== 'crew') {
        res.status(400).json({ error: 'entityType must be user, network, or crew.' });
        return;
      }

      const code = generateCryptoUniqueId(rawType);
      const issuedAt = Date.now();
      const signature = crypto
        .createHmac('sha256', SESSION_SIGNING_SECRET)
        .update(`${rawType}:${code}:${identity.uid}:${issuedAt}`)
        .digest('hex');

      res.json({
        ok: true,
        code,
        entityType: rawType,
        issuedByUid: identity.uid,
        issuedAt,
        signature,
      });
    } catch (err) {
      console.error('Error in POST /api/ids/mint:', err);
      res.status(500).json({ error: 'Server failed to generate permanent ID. Please retry.' });
    }
  });

  // -------------------------------------------------------------------------
  // Event-Specific Booking QR Token Signing & Cryptographic Verification
  // -------------------------------------------------------------------------
  interface BookingQrTokenPayload {
    bookingId: string;
    bookingCode: string;
    eventId: string;
    clubId: string;
    eventDate: string;
    issuedByUid: string;
    iat: number;
    exp: number;
  }

  function signBookingQrToken(payload: BookingQrTokenPayload): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', SESSION_SIGNING_SECRET)
      .update(`TNQR1:${encoded}`)
      .digest('base64url');
    return `TNQR1.${encoded}.${sig}`;
  }

  function verifyBookingQrToken(rawToken: string): {
    valid: boolean;
    reason?: string;
    payload?: BookingQrTokenPayload;
  } {
    const trimmed = rawToken.trim();
    const parts = trimmed.split('.');
    if (parts.length !== 3 || parts[0] !== 'TNQR1') {
      return { valid: false, reason: 'Invalid QR token format.' };
    }
    const [, encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SIGNING_SECRET)
      .update(`TNQR1:${encoded}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { valid: false, reason: 'QR signature verification failed (tampered or invalid QR).' };
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, 'base64url').toString('utf-8')
      ) as BookingQrTokenPayload;
      if (!parsed.bookingId || !parsed.eventId || !parsed.clubId) {
        return { valid: false, reason: 'QR payload missing event or booking binding.' };
      }
      if (!parsed.exp || parsed.exp <= Date.now()) {
        return { valid: false, reason: 'Booking QR token has expired.' };
      }
      return { valid: true, payload: parsed };
    } catch {
      return { valid: false, reason: 'Corrupted QR payload.' };
    }
  }

  app.post('/api/business/qr/issue', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Authentication required to issue booking QR.' });
        return;
      }
      const bookingId = typeof req.body?.bookingId === 'string' ? req.body.bookingId.trim() : '';
      const bookingCode = typeof req.body?.bookingCode === 'string' ? req.body.bookingCode.trim() : '';
      const eventId = typeof req.body?.eventId === 'string' ? req.body.eventId.trim() : '';
      const clubId = typeof req.body?.clubId === 'string' ? req.body.clubId.trim() : '';
      const eventDate = typeof req.body?.eventDate === 'string' ? req.body.eventDate.trim() : '';
      if (!bookingId || !bookingCode || !eventId || !clubId) {
        res.status(400).json({ error: 'bookingId, bookingCode, eventId, and clubId are required.' });
        return;
      }
      const iat = Date.now();
      const exp = iat + 72 * 60 * 60 * 1000;
      const qrToken = signBookingQrToken({
        bookingId,
        bookingCode,
        eventId,
        clubId,
        eventDate,
        issuedByUid: identity.uid,
        iat,
        exp,
      });
      res.json({ ok: true, qrToken, qrIssuedAt: iat, expiresAt: exp });
    } catch (err) {
      console.error('Error in POST /api/business/qr/issue:', err);
      res.status(500).json({ error: 'Failed to mint secure event QR token.' });
    }
  });

  app.post('/api/business/qr/verify', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ valid: false, error: reason || 'Authenticated gate session required.' });
        return;
      }
      const qrToken = typeof req.body?.qrToken === 'string' ? req.body.qrToken.trim() : '';
      const expectedEventId = typeof req.body?.expectedEventId === 'string' ? req.body.expectedEventId.trim() : '';
      const expectedClubId = typeof req.body?.expectedClubId === 'string' ? req.body.expectedClubId.trim() : '';
      if (!qrToken) {
        res.status(400).json({ valid: false, error: 'Provide a booking QR token to verify.' });
        return;
      }
      const verified = verifyBookingQrToken(qrToken);
      if (!verified.valid || !verified.payload) {
        res.status(400).json({ valid: false, error: verified.reason || 'Invalid QR token.' });
        return;
      }
      if (expectedEventId && verified.payload.eventId !== expectedEventId) {
        res.status(403).json({
          valid: false,
          error: `Wrong event pass: QR is for another event (${verified.payload.eventId}).`,
          payload: verified.payload,
        });
        return;
      }
      if (expectedClubId && verified.payload.clubId !== expectedClubId) {
        res.status(403).json({
          valid: false,
          error: `Wrong club pass: QR is bound to another venue (${verified.payload.clubId}).`,
          payload: verified.payload,
        });
        return;
      }
      res.json({ ok: true, valid: true, verifiedByUid: identity.uid, payload: verified.payload });
    } catch (err) {
      console.error('Error in POST /api/business/qr/verify:', err);
      res.status(500).json({ valid: false, error: 'Server failed to verify booking QR.' });
    }
  });

  app.get('/api/admin/status', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const lock = getLockoutState(clientKey);
    const envSet = Boolean(getEnvPasscode());
    const requiresInitialSetup = !envSet && !claimedPasscodeHash;
    res.json({
      requiresInitialSetup,
      mode: envSet ? 'env' : claimedPasscodeHash ? 'claimed' : 'unclaimed',
      lockedOut: lock.lockedOut,
      retryAfterSeconds: lock.retryAfterSeconds,
      maxAttempts: MAX_FAILED_ATTEMPTS,
    });
  });

  // One-time inline setup/claim when ADMIN_PASSCODE env var is not configured yet
  app.post('/api/admin/claim', async (req: Request, res: Response) => {
    const identity = await resolveCallerIdentity(req.body?.firebaseIdToken);
    if (!isOwnerIdentity(identity)) {
      res.status(403).json({
        error: 'Access denied. TONIGHT OS is restricted to the main owner account.',
      });
      return;
    }

    const envPass = getEnvPasscode();
    if (envPass || claimedPasscodeHash) {
      res.status(409).json({
        error: 'Admin passcode is already configured. Enter the existing passcode to unlock.',
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({ error: 'Passcode must be between 4 and 64 characters.' });
      return;
    }

    claimedPasscodeHash = hashPasscode(passcode);
    const session = signAdminSession(identity.uid, identity.email);
    res.json({
      ok: true,
      sessionToken: session.token,
      expiresAt: session.expiresAt,
      mode: 'claimed',
    });
  });

  app.post('/api/admin/verify-passcode', async (req: Request, res: Response) => {
    const identity = await resolveCallerIdentity(req.body?.firebaseIdToken);
    if (!isOwnerIdentity(identity)) {
      res.status(403).json({
        error: 'Access denied. TONIGHT OS is restricted to the main owner account.',
      });
      return;
    }

    const clientKey = getClientKey(req);
    const lock = getLockoutState(clientKey);
    if (lock.lockedOut) {
      res.status(429).json({
        error: `Too many failed attempts. Try again in ${lock.retryAfterSeconds}s.`,
        lockedOut: true,
        retryAfterSeconds: lock.retryAfterSeconds,
      });
      return;
    }

    const envSet = Boolean(getEnvPasscode());
    if (!envSet && !claimedPasscodeHash) {
      res.status(409).json({
        error: 'Passcode has not been set yet. Complete first-run passcode setup first.',
        requiresInitialSetup: true,
      });
      return;
    }

    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (!passcode || passcode.length > 64) {
      res.status(400).json({ error: 'Enter a valid admin passcode.' });
      return;
    }

    const valid = checkEffectivePasscode(passcode);
    if (!valid) {
      const state = recordFailedAttempt(clientKey);
      const remainingAttempts = Math.max(0, MAX_FAILED_ATTEMPTS - state.failures);
      res.status(state.lockedOut ? 429 : 401).json({
        error: state.lockedOut
          ? `Passcode locked for ${state.retryAfterSeconds}s due to failed attempts.`
          : `Incorrect passcode. ${remainingAttempts} attempt${remainingAttempts === 1 ? '' : 's'} remaining before lockout.`,
        lockedOut: state.lockedOut,
        retryAfterSeconds: state.retryAfterSeconds,
        remainingAttempts,
      });
      return;
    }

    attemptMap.delete(clientKey);
    const session = signAdminSession(identity.uid, identity.email);

    res.json({
      ok: true,
      sessionToken: session.token,
      expiresAt: session.expiresAt,
      uid: identity.uid,
    });
  });

  app.get('/api/admin/verify-session', (req: Request, res: Response) => {
    const session = verifyAdminSession(req.headers.authorization);
    if (!session || session.email.toLowerCase() !== OWNER_ADMIN_EMAIL) {
      res.status(401).json({ valid: false });
      return;
    }
    res.json({ valid: true, expiresAt: session.exp, uid: session.uid });
  });

  app.post('/api/admin/change-passcode', (req: Request, res: Response) => {
    const session = verifyAdminSession(req.headers.authorization);
    if (!session || session.email.toLowerCase() !== OWNER_ADMIN_EMAIL) {
      res.status(401).json({ error: 'Active owner Super Admin session required.' });
      return;
    }

    const clientKey = getClientKey(req);
    const lock = getLockoutState(clientKey);
    if (lock.lockedOut) {
      res.status(429).json({
        error: `Locked out for ${lock.retryAfterSeconds}s due to failed passcode attempts.`,
      });
      return;
    }

    const currentPasscode =
      typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';
    const newPasscode =
      typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';

    if (!currentPasscode || !checkEffectivePasscode(currentPasscode)) {
      recordFailedAttempt(clientKey);
      res.status(401).json({ error: 'Current passcode is incorrect.' });
      return;
    }

    if (newPasscode.length < 6 || newPasscode.length > 64) {
      res.status(400).json({ error: 'New passcode must be 6 to 64 characters.' });
      return;
    }

    const nextHash = hashPasscode(newPasscode);
    if (getEnvPasscode()) {
      runtimeOverrideHash = nextHash;
    } else {
      claimedPasscodeHash = nextHash;
    }
    attemptMap.delete(clientKey);

    res.json({
      ok: true,
      note: getEnvPasscode()
        ? 'Passcode rotated for the active server session. Update ADMIN_PASSCODE in Secrets to persist across restarts.'
        : 'Admin passcode updated cleanly on the server.',
    });
  });

  app.post('/api/admin/logout', (req: Request, res: Response) => {
    const session = verifyAdminSession(req.headers.authorization);
    if (session?.jti) {
      revokedJtis.add(session.jti);
    }
    res.json({ ok: true });
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`TONIGHT server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start TONIGHT server:', err);
  process.exit(1);
});
