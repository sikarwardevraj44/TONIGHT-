import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { blockUserAccount, submitSafetyReport } from './nightlifeService';
import {
  DEFAULT_MEMBERSHIP_PLAN_CONFIG,
  FirstMoveRequest,
  MatchRecord,
  MembershipPlanConfig,
  Swipe,
  TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
  UserProfile,
  UserSubscription,
} from '../types';
import type { ServerOrderRecord } from './serverPaymentStore';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export interface GatewayStatusInfo {
  liveGatewayConfigured: boolean;
  hasRazorpayKeys: boolean;
  hasWebhookSecret: boolean;
  hasMerchantId: boolean;
  gatewayMode: 'razorpay_live' | 'razorpay_test' | 'dev_sandbox';
  sandboxEnabled: boolean;
  tonightSubscriptionUpi: string;
  tonightMerchantAccountId: string;
  missingRequirements: string[];
  razorpayKeyIdPublic: string;
  message: string;
}

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  return user.getIdToken();
}

export function isSubscriptionPlusActive(sub: UserSubscription | null, nowMs = Date.now()): boolean {
  if (!sub) return false;
  return sub.planId === 'plus' && sub.status === 'active' && Number(sub.currentPeriodEndMs || 0) > nowMs;
}

export function countTodaysLikes(swipes: Swipe[], nowMs = Date.now()): number {
  const startOfDay = new Date(nowMs);
  startOfDay.setHours(0, 0, 0, 0);
  const startMs = startOfDay.getTime();
  return swipes.filter((s) => {
    if (s.direction !== 'like') return false;
    const ms = s.createdAt ? s.createdAt.toMillis() : 0;
    return ms >= startMs;
  }).length;
}

export async function fetchGatewayStatus(): Promise<GatewayStatusInfo> {
  const res = await fetch('/api/payments/gateway-status');
  const data = (await res.json()) as GatewayStatusInfo;
  if (!res.ok) throw new Error('Failed to fetch payment gateway readiness status.');
  return data;
}

export async function reconcileUserSubscriptionsAndPayments(
  me: UserProfile,
  currentSub: UserSubscription | null,
  planConfig: MembershipPlanConfig
): Promise<void> {
  const nowMs = Date.now();

  // 1. Auto-downgrade expired PLUS subscription cleanly without touching user profile data
  if (
    currentSub &&
    currentSub.planId === 'plus' &&
    currentSub.status === 'active' &&
    currentSub.currentPeriodEndMs <= nowMs
  ) {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'userSubscriptions', me.uid), {
        planId: 'free',
        status: 'expired',
        autoRenew: false,
        updatedAt: serverTimestamp(),
      });
      if (me.subscriptionTier === 'plus') {
        batch.update(doc(db, 'users', me.uid), {
          subscriptionTier: 'free',
          incognitoMode: false,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } catch {
      // Non-fatal background reconcile
    }
  }

  // 2. Sync any server-verified async webhook payments for this user
  try {
    const token = await getIdToken();
    const res = await fetch('/api/payments/reconcile', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const json = (await res.json()) as { ok: boolean; orders?: ServerOrderRecord[] };
    const orders = json.orders || [];
    const paidSubOrder = orders.find(
      (o) =>
        o.purpose === 'tonight_plus_subscription' &&
        o.status === 'paid' &&
        o.serverEntToken &&
        (!currentSub || currentSub.lastPaymentTxId !== o.txId)
    );
    if (paidSubOrder) {
      await persistVerifiedSubscriptionOrder(me, planConfig, paidSubOrder);
    }
  } catch {
    // Non-fatal
  }
}

export async function createSubscriptionCheckoutOrder(
  me: UserProfile,
  planConfig: MembershipPlanConfig
): Promise<{
  order: ServerOrderRecord;
  gatewayKeyId: string;
  sandboxEnabled: boolean;
}> {
  const token = await getIdToken();
  const res = await fetch('/api/payments/subscription/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      amountInr: planConfig.plusPriceInr || DEFAULT_MEMBERSHIP_PLAN_CONFIG.plusPriceInr,
      billingCycleDays: planConfig.billingCycleDays || DEFAULT_MEMBERSHIP_PLAN_CONFIG.billingCycleDays,
      firstMoveCredits: planConfig.plusFirstMoveCredits ?? DEFAULT_MEMBERSHIP_PLAN_CONFIG.plusFirstMoveCredits,
      userName: me.name,
      userTonightId: me.tonightId || '',
      tonightSubscriptionUpi: planConfig.tonightSubscriptionUpi || TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
    }),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    order?: ServerOrderRecord;
    gatewayKeyId?: string;
    sandboxEnabled?: boolean;
  };
  if (!res.ok || !data.order) {
    throw new Error(data.error || 'Could not initiate TONIGHT PLUS payment order.');
  }
  return {
    order: data.order,
    gatewayKeyId: data.gatewayKeyId || '',
    sandboxEnabled: Boolean(data.sandboxEnabled),
  };
}

