import {
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  computeSlotAvailability,
  isClubBookingRefundEligible,
  TONIGHT_PLATFORM_UPI,
  validateClubPaymentRouting,
} from './paymentEngine';
import {
  Club,
  ClubPaymentConfig,
  TableBooking,
  TableBookingPriceBreakdown,
  TableBookingStatus,
  TableCategory,
  TableHold,
  TableRefundRecord,
  UserProfile,
} from '../types';
import type { ServerHoldRecord, ServerOrderRecord } from './serverPaymentStore';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

async function getIdToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required.');
  return user.getIdToken();
}

export function getLiveSlotRemainingUnits(params: {
  table: TableCategory;
  bookingDate: string;
  timeSlot: string;
  bookings: TableBooking[];
  holds: TableHold[];
  nowMs?: number;
}) {
  const now = params.nowMs ?? Date.now();
  const activeBookedCount = params.bookings.filter(
    (b) =>
      b.tableCategoryId === params.table.id &&
      b.bookingDate === params.bookingDate &&
      b.timeSlot === params.timeSlot &&
      ['confirmed', 'payment_successful', 'completed'].includes(b.status)
  ).length;

  const activeHoldCount = params.holds.filter(
    (h) =>
      h.tableCategoryId === params.table.id &&
      h.bookingDate === params.bookingDate &&
      h.timeSlot === params.timeSlot &&
      h.status === 'active' &&
      h.expiresAtMs > now
  ).length;

  return {
    ...computeSlotAvailability({
      totalUnitsPerSlot: params.table.totalUnitsPerSlot,
      blockedDates: params.table.blockedDates,
      blockedSlots: params.table.blockedSlots,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      activeBookedCount,
      activeHoldCount,
    }),
    activeBookedCount,
    activeHoldCount,
  };
}

export async function acquireTableCheckoutHold(params: {
  table: TableCategory;
  bookingDate: string;
  timeSlot: string;
  externalConfirmedCount: number;
  holdDurationMinutes: number;
}): Promise<ServerHoldRecord> {
  const token = await getIdToken();
  const res = await fetch('/api/tables/holds/create', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      clubId: params.table.clubId,
      tableCategoryId: params.table.id,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      totalUnitsPerSlot: params.table.totalUnitsPerSlot,
      externalConfirmedCount: params.externalConfirmedCount,
      holdDurationMinutes: params.holdDurationMinutes,
      blockedDates: params.table.blockedDates || [],
      blockedSlots: params.table.blockedSlots || [],
    }),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string; hold?: ServerHoldRecord };
  if (!res.ok || !data.hold) {
    throw new Error(data.error || 'Could not hold this table slot. It may have just sold out.');
  }
  const hold = data.hold;
  // Mirror active hold doc in Firestore for live slot counts across users
  try {
    await setDoc(doc(db, 'tableHolds', hold.id), {
      id: hold.id,
      clubId: hold.clubId,
      tableCategoryId: hold.tableCategoryId,
      bookingDate: hold.bookingDate,
      timeSlot: hold.timeSlot,
      userUid: hold.userUid,
      status: 'active',
      serverHoldToken: hold.serverHoldToken,
      expiresAtMs: hold.expiresAtMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Server hold still authoritative even if non-blocking mirror lags
  }
  return hold;
}

export async function releaseTableCheckoutHold(holdId: string): Promise<void> {
  if (!holdId) return;
  try {
    const token = await getIdToken();
    await fetch('/api/tables/holds/release', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ holdId }),
    });
    await updateDoc(doc(db, 'tableHolds', holdId), {
      status: 'released',
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking release
  }
}

