// server.ts
import "dotenv/config";
import crypto2 from "node:crypto";
import fs2 from "node:fs";
import path2 from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { createServer as createViteServer } from "vite";
import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

// src/lib/serverPaymentStore.ts
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// src/lib/paymentEngine.ts
var TONIGHT_PLATFORM_UPI = "7456891265@pthdfc";
function computeTablePriceBreakdown(table, guestCount) {
  const safeGuests = Math.max(1, Math.min(50, Math.round(guestCount || 1)));
  const convFee = Math.max(0, Math.round(table.convenienceFeeInr || 0));
  const taxPct = Math.max(0, Math.min(35, Number(table.taxPercent || 0)));
  let basePayable = 0;
  let minimumSpendInr = 0;
  let coverChargeInr = 0;
  let depositInr = 0;
  let balanceAtVenueInr = 0;
  if (table.pricingModel === "fixed_price") {
    basePayable = Math.max(0, Math.round(table.fixedPriceInr || 0));
  } else if (table.pricingModel === "minimum_spend") {
    minimumSpendInr = Math.max(0, Math.round(table.minimumSpendInr || 0));
    depositInr = Math.max(0, Math.round(table.depositInr || Math.round(minimumSpendInr * 0.25)));
    basePayable = depositInr > 0 ? depositInr : minimumSpendInr;
    balanceAtVenueInr = Math.max(0, minimumSpendInr - basePayable);
  } else if (table.pricingModel === "cover_charge") {
    const perGuestOrFlat = Math.max(0, Math.round(table.coverChargeInr || 0));
    coverChargeInr = perGuestOrFlat;
    basePayable = perGuestOrFlat * safeGuests;
  } else {
    depositInr = Math.max(0, Math.round(table.depositInr || 0));
    minimumSpendInr = Math.max(0, Math.round(table.minimumSpendInr || 0));
    basePayable = depositInr;
    balanceAtVenueInr = Math.max(0, minimumSpendInr - depositInr);
  }
  const taxInr = Math.round((basePayable + convFee) * taxPct / 100);
  const payableNowInr = Math.max(1, basePayable + convFee + taxInr);
  return {
    pricingModel: table.pricingModel,
    payableNowInr,
    baseTableAmountInr: basePayable,
    minimumSpendInr,
    coverChargeInr,
    depositInr,
    convenienceFeeInr: convFee,
    taxInr,
    balanceAtVenueInr
  };
}
function validateClubPaymentRouting(config) {
  if (!config || !config.clubId) {
    return {
      valid: false,
      reason: "Online table payments are currently unavailable for this club because its merchant payout profile has not been configured yet."
    };
  }
  const normalizedTonightUpi = (config.tonightPlatformUpi || TONIGHT_PLATFORM_UPI).trim().toLowerCase();
  const clubUpi = (config.upiId || "").trim().toLowerCase();
  if (!config.isActive) {
    return {
      valid: false,
      reason: `Online table booking is paused for ${config.clubName || "this club"}.`
    };
  }
  if (config.verificationStatus !== "verified") {
    return {
      valid: false,
      reason: `${config.clubName || "This club"} merchant account KYC is pending verification. Online table booking is disabled until verified.`
    };
  }
  if (!clubUpi || !clubUpi.includes("@")) {
    return {
      valid: false,
      reason: `${config.clubName || "This club"} does not have a valid merchant UPI ID configured.`
    };
  }
  if (clubUpi === normalizedTonightUpi || clubUpi === TONIGHT_PLATFORM_UPI) {
    return {
      valid: false,
      reason: "Security isolation block: Club table payments can never route to TONIGHT platform subscription UPI."
    };
  }
  return { valid: true };
}
function computeSlotAvailability(params) {
  const {
    totalUnitsPerSlot,
    blockedDates = [],
    blockedSlots = [],
    bookingDate,
    timeSlot,
    activeBookedCount,
    activeHoldCount
  } = params;
  if (blockedDates.includes(bookingDate)) {
    return { availableUnits: 0, isBlocked: true, reason: "This date is blocked by the venue." };
  }
  if (blockedSlots.includes(`${bookingDate}|${timeSlot}`)) {
    return { availableUnits: 0, isBlocked: true, reason: "This time slot is blocked by the venue." };
  }
  const total = Math.max(0, Math.round(totalUnitsPerSlot || 0));
  const used = Math.max(0, activeBookedCount) + Math.max(0, activeHoldCount);
  const availableUnits = Math.max(0, total - used);
  return {
    availableUnits,
    isBlocked: false,
    reason: availableUnits === 0 ? "All units for this time slot are currently booked or held." : void 0
  };
}