export async function persistVerifiedSubscriptionOrder(
  me: UserProfile,
  planConfig: MembershipPlanConfig,
  order: ServerOrderRecord
): Promise<void> {
  if (order.status !== 'paid' || !order.serverEntToken || !order.serverVerificationProof) {
    throw new Error('Subscription cannot be activated until server payment verification succeeds.');
  }
  const nowMs = Date.now();
  const cycleDays = Math.max(1, order.billingCycleDays || planConfig.billingCycleDays || 30);
  const periodEndMs = nowMs + cycleDays * 24 * 60 * 60 * 1000;
  const creditsGranted = order.firstMoveCredits || planConfig.plusFirstMoveCredits || 4;
  const txRef = doc(db, 'paymentTransactions', order.txId);
  const subRef = doc(db, 'userSubscriptions', me.uid);
  const userRef = doc(db, 'users', me.uid);
  const ledgerId = makeId('fml');
  const notifId = makeId('notif');

  const batch = writeBatch(db);
  batch.set(txRef, {
    id: order.txId,
    purpose: 'tonight_plus_subscription',
    userUid: me.uid,
    userName: me.name,
    userTonightId: me.tonightId || '',
    clubId: '',
    clubName: '',
    relatedEntityId: me.uid,
    relatedCode: 'PLUS',
    amountInr: order.amountInr,
    currency: 'INR',
    destinationScope: 'tonight_platform',
    destinationLabel: order.destinationLabel || 'TONIGHT Platform Membership',
    destinationUpi: order.destinationUpi || TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
    destinationAccountId: order.destinationAccountId || 'tonight_platform_upi',
    gatewayMode: order.gatewayMode,
    gatewayOrderId: order.gatewayOrderId,
    gatewayPaymentId: order.gatewayPaymentId,
    gatewaySignature: order.gatewaySignature,
    webhookEventId: order.webhookEventId || '',
    status: 'paid',
    failureReason: '',
    serverVerificationProof: order.serverVerificationProof,
    participantUids: [me.uid],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const existingSubSnap = await getDoc(subRef);
  const baseSubPayload = {
    uid: me.uid,
    userTonightId: me.tonightId || '',
    userName: me.name,
    planId: 'plus',
    status: 'active',
    amountInr: order.amountInr,
    autoRenew: true,
    currentPeriodStartMs: nowMs,
    currentPeriodEndMs: periodEndMs,
    firstMoveCreditsRemaining: creditsGranted,
    firstMoveCreditsGranted: creditsGranted,
    lastPaymentTxId: order.txId,
    gatewayReference: order.gatewayPaymentId || order.gatewayOrderId,
    paymentDestinationUpi: order.destinationUpi || TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
    serverEntToken: order.serverEntToken,
    manualGrantReason: '',
    grantedByUid: '',
    updatedAt: serverTimestamp(),
  };
  if (!existingSubSnap.exists()) {
    batch.set(subRef, { ...baseSubPayload, createdAt: serverTimestamp() });
  } else {
    batch.update(subRef, baseSubPayload);
  }

  batch.set(doc(db, 'firstMoveLedger', ledgerId), {
    id: ledgerId,
    uid: me.uid,
    action: 'grant_cycle',
    delta: creditsGranted,
    balanceAfter: creditsGranted,
    relatedId: order.txId,
    reason: `TONIGHT PLUS ${cycleDays}-day billing cycle activated`,
    actorUid: me.uid,
    createdAt: serverTimestamp(),
  });

  batch.update(userRef, {
    subscriptionTier: 'plus',
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: me.uid,
    type: 'subscription',
    title: 'TONIGHT PLUS Activated',
    body: `Your membership is active with ${creditsGranted} First Move credits and all premium perks unlocked.`,
    relatedId: order.txId,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `userSubscriptions/${me.uid}`);
  }
}

export async function verifyAndActivateSubscription(
  me: UserProfile,
  planConfig: MembershipPlanConfig,
  params: {
    gatewayOrderId: string;
    gatewayPaymentId?: string;
    gatewaySignature?: string;
    sandboxChallengeToken?: string;
    sandboxOutcome?: 'success' | 'failed' | 'pending';
  }
): Promise<ServerOrderRecord> {
  const token = await getIdToken();
  const res = await fetch('/api/payments/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });
  const json = (await res.json()) as {
    ok?: boolean;
    error?: string;
    order?: ServerOrderRecord;
  };
  if (!res.ok || !json.order || json.order.status !== 'paid') {
    throw new Error(json.error || 'Payment could not be verified.');
  }
  await persistVerifiedSubscriptionOrder(me, planConfig, json.order);
  return json.order;
}

export async function cancelMySubscription(me: UserProfile, sub: UserSubscription): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'userSubscriptions', me.uid), {
      planId: 'free',
      status: 'cancelled',
      autoRenew: false,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', me.uid), {
      subscriptionTier: 'free',
      incognitoMode: false,
      updatedAt: serverTimestamp(),
    });
    const notifId = makeId('notif');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: me.uid,
      type: 'subscription',
      title: 'TONIGHT PLUS Cancelled',
      body: `Auto-renewal stopped for subscription ${sub.lastPaymentTxId || 'PLUS'}. You are back on TONIGHT FREE.`,
      relatedId: sub.lastPaymentTxId || me.uid,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `userSubscriptions/${me.uid}`);
  }
}

