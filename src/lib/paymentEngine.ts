import type { TableBookingPriceBreakdown, TablePricingModel } from '../types';

export const TONIGHT_PLATFORM_UPI = '7456891265@pthdfc';

export interface TablePricingInput {
  pricingModel: TablePricingModel;
  fixedPriceInr: number;
  minimumSpendInr: number;
  coverChargeInr: number;
  depositInr: number;
  convenienceFeeInr: number;
  taxPercent: number;
}

export function computeTablePriceBreakdown(
  table: TablePricingInput,
  guestCount: number
): TableBookingPriceBreakdown {
  const safeGuests = Math.max(1, Math.min(50, Math.round(guestCount || 1)));
  const convFee = Math.max(0, Math.round(table.convenienceFeeInr || 0));
  const taxPct = Math.max(0, Math.min(35, Number(table.taxPercent || 0)));

  let basePayable = 0;
  let minimumSpendInr = 0;
  let coverChargeInr = 0;
  let depositInr = 0;
  let balanceAtVenueInr = 0;

  if (table.pricingModel === 'fixed_price') {
    basePayable = Math.max(0, Math.round(table.fixedPriceInr || 0));
  } else if (table.pricingModel === 'minimum_spend') {
    minimumSpendInr = Math.max(0, Math.round(table.minimumSpendInr || 0));
    depositInr = Math.max(0, Math.round(table.depositInr || Math.round(minimumSpendInr * 0.25)));
    basePayable = depositInr > 0 ? depositInr : minimumSpendInr;
    balanceAtVenueInr = Math.max(0, minimumSpendInr - basePayable);
  } else if (table.pricingModel === 'cover_charge') {
    const perGuestOrFlat = Math.max(0, Math.round(table.coverChargeInr || 0));
    coverChargeInr = perGuestOrFlat;
    basePayable = perGuestOrFlat * safeGuests;
  } else {
    depositInr = Math.max(0, Math.round(table.depositInr || 0));
    minimumSpendInr = Math.max(0, Math.round(table.minimumSpendInr || 0));
    basePayable = depositInr;
    balanceAtVenueInr = Math.max(0, minimumSpendInr - depositInr);
  }

  const taxInr = Math.round(((basePayable + convFee) * taxPct) / 100);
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
    balanceAtVenueInr,
  };
}

export interface ClubRoutingValidationInput {
  clubId: string;
  clubName: string;
  merchantDisplayName?: string;
  upiId?: string;
  gatewayAccountId?: string;
  verificationStatus?: string;
  isActive?: boolean;
  tonightPlatformUpi?: string;
}

export function validateClubPaymentRouting(
  config: ClubRoutingValidationInput | null | undefined
): { valid: boolean; reason?: string } {
  if (!config || !config.clubId) {
    return {
      valid: false,
      reason: 'Online table payments are currently unavailable for this club because its merchant payout profile has not been configured yet.',
    };
  }
  const normalizedTonightUpi = (config.tonightPlatformUpi || TONIGHT_PLATFORM_UPI).trim().toLowerCase();
  const clubUpi = (config.upiId || '').trim().toLowerCase();

  if (!config.isActive) {
    return {
      valid: false,
      reason: `Online table booking is paused for ${config.clubName || 'this club'}.`,
    };
  }
  if (config.verificationStatus !== 'verified') {
    return {
      valid: false,
      reason: `${config.clubName || 'This club'} merchant account KYC is pending verification. Online table booking is disabled until verified.`,
    };
  }
  if (!clubUpi || !clubUpi.includes('@')) {
    return {
      valid: false,
      reason: `${config.clubName || 'This club'} does not have a valid merchant UPI ID configured.`,
    };
  }
  if (clubUpi === normalizedTonightUpi || clubUpi === TONIGHT_PLATFORM_UPI) {
    return {
      valid: false,
      reason: 'Security isolation block: Club table payments can never route to TONIGHT platform subscription UPI.',
    };
  }
  return { valid: true };
}

export function computeSlotAvailability(params: {
  totalUnitsPerSlot: number;
  blockedDates?: string[];
  blockedSlots?: string[];
  bookingDate: string;
  timeSlot: string;
  activeBookedCount: number;
  activeHoldCount: number;
}): {
  availableUnits: number;
  isBlocked: boolean;
  reason?: string;
} {
  const {
    totalUnitsPerSlot,
    blockedDates = [],
    blockedSlots = [],
    bookingDate,
    timeSlot,
    activeBookedCount,
    activeHoldCount,
  } = params;

  if (blockedDates.includes(bookingDate)) {
    return { availableUnits: 0, isBlocked: true, reason: 'This date is blocked by the venue.' };
  }
  if (blockedSlots.includes(`${bookingDate}|${timeSlot}`)) {
    return { availableUnits: 0, isBlocked: true, reason: 'This time slot is blocked by the venue.' };
  }

  const total = Math.max(0, Math.round(totalUnitsPerSlot || 0));
  const used = Math.max(0, activeBookedCount) + Math.max(0, activeHoldCount);
  const availableUnits = Math.max(0, total - used);
  return {
    availableUnits,
    isBlocked: false,
    reason: availableUnits === 0 ? 'All units for this time slot are currently booked or held.' : undefined,
  };
}

export function isClubBookingRefundEligible(bookingDate: string, cancellationPolicy: string): {
  eligibleForAutoRefund: boolean;
  refundPercent: number;
  summary: string;
} {
  const lower = (cancellationPolicy || '').toLowerCase();
  if (lower.includes('non-refundable') || lower.includes('no refund')) {
    return {
      eligibleForAutoRefund: false,
      refundPercent: 0,
      summary: 'Marked non-refundable per club policy; requires venue/admin exception review.',
    };
  }
  const targetMs = Date.parse(`${bookingDate}T20:00:00`);
  if (!Number.isNaN(targetMs)) {
    const hoursBefore = (targetMs - Date.now()) / (60 * 60 * 1000);
    if (hoursBefore >= 24) {
      return {
        eligibleForAutoRefund: true,
        refundPercent: 100,
        summary: 'Cancelled 24+ hours before evening service — eligible for 100% refund.',
      };
    }
    if (hoursBefore >= 6) {
      return {
        eligibleForAutoRefund: true,
        refundPercent: 50,
        summary: 'Cancelled within 6–24 hours of service — eligible for 50% policy refund.',
      };
    }
    return {
      eligibleForAutoRefund: false,
      refundPercent: 0,
      summary: 'Cancelled within 6 hours of service — submitted for manual club refund review.',
    };
  }
  return {
    eligibleForAutoRefund: true,
    refundPercent: 100,
    summary: 'Cancellation submitted under standard venue review policy.',
  };
}
