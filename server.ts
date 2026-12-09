import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Request, Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  getGatewayStatusSummary,
  ServerPaymentStore,
  verifyRazorpayWebhookSignature,
  type GatewayEnvConfig,
} from './src/lib/serverPaymentStore';
import { TONIGHT_PLATFORM_UPI } from './src/lib/paymentEngine';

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

function getGatewayEnv(): GatewayEnvConfig {
  return {
    razorpayKeyId: (process.env.RAZORPAY_KEY_ID || '').trim(),
    razorpayKeySecret: (process.env.RAZORPAY_KEY_SECRET || '').trim(),
    razorpayWebhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim(),
    tonightMerchantAccountId: (process.env.TONIGHT_MERCHANT_ACCOUNT_ID || '').trim(),
    tonightSubscriptionUpi: (process.env.TONIGHT_SUBSCRIPTION_UPI || TONIGHT_PLATFORM_UPI).trim(),
    isProd: IS_PROD,
    signingSecret: SESSION_SIGNING_SECRET,
  };
}

const paymentStore = new ServerPaymentStore({
  signingSecret: SESSION_SIGNING_SECRET,
  stateDir: path.resolve(process.cwd(), '.tonight-server'),
});

const slotLocks = new Map<string, Promise<void>>();
async function withSlotMutex<T>(key: string, task: () => Promise<T> | T): Promise<T> {
  const prev = slotLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  slotLocks.set(key, prev.then(() => current));
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (slotLocks.get(key) === current) {
      slotLocks.delete(key);
    }
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: string }).rawBody = buf.toString('utf-8');
      },
    })
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  // -------------------------------------------------------------------------
  // TONIGHT PLUS Membership, Table Holds & Direct-to-Club Payment Gateway API
  // -------------------------------------------------------------------------

  app.get('/api/payments/gateway-status', (_req: Request, res: Response) => {
    res.json(getGatewayStatusSummary(getGatewayEnv()));
  });

  app.post('/api/tables/holds/create', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Authentication required to hold a table slot.' });
        return;
      }
      const clubId = typeof req.body?.clubId === 'string' ? req.body.clubId.trim() : '';
      const tableCategoryId = typeof req.body?.tableCategoryId === 'string' ? req.body.tableCategoryId.trim() : '';
      const bookingDate = typeof req.body?.bookingDate === 'string' ? req.body.bookingDate.trim() : '';
      const timeSlot = typeof req.body?.timeSlot === 'string' ? req.body.timeSlot.trim() : '';
      const totalUnitsPerSlot = Number(req.body?.totalUnitsPerSlot ?? 0);
      const externalConfirmedCount = Number(req.body?.externalConfirmedCount ?? 0);
      const holdDurationMinutes = Number(req.body?.holdDurationMinutes ?? 10);
      const blockedDates = Array.isArray(req.body?.blockedDates) ? req.body.blockedDates.map(String) : [];
      const blockedSlots = Array.isArray(req.body?.blockedSlots) ? req.body.blockedSlots.map(String) : [];

      if (!clubId || !tableCategoryId || !bookingDate || !timeSlot) {
        res.status(400).json({ error: 'clubId, tableCategoryId, bookingDate, and timeSlot are required.' });
        return;
      }

      const result = await withSlotMutex(
        `${clubId}:${tableCategoryId}:${bookingDate}:${timeSlot}`,
        () =>
          paymentStore.createHold({
            clubId,
            tableCategoryId,
            bookingDate,
            timeSlot,
            userUid: identity.uid,
            totalUnitsPerSlot,
            blockedDates,
            blockedSlots,
            holdDurationMinutes,
            externalConfirmedCount,
          })
      );

      if (!result.ok || !result.hold) {
        res.status(result.statusCode).json({ error: result.error || 'Could not reserve table hold.' });
        return;
      }

      res.json({
        ok: true,
        hold: result.hold,
        availableUnitsAfter: result.availableUnitsAfter,
      });
    } catch (err) {
      console.error('Error in POST /api/tables/holds/create:', err);
      res.status(500).json({ error: 'Server failed to create table slot hold.' });
    }
  });

  app.post('/api/tables/holds/release', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Authentication required.' });
        return;
      }
      const holdId = typeof req.body?.holdId === 'string' ? req.body.holdId.trim() : '';
      if (!holdId) {
        res.status(400).json({ error: 'holdId is required.' });
        return;
      }
      const released = paymentStore.releaseHold(holdId, identity.uid);
      res.json({ ok: released });
    } catch (err) {
      console.error('Error in POST /api/tables/holds/release:', err);
      res.status(500).json({ error: 'Failed to release hold.' });
    }
  });

  app.post('/api/payments/subscription/create-order', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Sign in required to purchase TONIGHT PLUS.' });
        return;
      }
      const amountInr = Number(req.body?.amountInr ?? 199);
      const billingCycleDays = Number(req.body?.billingCycleDays ?? 30);
      const firstMoveCredits = Number(req.body?.firstMoveCredits ?? 4);
      const userName = typeof req.body?.userName === 'string' ? req.body.userName.slice(0, 80) : 'TONIGHT Member';
      const userTonightId = typeof req.body?.userTonightId === 'string' ? req.body.userTonightId.slice(0, 24) : '';
      const tonightSubscriptionUpi =
        typeof req.body?.tonightSubscriptionUpi === 'string' && req.body.tonightSubscriptionUpi.trim()
          ? req.body.tonightSubscriptionUpi.trim()
          : undefined;

      const env = getGatewayEnv();
      const result = await paymentStore.createSubscriptionOrder(env, {
        userUid: identity.uid,
        userName,
        userTonightId,
        amountInr,
        billingCycleDays,
        firstMoveCredits,
        tonightSubscriptionUpi,
      });

      if (!result.ok || !result.order) {
        res.status(result.statusCode).json({ error: result.error || 'Subscription order creation failed.' });
        return;
      }

      const gateway = getGatewayStatusSummary(env);
      res.json({
        ok: true,
        order: result.order,
        gatewayKeyId: gateway.razorpayKeyIdPublic,
        sandboxEnabled: gateway.sandboxEnabled,
      });
    } catch (err) {
      console.error('Error in POST /api/payments/subscription/create-order:', err);
      res.status(500).json({ error: 'Server failed to initiate subscription checkout.' });
    }
  });

  app.post('/api/payments/table-booking/create-order', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Sign in required to book a table.' });
        return;
      }
      const holdId = typeof req.body?.holdId === 'string' ? req.body.holdId.trim() : '';
      const clubId = typeof req.body?.clubId === 'string' ? req.body.clubId.trim() : '';
      const clubName = typeof req.body?.clubName === 'string' ? req.body.clubName.trim() : '';
      const tableCategoryId = typeof req.body?.tableCategoryId === 'string' ? req.body.tableCategoryId.trim() : '';
      const bookingDate = typeof req.body?.bookingDate === 'string' ? req.body.bookingDate.trim() : '';
      const timeSlot = typeof req.body?.timeSlot === 'string' ? req.body.timeSlot.trim() : '';
      const guestCount = Number(req.body?.guestCount ?? 2);
      const totalUnitsPerSlot = Number(req.body?.totalUnitsPerSlot ?? 1);
      const blockedDates = Array.isArray(req.body?.blockedDates) ? req.body.blockedDates.map(String) : [];
      const blockedSlots = Array.isArray(req.body?.blockedSlots) ? req.body.blockedSlots.map(String) : [];
      const userName = typeof req.body?.userName === 'string' ? req.body.userName.slice(0, 80) : 'Guest';
      const userTonightId = typeof req.body?.userTonightId === 'string' ? req.body.userTonightId.slice(0, 24) : '';
      const pricingInput = req.body?.pricingInput || {};
      const clubPaymentConfig = req.body?.clubPaymentConfig || {};

      if (!holdId || !clubId || !tableCategoryId || !bookingDate || !timeSlot) {
        res.status(400).json({ error: 'holdId, clubId, tableCategoryId, bookingDate, and timeSlot are required.' });
        return;
      }

      const env = getGatewayEnv();
      const result = await paymentStore.createTableBookingOrder(env, {
        userUid: identity.uid,
        userName,
        userTonightId,
        holdId,
        clubId,
        clubName,
        tableCategoryId,
        bookingDate,
        timeSlot,
        guestCount,
        totalUnitsPerSlot,
        blockedDates,
        blockedSlots,
        pricingInput,
        clubPaymentConfig,
      });

      if (!result.ok || !result.order) {
        res.status(result.statusCode).json({ error: result.error || 'Table payment order creation failed.' });
        return;
      }

      const gateway = getGatewayStatusSummary(env);
      res.json({
        ok: true,
        order: result.order,
        priceBreakdown: result.priceBreakdown,
        gatewayKeyId: gateway.razorpayKeyIdPublic,
        sandboxEnabled: gateway.sandboxEnabled,
      });
    } catch (err) {
      console.error('Error in POST /api/payments/table-booking/create-order:', err);
      res.status(500).json({ error: 'Server failed to create club table checkout order.' });
    }
  });

  app.post('/api/payments/verify', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Authentication required to verify payment.' });
        return;
      }
      const gatewayOrderId = typeof req.body?.gatewayOrderId === 'string' ? req.body.gatewayOrderId.trim() : '';
      if (!gatewayOrderId) {
        res.status(400).json({ error: 'gatewayOrderId is required.' });
        return;
      }
      const gatewayPaymentId = typeof req.body?.gatewayPaymentId === 'string' ? req.body.gatewayPaymentId.trim() : '';
      const gatewaySignature = typeof req.body?.gatewaySignature === 'string' ? req.body.gatewaySignature.trim() : '';
      const sandboxChallengeToken =
        typeof req.body?.sandboxChallengeToken === 'string' ? req.body.sandboxChallengeToken.trim() : '';
      const sandboxOutcome =
        req.body?.sandboxOutcome === 'failed' || req.body?.sandboxOutcome === 'pending'
          ? req.body.sandboxOutcome
          : 'success';

      const result = await withSlotMutex(`verify:${gatewayOrderId}`, () =>
        paymentStore.verifyOrderPayment(getGatewayEnv(), {
          userUid: identity.uid,
          gatewayOrderId,
          gatewayPaymentId,
          gatewaySignature,
          sandboxChallengeToken,
          sandboxOutcome,
        })
      );

      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error || 'Payment verification failed.', order: result.order });
        return;
      }

      res.json({
        ok: true,
        order: result.order,
        idempotentReplay: Boolean(result.idempotentReplay),
        refundRequired: Boolean(result.refundRequired),
      });
    } catch (err) {
      console.error('Error in POST /api/payments/verify:', err);
      res.status(500).json({ error: 'Server failed to verify payment.' });
    }
  });

  app.post('/api/payments/razorpay/webhook', async (req: Request, res: Response) => {
    try {
      const env = getGatewayEnv();
      const rawBody = (req as Request & { rawBody?: string }).rawBody || JSON.stringify(req.body || {});
      const sigHeader = String(req.headers['x-razorpay-signature'] || '');

      if (!env.razorpayWebhookSecret) {
        res.status(503).json({ error: 'RAZORPAY_WEBHOOK_SECRET is not configured on server.' });
        return;
      }
      if (!verifyRazorpayWebhookSignature({ rawBody, signatureHeader: sigHeader, webhookSecret: env.razorpayWebhookSecret })) {
        res.status(403).json({ error: 'Invalid Razorpay webhook signature.' });
        return;
      }

      const event = typeof req.body?.event === 'string' ? req.body.event : '';
      const eventId = String(req.headers['x-razorpay-event-id'] || req.body?.id || `${event}:${Date.now()}`);
      const paymentEntity = req.body?.payload?.payment?.entity;
      const refundEntity = req.body?.payload?.refund?.entity;
      const orderId = String(paymentEntity?.order_id || refundEntity?.order_id || '');
      const paymentId = String(paymentEntity?.id || refundEntity?.payment_id || '');

      if (!orderId) {
        res.json({ ok: true, ignored: true });
        return;
      }

      if (event === 'payment.captured' || event === 'order.paid') {
        const result = await withSlotMutex(`verify:${orderId}`, () =>
          paymentStore.verifyOrderPayment(env, {
            gatewayOrderId: orderId,
            gatewayPaymentId: paymentId,
            webhookEventId: eventId,
            viaWebhook: true,
          })
        );
        res.json({ ok: true, result });
        return;
      }

      if (event === 'payment.failed') {
        const result = paymentStore.verifyOrderPayment(env, {
          gatewayOrderId: orderId,
          gatewayPaymentId: paymentId,
          sandboxOutcome: 'failed',
          webhookEventId: eventId,
          viaWebhook: false,
        });
        res.json({ ok: true, failedRecorded: true, status: result.order?.status });
        return;
      }

      if (event === 'refund.processed') {
        const order = paymentStore.markOrderRefunded(orderId, eventId);
        res.json({ ok: true, order });
        return;
      }

      res.json({ ok: true, event });
    } catch (err) {
      console.error('Error in POST /api/payments/razorpay/webhook:', err);
      res.status(500).json({ error: 'Webhook processing failed.' });
    }
  });

  app.get('/api/payments/reconcile', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Authentication required.' });
        return;
      }
      const includeAll =
        req.query.scope === 'admin' &&
        (identity.email || '').toLowerCase() === OWNER_ADMIN_EMAIL;
      const orders = includeAll ? paymentStore.getAllOrders() : paymentStore.getUserOrders(identity.uid);
      res.json({ ok: true, orders });
    } catch (err) {
      console.error('Error in GET /api/payments/reconcile:', err);
      res.status(500).json({ error: 'Failed to reconcile payment state.' });
    }
  });

  app.post('/api/payments/tables/release-slot', async (req: Request, res: Response) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || 'Authentication required.' });
        return;
      }
      const bookingId = typeof req.body?.bookingId === 'string' ? req.body.bookingId.trim() : '';
      const nextStatus =
        req.body?.nextStatus === 'refunded' || req.body?.nextStatus === 'refund_pending'
          ? req.body.nextStatus
          : 'cancelled';
      if (bookingId) {
        paymentStore.releaseSlotOnCancelOrRefund(bookingId, nextStatus);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error('Error in POST /api/payments/tables/release-slot:', err);
      res.status(500).json({ error: 'Failed to update slot ledger.' });
    }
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