export async function rewindPreviousSwipe(
  me: UserProfile,
  mySwipes: Swipe[],
  existingMatches: MatchRecord[]
): Promise<Swipe> {
  if (mySwipes.length === 0) {
    throw new Error('No previous swipe available to rewind.');
  }
  const sorted = [...mySwipes].sort(
    (a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0)
  );
  const latest = sorted[0];
  const matchedWithTarget = existingMatches.some((m) => m.participants.includes(latest.toUid));
  if (matchedWithTarget) {
    throw new Error('Your last swipe resulted in a mutual match and cannot be rewound.');
  }
  try {
    await deleteDoc(doc(db, 'swipes', latest.id));
    return latest;
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `swipes/${latest.id}`);
    throw err;
  }
}

export async function updatePlusPrivacyOrTravel(
  me: UserProfile,
  updates: { incognitoMode?: boolean; travelCity?: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', me.uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${me.uid}`);
  }
}

export async function activateWeeklySpotlight(
  me: UserProfile,
  planConfig: MembershipPlanConfig
): Promise<number> {
  const nowMs = Date.now();
  const cooldownDays = planConfig.spotlightCooldownDays || 7;
  const durationHours = planConfig.spotlightDurationHours || 24;
  const lastMs = me.spotlightLastUsedAt ? me.spotlightLastUsedAt.toMillis() : 0;
  const cooldownMs = cooldownDays * 24 * 60 * 60 * 1000;
  if (lastMs && nowMs - lastMs < cooldownMs) {
    const daysLeft = Math.ceil((cooldownMs - (nowMs - lastMs)) / (24 * 60 * 60 * 1000));
    throw new Error(`Weekly Spotlight recharges in ${daysLeft} day${daysLeft === 1 ? '' : 's'}.`);
  }
  const expiresMs = nowMs + durationHours * 60 * 60 * 1000;
  try {
    await updateDoc(doc(db, 'users', me.uid), {
      spotlightExpiresAt: Timestamp.fromMillis(expiresMs),
      spotlightLastUsedAt: Timestamp.fromMillis(nowMs),
      updatedAt: serverTimestamp(),
    });
    return expiresMs;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${me.uid}`);
    return expiresMs;
  }
}

// ============================================================================
// FIRST MOVE — PLUS Introductory Messaging (1 Credit -> 24h Unlock On Reply)
// ============================================================================

export async function sendFirstMoveRequest(params: {
  me: UserProfile;
  recipient: UserProfile;
  introMessage: string;
  mySub: UserSubscription | null;
  existingOutgoing: FirstMoveRequest[];
}): Promise<FirstMoveRequest> {
  const { me, recipient, introMessage, mySub, existingOutgoing } = params;
  const cleanMsg = introMessage.trim().slice(0, 500);
  if (!cleanMsg) {
    throw new Error('Write an introductory message first.');
  }
  if (!isSubscriptionPlusActive(mySub) || !mySub) {
    throw new Error('FIRST MOVE requires an active TONIGHT PLUS membership.');
  }
  if ((mySub.firstMoveCreditsRemaining || 0) < 1) {
    throw new Error('You have 0 First Move credits left for this monthly cycle.');
  }
  if (recipient.uid === me.uid) {
    throw new Error('You cannot send a First Move to yourself.');
  }

  const duplicate = existingOutgoing.find(
    (r) => r.recipientUid === recipient.uid && (r.status === 'pending' || r.status === 'replied')
  );
  if (duplicate) {
    throw new Error(
      duplicate.status === 'pending'
        ? `You already have a pending First Move to ${recipient.name}. Unsolicited follow-ups are blocked until they reply.`
        : `You already have an active First Move conversation with ${recipient.name}.`
    );
  }

  const reqId = `fm_${me.uid}_${recipient.uid}`.slice(0, 120);
  const existingSnap = await getDoc(doc(db, 'firstMoveRequests', reqId));
  if (existingSnap.exists()) {
    const existingData = existingSnap.data() as FirstMoveRequest;
    if (existingData.status === 'pending' || existingData.status === 'replied') {
      throw new Error('You already sent a First Move request to this profile.');
    }
  }

  const chatId = `fmchat_${me.uid}_${recipient.uid}`.slice(0, 140);
  const ledgerId = makeId('fml');
  const notifId = makeId('notif');
  const pendingExpiry = Timestamp.fromMillis(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const nextCredits = Math.max(0, mySub.firstMoveCreditsRemaining - 1);

  try {
    const batch = writeBatch(db);
    // Deduct exactly 1 credit atomically with request creation
    batch.update(doc(db, 'userSubscriptions', me.uid), {
      firstMoveCreditsRemaining: nextCredits,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'firstMoveLedger', ledgerId), {
      id: ledgerId,
      uid: me.uid,
      action: 'spend_intro',
      delta: -1,
      balanceAfter: nextCredits,
      relatedId: reqId,
      reason: `First Move intro sent to ${recipient.name}`,
      actorUid: me.uid,
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'firstMoveRequests', reqId), {
      id: reqId,
      senderUid: me.uid,
      senderTonightId: me.tonightId || '',
      senderName: me.name,
      senderPhotoUrl: me.primaryPhotoUrl || '',
      recipientUid: recipient.uid,
      recipientTonightId: recipient.tonightId || '',
      recipientName: recipient.name,
      recipientPhotoUrl: recipient.primaryPhotoUrl || '',
      introMessage: cleanMsg,
      chatId,
      creditCost: 1,
      status: 'pending',
      replyMessage: '',
      repliedAtMs: 0,
      chatExpiresAtMs: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'temporaryChats', chatId), {
      id: chatId,
      kind: 'first_move',
      title: `First Move · ${me.name}`,
      initiatedByUid: me.uid,
      recipientUid: recipient.uid,
      participantUids: [me.uid, recipient.uid],
      participantNames: { [me.uid]: me.name, [recipient.uid]: recipient.name },
      participantPhotos: {
        [me.uid]: me.primaryPhotoUrl || '',
        [recipient.uid]: recipient.primaryPhotoUrl || '',
      },
      participantTonightIds: {
        [me.uid]: me.tonightId || '',
        [recipient.uid]: recipient.tonightId || '',
      },
      crowdGroupId: '',
      crowdGroupTitle: '',
      acceptedMemberCount: 2,
      selectedClubId: recipient.selectedClubId || '',
      selectedClubName: recipient.selectedClubName || '',
      selectedEventId: '',
      selectedEventTitle: '',
      promoterUid: '',
      promoterTonightId: '',
      promoterName: '',
      bookingId: '',
      bookingCode: '',
      assignmentStatus: '',
      sharedWhatsapp: '',
      whatsappSharedByUid: '',
      firstMoveRequestId: reqId,
      firstMoveIntroText: cleanMsg,
      status: 'pending',
      messageCount: 0,
      lastSenderUid: me.uid,
      lastSenderName: me.name,
      lastMessageAt: null,
      createdAt: serverTimestamp(),
      acceptedAt: null,
      expiresAt: pendingExpiry,
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: recipient.uid,
      type: 'first_move',
      title: `${me.name} made the First Move`,
      body: cleanMsg.slice(0, 140),
      relatedId: reqId,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      id: reqId,
      senderUid: me.uid,
      senderTonightId: me.tonightId || '',
      senderName: me.name,
      senderPhotoUrl: me.primaryPhotoUrl || '',
      recipientUid: recipient.uid,
      recipientTonightId: recipient.tonightId || '',
      recipientName: recipient.name,
      recipientPhotoUrl: recipient.primaryPhotoUrl || '',
      introMessage: cleanMsg,
      chatId,
      creditCost: 1,
      status: 'pending',
      replyMessage: '',
      repliedAtMs: 0,
      chatExpiresAtMs: 0,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `firstMoveRequests/${reqId}`);
    throw err;
  }
}

export async function replyToFirstMoveRequest(params: {
  me: UserProfile;
  req: FirstMoveRequest;
  replyText: string;
}): Promise<void> {
  const { me, req, replyText } = params;
  const cleanReply = replyText.trim().slice(0, 500);
  if (!cleanReply) throw new Error('Enter a reply message to open the 24-hour chat.');
  if (req.recipientUid !== me.uid || req.status !== 'pending') {
    throw new Error('Only the pending recipient can unlock this First Move chat.');
  }

  const nowMs = Date.now();
  const expiresMs = nowMs + 24 * 60 * 60 * 1000;
  const expiresTs = Timestamp.fromMillis(expiresMs);
  const msgIntroId = makeId('msg');
  const msgReplyId = makeId('msg');
  const notifId = makeId('notif');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'firstMoveRequests', req.id), {
      status: 'replied',
      replyMessage: cleanReply,
      repliedAtMs: nowMs,
      chatExpiresAtMs: expiresMs,
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'temporaryChats', req.chatId), {
      status: 'accepted',
      acceptedAt: serverTimestamp(),
      expiresAt: expiresTs,
      messageCount: 2,
      lastSenderUid: me.uid,
      lastSenderName: me.name,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'temporaryChats', req.chatId, 'messages', msgIntroId), {
      id: msgIntroId,
      chatId: req.chatId,
      senderUid: req.senderUid,
      senderName: req.senderName,
      senderTonightId: req.senderTonightId,
      text: req.introMessage,
      messageType: 'text',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'temporaryChats', req.chatId, 'messages', msgReplyId), {
      id: msgReplyId,
      chatId: req.chatId,
      senderUid: me.uid,
      senderName: me.name,
      senderTonightId: me.tonightId || '',
      text: cleanReply,
      messageType: 'text',
      createdAt: serverTimestamp(),
    });

    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: req.senderUid,
      type: 'first_move',
      title: `${me.name} replied to your First Move!`,
      body: '24-hour conversation is now unlocked.',
      relatedId: req.id,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `firstMoveRequests/${req.id}`);
  }
}

export async function ignoreFirstMoveRequest(me: UserProfile, req: FirstMoveRequest): Promise<void> {
  if (req.recipientUid !== me.uid) return;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'firstMoveRequests', req.id), {
      status: 'ignored',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'temporaryChats', req.chatId), {
      status: 'declined',
      acceptedAt: null,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `firstMoveRequests/${req.id}`);
  }
}

export async function blockOrReportFirstMoveRequest(params: {
  me: UserProfile;
  req: FirstMoveRequest;
  mode: 'block' | 'report';
  reason?: string;
  blockedUserIds: string[];
}): Promise<void> {
  const { me, req, mode, reason, blockedUserIds } = params;
  await blockUserAccount(me.uid, req.senderUid, blockedUserIds);
  if (mode === 'report') {
    await submitSafetyReport(
      me.uid,
      req.senderUid,
      'user',
      req.id,
      reason || 'Unsolicited or inappropriate First Move',
      req.introMessage
    );
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'firstMoveRequests', req.id), {
      status: mode === 'report' ? 'reported' : 'blocked',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'temporaryChats', req.chatId), {
      status: 'declined',
      acceptedAt: null,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `firstMoveRequests/${req.id}`);
  }
}

// ============================================================================
// ADMIN PORTAL MEMBERSHIP & PLAN MANAGEMENT
// ============================================================================

export async function adminSaveMembershipPlanConfig(
  adminUid: string,
  config: Omit<MembershipPlanConfig, 'updatedAt' | 'updatedByUid'>
): Promise<void> {
  try {
    await setDoc(doc(db, 'membershipPlans', 'global'), {
      ...config,
      id: 'global',
      updatedByUid: adminUid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'membershipPlans/global');
  }
}

export async function adminGrantOrRevokeSubscription(params: {
  adminUid: string;
  targetUser: UserProfile;
  action: 'grant' | 'revoke';
  days?: number;
  credits?: number;
  reason: string;
}): Promise<void> {
  const { adminUid, targetUser, action, days = 30, credits = 4, reason } = params;
  const nowMs = Date.now();
  const subRef = doc(db, 'userSubscriptions', targetUser.uid);
  const userRef = doc(db, 'users', targetUser.uid);
  const existing = await getDoc(subRef);

  const ledgerId = makeId('fml');
  const notifId = makeId('notif');
  const batch = writeBatch(db);

  if (action === 'grant') {
    const endMs = nowMs + Math.max(1, days) * 24 * 60 * 60 * 1000;
    const payload = {
      uid: targetUser.uid,
      userTonightId: targetUser.tonightId || '',
      userName: targetUser.name,
      planId: 'plus',
      status: 'active',
      amountInr: 0,
      autoRenew: false,
      currentPeriodStartMs: nowMs,
      currentPeriodEndMs: endMs,
      firstMoveCreditsRemaining: credits,
      firstMoveCreditsGranted: credits,
      lastPaymentTxId: `admin_grant_${nowMs}`,
      gatewayReference: 'admin_manual_grant',
      paymentDestinationUpi: '',
      serverEntToken: `TN_SUB1.admin_${nowMs}`,
      manualGrantReason: reason.trim() || 'Granted by TONIGHT OS admin',
      grantedByUid: adminUid,
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      batch.set(subRef, { ...payload, createdAt: serverTimestamp() });
    } else {
      batch.update(subRef, payload);
    }
    batch.update(userRef, {
      subscriptionTier: 'plus',
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'firstMoveLedger', ledgerId), {
      id: ledgerId,
      uid: targetUser.uid,
      action: 'admin_adjust',
      delta: credits,
      balanceAfter: credits,
      relatedId: adminUid,
      reason: `Admin granted TONIGHT PLUS: ${reason}`,
      actorUid: adminUid,
      createdAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: targetUser.uid,
      type: 'subscription',
      title: 'TONIGHT PLUS Granted',
      body: `TONIGHT Operations granted ${days} days of TONIGHT PLUS with ${credits} First Move credits.`,
      relatedId: targetUser.uid,
      read: false,
      createdAt: serverTimestamp(),
    });
  } else {
    if (existing.exists()) {
      batch.update(subRef, {
        planId: 'free',
        status: 'revoked',
        autoRenew: false,
        manualGrantReason: reason.trim() || 'Revoked by TONIGHT OS admin',
        grantedByUid: adminUid,
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(userRef, {
      subscriptionTier: 'free',
      incognitoMode: false,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: targetUser.uid,
      type: 'subscription',
      title: 'TONIGHT PLUS Ended',
      body: `Your TONIGHT PLUS membership status was updated by Operations: ${reason || 'Revoked'}.`,
      relatedId: targetUser.uid,
      read: false,
      createdAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `userSubscriptions/${targetUser.uid}`);
  }
}

export async function adminAdjustFirstMoveCredits(params: {
  adminUid: string;
  sub: UserSubscription;
  delta: number;
  reason: string;
}): Promise<void> {
  const { adminUid, sub, delta, reason } = params;
  const nextBalance = Math.max(0, Math.min(200, (sub.firstMoveCreditsRemaining || 0) + delta));
  const ledgerId = makeId('fml');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'userSubscriptions', sub.uid), {
      firstMoveCreditsRemaining: nextBalance,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'firstMoveLedger', ledgerId), {
      id: ledgerId,
      uid: sub.uid,
      action: 'admin_adjust',
      delta,
      balanceAfter: nextBalance,
      relatedId: sub.uid,
      reason: reason.trim() || 'Manual credit adjustment',
      actorUid: adminUid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `userSubscriptions/${sub.uid}`);
  }
}

export async function loadUsersWhoLikedMe(myUid: string): Promise<Swipe[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'swipes'),
        where('toUid', '==', myUid),
        where('direction', '==', 'like')
      )
    );
    return snap.docs.map((d) => d.data() as Swipe);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'swipes');
    return [];
  }
}
