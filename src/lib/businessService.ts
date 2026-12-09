import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  AssignmentHistoryRecord,
  BookingClaimLock,
  BookingDispute,
  BookingEarning,
  BookingGuestEntry,
  BookingGuestInput,
  BookingWorkflowStatus,
  BusinessAuditLog,
  Club,
  ClubEvent,
  CrowdBooking,
  CrowdSubmission,
  CrowdSupplyMode,
  DisputeCategory,
  DisputeResolutionEntry,
  DisputeStatus,
  EarningLifecycleStatus,
  JoinFlowType,
  MatchRecord,
  PromoterRole,
  StaffAccessLevel,
  StaffFeedback,
  StaffRole,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  buildBookingGuestsFromInputs,
  computeBookingFinancials,
  computeCoupleMetrics,
  computePerformanceGrade,
  CoordinatorDirectoryEntry,
  DEFAULT_CLUB_BILLING_RATE_PER_GUEST,
  DEFAULT_COORDINATION_RATE_PER_GUEST,
  DEFAULT_SOURCING_RATE_PER_GUEST,
  normalizeGuestKey,
  resolveRejectionRouting,
} from './businessLogic';

export {
  computeBookingFinancials,
  computeCoupleMetrics,
  computePerformanceGrade,
  normalizeGuestKey,
  resolveRejectionRouting,
};
export type { CoordinatorDirectoryEntry };

function makeBizId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function makeBookingCode(): string {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return `BK-${out}`;
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) throw new Error('Sign in required to perform operational action.');
  return user.getIdToken();
}

export async function issueServerBookingQr(params: {
  bookingId: string;
  bookingCode: string;
  eventId: string;
  clubId: string;
  eventDate: string;
}): Promise<{ qrToken: string; qrIssuedAt: number }> {
  const idToken = await getBearerToken();
  const res = await fetch('/api/business/qr/issue', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      'X-Firebase-Id-Token': idToken,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    qrToken?: string;
    qrIssuedAt?: number;
    error?: string;
  };
  if (!res.ok || !data.qrToken) {
    throw new Error(data.error || 'Failed to issue event-specific booking QR token.');
  }
  return { qrToken: data.qrToken, qrIssuedAt: data.qrIssuedAt || Date.now() };
}

export async function verifyServerBookingQr(params: {
  qrToken: string;
  expectedEventId?: string;
  expectedClubId?: string;
}): Promise<{
  bookingId: string;
  bookingCode: string;
  eventId: string;
  clubId: string;
  eventDate: string;
}> {
  const idToken = await getBearerToken();
  const res = await fetch('/api/business/qr/verify', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      'X-Firebase-Id-Token': idToken,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    valid?: boolean;
    error?: string;
    payload?: {
      bookingId: string;
      bookingCode: string;
      eventId: string;
      clubId: string;
      eventDate: string;
    };
  };
  if (!res.ok || !data.valid || !data.payload) {
    throw new Error(data.error || 'Booking QR validation rejected.');
  }
  return data.payload;
}

async function writeAuditLogEntry(params: {
  action: string;
  entityType: BusinessAuditLog['entityType'];
  entityId: string;
  bookingId?: string;
  actorUid: string;
  actorRole: string;
  reason?: string;
  previousStatus?: string;
  newStatus: string;
  metadataSummary?: string;
}): Promise<void> {
  const id = makeBizId('aud');
  await setDoc(doc(db, 'businessAuditLogs', id), {
    id,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId,
    bookingId: params.bookingId || '',
    actorUid: params.actorUid,
    actorRole: params.actorRole,
    reason: (params.reason || '').slice(0, 300),
    previousStatus: (params.previousStatus || '').slice(0, 60),
    newStatus: (params.newStatus || '').slice(0, 60),
    metadataSummary: (params.metadataSummary || '').slice(0, 400),
    createdAt: serverTimestamp(),
  });
}

async function dispatchBusinessNotification(params: {
  userId: string;
  type: 'crowd_submission' | 'assignment' | 'booking_qr' | 'payout' | 'dispute' | 'feedback';
  title: string;
  body: string;
  relatedId: string;
}): Promise<void> {
  if (!params.userId) return;
  try {
    const id = makeBizId('notif');
    await setDoc(doc(db, 'notifications', id), {
      id,
      userId: params.userId,
      type: params.type,
      title: params.title.slice(0, 120),
      body: params.body.slice(0, 300),
      relatedId: params.relatedId.slice(0, 260),
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-critical notification dispatch shouldn't block verified operational transitions
  }
}

export async function fetchEligibleCoordinators(): Promise<CoordinatorDirectoryEntry[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'coordinatorDirectory'), where('active', '==', true), limit(50))
    );
    return snap.docs
      .map((d) => d.data() as CoordinatorDirectoryEntry)
      .filter((c) => c.isCoordinatorEligible && c.active);
  } catch {
    return [];
  }
}

