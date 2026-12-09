import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeSlotAvailability,
  computeTablePriceBreakdown,
  TONIGHT_PLATFORM_UPI,
  validateClubPaymentRouting,
} from './paymentEngine';
import type { TablePricingModel } from '../types';

export interface ServerHoldRecord {
  id: string;
  clubId: string;
  tableCategoryId: string;
  bookingDate: string;
  timeSlot: string;
  userUid: string;
  totalUnitsPerSlot: number;
  status: 'active' | 'converted' | 'expired' | 'released';
  expiresAtMs: number;
  createdAtMs: number;
  serverHoldToken: string;
}

export interface ServerOrderRecord {
  id: string;
  txId: string;
  purpose: 'tonight_plus_subscription' | 'club_table_booking';
  userUid: string;
  userName: string;
  userTonightId: string;
  clubId: string;
  clubName: string;
  relatedEntityId: string;
  relatedCode: string;
  amountInr: number;
  currency: 'INR';
  destinationScope: 'tonight_platform' | 'club_merchant';
  destinationLabel: string;
  destinationUpi: string;
  destinationAccountId: string;
  gatewayMode: 'razorpay_live' | 'razorpay_test' | 'dev_sandbox';
  gatewayOrderId: string;
  gatewayPaymentId: string;
  gatewaySignature: string;
  sandboxChallengeToken: string;
  status: 'created' | 'processing' | 'paid' | 'failed' | 'refund_pending' | 'refunded';
  failureReason: string;
  holdId: string;
  tableCategoryId: string;
  bookingDate: string;
  timeSlot: string;
  guestCount: number;
  totalUnitsPerSlot: number;
  blockedDates: string[];
  blockedSlots: string[];
  billingCycleDays: number;
  firstMoveCredits: number;
  inventoryException: boolean;
  inventoryExceptionReason: string;
  webhookEventId: string;
  serverVerificationProof: string;
  serverEntToken: string;
  serverBookingProof: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ServerConfirmedSlotRecord {
  bookingId: string;
  bookingCode: string;
  clubId: string;
  tableCategoryId: string;
  bookingDate: string;
  timeSlot: string;
  userUid: string;
  status: 'confirmed' | 'cancelled' | 'refund_pending' | 'refunded' | 'completed';
  createdAtMs: number;
}

interface PersistedPaymentState {
  holds: Record<string, ServerHoldRecord>;
  orders: Record<string, ServerOrderRecord>;
  confirmedSlots: Record<string, ServerConfirmedSlotRecord>;
  processedWebhooks: Record<string, { eventId: string; processedAtMs: number; orderId: string }>;
}

export interface GatewayEnvConfig {
  razorpayKeyId: string;
  razorpayKeySecret: string;
  razorpayWebhookSecret: string;
  tonightMerchantAccountId: string;
  tonightSubscriptionUpi: string;
  isProd: boolean;
  signingSecret: string;
}

export function getGatewayStatusSummary(env: GatewayEnvConfig) {
  const hasRazorpayKeys = Boolean(env.razorpayKeyId && env.razorpayKeySecret);
  const hasWebhookSecret = Boolean(env.razorpayWebhookSecret);
  const hasMerchantId = Boolean(env.tonightMerchantAccountId);
  const mode: 'razorpay_live' | 'razorpay_test' | 'dev_sandbox' = hasRazorpayKeys
    ? env.razorpayKeyId.startsWith('rzp_live_')
      ? 'razorpay_live'
      : 'razorpay_test'
    : 'dev_sandbox';

  const missingRequirements: string[] = [];
  if (!env.razorpayKeyId) missingRequirements.push('RAZORPAY_KEY_ID');
  if (!env.razorpayKeySecret) missingRequirements.push('RAZORPAY_KEY_SECRET');
  if (!env.razorpayWebhookSecret) missingRequirements.push('RAZORPAY_WEBHOOK_SECRET');
  if (!env.tonightMerchantAccountId) missingRequirements.push('TONIGHT_MERCHANT_ACCOUNT_ID');

  return {
    liveGatewayConfigured: hasRazorpayKeys && hasWebhookSecret,
    hasRazorpayKeys,
    hasWebhookSecret,
    hasMerchantId,
    gatewayMode: mode,
    sandboxEnabled: !hasRazorpayKeys && !env.isProd,
    tonightSubscriptionUpi: env.tonightSubscriptionUpi || TONIGHT_PLATFORM_UPI,
    tonightMerchantAccountId: env.tonightMerchantAccountId || '',
    missingRequirements,
    razorpayKeyIdPublic: hasRazorpayKeys ? env.razorpayKeyId : '',
    message:
      hasRazorpayKeys && hasWebhookSecret
        ? `Razorpay (${mode === 'razorpay_live' ? 'Live' : 'Test'}) & Webhook verification active.`
        : 'Live Razorpay merchant keys & webhook secret are not set yet. Running in dev sandbox test mode until live credentials and KYC are activated.',
  };
}

export class ServerPaymentStore {
  private stateFilePath: string | null;
  private state: PersistedPaymentState;
  private signingSecret: string;