export async function createDirectClubTableOrder(params: {
  me: UserProfile;
  holdId: string;
  club: Club;
  table: TableCategory;
  clubPaymentConfig: ClubPaymentConfig | undefined;
  bookingDate: string;
  timeSlot: string;
  guestCount: number;
}): Promise<{
  order: ServerOrderRecord;
  priceBreakdown: TableBookingPriceBreakdown;
  gatewayKeyId: string;
  sandboxEnabled: boolean;
}> {
  const routingCheck = validateClubPaymentRouting(params.clubPaymentConfig);
  if (!routingCheck.valid || !params.clubPaymentConfig) {
    throw new Error(routingCheck.reason || 'Club merchant payment account is not verified.');
  }

  const token = await getIdToken();
  const res = await fetch('/api/payments/table-booking/create-order', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      holdId: params.holdId,
      clubId: params.club.id,
      clubName: params.club.name,
      tableCategoryId: params.table.id,
      bookingDate: params.bookingDate,
      timeSlot: params.timeSlot,
      guestCount: params.guestCount,
      totalUnitsPerSlot: params.table.totalUnitsPerSlot,
      blockedDates: params.table.blockedDates || [],
      blockedSlots: params.table.blockedSlots || [],
      userName: params.me.name,
      userTonightId: params.me.tonightId || '',
      pricingInput: {
        pricingModel: params.table.pricingModel,
        fixedPriceInr: params.table.fixedPriceInr,
        minimumSpendInr: params.table.minimumSpendInr,
        coverChargeInr: params.table.coverChargeInr,
        depositInr: params.table.depositInr,
        convenienceFeeInr: params.table.convenienceFeeInr,
        taxPercent: params.table.taxPercent,
      },
      clubPaymentConfig: {
        clubId: params.clubPaymentConfig.clubId,
        clubName: params.clubPaymentConfig.clubName,
        merchantDisplayName: params.clubPaymentConfig.merchantDisplayName,
        upiId: params.clubPaymentConfig.upiId,
        gatewayAccountId: params.clubPaymentConfig.gatewayAccountId,
        verificationStatus: params.clubPaymentConfig.verificationStatus,
        isActive: params.clubPaymentConfig.isActive,
      },
    }),
  });

  const json = (await res.json()) as {
    ok?: boolean;
    error?: string;
    order?: ServerOrderRecord;
    priceBreakdown?: TableBookingPriceBreakdown;
    gatewayKeyId?: string;
    sandboxEnabled?: boolean;
  };
  if (!res.ok || !json.order || !json.priceBreakdown) {
    throw new Error(json.error || 'Could not create direct-to-club payment order.');
  }
  return {
    order: json.order,
    priceBreakdown: json.priceBreakdown,
    gatewayKeyId: json.gatewayKeyId || '',
    sandboxEnabled: Boolean(json.sandboxEnabled),
  };
}