// src/lib/serverPaymentStore.ts
function getGatewayStatusSummary(env) {
  const hasRazorpayKeys = Boolean(env.razorpayKeyId && env.razorpayKeySecret);
  const hasWebhookSecret = Boolean(env.razorpayWebhookSecret);
  const hasMerchantId = Boolean(env.tonightMerchantAccountId);
  const mode = hasRazorpayKeys ? env.razorpayKeyId.startsWith("rzp_live_") ? "razorpay_live" : "razorpay_test" : "dev_sandbox";
  const missingRequirements = [];
  if (!env.razorpayKeyId) missingRequirements.push("RAZORPAY_KEY_ID");
  if (!env.razorpayKeySecret) missingRequirements.push("RAZORPAY_KEY_SECRET");
  if (!env.razorpayWebhookSecret) missingRequirements.push("RAZORPAY_WEBHOOK_SECRET");
  if (!env.tonightMerchantAccountId) missingRequirements.push("TONIGHT_MERCHANT_ACCOUNT_ID");
  return {
    liveGatewayConfigured: hasRazorpayKeys && hasWebhookSecret,
    hasRazorpayKeys,
    hasWebhookSecret,
    hasMerchantId,
    gatewayMode: mode,
    sandboxEnabled: !hasRazorpayKeys && !env.isProd,
    tonightSubscriptionUpi: env.tonightSubscriptionUpi || TONIGHT_PLATFORM_UPI,
    tonightMerchantAccountId: env.tonightMerchantAccountId || "",
    missingRequirements,
    razorpayKeyIdPublic: hasRazorpayKeys ? env.razorpayKeyId : "",
    message: hasRazorpayKeys && hasWebhookSecret ? `Razorpay (${mode === "razorpay_live" ? "Live" : "Test"}) & Webhook verification active.` : "Live Razorpay merchant keys & webhook secret are not set yet. Running in dev sandbox test mode until live credentials and KYC are activated."
  };
}
var ServerPaymentStore = class {
  constructor(options) {
    this.signingSecret = options.signingSecret;
    if (options.stateDir) {
      const safeDir = path.resolve(options.stateDir);
      if (!fs.existsSync(safeDir)) {
        fs.mkdirSync(safeDir, { recursive: true });
      }
      this.stateFilePath = path.join(safeDir, "payments-state.json");
    } else {
      this.stateFilePath = null;
    }
    this.state = this.loadState();
  }
  loadState() {
    if (this.stateFilePath && fs.existsSync(this.stateFilePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(this.stateFilePath, "utf-8"));
        return {
          holds: parsed.holds || {},
          orders: parsed.orders || {},
          confirmedSlots: parsed.confirmedSlots || {},
          processedWebhooks: parsed.processedWebhooks || {}
        };
      } catch {
      }
    }
    return { holds: {}, orders: {}, confirmedSlots: {}, processedWebhooks: {} };
  }
  persist() {
    if (!this.stateFilePath) return;
    fs.writeFileSync(this.stateFilePath, JSON.stringify(this.state, null, 2), "utf-8");
  }
  signPrefixed(prefix, payload) {
    const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
    const sig = crypto.createHmac("sha256", this.signingSecret).update(`${prefix}:${encoded}`).digest("base64url");
    return `${prefix}.${encoded}.${sig}`;
  }
  verifyPrefixed(prefix, token) {
    const parts = (token || "").trim().split(".");
    if (parts.length !== 3 || parts[0] !== prefix) return { valid: false };
    const [, encoded, sig] = parts;
    const expected = crypto.createHmac("sha256", this.signingSecret).update(`${prefix}:${encoded}`).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { valid: false };
    try {
      const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf-8"));
      return { valid: true, payload };
    } catch {
      return { valid: false };
    }
  }
  purgeExpiredHolds(now = Date.now()) {
    let changed = false;
    for (const hold of Object.values(this.state.holds)) {
      if (hold.status === "active" && hold.expiresAtMs <= now) {
        hold.status = "expired";
        changed = true;
      }
    }
    if (changed) this.persist();
  }
  getSlotCounts(params) {
    const now = params.now ?? Date.now();
    this.purgeExpiredHolds(now);
    const serverConfirmedCount = Object.values(this.state.confirmedSlots).filter(
      (s) => s.clubId === params.clubId && s.tableCategoryId === params.tableCategoryId && s.bookingDate === params.bookingDate && s.timeSlot === params.timeSlot && s.status === "confirmed"
    ).length;
    const activeConfirmedCount = Math.max(serverConfirmedCount, params.externalConfirmedCount ?? 0);
    const activeHoldCount = Object.values(this.state.holds).filter(
      (h) => h.id !== params.excludeHoldId && h.clubId === params.clubId && h.tableCategoryId === params.tableCategoryId && h.bookingDate === params.bookingDate && h.timeSlot === params.timeSlot && h.status === "active" && h.expiresAtMs > now
    ).length;
    return { activeConfirmedCount, activeHoldCount };
  }
  createHold(params) {
    const now = params.now ?? Date.now();
    const { activeConfirmedCount, activeHoldCount } = this.getSlotCounts({
      clubId: params.clubId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      externalConfirmedCount: params.externalConfirmedCount,
      now
    });
    const check = computeSlotAvailability({
      totalUnitsPerSlot: params.totalUnitsPerSlot,
      blockedDates: params.blockedDates,
      blockedSlots: params.blockedSlots,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      activeBookedCount: activeConfirmedCount,
      activeHoldCount
    });
    if (check.isBlocked || check.availableUnits <= 0) {
      return {
        ok: false,
        statusCode: 409,
        error: check.reason || "This table slot is no longer available."
      };
    }
    for (const h of Object.values(this.state.holds)) {
      if (h.userUid === params.userUid && h.tableCategoryId === params.tableCategoryId && h.bookingDate === params.bookingDate && h.timeSlot === params.timeSlot && h.status === "active") {
        h.status = "released";
      }
    }
    const holdMinutes = Math.max(2, Math.min(60, Math.round(params.holdDurationMinutes || 10)));
    const expiresAtMs = now + holdMinutes * 60 * 1e3;
    const holdId = `hold_${crypto.randomBytes(8).toString("hex")}`;
    const serverHoldToken = this.signPrefixed("TN_HOLD1", {
      holdId,
      clubId: params.clubId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      userUid: params.userUid,
      expiresAtMs
    });
    const hold = {
      id: holdId,
      clubId: params.clubId,
      tableCategoryId: params.tableCategoryId,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      userUid: params.userUid,
      totalUnitsPerSlot: params.totalUnitsPerSlot,
      status: "active",
      expiresAtMs,
      createdAtMs: now,
      serverHoldToken
    };
    this.state.holds[holdId] = hold;
    this.persist();
    return {
      ok: true,
      statusCode: 200,
      hold,
      availableUnitsAfter: Math.max(0, check.availableUnits - 1)
    };
  }
  releaseHold(holdId, userUid, isAdmin = false) {
    const hold = this.state.holds[holdId];
    if (!hold) return false;
    if (!isAdmin && hold.userUid !== userUid) return false;
    if (hold.status === "active") {
      hold.status = "released";
      this.persist();
    }
    return true;
  }
  async createSubscriptionOrder(env, params) {
    const gateway = getGatewayStatusSummary(env);
    if (!gateway.liveGatewayConfigured && env.isProd) {
      return {
        ok: false,
        statusCode: 503,
        error: "Live Razorpay merchant credentials are not configured on production server."
      };
    }
    const amountInr = Math.max(1, Math.round(params.amountInr));
    const txId = `tx_sub_${crypto.randomBytes(8).toString("hex")}`;
    const destinationUpi = (params.tonightSubscriptionUpi || env.tonightSubscriptionUpi || TONIGHT_PLATFORM_UPI).trim();
    let gatewayOrderId = `order_sbx_${crypto.randomBytes(6).toString("hex")}`;
    if (gateway.hasRazorpayKeys) {
      try {
        const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString("base64");
        const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${auth}`
          },
          body: JSON.stringify({
            amount: amountInr * 100,
            currency: "INR",
            receipt: txId,
            notes: {
              purpose: "tonight_plus_subscription",
              userUid: params.userUid,
              destinationScope: "tonight_platform",
              destinationUpi
            }
          })
        });
        const rzpJson = await rzpRes.json();
        if (!rzpRes.ok || !rzpJson.id) {
          return {
            ok: false,
            statusCode: 502,
            error: rzpJson.error?.description || "Failed to create Razorpay subscription order."
          };
        }
        gatewayOrderId = rzpJson.id;
      } catch (err) {
        return {
          ok: false,
          statusCode: 502,
          error: err instanceof Error ? err.message : "Network error calling Razorpay Orders API."
        };
      }
    }
    const now = Date.now();
    const sandboxChallengeToken = crypto.createHmac("sha256", this.signingSecret).update(`SBX:${txId}:${gatewayOrderId}:${params.userUid}:${amountInr}`).digest("hex");
    const proof = this.signPrefixed("TN_PAY1", {
      txId,
      purpose: "tonight_plus_subscription",
      userUid: params.userUid,
      amountInr,
      destinationScope: "tonight_platform",
      destinationUpi,
      gatewayOrderId,
      iat: now
    });
    const order = {
      id: gatewayOrderId,
      txId,
      purpose: "tonight_plus_subscription",
      userUid: params.userUid,
      userName: params.userName,
      userTonightId: params.userTonightId,
      clubId: "",
      clubName: "",
      relatedEntityId: params.userUid,
      relatedCode: "PLUS",
      amountInr,
      currency: "INR",
      destinationScope: "tonight_platform",
      destinationLabel: "TONIGHT Platform Membership",
      destinationUpi,
      destinationAccountId: env.tonightMerchantAccountId || "tonight_platform_upi",
      gatewayMode: gateway.gatewayMode,
      gatewayOrderId,
      gatewayPaymentId: "",
      gatewaySignature: "",
      sandboxChallengeToken,
      status: "created",
      failureReason: "",
      holdId: "",
      tableCategoryId: "",
      bookingDate: "",
      timeSlot: "",
      guestCount: 0,
      totalUnitsPerSlot: 0,
      blockedDates: [],
      blockedSlots: [],
      billingCycleDays: params.billingCycleDays,
      firstMoveCredits: params.firstMoveCredits,
      inventoryException: false,
      inventoryExceptionReason: "",
      webhookEventId: "",
      serverVerificationProof: proof,
      serverEntToken: "",
      serverBookingProof: "",
      createdAtMs: now,
      updatedAtMs: now
    };
    this.state.orders[gatewayOrderId] = order;
    this.persist();
    return { ok: true, statusCode: 200, order };
  }
  async createTableBookingOrder(env, params) {
    const now = Date.now();
    this.purgeExpiredHolds(now);
    const hold = this.state.holds[params.holdId];
    if (!hold || hold.userUid !== params.userUid) {
      return { ok: false, statusCode: 400, error: "Invalid checkout table hold." };
    }
    if (hold.status !== "active" || hold.expiresAtMs <= now) {
      return {
        ok: false,
        statusCode: 409,
        error: "Your 10-minute table checkout hold expired. Please re-select a slot to check live availability."
      };
    }
    if (hold.clubId !== params.clubId || hold.tableCategoryId !== params.tableCategoryId || hold.bookingDate !== params.bookingDate || hold.timeSlot !== params.timeSlot) {
      return { ok: false, statusCode: 400, error: "Checkout hold does not match selected club, table, or time slot." };
    }
    const routingCheck = validateClubPaymentRouting({
      ...params.clubPaymentConfig,
      tonightPlatformUpi: params.tonightSubscriptionUpi || env.tonightSubscriptionUpi || TONIGHT_PLATFORM_UPI
    });
    if (!routingCheck.valid) {
      return {
        ok: false,
        statusCode: 403,
        error: routingCheck.reason || "Club payment configuration invalid or unverified."
      };
    }
    const gateway = getGatewayStatusSummary(env);
    if (!gateway.liveGatewayConfigured && env.isProd) {
      return {
        ok: false,
        statusCode: 503,
        error: "Live Razorpay gateway keys are not configured on production server."
      };
    }
    const breakdown = computeTablePriceBreakdown(params.pricingInput, params.guestCount);
    const amountInr = breakdown.payableNowInr;
    const bookingId = `tbl_${crypto.randomBytes(8).toString("hex")}`;
    const bookingCode = `TBL-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
    const txId = `tx_tbl_${crypto.randomBytes(8).toString("hex")}`;
    let gatewayOrderId = `order_tbl_${crypto.randomBytes(6).toString("hex")}`;
    if (gateway.hasRazorpayKeys) {
      try {
        const auth = Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString("base64");
        const transfers = params.clubPaymentConfig.gatewayAccountId ? [
          {
            account: params.clubPaymentConfig.gatewayAccountId,
            amount: amountInr * 100,
            currency: "INR",
            notes: {
              clubId: params.clubId,
              bookingCode,
              destinationUpi: params.clubPaymentConfig.upiId
            },
            on_hold: false
          }
        ] : void 0;
        const rzpRes = await fetch("https://api.razorpay.com/v1/orders", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Basic ${auth}`
          },
          body: JSON.stringify({
            amount: amountInr * 100,
            currency: "INR",
            receipt: bookingCode,
            notes: {
              purpose: "club_table_booking",
              clubId: params.clubId,
              bookingCode,
              destinationScope: "club_merchant",
              destinationUpi: params.clubPaymentConfig.upiId
            },
            ...transfers ? { transfers } : {}
          })
        });
        const rzpJson = await rzpRes.json();
        if (!rzpRes.ok || !rzpJson.id) {
          return {
            ok: false,
            statusCode: 502,
            error: rzpJson.error?.description || "Failed to create direct-to-club Razorpay order."
          };
        }
        gatewayOrderId = rzpJson.id;
      } catch (err) {
        return {
          ok: false,
          statusCode: 502,
          error: err instanceof Error ? err.message : "Network error calling Razorpay Orders API."
        };
      }
    }
    const sandboxChallengeToken = crypto.createHmac("sha256", this.signingSecret).update(`SBX:${txId}:${gatewayOrderId}:${params.userUid}:${amountInr}`).digest("hex");
    const proof = this.signPrefixed("TN_PAY1", {
      txId,
      purpose: "club_table_booking",
      clubId: params.clubId,
      userUid: params.userUid,
      amountInr,
      destinationScope: "club_merchant",
      destinationUpi: params.clubPaymentConfig.upiId,
      gatewayOrderId,
      iat: now
    });
    const order = {
      id: gatewayOrderId,
      txId,
      purpose: "club_table_booking",
      userUid: params.userUid,
      userName: params.userName,
      userTonightId: params.userTonightId,
      clubId: params.clubId,
      clubName: params.clubName,
      relatedEntityId: bookingId,
      relatedCode: bookingCode,
      amountInr,
      currency: "INR",
      destinationScope: "club_merchant",
      destinationLabel: params.clubPaymentConfig.merchantDisplayName,
      destinationUpi: params.clubPaymentConfig.upiId,
      destinationAccountId: params.clubPaymentConfig.gatewayAccountId || params.clubPaymentConfig.upiId,
      gatewayMode: gateway.gatewayMode,
      gatewayOrderId,
      gatewayPaymentId: "",
      gatewaySignature: "",
      sandboxChallengeToken,
      status: "created",
      failureReason: "",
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
      inventoryExceptionReason: "",
      webhookEventId: "",
      serverVerificationProof: proof,
      serverEntToken: "",
      serverBookingProof: "",
      createdAtMs: now,
      updatedAtMs: now
    };
    this.state.orders[gatewayOrderId] = order;
    this.persist();
    return { ok: true, statusCode: 200, order, priceBreakdown: breakdown };
  }
  verifyOrderPayment(env, params) {
    const now = params.now ?? Date.now();
    const order = this.state.orders[params.gatewayOrderId];
    if (!order) {
      return { ok: false, statusCode: 404, error: "Payment order not found." };
    }
    if (!params.viaWebhook && params.userUid && order.userUid !== params.userUid) {
      return { ok: false, statusCode: 403, error: "Unauthorized order verification attempt." };
    }
    if (params.webhookEventId && this.state.processedWebhooks[params.webhookEventId]) {
      return { ok: true, statusCode: 200, idempotentReplay: true, order };
    }
    if (order.status === "paid" && !order.inventoryException) {
      if (params.webhookEventId) {
        this.state.processedWebhooks[params.webhookEventId] = {
          eventId: params.webhookEventId,
          processedAtMs: now,
          orderId: order.gatewayOrderId
        };
        this.persist();
      }
      return { ok: true, statusCode: 200, idempotentReplay: true, order };
    }
    if (order.gatewayMode === "razorpay_live" || order.gatewayMode === "razorpay_test") {
      if (!params.viaWebhook) {
        if (!params.gatewayPaymentId || !params.gatewaySignature || !env.razorpayKeySecret) {
          order.status = "failed";
          order.failureReason = "Missing Razorpay payment signature.";
          order.updatedAtMs = now;
          this.persist();
          return { ok: false, statusCode: 402, error: order.failureReason, order };
        }
        const expected = crypto.createHmac("sha256", env.razorpayKeySecret).update(`${order.gatewayOrderId}|${params.gatewayPaymentId}`).digest("hex");
        const a = Buffer.from(params.gatewaySignature);
        const b = Buffer.from(expected);
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          order.status = "failed";
          order.failureReason = "Razorpay HMAC-SHA256 payment signature verification failed.";
          order.updatedAtMs = now;
          this.persist();
          return { ok: false, statusCode: 403, error: order.failureReason, order };
        }
      }
    } else if (!params.viaWebhook) {
      if (env.isProd) {
        return { ok: false, statusCode: 503, error: "Sandbox payments are disabled in production." };
      }
      if (!params.sandboxChallengeToken || params.sandboxChallengeToken !== order.sandboxChallengeToken) {
        order.status = "failed";
        order.failureReason = "Invalid server sandbox verification challenge token.";
        order.updatedAtMs = now;
        this.persist();
        return { ok: false, statusCode: 403, error: order.failureReason, order };
      }
      if (params.sandboxOutcome === "pending") {
        order.status = "processing";
        order.failureReason = "Payment is still pending confirmation from UPI/bank.";
        order.updatedAtMs = now;
        this.persist();
        return {
          ok: false,
          statusCode: 402,
          error: "Payment is still processing \u2014 benefits remain locked until bank confirmation succeeds.",
          order
        };
      }
      if (params.sandboxOutcome === "failed") {
        order.status = "failed";
        order.failureReason = "Payment declined or cancelled at gateway.";
        order.updatedAtMs = now;
        this.persist();
        return { ok: false, statusCode: 402, error: order.failureReason, order };
      }
    }
    const paymentId = params.gatewayPaymentId || `pay_sbx_${crypto.randomBytes(6).toString("hex")}`;
    order.gatewayPaymentId = paymentId;
    order.gatewaySignature = params.gatewaySignature || "verified_server";
    if (params.webhookEventId) {
      order.webhookEventId = params.webhookEventId;
      this.state.processedWebhooks[params.webhookEventId] = {
        eventId: params.webhookEventId,
        processedAtMs: now,
        orderId: order.gatewayOrderId
      };
    }
    if (order.purpose === "tonight_plus_subscription") {
      const cycleEndMs = now + Math.max(1, order.billingCycleDays) * 24 * 60 * 60 * 1e3;
      order.status = "paid";
      order.serverVerificationProof = this.signPrefixed("TN_PAY1", {
        txId: order.txId,
        purpose: "tonight_plus_subscription",
        userUid: order.userUid,
        amountInr: order.amountInr,
        destinationScope: "tonight_platform",
        destinationUpi: order.destinationUpi,
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: paymentId,
        status: "paid"
      });
      order.serverEntToken = this.signPrefixed("TN_SUB1", {
        uid: order.userUid,
        planId: "plus",
        txId: order.txId,
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: paymentId,
        periodStartMs: now,
        periodEndMs: cycleEndMs,
        firstMoveCredits: order.firstMoveCredits
      });
      order.updatedAtMs = now;
      this.persist();
      return { ok: true, statusCode: 200, order };
    }
    this.purgeExpiredHolds(now);
    const hold = order.holdId ? this.state.holds[order.holdId] : void 0;
    const holdValid = Boolean(hold && hold.status === "active" && hold.expiresAtMs > now);
    const { activeConfirmedCount, activeHoldCount } = this.getSlotCounts({
      clubId: order.clubId,
      tableCategoryId: order.tableCategoryId,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      excludeHoldId: order.holdId,
      now
    });
    const availability = computeSlotAvailability({
      totalUnitsPerSlot: order.totalUnitsPerSlot,
      blockedDates: order.blockedDates,
      blockedSlots: order.blockedSlots,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      activeBookedCount: activeConfirmedCount,
      activeHoldCount
    });
    if (!holdValid && (availability.isBlocked || availability.availableUnits <= 0)) {
      order.status = "refund_pending";
      order.inventoryException = true;
      order.inventoryExceptionReason = "Hold expired and the last table unit in this slot was booked before payment settled. Automatic refund review created.";
      order.serverVerificationProof = this.signPrefixed("TN_PAY1", {
        txId: order.txId,
        purpose: "club_table_booking",
        clubId: order.clubId,
        userUid: order.userUid,
        amountInr: order.amountInr,
        destinationScope: "club_merchant",
        destinationUpi: order.destinationUpi,
        gatewayOrderId: order.gatewayOrderId,
        gatewayPaymentId: paymentId,
        status: "refund_pending"
      });
      order.serverBookingProof = this.signPrefixed("TN_TBL1", {
        bookingId: order.relatedEntityId,
        bookingCode: order.relatedCode,
        clubId: order.clubId,
        userUid: order.userUid,
        status: "refund_pending",
        inventoryException: true
      });
      order.updatedAtMs = now;
      this.persist();
      return { ok: true, statusCode: 200, order, refundRequired: true };
    }
    if (hold && hold.status === "active") {
      hold.status = "converted";
    }
    order.status = "paid";
    order.serverVerificationProof = this.signPrefixed("TN_PAY1", {
      txId: order.txId,
      purpose: "club_table_booking",
      clubId: order.clubId,
      userUid: order.userUid,
      amountInr: order.amountInr,
      destinationScope: "club_merchant",
      destinationUpi: order.destinationUpi,
      gatewayOrderId: order.gatewayOrderId,
      gatewayPaymentId: paymentId,
      status: "paid"
    });
    order.serverBookingProof = this.signPrefixed("TN_TBL1", {
      bookingId: order.relatedEntityId,
      bookingCode: order.relatedCode,
      clubId: order.clubId,
      tableCategoryId: order.tableCategoryId,
      bookingDate: order.bookingDate,
      timeSlot: order.timeSlot,
      userUid: order.userUid,
      txId: order.txId,
      status: "confirmed"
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
      status: "confirmed",
      createdAtMs: now
    };
    this.persist();
    return { ok: true, statusCode: 200, order, refundRequired: false };
  }
  releaseSlotOnCancelOrRefund(bookingId, nextStatus) {
    const slot = this.state.confirmedSlots[bookingId];
    if (slot) {
      slot.status = nextStatus;
      this.persist();
    }
  }
  markOrderRefunded(gatewayOrderId, webhookEventId) {
    const order = this.state.orders[gatewayOrderId];
    if (!order) return null;
    order.status = "refunded";
    order.updatedAtMs = Date.now();
    if (webhookEventId) {
      order.webhookEventId = webhookEventId;
      this.state.processedWebhooks[webhookEventId] = {
        eventId: webhookEventId,
        processedAtMs: Date.now(),
        orderId: gatewayOrderId
      };
    }
    this.releaseSlotOnCancelOrRefund(order.relatedEntityId, "refunded");
    this.persist();
    return order;
  }
  getUserOrders(userUid) {
    return Object.values(this.state.orders).filter((o) => o.userUid === userUid).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }
  getAllOrders() {
    return Object.values(this.state.orders).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }
};
function verifyRazorpayWebhookSignature(params) {
  if (!params.webhookSecret || !params.signatureHeader) return false;
  const expected = crypto.createHmac("sha256", params.webhookSecret).update(params.rawBody).digest("hex");
  const a = Buffer.from(params.signatureHeader.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
var IS_PROD = process.env.NODE_ENV === "production";
var firebaseProjectId = "";
try {
  const serverDir = path2.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path2.resolve(process.cwd(), "firebase-applet-config.json"),
    path2.resolve(serverDir, "firebase-applet-config.json"),
    path2.resolve(serverDir, "..", "firebase-applet-config.json")
  ];
  for (const cfgPath of candidates) {
    if (fs2.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs2.readFileSync(cfgPath, "utf-8"));
      if (parsed.projectId && parsed.projectId !== "remixed-project-id") {
        firebaseProjectId = parsed.projectId;
        break;
      }
    }
  }
} catch {
  firebaseProjectId = "";
}
var adminAuth = (() => {
  if (!firebaseProjectId) return null;
  const app = getApps().length ? getApp() : initializeApp({ projectId: firebaseProjectId });
  return getAuth(app);
})();
var SESSION_SIGNING_SECRET = process.env.ADMIN_SESSION_SECRET && process.env.ADMIN_SESSION_SECRET.length >= 16 ? process.env.ADMIN_SESSION_SECRET : crypto2.randomBytes(32).toString("hex");
var claimedPasscodeHash = null;
var runtimeOverrideHash = null;
var MAX_FAILED_ATTEMPTS = 5;
var LOCKOUT_MS = 5 * 60 * 1e3;
var attemptMap = /* @__PURE__ */ new Map();
var revokedJtis = /* @__PURE__ */ new Set();
function hashPasscode(passcode) {
  const salt = crypto2.randomBytes(16).toString("hex");
  const hashHex = crypto2.scryptSync(passcode, salt, 64).toString("hex");
  return { salt, hashHex };
}
function verifyPasscodeRecord(passcode, record) {
  const derived = crypto2.scryptSync(passcode, record.salt, 64);
  const expected = Buffer.from(record.hashHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto2.timingSafeEqual(derived, expected);
}
function verifyEnvPasscode(candidate, envValue) {
  const a = crypto2.createHash("sha256").update(candidate).digest();
  const b = crypto2.createHash("sha256").update(envValue).digest();
  return crypto2.timingSafeEqual(a, b);
}
function getEnvPasscode() {
  return (process.env.ADMIN_PASSCODE || "").trim();
}
function checkEffectivePasscode(candidate) {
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
function getClientKey(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const ip = Array.isArray(forwarded) ? forwarded[0] : typeof forwarded === "string" ? forwarded.split(",")[0] : req.ip;
  return (ip || "local").trim();
}
function getLockoutState(clientKey) {
  const entry = attemptMap.get(clientKey);
  if (!entry) return { lockedOut: false, retryAfterSeconds: 0 };
  const remaining = entry.lockedUntil - Date.now();
  if (remaining > 0) {
    return { lockedOut: true, retryAfterSeconds: Math.ceil(remaining / 1e3) };
  }
  if (entry.lockedUntil > 0 && remaining <= 0) {
    attemptMap.delete(clientKey);
  }
  return { lockedOut: false, retryAfterSeconds: 0 };
}
function recordFailedAttempt(clientKey) {
  const prev = attemptMap.get(clientKey) || { failures: 0, lockedUntil: 0 };
  const nextFailures = prev.failures + 1;
  const lockedUntil = nextFailures >= MAX_FAILED_ATTEMPTS ? Date.now() + LOCKOUT_MS : 0;
  attemptMap.set(clientKey, { failures: nextFailures, lockedUntil });
  return {
    failures: nextFailures,
    lockedOut: lockedUntil > 0,
    retryAfterSeconds: lockedUntil > 0 ? Math.ceil(LOCKOUT_MS / 1e3) : 0
  };
}
function signAdminSession(uid, email) {
  const now = Date.now();
  const exp = now + 8 * 60 * 60 * 1e3;
  const payload = {
    jti: crypto2.randomUUID(),
    uid,
    email,
    iat: now,
    exp
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
  const sigB64 = crypto2.createHmac("sha256", SESSION_SIGNING_SECRET).update(payloadB64).digest("base64url");
  return { token: `${payloadB64}.${sigB64}`, expiresAt: exp };
}
function verifyAdminSession(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const raw = authHeader.slice(7).trim();
  const parts = raw.split(".");
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expectedSig = crypto2.createHmac("sha256", SESSION_SIGNING_SECRET).update(payloadB64).digest("base64url");
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto2.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf-8"));
    if (!parsed.exp || parsed.exp <= Date.now()) return null;
    if (!parsed.jti || revokedJtis.has(parsed.jti)) return null;
    return parsed;
  } catch {
    return null;
  }
}
var OWNER_ADMIN_EMAIL = "sikarwardevraj44@gmail.com";
async function resolveCallerIdentity(firebaseIdToken) {
  if (typeof firebaseIdToken === "string" && firebaseIdToken.length > 20 && adminAuth) {
    try {
      const decoded = await adminAuth.verifyIdToken(firebaseIdToken);
      return {
        uid: decoded.uid,
        email: (decoded.email || "").toLowerCase(),
        emailVerified: Boolean(decoded.email_verified)
      };
    } catch {
      return { uid: "", email: "", emailVerified: false };
    }
  }
  return { uid: "", email: "", emailVerified: false };
}
function isOwnerIdentity(identity) {
  return identity.emailVerified && identity.email.toLowerCase() === OWNER_ADMIN_EMAIL;
}
async function resolveFirebaseBearerIdentity(req) {
  const bodyToken = typeof req.body?.firebaseIdToken === "string" ? req.body.firebaseIdToken.trim() : "";
  const customHeaderRaw = req.headers["x-firebase-id-token"];
  const headerToken = typeof customHeaderRaw === "string" ? customHeaderRaw.trim() : Array.isArray(customHeaderRaw) ? (customHeaderRaw[0] || "").trim() : "";
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const token = bodyToken || headerToken || bearerToken;
  if (!token || token.length < 20) {
    return { identity: null, reason: "Authenticated Firebase ID token required to mint permanent IDs." };
  }
  if (!adminAuth) {
    return { identity: null, reason: "Firebase project configuration is missing on the server." };
  }
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    return { identity: { uid: decoded.uid, email: decoded.email || "" } };
  } catch (err) {
    console.error("verifyIdToken failed for /api/ids/mint:", err instanceof Error ? err.message : String(err));
    return { identity: null, reason: "Could not verify your sign-in session. Please refresh or sign in again." };
  }
}
var ID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
var mintedIdsCache = /* @__PURE__ */ new Set();
function generateCryptoUniqueId(entityType) {
  const prefix = entityType === "user" ? "TON" : entityType === "network" ? "NET" : "CREW";
  for (let attempt = 0; attempt < 25; attempt++) {
    const bytes = crypto2.randomBytes(6);
    let suffix = "";
    for (let i = 0; i < 6; i++) {
      suffix += ID_ALPHABET[bytes[i] % ID_ALPHABET.length];
    }
    const code = `${prefix}-${suffix}`;
    if (!mintedIdsCache.has(code)) {
      mintedIdsCache.add(code);
      return code;
    }
  }
  const extra = crypto2.randomBytes(4).toString("hex").toUpperCase().slice(0, 6);
  const fallbackCode = `${prefix}-${extra}`;
  mintedIdsCache.add(fallbackCode);
  return fallbackCode;
}
function getGatewayEnv() {
  return {
    razorpayKeyId: (process.env.RAZORPAY_KEY_ID || "").trim(),
    razorpayKeySecret: (process.env.RAZORPAY_KEY_SECRET || "").trim(),
    razorpayWebhookSecret: (process.env.RAZORPAY_WEBHOOK_SECRET || "").trim(),
    tonightMerchantAccountId: (process.env.TONIGHT_MERCHANT_ACCOUNT_ID || "").trim(),
    tonightSubscriptionUpi: (process.env.TONIGHT_SUBSCRIPTION_UPI || TONIGHT_PLATFORM_UPI).trim(),
    isProd: IS_PROD,
    signingSecret: SESSION_SIGNING_SECRET
  };
}
var paymentStore = new ServerPaymentStore({
  signingSecret: SESSION_SIGNING_SECRET,
  stateDir: path2.resolve(process.cwd(), ".tonight-server")
});
var slotLocks = /* @__PURE__ */ new Map();
async function withSlotMutex(key, task) {
  const prev = slotLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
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
  app.set("trust proxy", 1);
  app.use(
    express.json({
      limit: "2mb",
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString("utf-8");
      }
    })
  );
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.get("/api/payments/gateway-status", (_req, res) => {
    res.json(getGatewayStatusSummary(getGatewayEnv()));
  });
  app.post("/api/tables/holds/create", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Authentication required to hold a table slot." });
        return;
      }
      const clubId = typeof req.body?.clubId === "string" ? req.body.clubId.trim() : "";
      const tableCategoryId = typeof req.body?.tableCategoryId === "string" ? req.body.tableCategoryId.trim() : "";
      const bookingDate = typeof req.body?.bookingDate === "string" ? req.body.bookingDate.trim() : "";
      const timeSlot = typeof req.body?.timeSlot === "string" ? req.body.timeSlot.trim() : "";
      const totalUnitsPerSlot = Number(req.body?.totalUnitsPerSlot ?? 0);
      const externalConfirmedCount = Number(req.body?.externalConfirmedCount ?? 0);
      const holdDurationMinutes = Number(req.body?.holdDurationMinutes ?? 10);
      const blockedDates = Array.isArray(req.body?.blockedDates) ? req.body.blockedDates.map(String) : [];
      const blockedSlots = Array.isArray(req.body?.blockedSlots) ? req.body.blockedSlots.map(String) : [];
      if (!clubId || !tableCategoryId || !bookingDate || !timeSlot) {
        res.status(400).json({ error: "clubId, tableCategoryId, bookingDate, and timeSlot are required." });
        return;
      }
      const result = await withSlotMutex(
        `${clubId}:${tableCategoryId}:${bookingDate}:${timeSlot}`,
        () => paymentStore.createHold({
          clubId,
          tableCategoryId,
          bookingDate,
          timeSlot,
          userUid: identity.uid,
          totalUnitsPerSlot,
          blockedDates,
          blockedSlots,
          holdDurationMinutes,
          externalConfirmedCount
        })
      );
      if (!result.ok || !result.hold) {
        res.status(result.statusCode).json({ error: result.error || "Could not reserve table hold." });
        return;
      }
      res.json({
        ok: true,
        hold: result.hold,
        availableUnitsAfter: result.availableUnitsAfter
      });
    } catch (err) {
      console.error("Error in POST /api/tables/holds/create:", err);
      res.status(500).json({ error: "Server failed to create table slot hold." });
    }
  });
  app.post("/api/tables/holds/release", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Authentication required." });
        return;
      }
      const holdId = typeof req.body?.holdId === "string" ? req.body.holdId.trim() : "";
      if (!holdId) {
        res.status(400).json({ error: "holdId is required." });
        return;
      }
      const released = paymentStore.releaseHold(holdId, identity.uid);
      res.json({ ok: released });
    } catch (err) {
      console.error("Error in POST /api/tables/holds/release:", err);
      res.status(500).json({ error: "Failed to release hold." });
    }
  });
  app.post("/api/payments/subscription/create-order", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Sign in required to purchase TONIGHT PLUS." });
        return;
      }
      const amountInr = Number(req.body?.amountInr ?? 199);
      const billingCycleDays = Number(req.body?.billingCycleDays ?? 30);
      const firstMoveCredits = Number(req.body?.firstMoveCredits ?? 4);
      const userName = typeof req.body?.userName === "string" ? req.body.userName.slice(0, 80) : "TONIGHT Member";
      const userTonightId = typeof req.body?.userTonightId === "string" ? req.body.userTonightId.slice(0, 24) : "";
      const tonightSubscriptionUpi = typeof req.body?.tonightSubscriptionUpi === "string" && req.body.tonightSubscriptionUpi.trim() ? req.body.tonightSubscriptionUpi.trim() : void 0;
      const env = getGatewayEnv();
      const result = await paymentStore.createSubscriptionOrder(env, {
        userUid: identity.uid,
        userName,
        userTonightId,
        amountInr,
        billingCycleDays,
        firstMoveCredits,
        tonightSubscriptionUpi
      });
      if (!result.ok || !result.order) {
        res.status(result.statusCode).json({ error: result.error || "Subscription order creation failed." });
        return;
      }
      const gateway = getGatewayStatusSummary(env);
      res.json({
        ok: true,
        order: result.order,
        gatewayKeyId: gateway.razorpayKeyIdPublic,
        sandboxEnabled: gateway.sandboxEnabled
      });
    } catch (err) {
      console.error("Error in POST /api/payments/subscription/create-order:", err);
      res.status(500).json({ error: "Server failed to initiate subscription checkout." });
    }
  });
  app.post("/api/payments/table-booking/create-order", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Sign in required to book a table." });
        return;
      }
      const holdId = typeof req.body?.holdId === "string" ? req.body.holdId.trim() : "";
      const clubId = typeof req.body?.clubId === "string" ? req.body.clubId.trim() : "";
      const clubName = typeof req.body?.clubName === "string" ? req.body.clubName.trim() : "";
      const tableCategoryId = typeof req.body?.tableCategoryId === "string" ? req.body.tableCategoryId.trim() : "";
      const bookingDate = typeof req.body?.bookingDate === "string" ? req.body.bookingDate.trim() : "";
      const timeSlot = typeof req.body?.timeSlot === "string" ? req.body.timeSlot.trim() : "";
      const guestCount = Number(req.body?.guestCount ?? 2);
      const totalUnitsPerSlot = Number(req.body?.totalUnitsPerSlot ?? 1);
      const blockedDates = Array.isArray(req.body?.blockedDates) ? req.body.blockedDates.map(String) : [];
      const blockedSlots = Array.isArray(req.body?.blockedSlots) ? req.body.blockedSlots.map(String) : [];
      const userName = typeof req.body?.userName === "string" ? req.body.userName.slice(0, 80) : "Guest";
      const userTonightId = typeof req.body?.userTonightId === "string" ? req.body.userTonightId.slice(0, 24) : "";
      const pricingInput = req.body?.pricingInput || {};
      const clubPaymentConfig = req.body?.clubPaymentConfig || {};
      if (!holdId || !clubId || !tableCategoryId || !bookingDate || !timeSlot) {
        res.status(400).json({ error: "holdId, clubId, tableCategoryId, bookingDate, and timeSlot are required." });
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
        clubPaymentConfig
      });
      if (!result.ok || !result.order) {
        res.status(result.statusCode).json({ error: result.error || "Table payment order creation failed." });
        return;
      }
      const gateway = getGatewayStatusSummary(env);
      res.json({
        ok: true,
        order: result.order,
        priceBreakdown: result.priceBreakdown,
        gatewayKeyId: gateway.razorpayKeyIdPublic,
        sandboxEnabled: gateway.sandboxEnabled
      });
    } catch (err) {
      console.error("Error in POST /api/payments/table-booking/create-order:", err);
      res.status(500).json({ error: "Server failed to create club table checkout order." });
    }
  });
  app.post("/api/payments/verify", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Authentication required to verify payment." });
        return;
      }
      const gatewayOrderId = typeof req.body?.gatewayOrderId === "string" ? req.body.gatewayOrderId.trim() : "";
      if (!gatewayOrderId) {
        res.status(400).json({ error: "gatewayOrderId is required." });
        return;
      }
      const gatewayPaymentId = typeof req.body?.gatewayPaymentId === "string" ? req.body.gatewayPaymentId.trim() : "";
      const gatewaySignature = typeof req.body?.gatewaySignature === "string" ? req.body.gatewaySignature.trim() : "";
      const sandboxChallengeToken = typeof req.body?.sandboxChallengeToken === "string" ? req.body.sandboxChallengeToken.trim() : "";
      const sandboxOutcome = req.body?.sandboxOutcome === "failed" || req.body?.sandboxOutcome === "pending" ? req.body.sandboxOutcome : "success";
      const result = await withSlotMutex(
        `verify:${gatewayOrderId}`,
        () => paymentStore.verifyOrderPayment(getGatewayEnv(), {
          userUid: identity.uid,
          gatewayOrderId,
          gatewayPaymentId,
          gatewaySignature,
          sandboxChallengeToken,
          sandboxOutcome
        })
      );
      if (!result.ok) {
        res.status(result.statusCode).json({ error: result.error || "Payment verification failed.", order: result.order });
        return;
      }
      res.json({
        ok: true,
        order: result.order,
        idempotentReplay: Boolean(result.idempotentReplay),
        refundRequired: Boolean(result.refundRequired)
      });
    } catch (err) {
      console.error("Error in POST /api/payments/verify:", err);
      res.status(500).json({ error: "Server failed to verify payment." });
    }
  });
  app.post("/api/payments/razorpay/webhook", async (req, res) => {
    try {
      const env = getGatewayEnv();
      const rawBody = req.rawBody || JSON.stringify(req.body || {});
      const sigHeader = String(req.headers["x-razorpay-signature"] || "");
      if (!env.razorpayWebhookSecret) {
        res.status(503).json({ error: "RAZORPAY_WEBHOOK_SECRET is not configured on server." });
        return;
      }
      if (!verifyRazorpayWebhookSignature({ rawBody, signatureHeader: sigHeader, webhookSecret: env.razorpayWebhookSecret })) {
        res.status(403).json({ error: "Invalid Razorpay webhook signature." });
        return;
      }
      const event = typeof req.body?.event === "string" ? req.body.event : "";
      const eventId = String(req.headers["x-razorpay-event-id"] || req.body?.id || `${event}:${Date.now()}`);
      const paymentEntity = req.body?.payload?.payment?.entity;
      const refundEntity = req.body?.payload?.refund?.entity;
      const orderId = String(paymentEntity?.order_id || refundEntity?.order_id || "");
      const paymentId = String(paymentEntity?.id || refundEntity?.payment_id || "");
      if (!orderId) {
        res.json({ ok: true, ignored: true });
        return;
      }
      if (event === "payment.captured" || event === "order.paid") {
        const result = await withSlotMutex(
          `verify:${orderId}`,
          () => paymentStore.verifyOrderPayment(env, {
            gatewayOrderId: orderId,
            gatewayPaymentId: paymentId,
            webhookEventId: eventId,
            viaWebhook: true
          })
        );
        res.json({ ok: true, result });
        return;
      }
      if (event === "payment.failed") {
        const result = paymentStore.verifyOrderPayment(env, {
          gatewayOrderId: orderId,
          gatewayPaymentId: paymentId,
          sandboxOutcome: "failed",
          webhookEventId: eventId,
          viaWebhook: false
        });
        res.json({ ok: true, failedRecorded: true, status: result.order?.status });
        return;
      }
      if (event === "refund.processed") {
        const order = paymentStore.markOrderRefunded(orderId, eventId);
        res.json({ ok: true, order });
        return;
      }
      res.json({ ok: true, event });
    } catch (err) {
      console.error("Error in POST /api/payments/razorpay/webhook:", err);
      res.status(500).json({ error: "Webhook processing failed." });
    }
  });
  app.get("/api/payments/reconcile", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Authentication required." });
        return;
      }
      const includeAll = req.query.scope === "admin" && (identity.email || "").toLowerCase() === OWNER_ADMIN_EMAIL;
      const orders = includeAll ? paymentStore.getAllOrders() : paymentStore.getUserOrders(identity.uid);
      res.json({ ok: true, orders });
    } catch (err) {
      console.error("Error in GET /api/payments/reconcile:", err);
      res.status(500).json({ error: "Failed to reconcile payment state." });
    }
  });
  app.post("/api/payments/tables/release-slot", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Authentication required." });
        return;
      }
      const bookingId = typeof req.body?.bookingId === "string" ? req.body.bookingId.trim() : "";
      const nextStatus = req.body?.nextStatus === "refunded" || req.body?.nextStatus === "refund_pending" ? req.body.nextStatus : "cancelled";
      if (bookingId) {
        paymentStore.releaseSlotOnCancelOrRefund(bookingId, nextStatus);
      }
      res.json({ ok: true });
    } catch (err) {
      console.error("Error in POST /api/payments/tables/release-slot:", err);
      res.status(500).json({ error: "Failed to update slot ledger." });
    }
  });
  app.post("/api/ids/mint", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({
          error: reason || "Authenticated Firebase ID token required to mint permanent IDs."
        });
        return;
      }
      const rawType = typeof req.body?.entityType === "string" ? req.body.entityType.trim() : "";
      if (rawType !== "user" && rawType !== "network" && rawType !== "crew") {
        res.status(400).json({ error: "entityType must be user, network, or crew." });
        return;
      }
      const code = generateCryptoUniqueId(rawType);
      const issuedAt = Date.now();
      const signature = crypto2.createHmac("sha256", SESSION_SIGNING_SECRET).update(`${rawType}:${code}:${identity.uid}:${issuedAt}`).digest("hex");
      res.json({
        ok: true,
        code,
        entityType: rawType,
        issuedByUid: identity.uid,
        issuedAt,
        signature
      });
    } catch (err) {
      console.error("Error in POST /api/ids/mint:", err);
      res.status(500).json({ error: "Server failed to generate permanent ID. Please retry." });
    }
  });
  function signBookingQrToken(payload) {
    const encoded = Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
    const sig = crypto2.createHmac("sha256", SESSION_SIGNING_SECRET).update(`TNQR1:${encoded}`).digest("base64url");
    return `TNQR1.${encoded}.${sig}`;
  }
  function verifyBookingQrToken(rawToken) {
    const trimmed = rawToken.trim();
    const parts = trimmed.split(".");
    if (parts.length !== 3 || parts[0] !== "TNQR1") {
      return { valid: false, reason: "Invalid QR token format." };
    }
    const [, encoded, sig] = parts;
    const expectedSig = crypto2.createHmac("sha256", SESSION_SIGNING_SECRET).update(`TNQR1:${encoded}`).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expectedSig);
    if (a.length !== b.length || !crypto2.timingSafeEqual(a, b)) {
      return { valid: false, reason: "QR signature verification failed (tampered or invalid QR)." };
    }
    try {
      const parsed = JSON.parse(
        Buffer.from(encoded, "base64url").toString("utf-8")
      );
      if (!parsed.bookingId || !parsed.eventId || !parsed.clubId) {
        return { valid: false, reason: "QR payload missing event or booking binding." };
      }
      if (!parsed.exp || parsed.exp <= Date.now()) {
        return { valid: false, reason: "Booking QR token has expired." };
      }
      return { valid: true, payload: parsed };
    } catch {
      return { valid: false, reason: "Corrupted QR payload." };
    }
  }
  app.post("/api/business/qr/issue", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ error: reason || "Authentication required to issue booking QR." });
        return;
      }
      const bookingId = typeof req.body?.bookingId === "string" ? req.body.bookingId.trim() : "";
      const bookingCode = typeof req.body?.bookingCode === "string" ? req.body.bookingCode.trim() : "";
      const eventId = typeof req.body?.eventId === "string" ? req.body.eventId.trim() : "";
      const clubId = typeof req.body?.clubId === "string" ? req.body.clubId.trim() : "";
      const eventDate = typeof req.body?.eventDate === "string" ? req.body.eventDate.trim() : "";
      if (!bookingId || !bookingCode || !eventId || !clubId) {
        res.status(400).json({ error: "bookingId, bookingCode, eventId, and clubId are required." });
        return;
      }
      const iat = Date.now();
      const exp = iat + 72 * 60 * 60 * 1e3;
      const qrToken = signBookingQrToken({
        bookingId,
        bookingCode,
        eventId,
        clubId,
        eventDate,
        issuedByUid: identity.uid,
        iat,
        exp
      });
      res.json({ ok: true, qrToken, qrIssuedAt: iat, expiresAt: exp });
    } catch (err) {
      console.error("Error in POST /api/business/qr/issue:", err);
      res.status(500).json({ error: "Failed to mint secure event QR token." });
    }
  });
  app.post("/api/business/qr/verify", async (req, res) => {
    try {
      const { identity, reason } = await resolveFirebaseBearerIdentity(req);
      if (!identity) {
        res.status(401).json({ valid: false, error: reason || "Authenticated gate session required." });
        return;
      }
      const qrToken = typeof req.body?.qrToken === "string" ? req.body.qrToken.trim() : "";
      const expectedEventId = typeof req.body?.expectedEventId === "string" ? req.body.expectedEventId.trim() : "";
      const expectedClubId = typeof req.body?.expectedClubId === "string" ? req.body.expectedClubId.trim() : "";
      if (!qrToken) {
        res.status(400).json({ valid: false, error: "Provide a booking QR token to verify." });
        return;
      }
      const verified = verifyBookingQrToken(qrToken);
      if (!verified.valid || !verified.payload) {
        res.status(400).json({ valid: false, error: verified.reason || "Invalid QR token." });
        return;
      }
      if (expectedEventId && verified.payload.eventId !== expectedEventId) {
        res.status(403).json({
          valid: false,
          error: `Wrong event pass: QR is for another event (${verified.payload.eventId}).`,
          payload: verified.payload
        });
        return;
      }
      if (expectedClubId && verified.payload.clubId !== expectedClubId) {
        res.status(403).json({
          valid: false,
          error: `Wrong club pass: QR is bound to another venue (${verified.payload.clubId}).`,
          payload: verified.payload
        });
        return;
      }
      res.json({ ok: true, valid: true, verifiedByUid: identity.uid, payload: verified.payload });
    } catch (err) {
      console.error("Error in POST /api/business/qr/verify:", err);
      res.status(500).json({ valid: false, error: "Server failed to verify booking QR." });
    }
  });
  app.get("/api/admin/status", (req, res) => {
    const clientKey = getClientKey(req);
    const lock = getLockoutState(clientKey);
    const envSet = Boolean(getEnvPasscode());
    const requiresInitialSetup = !envSet && !claimedPasscodeHash;
    res.json({
      requiresInitialSetup,
      mode: envSet ? "env" : claimedPasscodeHash ? "claimed" : "unclaimed",
      lockedOut: lock.lockedOut,
      retryAfterSeconds: lock.retryAfterSeconds,
      maxAttempts: MAX_FAILED_ATTEMPTS
    });
  });
  app.post("/api/admin/claim", async (req, res) => {
    const identity = await resolveCallerIdentity(req.body?.firebaseIdToken);
    if (!isOwnerIdentity(identity)) {
      res.status(403).json({
        error: "Access denied. TONIGHT OS is restricted to the main owner account."
      });
      return;
    }
    const envPass = getEnvPasscode();
    if (envPass || claimedPasscodeHash) {
      res.status(409).json({
        error: "Admin passcode is already configured. Enter the existing passcode to unlock."
      });
      return;
    }
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    if (passcode.length < 4 || passcode.length > 64) {
      res.status(400).json({ error: "Passcode must be between 4 and 64 characters." });
      return;
    }
    claimedPasscodeHash = hashPasscode(passcode);
    const session = signAdminSession(identity.uid, identity.email);
    res.json({
      ok: true,
      sessionToken: session.token,
      expiresAt: session.expiresAt,
      mode: "claimed"
    });
  });
  app.post("/api/admin/verify-passcode", async (req, res) => {
    const identity = await resolveCallerIdentity(req.body?.firebaseIdToken);
    if (!isOwnerIdentity(identity)) {
      res.status(403).json({
        error: "Access denied. TONIGHT OS is restricted to the main owner account."
      });
      return;
    }
    const clientKey = getClientKey(req);
    const lock = getLockoutState(clientKey);
    if (lock.lockedOut) {
      res.status(429).json({
        error: `Too many failed attempts. Try again in ${lock.retryAfterSeconds}s.`,
        lockedOut: true,
        retryAfterSeconds: lock.retryAfterSeconds
      });
      return;
    }
    const envSet = Boolean(getEnvPasscode());
    if (!envSet && !claimedPasscodeHash) {
      res.status(409).json({
        error: "Passcode has not been set yet. Complete first-run passcode setup first.",
        requiresInitialSetup: true
      });
      return;
    }
    const passcode = typeof req.body?.passcode === "string" ? req.body.passcode.trim() : "";
    if (!passcode || passcode.length > 64) {
      res.status(400).json({ error: "Enter a valid admin passcode." });
      return;
    }
    const valid = checkEffectivePasscode(passcode);
    if (!valid) {
      const state = recordFailedAttempt(clientKey);
      const remainingAttempts = Math.max(0, MAX_FAILED_ATTEMPTS - state.failures);
      res.status(state.lockedOut ? 429 : 401).json({
        error: state.lockedOut ? `Passcode locked for ${state.retryAfterSeconds}s due to failed attempts.` : `Incorrect passcode. ${remainingAttempts} attempt${remainingAttempts === 1 ? "" : "s"} remaining before lockout.`,
        lockedOut: state.lockedOut,
        retryAfterSeconds: state.retryAfterSeconds,
        remainingAttempts
      });
      return;
    }
    attemptMap.delete(clientKey);
    const session = signAdminSession(identity.uid, identity.email);
    res.json({
      ok: true,
      sessionToken: session.token,
      expiresAt: session.expiresAt,
      uid: identity.uid
    });
  });
  app.get("/api/admin/verify-session", (req, res) => {
    const session = verifyAdminSession(req.headers.authorization);
    if (!session || session.email.toLowerCase() !== OWNER_ADMIN_EMAIL) {
      res.status(401).json({ valid: false });
      return;
    }
    res.json({ valid: true, expiresAt: session.exp, uid: session.uid });
  });
  app.post("/api/admin/change-passcode", (req, res) => {
    const session = verifyAdminSession(req.headers.authorization);
    if (!session || session.email.toLowerCase() !== OWNER_ADMIN_EMAIL) {
      res.status(401).json({ error: "Active owner Super Admin session required." });
      return;
    }
    const clientKey = getClientKey(req);
    const lock = getLockoutState(clientKey);
    if (lock.lockedOut) {
      res.status(429).json({
        error: `Locked out for ${lock.retryAfterSeconds}s due to failed passcode attempts.`
      });
      return;
    }
    const currentPasscode = typeof req.body?.currentPasscode === "string" ? req.body.currentPasscode.trim() : "";
    const newPasscode = typeof req.body?.newPasscode === "string" ? req.body.newPasscode.trim() : "";
    if (!currentPasscode || !checkEffectivePasscode(currentPasscode)) {
      recordFailedAttempt(clientKey);
      res.status(401).json({ error: "Current passcode is incorrect." });
      return;
    }
    if (newPasscode.length < 6 || newPasscode.length > 64) {
      res.status(400).json({ error: "New passcode must be 6 to 64 characters." });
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
      note: getEnvPasscode() ? "Passcode rotated for the active server session. Update ADMIN_PASSCODE in Secrets to persist across restarts." : "Admin passcode updated cleanly on the server."
    });
  });
  app.post("/api/admin/logout", (req, res) => {
    const session = verifyAdminSession(req.headers.authorization);
    if (session?.jti) {
      revokedJtis.add(session.jti);
    }
    res.json({ ok: true });
  });
  if (!IS_PROD) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path2.join(distDir, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`TONIGHT server listening on port ${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start TONIGHT server:", err);
  process.exit(1);
});
export {
  generateCryptoUniqueId
};
