import type {
  AssignmentStatus,
  BookingEarning,
  BookingGuestEntry,
  BookingGuestInput,
  BookingWorkflowStatus,
  CrowdBooking,
  CrowdSupplyMode,
  PerformanceSummary,
  StaffFeedback,
} from '../types';

export const DEFAULT_SOURCING_RATE_PER_GUEST = 350;
export const DEFAULT_COORDINATION_RATE_PER_GUEST = 200;
export const DEFAULT_CLUB_BILLING_RATE_PER_GUEST = 750;
export const MIN_PERFORMANCE_SAMPLE = 3;
export const MAX_COORDINATOR_REJECTIONS = 3;

export interface CoordinatorDirectoryEntry {
  uid: string;
  tonightId?: string;
  name: string;
  assignedClubIds: string[];
  isCoordinatorEligible: boolean;
  coordinatorAvailable: boolean;
  active: boolean;
}

export function normalizeGuestKey(fullName: string, identifier?: string): string {
  const base = (identifier || fullName || 'guest')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return base || 'guest';
}

export function buildBookingGuestsFromInputs(inputs: BookingGuestInput[]): {
  guests: BookingGuestEntry[];
  expectedCouples: number;
} {
  const guests: BookingGuestEntry[] = inputs.map((item) => ({
    guestKey: normalizeGuestKey(item.fullName, item.tonightId || item.userUid || item.guestKey || item.fullName),
    fullName: item.fullName.trim(),
    guestType: item.guestType,
    gender: item.gender,
    ...(item.userUid ? { userUid: item.userUid } : {}),
    ...(item.tonightId ? { tonightId: item.tonightId } : {}),
    attendanceStatus: 'pending',
    checkedInAt: null,
    checkedInByUid: '',
    exitedAt: null,
    exitedByUid: '',
    exitReason: '',
    rejectionReason: '',
  }));

  const primaryCouples = guests.filter((g) => g.guestType === 'couple_primary').length;
  const partnerCouples = guests.filter((g) => g.guestType === 'couple_partner').length;
  const expectedCouples = Math.min(primaryCouples, partnerCouples);

  return { guests, expectedCouples };
}

export function computeCoupleMetrics(guests: BookingGuestEntry[], expectedCouplesInput?: number): {
  checkedInCount: number;
  noShowCount: number;
  clubRejectedCount: number;
  exitedCount: number;
  completedCouplesCount: number;
  coupleCompleted: boolean;
  workflowStatusSuggestion: BookingWorkflowStatus;
} {
  const checkedInCount = guests.filter((g) => g.attendanceStatus === 'checked_in' || g.attendanceStatus === 'exited').length;
  const exitedCount = guests.filter((g) => g.attendanceStatus === 'exited').length;
  const noShowCount = guests.filter((g) => g.attendanceStatus === 'no_show').length;
  const clubRejectedCount = guests.filter((g) => g.attendanceStatus === 'club_rejected').length;

  const primariesChecked = guests.filter(
    (g) => g.guestType === 'couple_primary' && (g.attendanceStatus === 'checked_in' || g.attendanceStatus === 'exited')
  ).length;
  const partnersChecked = guests.filter(
    (g) => g.guestType === 'couple_partner' && (g.attendanceStatus === 'checked_in' || g.attendanceStatus === 'exited')
  ).length;
  const completedCouplesCount = Math.min(primariesChecked, partnersChecked);

  const expectedCouples =
    typeof expectedCouplesInput === 'number'
      ? expectedCouplesInput
      : Math.min(
          guests.filter((g) => g.guestType === 'couple_primary').length,
          guests.filter((g) => g.guestType === 'couple_partner').length
        );

  // Partial couple attendance NEVER counts as a completed couple
  const coupleCompleted = expectedCouples > 0 ? completedCouplesCount >= expectedCouples : false;

  const allResolved = guests.length > 0 && guests.every((g) => g.attendanceStatus !== 'pending');
  let workflowStatusSuggestion: BookingWorkflowStatus = 'confirmed';
  if (guests.length > 0 && guests.every((g) => g.attendanceStatus === 'cancelled')) {
    workflowStatusSuggestion = 'cancelled';
  } else if (guests.length > 0 && guests.every((g) => g.attendanceStatus === 'club_rejected')) {
    workflowStatusSuggestion = 'club_rejected';
  } else if (guests.length > 0 && guests.every((g) => g.attendanceStatus === 'no_show')) {
    workflowStatusSuggestion = 'no_show';
  } else if (checkedInCount > 0 && checkedInCount < guests.length) {
    workflowStatusSuggestion = 'checked_in_partial';
  } else if (checkedInCount === guests.length && guests.length > 0) {
    workflowStatusSuggestion = allResolved ? 'completed' : 'checked_in_complete';
  }

  return {
    checkedInCount,
    noShowCount,
    clubRejectedCount,
    exitedCount,
    completedCouplesCount,
    coupleCompleted,
    workflowStatusSuggestion,
  };
}