  constructor(options: { signingSecret: string; stateDir?: string | null }) {
    this.signingSecret = options.signingSecret;
    if (options.stateDir) {
      const safeDir = path.resolve(options.stateDir);
      if (!fs.existsSync(safeDir)) {
        fs.mkdirSync(safeDir, { recursive: true });
      }
      this.stateFilePath = path.join(safeDir, 'payments-state.json');
    } else {
      this.stateFilePath = null;
    }
    this.state = this.loadState();
  }

  private loadState(): PersistedPaymentState {
    if (this.stateFilePath && fs.existsSync(this.stateFilePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.stateFilePath, 'utf-8')) as Partial<PersistedPaymentState>;
        return {
          holds: parsed.holds || {},
          orders: parsed.orders || {},
          confirmedSlots: parsed.confirmedSlots || {},
          processedWebhooks: parsed.processedWebhooks || {},
        };
      } catch {
        // Fallback to clean state if file is unreadable
      }
    }
    return { holds: {}, orders: {}, confirmedSlots: {}, processedWebhooks: {} };
  }

  private persist(): void {
    if (!this.stateFilePath) return;
    fs.writeFileSync(this.stateFilePath, JSON.stringify(this.state, null, 2), 'utf-8');
  }

  private signPrefixed(prefix: string, payload: Record<string, unknown>): string {
    const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${prefix}:${encoded}`)
      .digest('base64url');
    return `${prefix}.${encoded}.${sig}`;
  }

  public verifyPrefixed<T = Record<string, unknown>>(prefix: string, token: string): { valid: boolean; payload?: T } {
    const parts = (token || '').trim().split('.');
    if (parts.length !== 3 || parts[0] !== prefix) return { valid: false };
    const [, encoded, sig] = parts;
    const expected = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`${prefix}:${encoded}`)
      .digest('base64url');
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false };
    try {
      const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as T;
      return { valid: true, payload };
    } catch {
      return { valid: false };
    }
  }

  public purgeExpiredHolds(now = Date.now()): void {
    let changed = false;
    for (const hold of Object.values(this.state.holds)) {
      if (hold.status === 'active' && hold.expiresAtMs <= now) {
        hold.status = 'expired';
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  public getSlotCounts(params: {
    clubId: string;
    tableCategoryId: string;
    bookingDate: string;
    timeSlot: string;
    externalConfirmedCount?: number;
    excludeHoldId?: string;
    now?: number;
  }) {
    const now = params.now ?? Date.now();
    this.purgeExpiredHolds(now);

    const serverConfirmedCount = Object.values(this.state.confirmedSlots).filter(
      (s) =>
        s.clubId === params.clubId &&
        s.tableCategoryId === params.tableCategoryId &&
        s.bookingDate === params.bookingDate &&
        s.timeSlot === params.timeSlot &&
        s.status === 'confirmed'
    ).length;

    const activeConfirmedCount = Math.max(serverConfirmedCount, params.externalConfirmedCount ?? 0);

    const activeHoldCount = Object.values(this.state.holds).filter(
      (h) =>
        h.id !== params.excludeHoldId &&
        h.clubId === params.clubId &&
        h.tableCategoryId === params.tableCategoryId &&
        h.bookingDate === params.bookingDate &&
        h.timeSlot === params.timeSlot &&
        h.status === 'active' &&
        h.expiresAtMs > now
    ).length;

    return { activeConfirmedCount, activeHoldCount };
  }

  public createHold(params: {
    clubId: string;
    tableCategoryId: string;
    bookingDate: string;
    timeSlot: string;
    userUid: string;
    totalUnitsPerSlot: number;
    blockedDates?: string[];
    blockedSlots?: string[];
    holdDurationMinutes?: number;
    externalConfirmedCount?: number;
    now?: number;
  }): { ok: boolean; statusCode: number; error?: string; hold?: ServerHoldRecord; availableUnitsAfter?: number } {
    const now = params.now ?? Date.now();
    const { activeConfirmedCount, activeHoldCount } = this.getSlotCounts({
      clubId: params.clubId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      externalConfirmedCount: params.externalConfirmedCount,
      now,
    });

    const check = computeSlotAvailability({
      totalUnitsPerSlot: params.totalUnitsPerSlot,
      blockedDates: params.blockedDates,
      blockedSlots: params.blockedSlots,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      activeBookedCount: activeConfirmedCount,
      activeHoldCount,
    });

    if (check.isBlocked || check.availableUnits <= 0) {
      return {
        ok: false,
        statusCode: 409,
        error: check.reason || 'This table slot is no longer available.',
      };
    }

    // Release any previous active hold for same user + same slot to prevent self-blocking
    for (const h of Object.values(this.state.holds)) {
      if (
        h.userUid === params.userUid &&
        h.tableCategoryId === params.tableCategoryId &&
        h.bookingDate === params.bookingDate &&
        h.timeSlot === params.timeSlot &&
        h.status === 'active'
      ) {
        h.status = 'released';
      }
    }

    const holdMinutes = Math.max(2, Math.min(60, Math.round(params.holdDurationMinutes || 10)));
    const expiresAtMs = now + holdMinutes * 60 * 1000;
    const holdId = `hold_${crypto.randomBytes(8).toString('hex')}`;
    const serverHoldToken = this.signPrefixed('TN_HOLD1', {
      holdId,
      clubId: params.clubId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      userUid: params.userUid,
      expiresAtMs,
    });

    const hold: ServerHoldRecord = {
      id: holdId,
      clubId: params.clubId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      userUid: params.userUid,
      totalUnitsPerSlot: params.totalUnitsPerSlot,
      status: 'active',
      expiresAtMs,
      createdAtMs: now,
      serverHoldToken,
    };
    this.state.holds[holdId] = hold;
    this.persist();

    return {
      ok: true,
      statusCode: 200,
      hold,
      availableUnitsAfter: Math.max(0, check.availableUnits - 1),
    };
  }

  public releaseHold(holdId: string, userUid: string, isAdmin = false): boolean {
    const hold = this.state.holds[holdId];
    if (!hold) return false;
    if (!isAdmin && hold.userUid !== userUid) return false;
    if (hold.status === 'active') {
      hold.status = 'released';
      this.persist();
    }
    return true;
  }

  public async createSubscriptionOrder(
    env: GatewayEnvConfig,
    params: {
      userUid: string;
      userName: string;
      userTonightId: string;
      amountInr: number;
      billingCycleDays: number;
      firstMoveCredits: number;
      tonightSubscriptionUpi?: string;
    }
  ): Promise<{ ok: boolean; statusCode: number; error?: string; order?: ServerOrderRecord }> {
    const gateway = getGatewayStatusSummary(env);
    if (!gateway.liveGatewayConfigured && env.isProd) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Live Razorpay merchant credentials are not configured on production server.',
      };
    }

    const amountInr = Math.max(1, Math.round(params.amountInr));
    const txId = `tx_sub_${crypto.randomBytes(8).toString('hex')}`;
    const destinationUpi = (params.tonightSubscriptionUpi || env.tonightSubscriptionUpi || TONIGHT_PLATFORM_UPI).trim();
    let gatewayOrderId = `order_sbx_${crypto.randomBytes(6).toString('hex')}`;

    if (gateway.hasRazorpayKeys) {
      try {
        const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${auth}`,
          },
          body: JSON.stringify({
            amount: amountInr * 100,
            currency: 'INR',
            receipt: txId,
            notes: {
              purpose: 'tonight_plus_subscription',
              userUid: params.userUid,
              destinationScope: 'tonight_platform',
              destinationUpi,
            },
          }),
        });
        const rzpJson = (await rzpRes.json()) as { id?: string; error?: { description?: string } };
        if (!rzpRes.ok || !rzpJson.id) {
          return {
            ok: false,
            statusCode: 502,
            error: rzpJson.error?.description || 'Failed to create Razorpay subscription order.',
          };
        }
        gatewayOrderId = rzpJson.id;
      } catch (err) {
        return {
          ok: false,
          statusCode: 502,
          error: err instanceof Error ? err.message : 'Network error calling Razorpay Orders API.',
        };
      }
    }

    const now = Date.now();
    const sandboxChallengeToken = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`SBX:${txId}:${gatewayOrderId}:${params.userUid}:${amountInr}`)
      .digest('hex');

    const proof = this.signPrefixed('TN_PAY1', {
      txId,
      purpose: 'tonight_plus_subscription',
      userUid: params.userUid,
      amountInr,
      destinationScope: 'tonight_platform',
      destinationUpi,
      gatewayOrderId,
      iat: now,
    });

    const order: ServerOrderRecord = {
      id: gatewayOrderId,
      txId,
      purpose: 'tonight_plus_subscription',
      userUid: params.userUid,
      userName: params.userName,
      userTonightId: params.userTonightId,
      clubId: '',
      clubName: '',
      relatedEntityId: params.userUid,
      relatedCode: 'PLUS',
      amountInr,
      currency: 'INR',
      destinationScope: 'tonight_platform',
      destinationLabel: 'TONIGHT Platform Membership',
      destinationUpi,
      destinationAccountId: env.tonightMerchantAccountId || 'tonight_platform_upi',
      gatewayMode: gateway.gatewayMode,
      gatewayOrderId,
      gatewayPaymentId: '',
      gatewaySignature: '',
      sandboxChallengeToken,
      status: 'created',
      failureReason: '',
      holdId: '',
      tableCategoryId: '',
      bookingDate: '',
      timeSlot: '',
      guestCount: 0,
      totalUnitsPerSlot: 0,
      blockedDates: [],
      blockedSlots: [],
      billingCycleDays: params.billingCycleDays,
      firstMoveCredits: params.firstMoveCredits,
      inventoryException: false,
      inventoryExceptionReason: '',
      webhookEventId: '',
      serverVerificationProof: proof,
      serverEntToken: '',
      serverBookingProof: '',
      createdAtMs: now,
      updatedAtMs: now,
    };

    this.state.orders[gatewayOrderId] = order;
    this.persist();
    return { ok: true, statusCode: 200, order };
  }

  public async createTableBookingOrder(
    env: GatewayEnvConfig,
    params: {
      userUid: string;
      userName: string;
      userTonightId: string;
      holdId: string;
      clubId: string;
      clubName: string;
      tableCategoryId: string;
      bookingDate: string;
      timeSlot: string;
      guestCount: number;
      totalUnitsPerSlot: number;
      blockedDates?: string[];
      blockedSlots?: string[];
      pricingInput: {
        pricingModel: TablePricingModel;
        fixedPriceInr: number;
        minimumSpendInr: number;
        coverChargeInr: number;
        depositInr: number;
        convenienceFeeInr: number;
        taxPercent: number;
      };
      clubPaymentConfig: {
        clubId: string;
        clubName: string;
        merchantDisplayName: string;
        upiId: string;
        gatewayAccountId: string;
        verificationStatus: string;
        isActive: boolean;
      };
      tonightSubscriptionUpi?: string;
    }
  ): Promise<{
    ok: boolean;
    statusCode: number;
    error?: string;
    order?: ServerOrderRecord;
    priceBreakdown?: ReturnType<typeof computeTablePriceBreakdown>;
  }> {
    const now = Date.now();
    this.purgeExpiredHolds(now);

    const hold = this.state.holds[params.holdId];
    if (!hold || hold.userUid !== params.userUid) {
      return { ok: false, statusCode: 400, error: 'Invalid checkout table hold.' };
    }
    if (hold.status !== 'active' || hold.expiresAtMs <= now) {
      return {
        ok: false,
        statusCode: 409,
        error: 'Your 10-minute table checkout hold expired. Please re-select a slot to check live availability.',
      };
    }
    if (
      hold.clubId !== params.clubId ||
      hold.tableCategoryId !== params.tableCategoryId ||
      hold.bookingDate !== params.bookingDate ||
      hold.timeSlot !== params.timeSlot
    ) {
      return { ok: false, statusCode: 400, error: 'Checkout hold does not match selected club, table, or time slot.' };
    }

    const routingCheck = validateClubPaymentRouting({
      ...params.clubPaymentConfig,
      tonightPlatformUpi: params.tonightSubscriptionUpi || env.tonightSubscriptionUpi || TONIGHT_PLATFORM_UPI,
    });
    if (!routingCheck.valid) {
      return {
        ok: false,
        statusCode: 403,
        error: routingCheck.reason || 'Club payment configuration invalid or unverified.',
      };
    }

    const gateway = getGatewayStatusSummary(env);
    if (!gateway.liveGatewayConfigured && env.isProd) {
      return {
        ok: false,
        statusCode: 503,
        error: 'Live Razorpay gateway keys are not configured on production server.',
      };
    }

    const breakdown = computeTablePriceBreakdown(params.pricingInput, params.guestCount);
    const amountInr = breakdown.payableNowInr;
    const bookingId = `tbl_${crypto.randomBytes(8).toString('hex')}`;
    const bookingCode = `TBL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const txId = `tx_tbl_${crypto.randomBytes(8).toString('hex')}`;
    let gatewayOrderId = `order_tbl_${crypto.randomBytes(6).toString('hex')}`;

    if (gateway.hasRazorpayKeys) {
      try {
        const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString('base64');
        const transfers = params.clubPaymentConfig.gatewayAccountId
          ? [
              {
                account: params.clubPaymentConfig.gatewayAccountId,
                amount: amountInr * 100,
                currency: 'INR',
                notes: {
                  clubId: params.clubId,
                  bookingCode,
                  destinationUpi: params.clubPaymentConfig.upiId,
                },
                on_hold: false,
              },
            ]
          : undefined;
        const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Basic ${auth}`,
          },
          body: JSON.stringify({
            amount: amountInr * 100,
            currency: 'INR',
            receipt: bookingCode,
            notes: {
              purpose: 'club_table_booking',
              clubId: params.clubId,
              bookingCode,
              destinationScope: 'club_merchant',
              destinationUpi: params.clubPaymentConfig.upiId,
            },
            ...(transfers ? { transfers } : {}),
          }),
        });
        const rzpJson = (await rzpRes.json()) as { id?: string; error?: { description?: string } };
        if (!rzpRes.ok || !rzpJson.id) {
          return {
            ok: false,
            statusCode: 502,
            error: rzpJson.error?.description || 'Failed to create direct-to-club Razorpay order.',
          };
        }
        gatewayOrderId = rzpJson.id;
      } catch (err) {
        return {
          ok: false,
          statusCode: 502,
          error: err instanceof Error ? err.message : 'Network error calling Razorpay Orders API.',
        };
      }
    }

    const sandboxChallengeToken = crypto
      .createHmac('sha256', this.signingSecret)
      .update(`SBX:${txId}:${gatewayOrderId}:${params.userUid}:${amountInr}`)
      .digest('hex');

    const proof = this.signPrefixed('TN_PAY1', {
      txId,
      purpose: 'club_table_booking',
      clubId: params.clubId,
      userUid: params.userUid,
      amountInr,
      destinationScope: 'club_merchant',
      destinationUpi: params.clubPaymentConfig.upiId,
      gatewayOrderId,
      iat: now,
    });

    const order: ServerOrderRecord = {
      id: gatewayOrderId,
      txId,
      purpose: 'club_table_booking',
      userUid: params.userUid,
      userName: params.userName,
      userTonightId: params.userTonightId,
      clubId: params.clubId,
      clubName: params.clubName,
      relatedEntityId: bookingId,
      relatedCode: bookingCode,
      amountInr,
      currency: 'INR',
      destinationScope: 'club_merchant',
      destinationLabel: params.clubPaymentConfig.merchantDisplayName,
      destinationUpi: params.clubPaymentConfig.upiId,
      destinationAccountId: params.clubPaymentConfig.gatewayAccountId || params.clubPaymentConfig.upiId,
      gatewayMode: gateway.gatewayMode,
      gatewayOrderId,
      gatewayPaymentId: '',
      gatewaySignature: '',
      sandboxChallengeToken,
      status: 'created',
      failureReason: '',
      holdId: params.holdId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      guestCount: params.guestCount,
      totalUnitsPerSlot: params.totalUnitsPerSlot,
      blockedDates: params.blockedDates || [],
      blockedSlots: params.blockedSlots || [],
      billingCycleDays: 0,
      firstMoveCredits: 0,
      inventoryException: false,
      inventoryExceptionReason: '',
      webhookEventId: '',
      serverVerificationProof: proof,
      serverEntToken: '',
      serverBookingProof: '',
      createdAtMs: now,
      updatedAtMs: now,
    };

    this.state.orders[gatewayOrderId] = order;
    this.persist();
    return { ok: true, statusCode: 200, order, priceBreakdown: breakdown };
  }

  public verifyOrderPayment(
    env: GatewayEnvConfig,
    params: {
      userUid?: string; // omitted if called from authenticated Razorpay webhook
      gatewayOrderId: string;
      gatewayPaymentId?: string;
      gatewaySignature?: string;
      sandboxChallengeToken?: string;
      sandboxOutcome?: 'success' | 'failed' | 'pending';
      webhookEventId?: string;
      viaWebhook?: boolean;
      now?: number;
    }
  ): {
    ok: boolean;
    statusCode: number;
    idempotentReplay?: boolean;
    error?: string;
    order?: ServerOrderRecord;
    refundRequired?: boolean;
  } {
    const now = params.now ?? Date.now();
    const order = this.state.orders[params.gatewayOrderId];
    if (!order) {
      return { ok: false, statusCode: 404, error: 'Payment order not found.' };
    }
    if (!params.viaWebhook && params.userUid && order.userUid !== params.userUid) {
      return { ok: false, statusCode: 403, error: 'Unauthorized order verification attempt.' };
    }

    if (params.webhookEventId && this.state.processedWebhooks[params.webhookEventId]) {
      return { ok: true, statusCode: 200, idempotentReplay: true, order };
    }

    if (order.status === 'paid' && !order.inventoryException) {
      if (params.webhookEventId) {
        this.state.processedWebhooks[params.webhookEventId] = {
          eventId: params.webhookEventId,
          processedAtMs: now,
          orderId: order.gatewayOrderId,
        };
        this.persist();
      }
      return { ok: true, statusCode: 200, idempotentReplay: true, order };
    }

    // Cryptographic signature validation
    if (order.gatewayMode === 'razorpay_live' || order.gatewayMode === 'razorpay_test') {
      if (!params.viaWebhook) {
        if (!params.gatewayPaymentId || !params.gatewaySignature || !env.razorpayKeySecret) {
          order.status = 'failed';
          order.failureReason = 'Missing Razorpay payment signature.';
          order.updatedAtMs = now;
          this.persist();
          return { ok: false, statusCode: 402, error: order.failureReason, order };
        }
        const expected = crypto
          .createHmac('sha256', env.razorpayKeySecret)
          .update(`${order.gatewayOrderId}|${params.gatewayPaymentId}`)
          .digest('hex');
        const a = Buffer.from(params.gatewaySignature);
        const b = Buffer.from(expected);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          order.status = 'failed';
          order.failureReason = 'Razorpay HMAC-SHA256 payment signature verification failed.';
          order.updatedAtMs = now;
          this.persist();
          return { ok: false, statusCode: 403, error: order.failureReason, order };
        }
      }
    } else if (!params.viaWebhook) {
      if (env.isProd) {
        return { ok: false, statusCode: 503, error: 'Sandbox payments are disabled in production.' };
      }
      if (!params.sandboxChallengeToken || params.sandboxChallengeToken !== order.sandboxChallengeToken) {
        order.status = 'failed';
        order.failureReason = 'Invalid server sandbox verification challenge token.';
        order.updatedAtMs = now;
        this.persist();
        return { ok: false, statusCode: 403, error: order.failureReason, order };
      }
      if (params.sandboxOutcome === 'pending') {
        order.status = 'processing';
        order.failureReason = 'Payment is still pending confirmation from UPI/bank.';
        order.updatedAtMs = now;
        this.persist();
        return {
          ok: false,
          statusCode: 402,
          error: 'Payment is still processing — benefits remain locked until bank confirmation succeeds.',
          order,
        };
      }
      if (params.sandboxOutcome === 'failed') {
        order.status = 'failed';
        order.failureReason = 'Payment declined or cancelled at gateway.';
        order.updatedAtMs = now;
        this.persist();
        return { ok: false, statusCode: 402, error: order.failureReason, order };
      }
    }

    // Payment verified as captured/succeeded!
    const paymentId = params.gatewayPaymentId || `pay_sbx_${crypto.randomBytes(6).toString('hex')}`;
    order.gatewayPaymentId = paymentId;
    order.gatewaySignature = params.gatewaySignature || 'verified_server';
    if (params.webhookEventId) {
      order.webhookEventId = params.webhookEventId;
      this.state.processedWebhooks[params.webhookEventId] = {
        eventId: params.webhookEventId,
        processedAtMs: now,
        orderId: order.gatewayOrderId,
      };
    }

    if (order.purpose === 'tonight_plus_subscription') {
      const cycleEndMs = now + Math.max(1, order.billingCycleDays) * 24 * 60 * 60 * 1000;
      order.status = 'paid';
      order.serverVerificationProof = this.signPrefixed('TN_PAY1', {
        txId: order.txId,
        purpose: 'tonight_plus_subscription',
        userUid: order.userUid,
        amountInr: order.amountInr,
        destinationScope: 'tonight_platform',
        destinationUpi: order.destinationUpi,
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: paymentId,
        status: 'paid',
      });
      order.serverEntToken = this.signPrefixed('TN_SUB1', {
        uid: order.userUid,
        planId: 'plus',
        txId: order.txId,
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: paymentId,
        periodStartMs: now,
        periodEndMs: cycleEndMs,
        firstMoveCredits: order.firstMoveCredits,
      });
      order.updatedAtMs = now;
      this.persist();
      return { ok: true, statusCode: 200, order };
    }

    // Club Table Booking: verify hold & slot availability atomically before confirming!
    this.purgeExpiredHolds(now);
    const hold = order.holdId ? this.state.holds[order.holdId] : undefined;
    const holdValid = Boolean(hold && hold.status === 'active' && hold.expiresAtMs > now);

    const { activeConfirmedCount, activeHoldCount } = this.getSlotCounts({
      clubId: order.clubId,
      tableCategoryId: order.tableCategoryId,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      excludeHoldId: order.holdId,
      now,
    });

    const availability = computeSlotAvailability({
      totalUnitsPerSlot: order.totalUnitsPerSlot,
      blockedDates: order.blockedDates,
      blockedSlots: order.blockedSlots,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      activeBookedCount: activeConfirmedCount,
      activeHoldCount,
    });

    if (!holdValid && (availability.isBlocked || availability.availableUnits <= 0)) {
      // Late-payment collision: customer completed payment after hold expired and another customer took the last table!
      order.status = 'refund_pending';
      order.inventoryException = true;
      order.inventoryExceptionReason =
        'Hold expired and the last table unit in this slot was booked before payment settled. Automatic refund review created.';
      order.serverVerificationProof = this.signPrefixed('TN_PAY1', {
        txId: order.txId,
        purpose: 'club_table_booking',
        clubId: order.clubId,
        userUid: order.userUid,
        amountInr: order.amountInr,
        destinationScope: 'club_merchant',
        destinationUpi: order.destinationUpi,
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: paymentId,
        status: 'refund_pending',
      });
      order.serverBookingProof = this.signPrefixed('TN_TBL1', {
        bookingId: order.relatedEntityId,
        bookingCode: order.relatedCode,
        clubId: order.clubId,
        userUid: order.userUid,
        status: 'refund_pending',
        inventoryException: true,
      });
      order.updatedAtMs = now;
      this.persist();
      return { ok: true, statusCode: 200, order, refundRequired: true };
    }

    // Confirm slot & convert hold
    if (hold && hold.status === 'active') {
      hold.status = 'converted';
    }

    order.status = 'paid';
    order.serverVerificationProof = this.signPrefixed('TN_PAY1', {
      txId: order.txId,
      purpose: 'club_table_booking',
      clubId: order.clubId,
      userUid: order.userUid,
      amountInr: order.amountInr,
      destinationScope: 'club_merchant',
      destinationUpi: order.destinationUpi,
      gatewayOrderId: order.gatewayOrderId,
      gatewayPaymentId: paymentId,
      status: 'paid',
    });
    order.serverBookingProof = this.signPrefixed('TN_TBL1', {
      bookingId: order.relatedEntityId,
      bookingCode: order.relatedCode,
      clubId: order.clubId,
      tableCategoryId: order.tableCategoryId,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      userUid: order.userUid,
      txId: order.txId,
      status: 'confirmed',
    });
    order.updatedAtMs = now;

    this.state.confirmedSlots[order.relatedEntityId] = {
      bookingId: order.relatedEntityId,
      bookingCode: order.relatedCode,
      clubId: order.clubId,
      tableCategoryId: order.tableCategoryId,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      userUid: order.userUid,
      status: 'confirmed',
      createdAtMs: now,
    };

    this.persist();
    return { ok: true, statusCode: 200, order, refundRequired: false };
  }

  public releaseSlotOnCancelOrRefund(bookingId: string, nextStatus: 'cancelled' | 'refund_pending' | 'refunded'): void {
    const slot = this.state.confirmedSlots[bookingId];
    if (slot) {
      slot.status = nextStatus;
      this.persist();
    }
  }

  public markOrderRefunded(gatewayOrderId: string, webhookEventId?: string): ServerOrderRecord | null {
    const order = this.state.orders[gatewayOrderId];
    if (!order) return null;
    order.status = 'refunded';
    order.updatedAtMs = Date.now();
    if (webhookEventId) {
      order.webhookEventId = webhookEventId;
      this.state.processedWebhooks[webhookEventId] = {
        eventId: webhookEventId,
        processedAtMs: Date.now(),
        orderId: gatewayOrderId,
      };
    }
    this.releaseSlotOnCancelOrRefund(order.relatedEntityId, 'refunded');
    this.persist();
    return order;
  }

  public getUserOrders(userUid: string): ServerOrderRecord[] {
    return Object.values(this.state.orders)
      .filter((o) => o.userUid === userUid)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  public getAllOrders(): ServerOrderRecord[] {
    return Object.values(this.state.orders).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }
}

export function verifyRazorpayWebhookSignature(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
}): boolean {
  if (!params.webhookSecret || !params.signatureHeader) return false;
  const expected = crypto
    .createHmac('sha256', params.webhookSecret)
    .update(params.rawBody)
    .digest('hex');
  const a = Buffer.from(params.signatureHeader.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