export async function verifyAndConfirmTableBooking(params: {
  me: UserProfile;
  club: Club;
  table: TableCategory;
  holdId: string;
  order: ServerOrderRecord;
  priceBreakdown: TableBookingPriceBreakdown;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  specialRequests: string;
  verifyPayload: {
    gatewayPaymentId?: string;
    gatewaySignature?: string;
    sandboxChallengeToken?: string;
    sandboxOutcome?: 'success' | 'failed' | 'pending';
  };
}): Promise<{ booking: TableBooking; refundRequired: boolean }> {
  const token = await getIdToken();
  const res = await fetch('/api/payments/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      gatewayOrderId: params.order.gatewayOrderId,
      ...params.verifyPayload,
    }),
  });

  const json = (await res.json()) as {
    ok?: boolean;
    error?: string;
    order?: ServerOrderRecord;
    refundRequired?: boolean;
  };

  if (!res.ok || !json.order) {
    throw new Error(json.error || 'Table payment could not be verified.');
  }

  const verifiedOrder = json.order;
  const refundRequired = Boolean(json.refundRequired || verifiedOrder.inventoryException);
  const bookingStatus: TableBookingStatus = refundRequired ? 'refund_pending' : 'confirmed';
  const paymentStatus = refundRequired ? 'refund_pending' : 'paid';
  const nowIso = new Date().toISOString();

  const statusHistory = [
    {
      status: 'payment_successful' as TableBookingStatus,
      actorUid: params.me.uid,
      actorRole: 'customer',
      note: `Direct-to-club payment verified (${verifiedOrder.destinationLabel} · ${verifiedOrder.destinationUpi}).`,
      atIso: nowIso,
    },
    {
      status: bookingStatus,
      actorUid: 'system',
      actorRole: 'system',
      note: refundRequired
        ? verifiedOrder.inventoryExceptionReason
        : `Confirmed for ${params.table.name} on ${verifiedOrder.bookingDate} at ${verifiedOrder.timeSlot}.`,
      atIso: nowIso,
    },
  ];

  const batch = writeBatch(db);
  batch.set(doc(db, 'paymentTransactions', verifiedOrder.txId), {
    id: verifiedOrder.txId,
    purpose: 'club_table_booking',
    userUid: params.me.uid,
    userName: params.customerName || params.me.name,
    userTonightId: params.me.tonightId || '',
    clubId: params.club.id,
    clubName: params.club.name,
    relatedEntityId: verifiedOrder.relatedEntityId,
    relatedCode: verifiedOrder.relatedCode,
    amountInr: verifiedOrder.amountInr,
    currency: 'INR',
    destinationScope: 'club_merchant',
    destinationLabel: verifiedOrder.destinationLabel,
    destinationUpi: verifiedOrder.destinationUpi,
    destinationAccountId: verifiedOrder.destinationAccountId,
    gatewayMode: verifiedOrder.gatewayMode,
    gatewayOrderId: verifiedOrder.gatewayOrderId,
    gatewayPaymentId: verifiedOrder.gatewayPaymentId,
    gatewaySignature: verifiedOrder.gatewaySignature,
    webhookEventId: verifiedOrder.webhookEventId || '',
    status: paymentStatus,
    failureReason: '',
    serverVerificationProof: verifiedOrder.serverVerificationProof,
    participantUids: [params.me.uid, ...(params.club.ownerStaffUids || [])],
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const bookingPayload = {
    id: verifiedOrder.relatedEntityId,
    bookingCode: verifiedOrder.relatedCode,
    clubId: params.club.id,
    clubName: params.club.name,
    clubCity: params.club.city,
    tableCategoryId: params.table.id,
    tableName: params.table.name,
    categoryType: params.table.categoryType,
    bookingDate: verifiedOrder.bookingDate,
    timeSlot: verifiedOrder.timeSlot,
    guestCount: verifiedOrder.guestCount,
    customerUid: params.me.uid,
    customerTonightId: params.me.tonightId || '',
    customerName: params.customerName.trim().slice(0, 80) || params.me.name,
    customerPhone: params.customerPhone.trim().slice(0, 32),
    customerEmail: params.customerEmail.trim().slice(0, 160),
    specialRequests: params.specialRequests.trim().slice(0, 400),
    holdId: params.holdId,
    status: bookingStatus,
    paymentStatus,
    paymentTxId: verifiedOrder.txId,
    gatewayOrderId: verifiedOrder.gatewayOrderId,
    gatewayPaymentId: verifiedOrder.gatewayPaymentId,
    paymentDestinationLabel: verifiedOrder.destinationLabel,
    paymentDestinationUpi: verifiedOrder.destinationUpi,
    paymentDestinationAccountId: verifiedOrder.destinationAccountId,
    priceBreakdown: params.priceBreakdown,
    amountPaidInr: verifiedOrder.amountInr,
    inventoryException: refundRequired,
    inventoryExceptionReason: verifiedOrder.inventoryExceptionReason || '',
    isNewAdminHighlight: true,
    cancellationReason: '',
    cancelledByUid: '',
    refundStatus: refundRequired ? 'requested' : 'none',
    refundAmountInr: refundRequired ? verifiedOrder.amountInr : 0,
    serverBookingProof: verifiedOrder.serverBookingProof,
    statusHistory,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  batch.set(doc(db, 'tableBookings', verifiedOrder.relatedEntityId), bookingPayload);

  if (params.holdId) {
    batch.update(doc(db, 'tableHolds', params.holdId), {
      status: refundRequired ? 'expired' : 'converted',
      updatedAt: serverTimestamp(),
    });
  }

  if (refundRequired) {
    const refundId = makeId('tref');
    batch.set(doc(db, 'tableRefunds', refundId), {
      id: refundId,
      bookingId: verifiedOrder.relatedEntityId,
      bookingCode: verifiedOrder.relatedCode,
      clubId: params.club.id,
      clubName: params.club.name,
      customerUid: params.me.uid,
      customerName: params.customerName || params.me.name,
      paymentTxId: verifiedOrder.txId,
      gatewayPaymentId: verifiedOrder.gatewayPaymentId,
      amountInr: verifiedOrder.amountInr,
      reason: verifiedOrder.inventoryExceptionReason || 'Late-payment slot conflict after checkout hold expired.',
      triggerType: 'late_payment_collision',
      status: 'pending',
      gatewayRefundId: '',
      processedByUid: '',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const notifId = makeId('notif');
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: params.me.uid,
    type: refundRequired ? 'refund' : 'table_booking',
    title: refundRequired
      ? `Slot Sold Out · Refund Queued (${verifiedOrder.relatedCode})`
      : `Table Confirmed · ${params.club.name} (${verifiedOrder.relatedCode})`,
    body: refundRequired
      ? `Hold expired before settlement and the last table sold out. ₹${verifiedOrder.amountInr} is queued for refund.`
      : `${params.table.name} for ${verifiedOrder.guestCount} guests on ${verifiedOrder.bookingDate} at ${verifiedOrder.timeSlot}.`,
    relatedId: verifiedOrder.relatedEntityId,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tableBookings/${verifiedOrder.relatedEntityId}`);
  }

  return {
    booking: bookingPayload as unknown as TableBooking,
    refundRequired,
  };
}

export async function requestCustomerTableCancellation(params: {
  me: UserProfile;
  booking: TableBooking;
  table: TableCategory | undefined;
  reason: string;
}): Promise<{ refundPercent: number; refundAmountInr: number; summary: string }> {
  const { me, booking, table, reason } = params;
  if (booking.customerUid !== me.uid) {
    throw new Error('You can only cancel your own table bookings.');
  }
  if (!['confirmed', 'payment_successful', 'pending_payment'].includes(booking.status)) {
    throw new Error('This booking cannot be cancelled in its current status.');
  }

  const policy = isClubBookingRefundEligible(
    booking.bookingDate,
    table?.cancellationPolicy || ''
  );
  const refundAmount = policy.eligibleForAutoRefund
    ? Math.round((booking.amountPaidInr * policy.refundPercent) / 100)
    : 0;
  const nextStatus: TableBookingStatus = refundAmount > 0 ? 'refund_pending' : 'cancelled';
  const nextPaymentStatus = refundAmount > 0 ? 'refund_pending' : booking.paymentStatus;
  const nowIso = new Date().toISOString();

  const token = await getIdToken();
  await fetch('/api/payments/tables/release-slot', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      bookingId: booking.id,
      nextStatus: refundAmount > 0 ? 'refund_pending' : 'cancelled',
    }),
  }).catch(() => {});

  const batch = writeBatch(db);
  batch.update(doc(db, 'tableBookings', booking.id), {
    status: nextStatus,
    paymentStatus: nextPaymentStatus,
    cancellationReason: reason.trim().slice(0, 300) || 'Cancelled by guest',
    cancelledByUid: me.uid,
    refundStatus: refundAmount > 0 ? 'requested' : 'none',
    refundAmountInr: refundAmount,
    statusHistory: [
      ...(booking.statusHistory || []),
      {
        status: nextStatus,
        actorUid: me.uid,
        actorRole: 'customer',
        note: `${reason.trim() || 'Guest cancelled'} · ${policy.summary}`,
        atIso: nowIso,
      },
    ],
    updatedAt: serverTimestamp(),
  });

  if (booking.amountPaidInr > 0) {
    const refundId = makeId('tref');
    batch.set(doc(db, 'tableRefunds', refundId), {
      id: refundId,
      bookingId: booking.id,
      bookingCode: booking.bookingCode,
      clubId: booking.clubId,
      clubName: booking.clubName,
      customerUid: me.uid,
      customerName: booking.customerName,
      paymentTxId: booking.paymentTxId,
      gatewayPaymentId: booking.gatewayPaymentId,
      amountInr: refundAmount,
      reason: `${reason.trim() || 'Guest cancellation'} (${policy.summary})`,
      triggerType: 'user_cancellation',
      status: refundAmount > 0 ? 'pending' : 'rejected',
      gatewayRefundId: '',
      processedByUid: '',
      adminNote: policy.summary,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const notifId = makeId('notif');
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: me.uid,
    type: refundAmount > 0 ? 'refund' : 'table_booking',
    title: `Table Booking Cancelled (${booking.bookingCode})`,
    body: refundAmount > 0 ? `Refund of ₹${refundAmount} submitted for club review.` : policy.summary,
    relatedId: booking.id,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tableBookings/${booking.id}`);
  }

  return {
    refundPercent: policy.refundPercent,
    refundAmountInr: refundAmount,
    summary: policy.summary,
  };
}

export async function adminSaveClubPaymentConfig(
  adminUid: string,
  config: Omit<ClubPaymentConfig, 'createdAt' | 'updatedAt' | 'verifiedByUid'>,
  exists: boolean
): Promise<void> {
  const cleanUpi = config.upiId.trim();
  if (!cleanUpi || cleanUpi.toLowerCase() === TONIGHT_PLATFORM_UPI) {
    throw new Error(
      `Isolation block: A club merchant cannot use TONIGHT's platform UPI (${TONIGHT_PLATFORM_UPI}).`
    );
  }
  const ref = doc(db, 'clubPaymentConfigs', config.clubId);
  const payload = {
    ...config,
    upiId: cleanUpi,
    verifiedByUid: config.verificationStatus === 'verified' ? adminUid : '',
    updatedAt: serverTimestamp(),
  };
  try {
    if (!exists) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `clubPaymentConfigs/${config.clubId}`);
  }
}

export async function adminSaveTableCategory(
  table: Omit<TableCategory, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = table.id || makeId('tblcat');
  const ref = doc(db, 'tableCategories', id);
  const payload = {
    ...table,
    id,
    updatedAt: serverTimestamp(),
  };
  try {
    if (!table.id) {
      await setDoc(ref, { ...payload, createdAt: serverTimestamp() });
    } else {
      await updateDoc(ref, payload);
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `tableCategories/${id}`);
    return id;
  }
}

export async function adminUpdateTableBookingStatus(params: {
  adminUid: string;
  booking: TableBooking;
  newStatus: TableBookingStatus;
  note: string;
}): Promise<void> {
  const { adminUid, booking, newStatus, note } = params;
  const nowIso = new Date().toISOString();
  if (newStatus === 'cancelled' || newStatus === 'refunded') {
    const token = await getIdToken().catch(() => '');
    if (token) {
      await fetch('/api/payments/tables/release-slot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingId: booking.id, nextStatus: newStatus }),
      }).catch(() => {});
    }
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'tableBookings', booking.id), {
    status: newStatus,
    isNewAdminHighlight: false,
    ...(newStatus === 'refunded' ? { paymentStatus: 'refunded', refundStatus: 'refunded' } : {}),
    statusHistory: [
      ...(booking.statusHistory || []),
      {
        status: newStatus,
        actorUid: adminUid,
        actorRole: 'admin',
        note: note.trim() || `Admin updated booking status to ${newStatus}`,
        atIso: nowIso,
      },
    ],
    updatedAt: serverTimestamp(),
  });

  if (newStatus === 'refunded' && booking.paymentTxId) {
    batch.update(doc(db, 'paymentTransactions', booking.paymentTxId), {
      status: 'refunded',
      updatedAt: serverTimestamp(),
    });
  }

  const notifId = makeId('notif');
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: booking.customerUid,
    type: newStatus === 'refunded' ? 'refund' : 'table_booking',
    title: `Table ${booking.bookingCode} · ${newStatus.replace(/_/g, ' ').toUpperCase()}`,
    body: note.trim() || `${booking.clubName} updated your ${booking.tableName} reservation.`,
    relatedId: booking.id,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tableBookings/${booking.id}`);
  }
}

export async function adminDismissTableBookingHighlight(bookingId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'tableBookings', bookingId), {
      isNewAdminHighlight: false,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-blocking
  }
}

export async function adminProcessTableRefund(params: {
  adminUid: string;
  refund: TableRefundRecord;
  booking: TableBooking | undefined;
  nextStatus: 'processing' | 'refunded' | 'rejected';
  gatewayRefundId: string;
  adminNote: string;
}): Promise<void> {
  const { adminUid, refund, booking, nextStatus, gatewayRefundId, adminNote } = params;
  const batch = writeBatch(db);
  batch.update(doc(db, 'tableRefunds', refund.id), {
    status: nextStatus,
    gatewayRefundId: gatewayRefundId.trim(),
    processedByUid: adminUid,
    adminNote: adminNote.trim(),
    updatedAt: serverTimestamp(),
  });

  if (booking) {
    const bookingNextStatus: TableBookingStatus =
      nextStatus === 'refunded' ? 'refunded' : nextStatus === 'rejected' ? 'cancelled' : 'refund_pending';
    batch.update(doc(db, 'tableBookings', booking.id), {
      status: bookingNextStatus,
      refundStatus: nextStatus,
      paymentStatus: nextStatus === 'refunded' ? 'refunded' : booking.paymentStatus,
      isNewAdminHighlight: false,
      statusHistory: [
        ...(booking.statusHistory || []),
        {
          status: bookingNextStatus,
          actorUid: adminUid,
          actorRole: 'admin',
          note: `Refund ${nextStatus}: ${adminNote.trim() || gatewayRefundId || 'Processed'}`,
          atIso: new Date().toISOString(),
        },
      ],
      updatedAt: serverTimestamp(),
    });
    if (nextStatus === 'refunded' && booking.paymentTxId) {
      batch.update(doc(db, 'paymentTransactions', booking.paymentTxId), {
        status: 'refunded',
        updatedAt: serverTimestamp(),
      });
    }
  }

  const notifId = makeId('notif');
  batch.set(doc(db, 'notifications', notifId), {
    id: notifId,
    userId: refund.customerUid,
    type: 'refund',
    title: `Refund ${nextStatus.toUpperCase()} (${refund.bookingCode})`,
    body:
      nextStatus === 'refunded'
        ? `₹${refund.amountInr} refunded for ${refund.clubName}. Ref: ${gatewayRefundId || refund.id}`
        : adminNote.trim() || `Your refund request status changed to ${nextStatus}.`,
    relatedId: refund.bookingId,
    read: false,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tableRefunds/${refund.id}`);
  }
}