export interface FinancialBreakdownInput {
  supplyMode: CrowdSupplyMode;
  sourcePromoterUid: string;
  coordinatorUid: string;
  checkedInCount: number;
  coupleCompleted: boolean;
  expectedCouples: number;
  completedCouplesCount: number;
  lockedSourcingRatePerGuest: number;
  lockedCoordinationRatePerGuest: number;
  lockedClubBillingRatePerGuest: number;
  adjustmentAmount?: number;
}

export function computeBookingFinancials(input: FinancialBreakdownInput): {
  eligibleGuestCount: number;
  sourcingPayoutAmount: number;
  coordinationFeeAmount: number;
  tonightGrossSpread: number;
  netTotalPayable: number;
} {
  // Only verified attendance generates payable earnings.
  // For couple bookings with partial attendance, single checked-in guest cannot claim completed couple bonus.
  const eligibleGuestCount = Math.max(0, input.checkedInCount);
  const sourcingPayoutAmount =
    eligibleGuestCount > 0 ? eligibleGuestCount * Math.max(0, input.lockedSourcingRatePerGuest) : 0;

  // Enforce zero double payment for the same responsibility:
  // - 'i_have_crowd' pays Sourcing Payout only (coordinationFeeAmount = 0).
  // - If sourcePromoterUid === coordinatorUid, no duplicate coordination fee on top of sourcing payout.
  const hasDistinctCoordinator =
    input.supplyMode === 'plus_crowd' &&
    Boolean(input.coordinatorUid) &&
    input.coordinatorUid !== input.sourcePromoterUid;

  const coordinationFeeAmount =
    hasDistinctCoordinator && eligibleGuestCount > 0
      ? eligibleGuestCount * Math.max(0, input.lockedCoordinationRatePerGuest)
      : 0;

  const grossClubBill =
    eligibleGuestCount > 0 ? eligibleGuestCount * Math.max(0, input.lockedClubBillingRatePerGuest) : 0;
  const tonightGrossSpread = grossClubBill - sourcingPayoutAmount - coordinationFeeAmount;
  const adjustment = input.adjustmentAmount ?? 0;
  const netTotalPayable = Math.max(0, sourcingPayoutAmount + coordinationFeeAmount + adjustment);

  return {
    eligibleGuestCount,
    sourcingPayoutAmount,
    coordinationFeeAmount,
    tonightGrossSpread,
    netTotalPayable,
  };
}

export function resolveRejectionRouting(params: {
  currentRejectedUids: string[];
  nonResponseUids: string[];
  rejectingUid: string;
  candidates: CoordinatorDirectoryEntry[];
  clubId: string;
  sourcePromoterUid: string;
}): {
  updatedRejectedUids: string[];
  nextCoordinator: CoordinatorDirectoryEntry | null;
  assignmentStatus: AssignmentStatus;
  workflowStatus: BookingWorkflowStatus;
  operationsEscalated: boolean;
} {
  const updatedRejectedUids = params.currentRejectedUids.includes(params.rejectingUid)
    ? [...params.currentRejectedUids]
    : [...params.currentRejectedUids, params.rejectingUid];

  // After rejection by three different eligible coordinators, move directly to TONIGHT Operations
  if (updatedRejectedUids.length >= MAX_COORDINATOR_REJECTIONS) {
    return {
      updatedRejectedUids,
      nextCoordinator: null,
      assignmentStatus: 'ops_escalated',
      workflowStatus: 'approved_awaiting_assignment',
      operationsEscalated: true,
    };
  }

  const nextCoordinator =
    params.candidates.find(
      (c) =>
        c.active &&
        c.isCoordinatorEligible &&
        c.coordinatorAvailable &&
        c.uid !== params.sourcePromoterUid &&
        !updatedRejectedUids.includes(c.uid) &&
        !params.nonResponseUids.includes(c.uid) &&
        (c.assignedClubIds.length === 0 || c.assignedClubIds.includes(params.clubId))
    ) || null;

  if (!nextCoordinator) {
    return {
      updatedRejectedUids,
      nextCoordinator: null,
      assignmentStatus: 'ops_escalated',
      workflowStatus: 'approved_awaiting_assignment',
      operationsEscalated: true,
    };
  }

  return {
    updatedRejectedUids,
    nextCoordinator,
    assignmentStatus: 'offered',
    workflowStatus: 'assigned',
    operationsEscalated: false,
  };
}