export async function syncCoordinatorDirectoryFromPromoter(promoter: {
  uid: string;
  tonightId?: string;
  name: string;
  assignedClubIds: string[];
  isCoordinatorEligible?: boolean;
  coordinatorAvailable?: boolean;
  active: boolean;
}): Promise<void> {
  await setDoc(
    doc(db, 'coordinatorDirectory', promoter.uid),
    {
      uid: promoter.uid,
      tonightId: promoter.tonightId || '',
      name: promoter.name,
      assignedClubIds: promoter.assignedClubIds || [],
      isCoordinatorEligible: promoter.isCoordinatorEligible ?? true,
      coordinatorAvailable: promoter.coordinatorAvailable ?? true,
      active: promoter.active,
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function toggleCoordinatorAvailability(
  promoter: PromoterRole,
  available: boolean
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'promoters', promoter.uid), {
      coordinatorAvailable: available,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'coordinatorDirectory', promoter.uid),
      {
        uid: promoter.uid,
        tonightId: promoter.tonightId || '',
        name: promoter.name,
        assignedClubIds: promoter.assignedClubIds || [],
        isCoordinatorEligible: promoter.isCoordinatorEligible ?? true,
        coordinatorAvailable: available,
        active: promoter.active,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `promoters/${promoter.uid}`);
  }
}

export async function upsertStaffRole(params: {
  uid: string;
  tonightId: string;
  name: string;
  email: string;
  assignedClubIds: string[];
  assignedEventIds: string[];
  accessLevel: StaffAccessLevel;
  active: boolean;
  actorUid: string;
}): Promise<void> {
  try {
    const ref = doc(db, 'staff', params.uid);
    const snap = await getDoc(ref);
    await setDoc(
      ref,
      {
        uid: params.uid,
        tonightId: params.tonightId,
        name: params.name,
        email: params.email,
        assignedClubIds: params.assignedClubIds,
        assignedEventIds: params.assignedEventIds,
        accessLevel: params.accessLevel,
        active: params.active,
        createdByUid: snap.exists() ? (snap.data() as StaffRole).createdByUid : params.actorUid,
        createdAt: snap.exists() ? (snap.data() as StaffRole).createdAt : serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    await writeAuditLogEntry({
      action: snap.exists() ? 'staff_updated' : 'staff_assigned',
      entityType: 'staff',
      entityId: params.uid,
      actorUid: params.actorUid,
      actorRole: 'admin',
      reason: `${params.accessLevel} access ${params.active ? 'enabled' : 'revoked'}`,
      previousStatus: snap.exists() ? String((snap.data() as StaffRole).active) : 'none',
      newStatus: params.active ? params.accessLevel : 'inactive',
      metadataSummary: `Clubs: ${params.assignedClubIds.join(', ') || 'none'}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `staff/${params.uid}`);
  }
}

export async function submitCrowdSupply(params: {
  supplyMode: CrowdSupplyMode;
  joinType: JoinFlowType;
  sourcePromoterUid: string;
  sourceTonightId: string;
  sourceName: string;
  networkId?: string;
  crewId?: string;
  club: Club;
  event: ClubEvent;
  guests: BookingGuestInput[];
  fundingSource?: string;
  lockedSourcingRatePerGuest?: number;
  lockedCoordinationRatePerGuest?: number;
  lockedClubBillingRatePerGuest?: number;
  notes?: string;
}): Promise<{ submissionId: string; bookingId?: string; bookingCode?: string }> {
  const { club, event } = params;
  if (!club.isActive) {
    throw new Error('This venue is not currently active for crowd bookings.');
  }
  if (!event.isPublished) {
    throw new Error('This event is not open for bookings.');
  }
  if (!params.guests.length) {
    throw new Error('Add at least one guest before submitting.');
  }

  const normalizedGuests = params.guests.map((g) => ({
    ...g,
    fullName: g.fullName.trim(),
    guestKey: normalizeGuestKey(g.fullName, g.tonightId || g.userUid || g.guestKey || g.fullName),
  }));

  // Prevent duplicate guest keys within the submission itself
  const seenKeys = new Set<string>();
  for (const g of normalizedGuests) {
    if (seenKeys.has(g.guestKey)) {
      throw new Error(`Duplicate guest "${g.fullName}" detected in this submission.`);
    }
    seenKeys.add(g.guestKey);
  }

  const submissionId = makeBizId('sub');
  const sourcingRate =
    params.lockedSourcingRatePerGuest ?? DEFAULT_SOURCING_RATE_PER_GUEST;
  const coordinationRate =
    params.supplyMode === 'i_have_crowd'
      ? 0
      : (params.lockedCoordinationRatePerGuest ?? DEFAULT_COORDINATION_RATE_PER_GUEST);
  const clubBillingRate =
    params.lockedClubBillingRatePerGuest ?? DEFAULT_CLUB_BILLING_RATE_PER_GUEST;
  const coupleCount = Math.min(
    normalizedGuests.filter((g) => g.guestType === 'couple_primary').length,
    normalizedGuests.filter((g) => g.guestType === 'couple_partner').length
  );

  // Direct Join validates & reserves immediately via backend QR mint + atomic eventGuestLocks
  const isDirectJoin = params.joinType === 'direct_join';
  const bookingId = isDirectJoin ? makeBizId('bk') : '';
  const bookingCode = isDirectJoin ? makeBookingCode() : '';

  let qrToken = '';
  let qrIssuedAt = 0;
  let assignedCoordinator: CoordinatorDirectoryEntry | null = null;
  let candidateUids: string[] = [];

  if (isDirectJoin) {
    const candidates = await fetchEligibleCoordinators();
    candidateUids = candidates
      .filter((c) => c.assignedClubIds.length === 0 || c.assignedClubIds.includes(club.id))
      .map((c) => c.uid);

    if (params.supplyMode === 'plus_crowd') {
      assignedCoordinator =
        candidates.find(
          (c) =>
            c.coordinatorAvailable &&
            c.uid !== params.sourcePromoterUid &&
            (c.assignedClubIds.length === 0 || c.assignedClubIds.includes(club.id))
        ) || null;
    }

    const mintedQr = await issueServerBookingQr({
      bookingId,
      bookingCode,
      eventId: event.id,
      clubId: club.id,
      eventDate: event.eventDate,
    });
    qrToken = mintedQr.qrToken;
    qrIssuedAt = mintedQr.qrIssuedAt;
  }

  try {
    await runTransaction(db, async (tx) => {
      // 1. Atomic duplicate-guest check per event
      for (const guest of normalizedGuests) {
        const lockId = `${event.id}_${guest.guestKey}`;
        const lockRef = doc(db, 'eventGuestLocks', lockId);
        const lockSnap = await tx.get(lockRef);
        if (lockSnap.exists() && lockSnap.data()?.status === 'active') {
          throw new Error(
            `Guest "${guest.fullName}" is already registered on an active pass for ${event.title}. Duplicate event submissions are blocked.`
          );
        }
      }

      // 2. Write atomic event guest locks
      for (const guest of normalizedGuests) {
        const lockId = `${event.id}_${guest.guestKey}`;
        tx.set(doc(db, 'eventGuestLocks', lockId), {
          id: lockId,
          eventId: event.id,
          clubId: club.id,
          guestKey: guest.guestKey,
          guestName: guest.fullName.slice(0, 100),
          submissionId,
          bookingId,
          sourcePromoterUid: params.sourcePromoterUid,
          status: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      // 3. Create CrowdSubmission preserving permanent original crowd attribution
      tx.set(doc(db, 'crowdSubmissions', submissionId), {
        id: submissionId,
        supplyMode: params.supplyMode,
        joinType: params.joinType,
        sourcePromoterUid: params.sourcePromoterUid,
        sourceTonightId: params.sourceTonightId || '',
        sourceName: params.sourceName,
        networkId: params.networkId || '',
        crewId: params.crewId || '',
        clubId: club.id,
        clubName: club.name,
        eventId: event.id,
        eventTitle: event.title,
        eventDate: event.eventDate,
        guestCount: normalizedGuests.length,
        coupleCount,
        guests: normalizedGuests,
        fundingSource: params.fundingSource || `${club.name} Partner Pool`,
        lockedSourcingRatePerGuest: sourcingRate,
        lockedCoordinationRatePerGuest: coordinationRate,
        lockedClubBillingRatePerGuest: clubBillingRate,
        notes: (params.notes || '').slice(0, 400),
        status: isDirectJoin ? 'approved' : 'pending_ops',
        reviewReason: isDirectJoin ? 'Validated Direct Join reservation' : '',
        reviewedByUid: isDirectJoin ? 'system_direct_join' : '',
        bookingId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 4. For Direct Join, atomically reserve CrowdBooking + BookingClaimLock + Earning skeleton
      if (isDirectJoin) {
        const { guests: bookingGuests, expectedCouples } =
          buildBookingGuestsFromInputs(normalizedGuests);
        const coordinatorUid =
          params.supplyMode === 'i_have_crowd'
            ? params.sourcePromoterUid
            : assignedCoordinator?.uid || '';
        const coordinatorTonightId =
          params.supplyMode === 'i_have_crowd'
            ? params.sourceTonightId || ''
            : assignedCoordinator?.tonightId || '';
        const coordinatorName =
          params.supplyMode === 'i_have_crowd'
            ? params.sourceName
            : assignedCoordinator?.name || '';

        const participantSet = new Set<string>([params.sourcePromoterUid]);
        if (coordinatorUid) participantSet.add(coordinatorUid);
        bookingGuests.forEach((g) => {
          if (g.userUid) participantSet.add(g.userUid);
        });

        const assignmentStatus =
          params.supplyMode === 'i_have_crowd'
            ? 'reserved_direct'
            : coordinatorUid
              ? 'offered'
              : 'ops_escalated';

        const workflowStatus: BookingWorkflowStatus =
          params.supplyMode === 'i_have_crowd'
            ? 'confirmed'
            : coordinatorUid
              ? 'assigned'
              : 'approved_awaiting_assignment';

        tx.set(doc(db, 'crowdBookings', bookingId), {
          id: bookingId,
          bookingCode,
          submissionId,
          supplyMode: params.supplyMode,
          joinType: params.joinType,
          clubId: club.id,
          clubName: club.name,
          eventId: event.id,
          eventTitle: event.title,
          eventDate: event.eventDate,
          sourcePromoterUid: params.sourcePromoterUid,
          sourceTonightId: params.sourceTonightId || '',
          sourceName: params.sourceName,
          coordinatorUid,
          coordinatorTonightId,
          coordinatorName,
          handoverTargetUid: '',
          handoverTargetName: '',
          assignmentStatus,
          workflowStatus,
          rejectedCoordinatorUids: [],
          nonResponseCoordinatorUids: [],
          eligibleCandidateUids: candidateUids,
          operationsEscalated: params.supplyMode === 'plus_crowd' && !coordinatorUid,
          assignmentExpiresAt:
            params.supplyMode === 'plus_crowd' && coordinatorUid
              ? Timestamp.fromMillis(Date.now() + 2 * 60 * 60 * 1000)
              : null,
          totalGuests: bookingGuests.length,
          expectedCouples,
          checkedInCount: 0,
          completedCouplesCount: 0,
          coupleCompleted: false,
          noShowCount: 0,
          clubRejectedCount: 0,
          exitedCount: 0,
          guests: bookingGuests,
          fundingSource: params.fundingSource || `${club.name} Partner Pool`,
          lockedSourcingRatePerGuest: sourcingRate,
          lockedCoordinationRatePerGuest: coordinationRate,
          lockedClubBillingRatePerGuest: clubBillingRate,
          qrToken,
          qrIssuedAt,
          qrLastVerifiedAt: null,
          qrLastVerifiedByUid: '',
          participantUids: Array.from(participantSet),
          feedbackSubmitted: false,
          disputeOpenCount: 0,
          notes: (params.notes || '').slice(0, 400),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        if (coordinatorUid) {
          tx.set(doc(db, 'bookingClaims', bookingId), {
            bookingId,
            claimedByUid: coordinatorUid,
            claimMode: 'direct_join',
            claimStatus: 'active',
            claimedAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          } satisfies Omit<BookingClaimLock, 'claimedAt' | 'updatedAt'> & {
            claimedAt: unknown;
            updatedAt: unknown;
          });
        }

        const histId = makeBizId('hist');
        tx.set(doc(db, 'assignmentHistory', histId), {
          id: histId,
          bookingId,
          bookingCode,
          eventId: event.id,
          clubId: club.id,
          action: params.supplyMode === 'i_have_crowd' ? 'reserved_direct' : coordinatorUid ? 'offered' : 'ops_escalated',
          fromUid: '',
          toUid: coordinatorUid,
          actorUid: params.sourcePromoterUid,
          reason:
            params.supplyMode === 'i_have_crowd'
              ? 'Direct Join self-coordinated crowd reservation'
              : coordinatorUid
                ? 'Direct Join routed to eligible coordinator'
                : 'No eligible coordinator online — routed to TONIGHT Operations',
          previousStatus: 'unassigned',
          newStatus: assignmentStatus,
          createdAt: serverTimestamp(),
        });

        const earningId = `earn_${bookingId}`;
        tx.set(doc(db, 'bookingEarnings', earningId), {
          id: earningId,
          bookingId,
          bookingCode,
          submissionId,
          eventId: event.id,
          eventTitle: event.title,
          clubId: club.id,
          clubName: club.name,
          sourcePromoterUid: params.sourcePromoterUid,
          sourceTonightId: params.sourceTonightId || '',
          sourceName: params.sourceName,
          coordinatorUid,
          coordinatorTonightId,
          coordinatorName,
          supplyMode: params.supplyMode,
          fundingSource: params.fundingSource || `${club.name} Partner Pool`,
          lockedSourcingRatePerGuest: sourcingRate,
          lockedCoordinationRatePerGuest: coordinationRate,
          lockedClubBillingRatePerGuest: clubBillingRate,
          eligibleGuestCount: 0,
          verifiedCheckedInCount: 0,
          coupleCompleted: false,
          sourcingPayoutAmount: 0,
          coordinationFeeAmount: 0,
          tonightGrossSpread: 0,
          adjustmentAmount: 0,
          adjustmentReason: '',
          netTotalPayable: 0,
          status: 'Pending',
          settlementReference: '',
          settlementConfirmedByUid: '',
          settlementConfirmedAt: null,
          participantUids: Array.from(
            new Set([params.sourcePromoterUid, ...(coordinatorUid ? [coordinatorUid] : [])])
          ),
          disputeId: '',
          notes: 'Locked at booking reservation. Payable activates on verified gate check-in.',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    });

    await writeAuditLogEntry({
      action: isDirectJoin ? 'crowd_direct_join_reserved' : 'crowd_request_to_join_submitted',
      entityType: 'submission',
      entityId: submissionId,
      bookingId,
      actorUid: params.sourcePromoterUid,
      actorRole: 'promoter_or_contributor',
      reason: `${params.supplyMode} (${normalizedGuests.length} guests)`,
      previousStatus: 'new',
      newStatus: isDirectJoin ? 'approved' : 'pending_ops',
      metadataSummary: `Event: ${event.title} @ ${club.name}`,
    });

    if (assignedCoordinator?.uid) {
      await dispatchBusinessNotification({
        userId: assignedCoordinator.uid,
        type: 'assignment',
        title: `New Crowd Assignment · ${club.name}`,
        body: `${params.sourceName} supplied ${normalizedGuests.length} guests for ${event.title}. Accept or respond in Network > Assignments.`,
        relatedId: bookingId,
      });
    }

    return { submissionId, bookingId: bookingId || undefined, bookingCode: bookingCode || undefined };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `crowdSubmissions/${submissionId}`);
  }
}

export async function reviewCrowdSubmission(params: {
  submission: CrowdSubmission;
  decision: 'approve' | 'reject';
  reviewerUid: string;
  reviewReason?: string;
  assignCoordinatorUid?: string;
}): Promise<{ bookingId?: string; bookingCode?: string }> {
  const { submission } = params;
  if (params.decision === 'reject') {
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'crowdSubmissions', submission.id), {
        status: 'rejected',
        reviewReason: (params.reviewReason || 'Declined by TONIGHT Operations').slice(0, 300),
        reviewedByUid: params.reviewerUid,
        updatedAt: serverTimestamp(),
      });
      for (const guest of submission.guests) {
        const lockId = `${submission.eventId}_${normalizeGuestKey(guest.fullName, guest.tonightId || guest.userUid || guest.guestKey || guest.fullName)}`;
        batch.update(doc(db, 'eventGuestLocks', lockId), {
          status: 'released',
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();

      await writeAuditLogEntry({
        action: 'submission_rejected_by_ops',
        entityType: 'submission',
        entityId: submission.id,
        actorUid: params.reviewerUid,
        actorRole: 'admin',
        reason: params.reviewReason || 'Declined by TONIGHT Operations',
        previousStatus: submission.status,
        newStatus: 'rejected',
      });
      await dispatchBusinessNotification({
        userId: submission.sourcePromoterUid,
        type: 'crowd_submission',
        title: `Submission Declined · ${submission.clubName}`,
        body: params.reviewReason || `Your crowd request for ${submission.eventTitle} was declined.`,
        relatedId: submission.id,
      });
      return {};
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `crowdSubmissions/${submission.id}`);
    }
  }

  // Approve Request-to-Join -> mint booking + server QR + route assignment
  const bookingId = makeBizId('bk');
  const bookingCode = makeBookingCode();
  const candidates = await fetchEligibleCoordinators();
  const eligibleUids = candidates
    .filter((c) => c.assignedClubIds.length === 0 || c.assignedClubIds.includes(submission.clubId))
    .map((c) => c.uid);

  let chosenCoordinator: CoordinatorDirectoryEntry | null = null;
  if (params.assignCoordinatorUid) {
    chosenCoordinator = candidates.find((c) => c.uid === params.assignCoordinatorUid) || null;
  } else if (submission.supplyMode === 'plus_crowd') {
    chosenCoordinator =
      candidates.find(
        (c) =>
          c.coordinatorAvailable &&
          c.uid !== submission.sourcePromoterUid &&
          (c.assignedClubIds.length === 0 || c.assignedClubIds.includes(submission.clubId))
      ) || null;
  }

  const mintedQr = await issueServerBookingQr({
    bookingId,
    bookingCode,
    eventId: submission.eventId,
    clubId: submission.clubId,
    eventDate: submission.eventDate,
  });

  const { guests: bookingGuests, expectedCouples } = buildBookingGuestsFromInputs(submission.guests);
  const coordinatorUid =
    submission.supplyMode === 'i_have_crowd'
      ? submission.sourcePromoterUid
      : chosenCoordinator?.uid || '';
  const coordinatorTonightId =
    submission.supplyMode === 'i_have_crowd'
      ? submission.sourceTonightId
      : chosenCoordinator?.tonightId || '';
  const coordinatorName =
    submission.supplyMode === 'i_have_crowd'
      ? submission.sourceName
      : chosenCoordinator?.name || '';

  const participantSet = new Set<string>([submission.sourcePromoterUid]);
  if (coordinatorUid) participantSet.add(coordinatorUid);
  bookingGuests.forEach((g) => {
    if (g.userUid) participantSet.add(g.userUid);
  });

  const assignmentStatus =
    submission.supplyMode === 'i_have_crowd'
      ? 'confirmed'
      : coordinatorUid
        ? 'offered'
        : 'unassigned';
  const workflowStatus: BookingWorkflowStatus =
    submission.supplyMode === 'i_have_crowd'
      ? 'confirmed'
      : coordinatorUid
        ? 'assigned'
        : 'approved_awaiting_assignment';

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'crowdSubmissions', submission.id), {
      status: 'approved',
      reviewReason: (params.reviewReason || 'Approved by TONIGHT Operations').slice(0, 300),
      reviewedByUid: params.reviewerUid,
      bookingId,
      updatedAt: serverTimestamp(),
    });

    for (const guest of submission.guests) {
      const lockId = `${submission.eventId}_${normalizeGuestKey(guest.fullName, guest.tonightId || guest.userUid || guest.guestKey || guest.fullName)}`;
      batch.update(doc(db, 'eventGuestLocks', lockId), {
        bookingId,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(doc(db, 'crowdBookings', bookingId), {
      id: bookingId,
      bookingCode,
      submissionId: submission.id,
      supplyMode: submission.supplyMode,
      joinType: submission.joinType,
      clubId: submission.clubId,
      clubName: submission.clubName,
      eventId: submission.eventId,
      eventTitle: submission.eventTitle,
      eventDate: submission.eventDate,
      sourcePromoterUid: submission.sourcePromoterUid,
      sourceTonightId: submission.sourceTonightId,
      sourceName: submission.sourceName,
      coordinatorUid,
      coordinatorTonightId,
      coordinatorName,
      handoverTargetUid: '',
      handoverTargetName: '',
      assignmentStatus,
      workflowStatus,
      rejectedCoordinatorUids: [],
      nonResponseCoordinatorUids: [],
      eligibleCandidateUids: eligibleUids,
      operationsEscalated: false,
      assignmentExpiresAt:
        submission.supplyMode === 'plus_crowd' && coordinatorUid
          ? Timestamp.fromMillis(Date.now() + 2 * 60 * 60 * 1000)
          : null,
      totalGuests: bookingGuests.length,
      expectedCouples,
      checkedInCount: 0,
      completedCouplesCount: 0,
      coupleCompleted: false,
      noShowCount: 0,
      clubRejectedCount: 0,
      exitedCount: 0,
      guests: bookingGuests,
      fundingSource: submission.fundingSource,
      lockedSourcingRatePerGuest: submission.lockedSourcingRatePerGuest,
      lockedCoordinationRatePerGuest: submission.lockedCoordinationRatePerGuest,
      lockedClubBillingRatePerGuest: submission.lockedClubBillingRatePerGuest,
      qrToken: mintedQr.qrToken,
      qrIssuedAt: mintedQr.qrIssuedAt,
      qrLastVerifiedAt: null,
      qrLastVerifiedByUid: '',
      participantUids: Array.from(participantSet),
      feedbackSubmitted: false,
      disputeOpenCount: 0,
      notes: submission.notes,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (coordinatorUid) {
      batch.set(doc(db, 'bookingClaims', bookingId), {
        bookingId,
        claimedByUid: coordinatorUid,
        claimMode: 'ops_assign',
        claimStatus: 'active',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const histId = makeBizId('hist');
    batch.set(doc(db, 'assignmentHistory', histId), {
      id: histId,
      bookingId,
      bookingCode,
      eventId: submission.eventId,
      clubId: submission.clubId,
      action: coordinatorUid ? 'ops_assigned' : 'offered',
      fromUid: '',
      toUid: coordinatorUid,
      actorUid: params.reviewerUid,
      reason: params.reviewReason || 'TONIGHT Operations approval',
      previousStatus: 'pending_ops',
      newStatus: assignmentStatus,
      createdAt: serverTimestamp(),
    });

    const earningId = `earn_${bookingId}`;
    batch.set(doc(db, 'bookingEarnings', earningId), {
      id: earningId,
      bookingId,
      bookingCode,
      submissionId: submission.id,
      eventId: submission.eventId,
      eventTitle: submission.eventTitle,
      clubId: submission.clubId,
      clubName: submission.clubName,
      sourcePromoterUid: submission.sourcePromoterUid,
      sourceTonightId: submission.sourceTonightId,
      sourceName: submission.sourceName,
      coordinatorUid,
      coordinatorTonightId,
      coordinatorName,
      supplyMode: submission.supplyMode,
      fundingSource: submission.fundingSource,
      lockedSourcingRatePerGuest: submission.lockedSourcingRatePerGuest,
      lockedCoordinationRatePerGuest: submission.lockedCoordinationRatePerGuest,
      lockedClubBillingRatePerGuest: submission.lockedClubBillingRatePerGuest,
      eligibleGuestCount: 0,
      verifiedCheckedInCount: 0,
      coupleCompleted: false,
      sourcingPayoutAmount: 0,
      coordinationFeeAmount: 0,
      tonightGrossSpread: 0,
      adjustmentAmount: 0,
      adjustmentReason: '',
      netTotalPayable: 0,
      status: 'Pending',
      settlementReference: '',
      settlementConfirmedByUid: '',
      settlementConfirmedAt: null,
      participantUids: Array.from(
        new Set([submission.sourcePromoterUid, ...(coordinatorUid ? [coordinatorUid] : [])])
      ),
      disputeId: '',
      notes: 'Rates locked at approval. Payout unlocks upon verified gate attendance.',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLogEntry({
      action: 'submission_approved_booking_created',
      entityType: 'booking',
      entityId: bookingId,
      bookingId,
      actorUid: params.reviewerUid,
      actorRole: 'admin',
      reason: params.reviewReason || 'Approved by TONIGHT Operations',
      previousStatus: submission.status,
      newStatus: workflowStatus,
      metadataSummary: `Code: ${bookingCode} · Guests: ${bookingGuests.length}`,
    });

    await dispatchBusinessNotification({
      userId: submission.sourcePromoterUid,
      type: 'booking_qr',
      title: `Pass Ready · ${bookingCode}`,
      body: `${submission.eventTitle} at ${submission.clubName} is approved. Your event QR pass is active.`,
      relatedId: bookingId,
    });
    if (coordinatorUid && coordinatorUid !== submission.sourcePromoterUid) {
      await dispatchBusinessNotification({
        userId: coordinatorUid,
        type: 'assignment',
        title: `Ops Assigned Booking · ${bookingCode}`,
        body: `Coordinate ${bookingGuests.length} guests for ${submission.eventTitle} at ${submission.clubName}.`,
        relatedId: bookingId,
      });
    }

    return { bookingId, bookingCode };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `crowdSubmissions/${submission.id}`);
  }
}

export async function claimBookingAssignment(params: {
  bookingId: string;
  coordinatorUid: string;
  coordinatorTonightId: string;
  coordinatorName: string;
}): Promise<void> {
  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, 'crowdBookings', params.bookingId);
      const claimRef = doc(db, 'bookingClaims', params.bookingId);
      const [bookingSnap, claimSnap] = await Promise.all([tx.get(bookingRef), tx.get(claimRef)]);

      if (!bookingSnap.exists()) throw new Error('Booking not found.');
      const booking = bookingSnap.data() as CrowdBooking;

      if (booking.workflowStatus === 'cancelled' || booking.workflowStatus === 'event_cancelled') {
        throw new Error('Cancelled bookings cannot be claimed.');
      }

      if (claimSnap.exists()) {
        const lock = claimSnap.data() as BookingClaimLock;
        if (lock.claimStatus === 'active' && lock.claimedByUid && lock.claimedByUid !== params.coordinatorUid) {
          throw new Error('This assignment was just claimed by another coordinator.');
        }
      }

      const claimAllowedStatuses: CrowdBooking['assignmentStatus'][] = [
        'unassigned',
        'offered',
        'rejected_rerouting',
        'expired_rerouting',
        'unavailable_reopened',
      ];
      if (!claimAllowedStatuses.includes(booking.assignmentStatus) && booking.coordinatorUid !== params.coordinatorUid) {
        throw new Error('Assignment is already claimed and locked.');
      }

      const nextParticipants = Array.from(
        new Set([...(booking.participantUids || []), params.coordinatorUid])
      );

      tx.set(claimRef, {
        bookingId: booking.id,
        claimedByUid: params.coordinatorUid,
        claimMode: 'coordinator_accept',
        claimStatus: 'active',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(bookingRef, {
        coordinatorUid: params.coordinatorUid,
        coordinatorTonightId: params.coordinatorTonightId,
        coordinatorName: params.coordinatorName,
        assignmentStatus: 'confirmed',
        workflowStatus: 'confirmed',
        operationsEscalated: false,
        assignmentExpiresAt: null,
        participantUids: nextParticipants,
        updatedAt: serverTimestamp(),
      });

      const histId = makeBizId('hist');
      tx.set(doc(db, 'assignmentHistory', histId), {
        id: histId,
        bookingId: booking.id,
        bookingCode: booking.bookingCode,
        eventId: booking.eventId,
        clubId: booking.clubId,
        action: booking.assignmentStatus === 'offered' ? 'confirmed' : 'claimed',
        fromUid: booking.coordinatorUid || '',
        toUid: params.coordinatorUid,
        actorUid: params.coordinatorUid,
        reason: 'Atomic coordinator claim & confirmation',
        previousStatus: booking.assignmentStatus,
        newStatus: 'confirmed',
        createdAt: serverTimestamp(),
      });
    });

    await writeAuditLogEntry({
      action: 'assignment_claimed_and_confirmed',
      entityType: 'assignment',
      entityId: params.bookingId,
      bookingId: params.bookingId,
      actorUid: params.coordinatorUid,
      actorRole: 'coordinator',
      reason: 'Atomic lock secured and confirmed',
      previousStatus: 'offered_or_open',
      newStatus: 'confirmed',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.bookingId}`);
  }
}

export async function rejectBookingAssignment(params: {
  booking: CrowdBooking;
  rejectingUid: string;
  reason: string;
}): Promise<{ escalatedToOps: boolean; nextCoordinatorName: string }> {
  const candidates = await fetchEligibleCoordinators();
  const routing = resolveRejectionRouting({
    currentRejectedUids: params.booking.rejectedCoordinatorUids || [],
    nonResponseUids: params.booking.nonResponseCoordinatorUids || [],
    rejectingUid: params.rejectingUid,
    candidates,
    clubId: params.booking.clubId,
    sourcePromoterUid: params.booking.sourcePromoterUid,
  });

  try {
    const batch = writeBatch(db);
    const nextCoord = routing.nextCoordinator;
    const nextParticipants = Array.from(
      new Set([
        params.booking.sourcePromoterUid,
        ...(nextCoord ? [nextCoord.uid] : []),
      ])
    );

    batch.update(doc(db, 'crowdBookings', params.booking.id), {
      coordinatorUid: nextCoord?.uid || '',
      coordinatorTonightId: nextCoord?.tonightId || '',
      coordinatorName: nextCoord?.name || '',
      assignmentStatus: routing.assignmentStatus,
      workflowStatus: routing.workflowStatus,
      rejectedCoordinatorUids: routing.updatedRejectedUids,
      operationsEscalated: routing.operationsEscalated,
      assignmentExpiresAt: nextCoord
        ? Timestamp.fromMillis(Date.now() + 2 * 60 * 60 * 1000)
        : null,
      participantUids: nextParticipants,
      updatedAt: serverTimestamp(),
    });

    batch.set(
      doc(db, 'bookingClaims', params.booking.id),
      {
        bookingId: params.booking.id,
        claimedByUid: nextCoord?.uid || '',
        claimMode: 'coordinator_accept',
        claimStatus: nextCoord ? 'active' : 'released',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    const histId = makeBizId('hist');
    batch.set(doc(db, 'assignmentHistory', histId), {
      id: histId,
      bookingId: params.booking.id,
      bookingCode: params.booking.bookingCode,
      eventId: params.booking.eventId,
      clubId: params.booking.clubId,
      action: routing.operationsEscalated ? 'ops_escalated' : 'rejected',
      fromUid: params.rejectingUid,
      toUid: nextCoord?.uid || '',
      actorUid: params.rejectingUid,
      reason:
        params.reason.trim() ||
        (routing.operationsEscalated
          ? '3 distinct coordinator rejections — escalated to TONIGHT Operations'
          : 'Rejected and auto-rerouted to next eligible coordinator'),
      previousStatus: params.booking.assignmentStatus,
      newStatus: routing.assignmentStatus,
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLogEntry({
      action: routing.operationsEscalated ? 'assignment_escalated_to_ops' : 'assignment_rejected_rerouted',
      entityType: 'assignment',
      entityId: params.booking.id,
      bookingId: params.booking.id,
      actorUid: params.rejectingUid,
      actorRole: 'coordinator',
      reason: params.reason || 'Assignment declined',
      previousStatus: params.booking.assignmentStatus,
      newStatus: routing.assignmentStatus,
      metadataSummary: `Rejection count: ${routing.updatedRejectedUids.length}`,
    });

    if (nextCoord) {
      await dispatchBusinessNotification({
        userId: nextCoord.uid,
        type: 'assignment',
        title: `Rerouted Assignment · ${params.booking.bookingCode}`,
        body: `You are next in queue for ${params.booking.eventTitle} at ${params.booking.clubName}.`,
        relatedId: params.booking.id,
      });
    }

    return {
      escalatedToOps: routing.operationsEscalated,
      nextCoordinatorName: nextCoord?.name || '',
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.booking.id}`);
  }
}

export async function markAssignmentNonResponseExpired(params: {
  booking: CrowdBooking;
  nonRespondingUid: string;
  actorUid: string;
}): Promise<void> {
  const candidates = await fetchEligibleCoordinators();
  const nonResponseUids = Array.from(
    new Set([...(params.booking.nonResponseCoordinatorUids || []), params.nonRespondingUid])
  );
  // Expiry does NOT count toward the 3-rejection escalation rule
  const nextCoord =
    candidates.find(
      (c) =>
        c.active &&
        c.isCoordinatorEligible &&
        c.coordinatorAvailable &&
        c.uid !== params.booking.sourcePromoterUid &&
        !(params.booking.rejectedCoordinatorUids || []).includes(c.uid) &&
        !nonResponseUids.includes(c.uid) &&
        (c.assignedClubIds.length === 0 || c.assignedClubIds.includes(params.booking.clubId))
    ) || null;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'crowdBookings', params.booking.id), {
      coordinatorUid: nextCoord?.uid || '',
      coordinatorTonightId: nextCoord?.tonightId || '',
      coordinatorName: nextCoord?.name || '',
      nonResponseCoordinatorUids: nonResponseUids,
      assignmentStatus: nextCoord ? 'offered' : 'expired_rerouting',
      workflowStatus: nextCoord ? 'assigned' : 'approved_awaiting_assignment',
      assignmentExpiresAt: nextCoord
        ? Timestamp.fromMillis(Date.now() + 2 * 60 * 60 * 1000)
        : null,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'bookingClaims', params.booking.id),
      {
        bookingId: params.booking.id,
        claimedByUid: nextCoord?.uid || '',
        claimMode: 'coordinator_accept',
        claimStatus: nextCoord ? 'active' : 'released',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    const histId = makeBizId('hist');
    batch.set(doc(db, 'assignmentHistory', histId), {
      id: histId,
      bookingId: params.booking.id,
      bookingCode: params.booking.bookingCode,
      eventId: params.booking.eventId,
      clubId: params.booking.clubId,
      action: 'expired_non_response',
      fromUid: params.nonRespondingUid,
      toUid: nextCoord?.uid || '',
      actorUid: params.actorUid,
      reason: 'Assignment offer expired due to non-response (tracked separately from rejection)',
      previousStatus: params.booking.assignmentStatus,
      newStatus: nextCoord ? 'offered' : 'expired_rerouting',
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await writeAuditLogEntry({
      action: 'assignment_expired_non_response',
      entityType: 'assignment',
      entityId: params.booking.id,
      bookingId: params.booking.id,
      actorUid: params.actorUid,
      actorRole: 'ops_or_coordinator',
      reason: 'Non-response timer expired',
      previousStatus: params.booking.assignmentStatus,
      newStatus: nextCoord ? 'offered' : 'expired_rerouting',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.booking.id}`);
  }
}

export async function handoverBookingAssignment(params: {
  booking: CrowdBooking;
  fromUid: string;
  targetCoordinator: CoordinatorDirectoryEntry;
  reason: string;
  actorUid: string;
}): Promise<void> {
  try {
    const batch = writeBatch(db);
    const nextParticipants = Array.from(
      new Set([...(params.booking.participantUids || []), params.targetCoordinator.uid])
    );

    // Note: sourcePromoterUid / sourceTonightId / sourceName are NEVER changed on handover
    batch.update(doc(db, 'crowdBookings', params.booking.id), {
      coordinatorUid: params.targetCoordinator.uid,
      coordinatorTonightId: params.targetCoordinator.tonightId || '',
      coordinatorName: params.targetCoordinator.name,
      handoverTargetUid: params.targetCoordinator.uid,
      handoverTargetName: params.targetCoordinator.name,
      assignmentStatus: 'confirmed',
      workflowStatus: 'confirmed',
      operationsEscalated: false,
      participantUids: nextParticipants,
      updatedAt: serverTimestamp(),
    });

    batch.set(
      doc(db, 'bookingClaims', params.booking.id),
      {
        bookingId: params.booking.id,
        claimedByUid: params.targetCoordinator.uid,
        claimMode: 'handover',
        claimStatus: 'active',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    // Update coordinator attribution on earning while permanently keeping sourcePromoterUid
    batch.update(doc(db, 'bookingEarnings', `earn_${params.booking.id}`), {
      coordinatorUid: params.targetCoordinator.uid,
      coordinatorTonightId: params.targetCoordinator.tonightId || '',
      coordinatorName: params.targetCoordinator.name,
      participantUids: Array.from(
        new Set([params.booking.sourcePromoterUid, params.targetCoordinator.uid])
      ),
      updatedAt: serverTimestamp(),
    });

    const histId = makeBizId('hist');
    batch.set(doc(db, 'assignmentHistory', histId), {
      id: histId,
      bookingId: params.booking.id,
      bookingCode: params.booking.bookingCode,
      eventId: params.booking.eventId,
      clubId: params.booking.clubId,
      action: 'handover_completed',
      fromUid: params.fromUid,
      toUid: params.targetCoordinator.uid,
      actorUid: params.actorUid,
      reason: params.reason || 'Authorized coordinator handover',
      previousStatus: params.booking.assignmentStatus,
      newStatus: 'confirmed',
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLogEntry({
      action: 'assignment_handover_completed',
      entityType: 'assignment',
      entityId: params.booking.id,
      bookingId: params.booking.id,
      actorUid: params.actorUid,
      actorRole: 'coordinator_or_admin',
      reason: params.reason || 'Coordinator handover completed',
      previousStatus: params.booking.assignmentStatus,
      newStatus: 'confirmed',
      metadataSummary: `New coordinator: ${params.targetCoordinator.name} (Source preserved: ${params.booking.sourceName})`,
    });

    await dispatchBusinessNotification({
      userId: params.targetCoordinator.uid,
      type: 'assignment',
      title: `Handover Assigned · ${params.booking.bookingCode}`,
      body: `Coordination for ${params.booking.eventTitle} at ${params.booking.clubName} was handed over to you.`,
      relatedId: params.booking.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.booking.id}`);
  }
}

export async function markCoordinatorUnavailableForBooking(params: {
  booking: CrowdBooking;
  coordinatorUid: string;
  reason: string;
}): Promise<void> {
  const candidates = await fetchEligibleCoordinators();
  const nextCoord =
    candidates.find(
      (c) =>
        c.active &&
        c.isCoordinatorEligible &&
        c.coordinatorAvailable &&
        c.uid !== params.coordinatorUid &&
        c.uid !== params.booking.sourcePromoterUid &&
        !(params.booking.rejectedCoordinatorUids || []).includes(c.uid) &&
        (c.assignedClubIds.length === 0 || c.assignedClubIds.includes(params.booking.clubId))
    ) || null;

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'crowdBookings', params.booking.id), {
      coordinatorUid: nextCoord?.uid || '',
      coordinatorTonightId: nextCoord?.tonightId || '',
      coordinatorName: nextCoord?.name || '',
      assignmentStatus: nextCoord ? 'offered' : 'unavailable_reopened',
      workflowStatus: nextCoord ? 'assigned' : 'approved_awaiting_assignment',
      operationsEscalated: !nextCoord,
      updatedAt: serverTimestamp(),
    });
    batch.set(
      doc(db, 'bookingClaims', params.booking.id),
      {
        bookingId: params.booking.id,
        claimedByUid: nextCoord?.uid || '',
        claimMode: 'coordinator_accept',
        claimStatus: nextCoord ? 'active' : 'released',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    const histId = makeBizId('hist');
    batch.set(doc(db, 'assignmentHistory', histId), {
      id: histId,
      bookingId: params.booking.id,
      bookingCode: params.booking.bookingCode,
      eventId: params.booking.eventId,
      clubId: params.booking.clubId,
      action: 'coordinator_unavailable',
      fromUid: params.coordinatorUid,
      toUid: nextCoord?.uid || '',
      actorUid: params.coordinatorUid,
      reason: params.reason || 'Coordinator marked unavailable',
      previousStatus: params.booking.assignmentStatus,
      newStatus: nextCoord ? 'offered' : 'unavailable_reopened',
      createdAt: serverTimestamp(),
    });
    await batch.commit();

    await writeAuditLogEntry({
      action: 'coordinator_marked_unavailable',
      entityType: 'assignment',
      entityId: params.booking.id,
      bookingId: params.booking.id,
      actorUid: params.coordinatorUid,
      actorRole: 'coordinator',
      reason: params.reason || 'Coordinator became unavailable',
      previousStatus: params.booking.assignmentStatus,
      newStatus: nextCoord ? 'offered' : 'unavailable_reopened',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.booking.id}`);
  }
}

export async function cancelGuestBooking(params: {
  booking: CrowdBooking;
  actorUid: string;
  reason: string;
}): Promise<void> {
  if (params.booking.checkedInCount > 0) {
    throw new Error('Bookings with verified check-ins cannot be cancelled — raise a dispute or adjustment instead.');
  }
  try {
    const batch = writeBatch(db);
    const cancelledGuests: BookingGuestEntry[] = (params.booking.guests || []).map((g) => ({
      ...g,
      attendanceStatus: 'cancelled',
    }));

    batch.update(doc(db, 'crowdBookings', params.booking.id), {
      assignmentStatus: 'cancelled',
      workflowStatus: 'cancelled',
      guests: cancelledGuests,
      notes: (params.reason || 'Guest cancelled booking').slice(0, 400),
      updatedAt: serverTimestamp(),
    });

    for (const g of params.booking.guests || []) {
      const lockId = `${params.booking.eventId}_${g.guestKey}`;
      batch.update(doc(db, 'eventGuestLocks', lockId), {
        status: 'released',
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(
      doc(db, 'bookingClaims', params.booking.id),
      {
        bookingId: params.booking.id,
        claimedByUid: '',
        claimMode: 'ops_assign',
        claimStatus: 'released',
        claimedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );

    const histId = makeBizId('hist');
    batch.set(doc(db, 'assignmentHistory', histId), {
      id: histId,
      bookingId: params.booking.id,
      bookingCode: params.booking.bookingCode,
      eventId: params.booking.eventId,
      clubId: params.booking.clubId,
      action: 'guest_cancelled',
      fromUid: params.booking.coordinatorUid || '',
      toUid: '',
      actorUid: params.actorUid,
      reason: params.reason || 'Guest cancelled booking',
      previousStatus: params.booking.workflowStatus,
      newStatus: 'cancelled',
      createdAt: serverTimestamp(),
    });

    batch.update(doc(db, 'bookingEarnings', `earn_${params.booking.id}`), {
      status: 'Reversed',
      sourcingPayoutAmount: 0,
      coordinationFeeAmount: 0,
      tonightGrossSpread: 0,
      netTotalPayable: 0,
      notes: 'Cancelled prior to gate entry — zero payable.',
      updatedAt: serverTimestamp(),
    });

    await batch.commit();

    await writeAuditLogEntry({
      action: 'booking_cancelled',
      entityType: 'booking',
      entityId: params.booking.id,
      bookingId: params.booking.id,
      actorUid: params.actorUid,
      actorRole: 'guest_or_ops',
      reason: params.reason || 'Cancelled',
      previousStatus: params.booking.workflowStatus,
      newStatus: 'cancelled',
    });

    if (params.booking.coordinatorUid && params.booking.coordinatorUid !== params.actorUid) {
      await dispatchBusinessNotification({
        userId: params.booking.coordinatorUid,
        type: 'assignment',
        title: `Booking Cancelled · ${params.booking.bookingCode}`,
        body: `Guests cancelled ${params.booking.eventTitle}. Assignment slot released automatically.`,
        relatedId: params.booking.id,
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.booking.id}`);
  }
}

export async function verifyAndCheckInBookingGuests(params: {
  bookingId: string;
  qrTokenInput?: string;
  selectedEventId: string;
  selectedClubId: string;
  staffUid: string;
  guestUpdates: { guestKey: string; nextStatus: BookingGuestEntry['attendanceStatus']; reason?: string }[];
}): Promise<{
  checkedInCount: number;
  coupleCompleted: boolean;
  sourcingPayoutAmount: number;
  coordinationFeeAmount: number;
}> {
  if (params.qrTokenInput?.trim()) {
    await verifyServerBookingQr({
      qrToken: params.qrTokenInput.trim(),
      expectedEventId: params.selectedEventId,
      expectedClubId: params.selectedClubId,
    });
  }

  let resultSummary = {
    checkedInCount: 0,
    coupleCompleted: false,
    sourcingPayoutAmount: 0,
    coordinationFeeAmount: 0,
  };

  try {
    await runTransaction(db, async (tx) => {
      const bookingRef = doc(db, 'crowdBookings', params.bookingId);
      const earningRef = doc(db, 'bookingEarnings', `earn_${params.bookingId}`);
      const [bookingSnap, earningSnap] = await Promise.all([
        tx.get(bookingRef),
        tx.get(earningRef),
      ]);
      if (!bookingSnap.exists()) throw new Error('Booking not found.');

      const booking = bookingSnap.data() as CrowdBooking;
      if (booking.eventId !== params.selectedEventId || booking.clubId !== params.selectedClubId) {
        throw new Error('Wrong-event or wrong-club pass: you can only check in bookings for your selected event/venue.');
      }
      if (['cancelled', 'event_cancelled'].includes(booking.workflowStatus)) {
        throw new Error('Cannot check in a cancelled or voided booking.');
      }

      const updateMap = new Map(params.guestUpdates.map((u) => [u.guestKey, u]));
      const nowTs = Timestamp.now();

      const updatedGuests: BookingGuestEntry[] = (booking.guests || []).map((g) => {
        const requested = updateMap.get(g.guestKey);
        if (!requested) return g;

        if (requested.nextStatus === 'checked_in') {
          if (g.attendanceStatus === 'checked_in' || g.attendanceStatus === 'exited') {
            throw new Error(`Duplicate check-in blocked: "${g.fullName}" has already checked in.`);
          }
          if (g.attendanceStatus === 'cancelled') {
            throw new Error(`"${g.fullName}" was cancelled and cannot check in.`);
          }
          return {
            ...g,
            attendanceStatus: 'checked_in',
            checkedInAt: nowTs,
            checkedInByUid: params.staffUid,
          };
        }

        if (requested.nextStatus === 'club_rejected') {
          return {
            ...g,
            attendanceStatus: 'club_rejected',
            rejectionReason: (requested.reason || 'Rejected at venue gate').slice(0, 120),
          };
        }

        if (requested.nextStatus === 'no_show') {
          return {
            ...g,
            attendanceStatus: 'no_show',
          };
        }

        return g;
      });

      const metrics = computeCoupleMetrics(updatedGuests, booking.expectedCouples);
      const financials = computeBookingFinancials({
        supplyMode: booking.supplyMode,
        sourcePromoterUid: booking.sourcePromoterUid,
        coordinatorUid: booking.coordinatorUid,
        checkedInCount: metrics.checkedInCount,
        coupleCompleted: metrics.coupleCompleted,
        expectedCouples: booking.expectedCouples,
        completedCouplesCount: metrics.completedCouplesCount,
        lockedSourcingRatePerGuest: booking.lockedSourcingRatePerGuest,
        lockedCoordinationRatePerGuest: booking.lockedCoordinationRatePerGuest,
        lockedClubBillingRatePerGuest: booking.lockedClubBillingRatePerGuest,
        adjustmentAmount: earningSnap.exists() ? (earningSnap.data() as BookingEarning).adjustmentAmount || 0 : 0,
      });

      tx.update(bookingRef, {
        guests: updatedGuests,
        checkedInCount: metrics.checkedInCount,
        noShowCount: metrics.noShowCount,
        clubRejectedCount: metrics.clubRejectedCount,
        exitedCount: metrics.exitedCount,
        completedCouplesCount: metrics.completedCouplesCount,
        coupleCompleted: metrics.coupleCompleted,
        workflowStatus: metrics.workflowStatusSuggestion,
        qrLastVerifiedAt: serverTimestamp(),
        qrLastVerifiedByUid: params.staffUid,
        updatedAt: serverTimestamp(),
      });

      const nextEarningStatus: EarningLifecycleStatus =
        metrics.checkedInCount > 0 ? 'Approved' : metrics.noShowCount === booking.totalGuests ? 'Reversed' : 'Pending';

      if (earningSnap.exists()) {
        const existingEarning = earningSnap.data() as BookingEarning;
        const preserveAdminStatuses: EarningLifecycleStatus[] = ['Payable', 'Processing', 'Paid', 'Disputed', 'On Hold'];
        const resolvedStatus = preserveAdminStatuses.includes(existingEarning.status)
          ? existingEarning.status
          : nextEarningStatus;

        tx.update(earningRef, {
          eligibleGuestCount: financials.eligibleGuestCount,
          verifiedCheckedInCount: metrics.checkedInCount,
          coupleCompleted: metrics.coupleCompleted,
          sourcingPayoutAmount: financials.sourcingPayoutAmount,
          coordinationFeeAmount: financials.coordinationFeeAmount,
          tonightGrossSpread: financials.tonightGrossSpread,
          netTotalPayable: financials.netTotalPayable,
          status: resolvedStatus,
          notes: `Updated from verified gate check-in (${metrics.checkedInCount}/${booking.totalGuests} entered).`,
          updatedAt: serverTimestamp(),
        });
      }

      resultSummary = {
        checkedInCount: metrics.checkedInCount,
        coupleCompleted: metrics.coupleCompleted,
        sourcingPayoutAmount: financials.sourcingPayoutAmount,
        coordinationFeeAmount: financials.coordinationFeeAmount,
      };
    });

    await writeAuditLogEntry({
      action: 'qr_gate_attendance_recorded',
      entityType: 'qr_checkin',
      entityId: params.bookingId,
      bookingId: params.bookingId,
      actorUid: params.staffUid,
      actorRole: 'gate_staff',
      reason: 'Verified gate attendance update',
      previousStatus: 'verified_scan',
      newStatus: `${resultSummary.checkedInCount} checked in`,
      metadataSummary: `Couple completed: ${resultSummary.coupleCompleted}`,
    });

    return resultSummary;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.bookingId}`);
  }
}

export async function recordExplicitGuestExit(params: {
  booking: CrowdBooking;
  guestKey: string;
  staffUid: string;
  reason: string;
}): Promise<void> {
  const nowTs = Timestamp.now();
  const target = params.booking.guests.find((g) => g.guestKey === params.guestKey);
  if (!target || target.attendanceStatus !== 'checked_in') {
    throw new Error('Explicit exit can only be recorded for an actively checked-in guest.');
  }

  const updatedGuests = params.booking.guests.map((g) =>
    g.guestKey === params.guestKey
      ? {
          ...g,
          attendanceStatus: 'exited' as const,
          exitedAt: nowTs,
          exitedByUid: params.staffUid,
          exitReason: (params.reason || 'Explicitly scanned/logged exit at gate').slice(0, 120),
        }
      : g
  );
  const metrics = computeCoupleMetrics(updatedGuests, params.booking.expectedCouples);

  try {
    await updateDoc(doc(db, 'crowdBookings', params.booking.id), {
      guests: updatedGuests,
      exitedCount: metrics.exitedCount,
      updatedAt: serverTimestamp(),
    });
    await writeAuditLogEntry({
      action: 'explicit_guest_exit_recorded',
      entityType: 'qr_checkin',
      entityId: params.booking.id,
      bookingId: params.booking.id,
      actorUid: params.staffUid,
      actorRole: 'gate_staff',
      reason: params.reason || 'Explicit exit recorded at gate',
      previousStatus: 'checked_in',
      newStatus: 'exited',
      metadataSummary: `Guest: ${target.fullName}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `crowdBookings/${params.booking.id}`);
  }
}

export async function updateEarningLifecycle(params: {
  earning: BookingEarning;
  nextStatus: EarningLifecycleStatus;
  actorUid: string;
  settlementReference?: string;
  adjustmentAmount?: number;
  adjustmentReason?: string;
  notes?: string;
}): Promise<void> {
  if (params.nextStatus === 'Paid' && !(params.settlementReference || '').trim()) {
    throw new Error('A confirmed bank/UPI settlement reference is required before marking Paid.');
  }

  const adj = params.adjustmentAmount ?? params.earning.adjustmentAmount ?? 0;
  const netTotalPayable = Math.max(
    0,
    params.earning.sourcingPayoutAmount + params.earning.coordinationFeeAmount + adj
  );

  try {
    const isConfirmedPaid = params.nextStatus === 'Paid';
    await updateDoc(doc(db, 'bookingEarnings', params.earning.id), {
      status: params.nextStatus,
      adjustmentAmount: adj,
      adjustmentReason: (params.adjustmentReason ?? params.earning.adjustmentReason).slice(0, 240),
      netTotalPayable,
      settlementReference: (params.settlementReference ?? params.earning.settlementReference).slice(0, 120),
      settlementConfirmedByUid: isConfirmedPaid ? params.actorUid : params.earning.settlementConfirmedByUid,
      settlementConfirmedAt: isConfirmedPaid ? serverTimestamp() : null,
      notes: (params.notes ?? params.earning.notes).slice(0, 300),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLogEntry({
      action: adj !== params.earning.adjustmentAmount ? 'payout_status_and_adjustment' : 'payout_status_changed',
      entityType: adj !== params.earning.adjustmentAmount ? 'rate' : 'earning',
      entityId: params.earning.id,
      bookingId: params.earning.bookingId,
      actorUid: params.actorUid,
      actorRole: 'admin',
      reason: params.adjustmentReason || params.notes || `Status moved to ${params.nextStatus}`,
      previousStatus: params.earning.status,
      newStatus: params.nextStatus,
      metadataSummary: `Sourcing: ${params.earning.sourcingPayoutAmount} | Coord: ${params.earning.coordinationFeeAmount} | Net: ${netTotalPayable}`,
    });

    await dispatchBusinessNotification({
      userId: params.earning.sourcePromoterUid,
      type: 'payout',
      title: `Payout ${params.nextStatus} · ${params.earning.bookingCode}`,
      body: `Settlement status updated to ${params.nextStatus}.`,
      relatedId: params.earning.bookingId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `bookingEarnings/${params.earning.id}`);
  }
}

export async function reportBookingDispute(params: {
  booking?: CrowdBooking;
  earning?: BookingEarning;
  feedbackId?: string;
  category: DisputeCategory;
  raisedByUid: string;
  raisedByRole: string;
  responsibleUid?: string;
  responsiblePartyLabel?: string;
  reason: string;
}): Promise<string> {
  if (params.reason.trim().length < 3) {
    throw new Error('Provide a clear reason for the incident or dispute.');
  }
  const id = makeBizId('disp');
  const bookingId = params.booking?.id || params.earning?.bookingId || '';
  const bookingCode = params.booking?.bookingCode || params.earning?.bookingCode || '';
  const participantSet = new Set<string>([
    params.raisedByUid,
    ...(params.booking?.participantUids || []),
    ...(params.earning?.participantUids || []),
  ]);
  if (params.responsibleUid) participantSet.add(params.responsibleUid);

  const firstEntry: DisputeResolutionEntry = {
    actorUid: params.raisedByUid,
    actorRole: params.raisedByRole,
    action: 'opened',
    note: params.reason.trim().slice(0, 300),
    status: 'open',
    atIso: new Date().toISOString(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'bookingDisputes', id), {
      id,
      bookingId,
      bookingCode,
      earningId: params.earning?.id || '',
      feedbackId: params.feedbackId || '',
      eventId: params.booking?.eventId || params.earning?.eventId || '',
      clubId: params.booking?.clubId || params.earning?.clubId || '',
      clubName: params.booking?.clubName || params.earning?.clubName || '',
      category: params.category,
      raisedByUid: params.raisedByUid,
      raisedByRole: params.raisedByRole,
      responsibleUid: params.responsibleUid || '',
      responsiblePartyLabel: params.responsiblePartyLabel || 'Under Investigation',
      reason: params.reason.trim().slice(0, 400),
      status: 'open',
      resolutionSummary: '',
      resolvedByUid: '',
      history: [firstEntry],
      participantUids: Array.from(participantSet),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    if (params.booking) {
      batch.update(doc(db, 'crowdBookings', params.booking.id), {
        disputeOpenCount: (params.booking.disputeOpenCount || 0) + 1,
        workflowStatus:
          params.category === 'event_or_club_cancelled'
            ? 'event_cancelled'
            : params.booking.workflowStatus,
        updatedAt: serverTimestamp(),
      });
    }

    if (params.earning && params.earning.status !== 'Paid' && params.earning.status !== 'Reversed') {
      batch.update(doc(db, 'bookingEarnings', params.earning.id), {
        status: 'Disputed',
        disputeId: id,
        notes: `Flagged in dispute: ${params.category}`,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();

    await writeAuditLogEntry({
      action: `dispute_opened_${params.category}`,
      entityType: 'dispute',
      entityId: id,
      bookingId,
      actorUid: params.raisedByUid,
      actorRole: params.raisedByRole,
      reason: params.reason,
      previousStatus: 'none',
      newStatus: 'open',
    });

    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `bookingDisputes/${id}`);
  }
}

export async function updateDisputeResolution(params: {
  dispute: BookingDispute;
  nextStatus: DisputeStatus;
  resolutionSummary: string;
  actorUid: string;
  actorRole: string;
  responsiblePartyLabel?: string;
}): Promise<void> {
  const entry: DisputeResolutionEntry = {
    actorUid: params.actorUid,
    actorRole: params.actorRole,
    action: `status_${params.nextStatus}`,
    note: params.resolutionSummary.slice(0, 300),
    status: params.nextStatus,
    atIso: new Date().toISOString(),
  };

  try {
    await updateDoc(doc(db, 'bookingDisputes', params.dispute.id), {
      status: params.nextStatus,
      resolutionSummary: params.resolutionSummary.slice(0, 400),
      resolvedByUid: ['resolved_upheld', 'resolved_adjusted', 'dismissed'].includes(params.nextStatus)
        ? params.actorUid
        : params.dispute.resolvedByUid,
      responsiblePartyLabel: params.responsiblePartyLabel ?? params.dispute.responsiblePartyLabel,
      history: [...(params.dispute.history || []), entry].slice(-50),
      updatedAt: serverTimestamp(),
    });

    await writeAuditLogEntry({
      action: 'dispute_resolution_updated',
      entityType: 'dispute',
      entityId: params.dispute.id,
      bookingId: params.dispute.bookingId,
      actorUid: params.actorUid,
      actorRole: params.actorRole,
      reason: params.resolutionSummary,
      previousStatus: params.dispute.status,
      newStatus: params.nextStatus,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `bookingDisputes/${params.dispute.id}`);
  }
}

export async function submitStaffFeedback(params: {
  booking: CrowdBooking;
  staffUid: string;
  staffName: string;
  rating: number;
  reason: string;
}): Promise<void> {
  if (params.booking.checkedInCount <= 0) {
    throw new Error('Staff feedback is only enabled after verified entry attendance.');
  }
  if (params.rating < 1 || params.rating > 5) {
    throw new Error('Rating must be between 1 and 5.');
  }
  if (params.rating <= 3 && params.reason.trim().length < 5) {
    throw new Error('A clear written reason (min 5 chars) is mandatory for ratings of 3 stars or lower.');
  }

  const targetPromoterUid = params.booking.coordinatorUid || params.booking.sourcePromoterUid;
  const targetTonightId = params.booking.coordinatorTonightId || params.booking.sourceTonightId;
  const targetName = params.booking.coordinatorName || params.booking.sourceName;
  const feedbackId = `fb_${params.booking.id}`;

  try {
    const existingSnap = await getDoc(doc(db, 'staffFeedback', feedbackId));
    if (existingSnap.exists()) {
      throw new Error('Staff feedback has already been submitted for this booking.');
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'staffFeedback', feedbackId), {
      id: feedbackId,
      bookingId: params.booking.id,
      bookingCode: params.booking.bookingCode,
      eventId: params.booking.eventId,
      clubId: params.booking.clubId,
      clubName: params.booking.clubName,
      staffUid: params.staffUid,
      staffName: params.staffName,
      targetPromoterUid,
      targetTonightId,
      targetName,
      rating: params.rating,
      reason: params.reason.trim().slice(0, 300),
      disputed: false,
      disputeReason: '',
      adminReviewStatus: 'none',
      adminReviewNote: '',
      reviewedByUid: '',
      countsTowardGrade: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'crowdBookings', params.booking.id), {
      feedbackSubmitted: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();

    await writeAuditLogEntry({
      action: 'staff_feedback_submitted',
      entityType: 'feedback',
      entityId: feedbackId,
      bookingId: params.booking.id,
      actorUid: params.staffUid,
      actorRole: 'gate_staff',
      reason: `${params.rating}/5 · ${params.reason.trim()}`,
      previousStatus: 'unrated',
      newStatus: `${params.rating}_stars`,
    });

    await dispatchBusinessNotification({
      userId: targetPromoterUid,
      type: 'feedback',
      title: `Gate Rating · ${params.rating}/5 (${params.booking.bookingCode})`,
      body: params.reason.trim() || `Verified coordination rating received for ${params.booking.clubName}.`,
      relatedId: params.booking.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `staffFeedback/${feedbackId}`);
  }
}

export async function disputeStaffFeedback(params: {
  feedback: StaffFeedback;
  promoterUid: string;
  disputeReason: string;
}): Promise<void> {
  if (params.disputeReason.trim().length < 5) {
    throw new Error('Explain why you are disputing this gate feedback.');
  }
  try {
    await updateDoc(doc(db, 'staffFeedback', params.feedback.id), {
      disputed: true,
      disputeReason: params.disputeReason.trim().slice(0, 300),
      adminReviewStatus: 'under_review',
      updatedAt: serverTimestamp(),
    });

    await writeAuditLogEntry({
      action: 'staff_feedback_disputed',
      entityType: 'feedback',
      entityId: params.feedback.id,
      bookingId: params.feedback.bookingId,
      actorUid: params.promoterUid,
      actorRole: 'promoter',
      reason: params.disputeReason.trim(),
      previousStatus: params.feedback.adminReviewStatus,
      newStatus: 'under_review',
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staffFeedback/${params.feedback.id}`);
  }
}

export async function adminReviewStaffFeedback(params: {
  feedback: StaffFeedback;
  adminUid: string;
  decision: 'upheld' | 'overturned';
  adminReviewNote: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'staffFeedback', params.feedback.id), {
      adminReviewStatus: params.decision,
      adminReviewNote: params.adminReviewNote.trim().slice(0, 300),
      reviewedByUid: params.adminUid,
      countsTowardGrade: params.decision === 'upheld',
      updatedAt: serverTimestamp(),
    });
    await writeAuditLogEntry({
      action: `staff_feedback_${params.decision}`,
      entityType: 'feedback',
      entityId: params.feedback.id,
      bookingId: params.feedback.bookingId,
      actorUid: params.adminUid,
      actorRole: 'admin',
      reason: params.adminReviewNote,
      previousStatus: params.feedback.adminReviewStatus,
      newStatus: params.decision,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `staffFeedback/${params.feedback.id}`);
  }
}

export async function promoteMatchToCrowdBooking(params: {
  match: MatchRecord;
  club: Club;
  event: ClubEvent;
  actorUid: string;
  actorTonightId: string;
  actorName: string;
}): Promise<{ bookingId: string; bookingCode: string }> {
  const guests: BookingGuestInput[] = [
    {
      guestKey: normalizeGuestKey(params.match.userAName, params.match.userA),
      fullName: params.match.userAName || 'Match Partner A',
      guestType: 'couple_primary',
      gender: 'Other',
      userUid: params.match.userA,
    },
    {
      guestKey: normalizeGuestKey(params.match.userBName, params.match.userB),
      fullName: params.match.userBName || 'Match Partner B',
      guestType: 'couple_partner',
      gender: 'Other',
      userUid: params.match.userB,
    },
  ];
  const res = await submitCrowdSupply({
    supplyMode: 'i_have_crowd',
    joinType: 'direct_join',
    sourcePromoterUid: params.actorUid,
    sourceTonightId: params.actorTonightId,
    sourceName: params.actorName,
    club: params.club,
    event: params.event,
    guests,
    notes: `Confirmed TONIGHT Match Couple (${params.match.id})`,
  });
  return {
    bookingId: res.bookingId || res.submissionId,
    bookingCode: res.bookingCode || 'BK-MATCH',
  };
}