export function computePerformanceGrade(params: {
  uid: string;
  bookings: CrowdBooking[];
  feedbacks: StaffFeedback[];
  earnings: BookingEarning[];
}): PerformanceSummary {
  const myBookings = params.bookings.filter(
    (b) => b.sourcePromoterUid === params.uid || b.coordinatorUid === params.uid
  );
  const verifiedBookings = myBookings.filter((b) => b.checkedInCount > 0 || b.noShowCount > 0 || b.workflowStatus === 'completed');
  const verifiedGuestsCheckedIn = myBookings.reduce((sum, b) => sum + (b.checkedInCount || 0), 0);
  const completedCouplesCount = myBookings.reduce((sum, b) => sum + (b.completedCouplesCount || 0), 0);
  const noShowCount = myBookings.reduce((sum, b) => sum + (b.noShowCount || 0), 0);
  const rejectedAssignmentsCount = params.bookings.filter((b) =>
    (b.rejectedCoordinatorUids || []).includes(params.uid)
  ).length;
  const expiredAssignmentsCount = params.bookings.filter((b) =>
    (b.nonResponseCoordinatorUids || []).includes(params.uid)
  ).length;

  const validFeedbacks = params.feedbacks.filter(
    (f) => f.targetPromoterUid === params.uid && f.countsTowardGrade && f.adminReviewStatus !== 'overturned'
  );
  const ratedOpsCount = validFeedbacks.length;
  const averageStaffRating =
    ratedOpsCount > 0
      ? Number((validFeedbacks.reduce((sum, f) => sum + f.rating, 0) / ratedOpsCount).toFixed(2))
      : 0;

  const verifiedOpsCount = verifiedBookings.length;
  const isProvisional = verifiedOpsCount < MIN_PERFORMANCE_SAMPLE;

  if (isProvisional) {
    return {
      uid: params.uid,
      verifiedOpsCount,
      verifiedGuestsCheckedIn,
      completedCouplesCount,
      noShowCount,
      rejectedAssignmentsCount,
      expiredAssignmentsCount,
      averageStaffRating,
      ratedOpsCount,
      gradeLabel: `Provisional (${verifiedOpsCount}/${MIN_PERFORMANCE_SAMPLE} ops)`,
      isProvisional: true,
      minSampleRequired: MIN_PERFORMANCE_SAMPLE,
    };
  }

  // Weighted composite score so a single negative rating never destroys a promoter's grade
  const attendanceReliability =
    verifiedGuestsCheckedIn + noShowCount > 0
      ? verifiedGuestsCheckedIn / (verifiedGuestsCheckedIn + noShowCount)
      : 1;
  const ratingScore = ratedOpsCount > 0 ? averageStaffRating / 5 : 0.85;
  const rejectionPenalty = Math.min(0.25, rejectedAssignmentsCount * 0.04);
  const composite = attendanceReliability * 0.55 + ratingScore * 0.45 - rejectionPenalty;

  let gradeLabel = 'C';
  if (composite >= 0.9) gradeLabel = 'S';
  else if (composite >= 0.78) gradeLabel = 'A';
  else if (composite >= 0.62) gradeLabel = 'B';

  return {
    uid: params.uid,
    verifiedOpsCount,
    verifiedGuestsCheckedIn,
    completedCouplesCount,
    noShowCount,
    rejectedAssignmentsCount,
    expiredAssignmentsCount,
    averageStaffRating,
    ratedOpsCount,
    gradeLabel,
    isProvisional: false,
    minSampleRequired: MIN_PERFORMANCE_SAMPLE,
  };
}
