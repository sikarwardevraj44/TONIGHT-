import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Crown,
  Download,
  Edit3,
  IndianRupee,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type {
  Club,
  ClubPaymentConfig,
  FirstMoveCreditLedgerEntry,
  MembershipPlanConfig,
  PaymentTransaction,
  TableBooking,
  TableBookingStatus,
  TableCategory,
  TableCategoryType,
  TablePricingModel,
  TableRefundRecord,
  UserProfile,
  UserSubscription,
} from '../types';
import { TONIGHT_SUBSCRIPTION_UPI_DEFAULT } from '../types';
import { TONIGHT_PLATFORM_UPI, validateClubPaymentRouting } from '../lib/paymentEngine';
import {
  adminAdjustFirstMoveCredits,
  adminGrantOrRevokeSubscription,
  adminSaveMembershipPlanConfig,
  fetchGatewayStatus,
  GatewayStatusInfo,
  isSubscriptionPlusActive,
} from '../lib/premiumService';
import {
  adminDismissTableBookingHighlight,
  adminProcessTableRefund,
  adminSaveClubPaymentConfig,
  adminSaveTableCategory,
  adminUpdateTableBookingStatus,
} from '../lib/tableBookingService';
import { VIP_TABLE_DEFAULT_IMAGE, getSafeImageSrc } from '../lib/imageUtils';

export type AdminTableFinanceSectionId =
  | 'table_bookings'
  | 'club_tables_payment'
  | 'memberships_finance';

interface AdminTableAndFinancePanelsProps {
  section: AdminTableFinanceSectionId;
  me: UserProfile;
  users: UserProfile[];
  clubs: Club[];
  membershipPlanConfig: MembershipPlanConfig;
  userSubscriptions: UserSubscription[];
  clubPaymentConfigs: ClubPaymentConfig[];
  tableCategories: TableCategory[];
  tableBookings: TableBooking[];
  paymentTransactions: PaymentTransaction[];
  tableRefunds: TableRefundRecord[];
  firstMoveLedger: FirstMoveCreditLedgerEntry[];
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}

const BOOKING_STATUS_OPTIONS: TableBookingStatus[] = [
  'confirmed',
  'completed',
  'cancelled',
  'refund_pending',
  'refunded',
  'failed',
];

const TABLE_TYPES: TableCategoryType[] = [
  'vip',
  'booth',
  'dancefloor',
  'rooftop',
  'private_lounge',
  'cabana',
];

const PRICING_MODELS: { id: TablePricingModel; label: string }[] = [
  { id: 'minimum_spend', label: 'Minimum Spend (Deposit Online + Balance at Venue)' },
  { id: 'fixed_price', label: 'Fixed Full Price Online' },
  { id: 'cover_charge', label: 'Cover Charge Per Guest Online' },
  { id: 'refundable_deposit', label: 'Refundable Booking Deposit Online' },
];

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, headers: string[], rows: unknown[][]): void {
  const lines = [headers.map(csvEscape).join(','), ...rows.map((r) => r.map(csvEscape).join(','))];
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const AdminTableAndFinancePanels: React.FC<AdminTableAndFinancePanelsProps> = ({
  section,
  me,
  users,
  clubs,
  membershipPlanConfig,
  userSubscriptions,
  clubPaymentConfigs,
  tableCategories,
  tableBookings,
  paymentTransactions,
  tableRefunds,
  firstMoveLedger,
  onStatus,
  onError,
}) => {
  // -------------------------------------------------------------------------
  // Section A: Table Bookings & Refunds
  // -------------------------------------------------------------------------
  const [bookingSearch, setBookingSearch] = useState('');
  const [bookingClubFilter, setBookingClubFilter] = useState('ALL');
  const [bookingStatusFilter, setBookingStatusFilter] = useState('ALL');
  const [bookingDateFilter, setBookingDateFilter] = useState('');
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [statusNoteByBooking, setStatusNoteByBooking] = useState<Record<string, string>>({});
  const [nextStatusByBooking, setNextStatusByBooking] = useState<Record<string, TableBookingStatus>>({});
  const [refundGatewayIdById, setRefundGatewayIdById] = useState<Record<string, string>>({});
  const [refundNoteById, setRefundNoteById] = useState<Record<string, string>>({});
  const [busyBookingAction, setBusyBookingAction] = useState(false);

  const filteredBookings = useMemo(() => {
    const q = bookingSearch.trim().toLowerCase();
    return [...tableBookings]
      .sort((a, b) => {
        if (a.isNewAdminHighlight !== b.isNewAdminHighlight) return a.isNewAdminHighlight ? -1 : 1;
        return (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0);
      })
      .filter((b) => {
        if (bookingClubFilter !== 'ALL' && b.clubId !== bookingClubFilter) return false;
        if (bookingStatusFilter !== 'ALL' && b.status !== bookingStatusFilter) return false;
        if (bookingDateFilter && b.bookingDate !== bookingDateFilter) return false;
        if (!q) return true;
        return (
          b.bookingCode.toLowerCase().includes(q) ||
          b.customerName.toLowerCase().includes(q) ||
          b.customerTonightId.toLowerCase().includes(q) ||
          b.clubName.toLowerCase().includes(q) ||
          b.tableName.toLowerCase().includes(q)
        );
      });
  }, [tableBookings, bookingSearch, bookingClubFilter, bookingStatusFilter, bookingDateFilter]);

  const bookingsById = useMemo(
    () => new Map(tableBookings.map((b) => [b.id, b])),
    [tableBookings]
  );

  const pendingRefunds = useMemo(
    () =>
      [...tableRefunds].sort((a, b) => {
        const rank = (s: string) => (s === 'pending' ? 0 : s === 'processing' ? 1 : 2);
        return rank(a.status) - rank(b.status) || (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0);
      }),
    [tableRefunds]
  );

  // -------------------------------------------------------------------------
  // Section B: Club Tables & Merchant Setup
  // -------------------------------------------------------------------------
  const [selectedSetupClubId, setSelectedSetupClubId] = useState<string>(() => clubs[0]?.id || '');
  useEffect(() => {
    if (!selectedSetupClubId && clubs.length > 0) {
      setSelectedSetupClubId(clubs[0].id);
    }
  }, [clubs, selectedSetupClubId]);

  const selectedClub = clubs.find((c) => c.id === selectedSetupClubId) || null;
  const existingClubPayCfg = clubPaymentConfigs.find((c) => c.clubId === selectedSetupClubId);

  const [merchantDisplayName, setMerchantDisplayName] = useState('');
  const [clubUpiId, setClubUpiId] = useState('');
  const [clubGatewayProvider, setClubGatewayProvider] = useState<
    'razorpay_route' | 'razorpay_direct' | 'manual_disabled'
  >('razorpay_route');
  const [clubGatewayAccountId, setClubGatewayAccountId] = useState('');
  const [settlementBankLabel, setSettlementBankLabel] = useState('');
  const [verificationStatus, setVerificationStatus] = useState<
    'unverified' | 'pending_kyc' | 'verified' | 'suspended'
  >('verified');
  const [configIsActive, setConfigIsActive] = useState(true);
  const [verifiedNote, setVerifiedNote] = useState('');
  const [busySaveClubPay, setBusySaveClubPay] = useState(false);

  useEffect(() => {
    if (!selectedClub) return;
    if (existingClubPayCfg) {
      setMerchantDisplayName(existingClubPayCfg.merchantDisplayName || selectedClub.name);
      setClubUpiId(existingClubPayCfg.upiId || '');
      setClubGatewayProvider(existingClubPayCfg.gatewayProvider || 'razorpay_route');
      setClubGatewayAccountId(existingClubPayCfg.gatewayAccountId || '');
      setSettlementBankLabel(existingClubPayCfg.settlementBankLabel || '');
      setVerificationStatus(existingClubPayCfg.verificationStatus || 'unverified');
      setConfigIsActive(Boolean(existingClubPayCfg.isActive));
      setVerifiedNote(existingClubPayCfg.verifiedNote || '');
    } else {
      setMerchantDisplayName(selectedClub.name);
      setClubUpiId('');
      setClubGatewayProvider('razorpay_route');
      setClubGatewayAccountId('');
      setSettlementBankLabel('');
      setVerificationStatus('pending_kyc');
      setConfigIsActive(false);
      setVerifiedNote('');
    }
  }, [selectedClub?.id, existingClubPayCfg]);

  // Table Category Editor State
  const [editingTableId, setEditingTableId] = useState<string>('');
  const [tblName, setTblName] = useState('');
  const [tblType, setTblType] = useState<TableCategoryType>('vip');
  const [tblDescription, setTblDescription] = useState('');
  const [tblImageUrl, setTblImageUrl] = useState(VIP_TABLE_DEFAULT_IMAGE);
  const [tblMinGuests, setTblMinGuests] = useState(2);
  const [tblMaxGuests, setTblMaxGuests] = useState(8);
  const [tblPricingModel, setTblPricingModel] = useState<TablePricingModel>('minimum_spend');
  const [tblFixedPrice, setTblFixedPrice] = useState(12000);
  const [tblMinSpend, setTblMinSpend] = useState(15000);
  const [tblCoverCharge, setTblCoverCharge] = useState(2000);
  const [tblDeposit, setTblDeposit] = useState(3500);
  const [tblConvFee, setTblConvFee] = useState(199);
  const [tblTaxPct, setTblTaxPct] = useState(18);
  const [tblInclusionsCsv, setTblInclusionsCsv] = useState('Dedicated VIP Host, 1 Premium Mixer Set');
  const [tblFacilitiesCsv, setTblFacilitiesCsv] = useState('Booth Seating, Bottle Service, Priority Entry');
  const [tblSlotsCsv, setTblSlotsCsv] = useState('21:00, 22:30, 00:00');
  const [tblUnitsPerSlot, setTblUnitsPerSlot] = useState(4);
  const [tblBlockedDatesCsv, setTblBlockedDatesCsv] = useState('');
  const [tblBlockedSlotsCsv, setTblBlockedSlotsCsv] = useState('');
  const [tblCancelPolicy, setTblCancelPolicy] = useState(
    '50% refund when cancelled 24h+ before event date'
  );
  const [tblRefundPolicy, setTblRefundPolicy] = useState(
    'Refunds settle directly from the club merchant account within 5-7 business days.'
  );
  const [tblActive, setTblActive] = useState(true);
  const [busySaveTable, setBusySaveTable] = useState(false);

  const clubTables = useMemo(
    () => tableCategories.filter((t) => t.clubId === selectedSetupClubId),
    [tableCategories, selectedSetupClubId]
  );

  const resetTableForm = () => {
    setEditingTableId('');
    setTblName('');
    setTblType('vip');
    setTblDescription('');
    setTblImageUrl(VIP_TABLE_DEFAULT_IMAGE);
    setTblMinGuests(2);
    setTblMaxGuests(8);
    setTblPricingModel('minimum_spend');
    setTblFixedPrice(12000);
    setTblMinSpend(15000);
    setTblCoverCharge(2000);
    setTblDeposit(3500);
    setTblConvFee(199);
    setTblTaxPct(18);
    setTblInclusionsCsv('Dedicated VIP Host, 1 Premium Mixer Set');
    setTblFacilitiesCsv('Booth Seating, Bottle Service, Priority Entry');
    setTblSlotsCsv('21:00, 22:30, 00:00');
    setTblUnitsPerSlot(4);
    setTblBlockedDatesCsv('');
    setTblBlockedSlotsCsv('');
    setTblCancelPolicy('50% refund when cancelled 24h+ before event date');
    setTblRefundPolicy('Refunds settle directly from the club merchant account within 5-7 business days.');
    setTblActive(true);
  };

  const loadTableIntoForm = (tbl: TableCategory) => {
    setEditingTableId(tbl.id);
    setTblName(tbl.name);
    setTblType(tbl.categoryType);
    setTblDescription(tbl.description);
    setTblImageUrl(tbl.images?.[0] || VIP_TABLE_DEFAULT_IMAGE);
    setTblMinGuests(tbl.minGuests);
    setTblMaxGuests(tbl.maxGuests);
    setTblPricingModel(tbl.pricingModel);
    setTblFixedPrice(tbl.fixedPriceInr);
    setTblMinSpend(tbl.minimumSpendInr);
    setTblCoverCharge(tbl.coverChargeInr);
    setTblDeposit(tbl.depositInr);
    setTblConvFee(tbl.convenienceFeeInr);
    setTblTaxPct(tbl.taxPercent);
    setTblInclusionsCsv((tbl.fbInclusions || []).join(', '));
    setTblFacilitiesCsv((tbl.facilities || []).join(', '));
    setTblSlotsCsv((tbl.timeSlots || []).join(', '));
    setTblUnitsPerSlot(tbl.totalUnitsPerSlot);
    setTblBlockedDatesCsv((tbl.blockedDates || []).join(', '));
    setTblBlockedSlotsCsv((tbl.blockedSlots || []).join(', '));
    setTblCancelPolicy(tbl.cancellationPolicy || '');
    setTblRefundPolicy(tbl.refundPolicy || '');
    setTblActive(Boolean(tbl.isActive));
  };

  // -------------------------------------------------------------------------
  // Section C: Memberships, Subscribers & Separated Finance
  // -------------------------------------------------------------------------
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatusInfo | null>(null);
  const [planForm, setPlanForm] = useState(() => ({
    plusName: membershipPlanConfig.plusName,
    freeName: membershipPlanConfig.freeName,
    plusPriceInr: membershipPlanConfig.plusPriceInr,
    billingCycleDays: membershipPlanConfig.billingCycleDays,
    freeDailyLikeLimit: membershipPlanConfig.freeDailyLikeLimit,
    plusDailyLikeLimit: membershipPlanConfig.plusDailyLikeLimit,
    plusFirstMoveCredits: membershipPlanConfig.plusFirstMoveCredits,
    spotlightCooldownDays: membershipPlanConfig.spotlightCooldownDays,
    spotlightDurationHours: membershipPlanConfig.spotlightDurationHours,
    checkoutHoldMinutes: membershipPlanConfig.checkoutHoldMinutes,
    plusEnabled: membershipPlanConfig.plusEnabled,
    firstMoveEnabled: membershipPlanConfig.firstMoveEnabled,
    seeLikesEnabled: membershipPlanConfig.seeLikesEnabled,
    advancedFiltersEnabled: membershipPlanConfig.advancedFiltersEnabled,
    rewindEnabled: membershipPlanConfig.rewindEnabled,
    incognitoEnabled: membershipPlanConfig.incognitoEnabled,
    travelModeEnabled: membershipPlanConfig.travelModeEnabled,
    spotlightEnabled: membershipPlanConfig.spotlightEnabled,
    tonightSubscriptionUpi:
      membershipPlanConfig.tonightSubscriptionUpi || TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
    tonightMerchantName: membershipPlanConfig.tonightMerchantName,
    tonightMerchantAccountId: membershipPlanConfig.tonightMerchantAccountId,
    tonightMerchantVerified: membershipPlanConfig.tonightMerchantVerified,
    tonightKycStatus: membershipPlanConfig.tonightKycStatus,
  }));
  const [busySavePlan, setBusySavePlan] = useState(false);

  const [subSearch, setSubSearch] = useState('');
  const [grantDays, setGrantDays] = useState(30);
  const [grantCredits, setGrantCredits] = useState(4);
  const [grantReason, setGrantReason] = useState('');
  const [busySubAction, setBusySubAction] = useState(false);

  useEffect(() => {
    if (section !== 'memberships_finance') return;
    fetchGatewayStatus().then(setGatewayStatus).catch(() => {});
  }, [section]);

  useEffect(() => {
    setPlanForm({
      plusName: membershipPlanConfig.plusName,
      freeName: membershipPlanConfig.freeName,
      plusPriceInr: membershipPlanConfig.plusPriceInr,
      billingCycleDays: membershipPlanConfig.billingCycleDays,
      freeDailyLikeLimit: membershipPlanConfig.freeDailyLikeLimit,
      plusDailyLikeLimit: membershipPlanConfig.plusDailyLikeLimit,
      plusFirstMoveCredits: membershipPlanConfig.plusFirstMoveCredits,
      spotlightCooldownDays: membershipPlanConfig.spotlightCooldownDays,
      spotlightDurationHours: membershipPlanConfig.spotlightDurationHours,
      checkoutHoldMinutes: membershipPlanConfig.checkoutHoldMinutes,
      plusEnabled: membershipPlanConfig.plusEnabled,
      firstMoveEnabled: membershipPlanConfig.firstMoveEnabled,
      seeLikesEnabled: membershipPlanConfig.seeLikesEnabled,
      advancedFiltersEnabled: membershipPlanConfig.advancedFiltersEnabled,
      rewindEnabled: membershipPlanConfig.rewindEnabled,
      incognitoEnabled: membershipPlanConfig.incognitoEnabled,
      travelModeEnabled: membershipPlanConfig.travelModeEnabled,
      spotlightEnabled: membershipPlanConfig.spotlightEnabled,
      tonightSubscriptionUpi:
        membershipPlanConfig.tonightSubscriptionUpi || TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
      tonightMerchantName: membershipPlanConfig.tonightMerchantName,
      tonightMerchantAccountId: membershipPlanConfig.tonightMerchantAccountId,
      tonightMerchantVerified: membershipPlanConfig.tonightMerchantVerified,
      tonightKycStatus: membershipPlanConfig.tonightKycStatus,
    });
  }, [membershipPlanConfig]);

  const subsByUid = useMemo(
    () => new Map(userSubscriptions.map((s) => [s.uid, s])),
    [userSubscriptions]
  );

  const memberDirectoryRows = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return users
      .map((u) => ({ user: u, sub: subsByUid.get(u.uid) || null }))
      .filter(({ user }) => {
        if (!q) return true;
        return (
          user.name.toLowerCase().includes(q) ||
          (user.tonightId || '').toLowerCase().includes(q) ||
          user.city.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const aPlus = isSubscriptionPlusActive(a.sub) ? 1 : 0;
        const bPlus = isSubscriptionPlusActive(b.sub) ? 1 : 0;
        return bPlus - aPlus || a.user.name.localeCompare(b.user.name);
      });
  }, [users, subsByUid, subSearch]);

  // Strictly separated financial metrics
  const financeReport = useMemo(() => {
    const subTxs = paymentTransactions.filter(
      (t) => t.purpose === 'tonight_plus_subscription' && t.destinationScope === 'tonight_platform'
    );
    const subPaidTotal = subTxs
      .filter((t) => t.status === 'paid')
      .reduce((acc, t) => acc + (t.amountInr || 0), 0);

    const clubTxs = paymentTransactions.filter(
      (t) => t.purpose === 'club_table_booking' && t.destinationScope === 'club_merchant'
    );
    const clubPaidGross = clubTxs
      .filter((t) => t.status === 'paid')
      .reduce((acc, t) => acc + (t.amountInr || 0), 0);
    const clubRefundedOrPending = clubTxs
      .filter((t) => t.status === 'refunded' || t.status === 'refund_pending')
      .reduce((acc, t) => acc + (t.amountInr || 0), 0);

    const perClubMap = new Map<
      string,
      {
        clubId: string;
        clubName: string;
        destinationUpi: string;
        paidCount: number;
        paidTotalInr: number;
        refundPendingOrDoneInr: number;
      }
    >();

    clubTxs.forEach((tx) => {
      const existing = perClubMap.get(tx.clubId) || {
        clubId: tx.clubId,
        clubName: tx.clubName || tx.clubId,
        destinationUpi: tx.destinationUpi,
        paidCount: 0,
        paidTotalInr: 0,
        refundPendingOrDoneInr: 0,
      };
      if (tx.status === 'paid') {
        existing.paidCount += 1;
        existing.paidTotalInr += tx.amountInr || 0;
      } else if (tx.status === 'refunded' || tx.status === 'refund_pending') {
        existing.refundPendingOrDoneInr += tx.amountInr || 0;
      }
      perClubMap.set(tx.clubId, existing);
    });

    const activePlusSubscribers = userSubscriptions.filter((s) => isSubscriptionPlusActive(s)).length;

    return {
      subTxs,
      subPaidCount: subTxs.filter((t) => t.status === 'paid').length,
      subPaidTotal,
      clubTxs,
      clubPaidCount: clubTxs.filter((t) => t.status === 'paid').length,
      clubPaidGross,
      clubRefundedOrPending,
      perClubRows: Array.from(perClubMap.values()).sort((a, b) => b.paidTotalInr - a.paidTotalInr),
      activePlusSubscribers,
    };
  }, [paymentTransactions, userSubscriptions]);

  // -------------------------------------------------------------------------
  // Handlers
  // -------------------------------------------------------------------------
  const handleSaveClubPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClub) return;
    setBusySaveClubPay(true);
    onError('');
    try {
      await adminSaveClubPaymentConfig(
        me.uid,
        {
          clubId: selectedClub.id,
          clubName: selectedClub.name,
          merchantDisplayName: merchantDisplayName.trim() || selectedClub.name,
          upiId: clubUpiId.trim(),
          gatewayProvider: clubGatewayProvider,
          gatewayAccountId: clubGatewayAccountId.trim(),
          settlementBankLabel: settlementBankLabel.trim(),
          settlementStatus: verificationStatus,
          verificationStatus,
          isActive: configIsActive,
          verifiedNote: verifiedNote.trim(),
        },
        Boolean(existingClubPayCfg)
      );
      onStatus(`Saved merchant payout config for ${selectedClub.name}.`);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not save club payment configuration.');
    } finally {
      setBusySaveClubPay(false);
    }
  };

  const handleSaveTableCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClub) return;
    if (!tblName.trim()) {
      onError('Enter a table tier name (e.g. Owner Booth, VIP Deck).');
      return;
    }
    setBusySaveTable(true);
    onError('');
    try {
      const splitCsv = (raw: string) =>
        raw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean);

      await adminSaveTableCategory({
        ...(editingTableId ? { id: editingTableId } : {}),
        clubId: selectedClub.id,
        clubName: selectedClub.name,
        name: tblName.trim().slice(0, 80),
        categoryType: tblType,
        description: tblDescription.trim().slice(0, 400),
        images: [tblImageUrl.trim() || VIP_TABLE_DEFAULT_IMAGE],
        minGuests: Math.max(1, Number(tblMinGuests) || 1),
        maxGuests: Math.max(Number(tblMinGuests) || 1, Number(tblMaxGuests) || 2),
        pricingModel: tblPricingModel,
        fixedPriceInr: Math.max(0, Number(tblFixedPrice) || 0),
        minimumSpendInr: Math.max(0, Number(tblMinSpend) || 0),
        coverChargeInr: Math.max(0, Number(tblCoverCharge) || 0),
        depositInr: Math.max(0, Number(tblDeposit) || 0),
        convenienceFeeInr: Math.max(0, Number(tblConvFee) || 0),
        taxPercent: Math.max(0, Math.min(35, Number(tblTaxPct) || 0)),
        fbInclusions: splitCsv(tblInclusionsCsv),
        facilities: splitCsv(tblFacilitiesCsv),
        bookingDurationHours: 4,
        availableDays: ['Thu', 'Fri', 'Sat', 'Sun'],
        timeSlots: splitCsv(tblSlotsCsv).length > 0 ? splitCsv(tblSlotsCsv) : ['21:30', '23:00'],
        totalUnitsPerSlot: Math.max(1, Number(tblUnitsPerSlot) || 1),
        blockedDates: splitCsv(tblBlockedDatesCsv),
        blockedSlots: splitCsv(tblBlockedSlotsCsv),
        cancellationPolicy: tblCancelPolicy.trim(),
        refundPolicy: tblRefundPolicy.trim(),
        isActive: tblActive,
      });
      onStatus(
        `${editingTableId ? 'Updated' : 'Created'} table tier "${tblName.trim()}" for ${selectedClub.name}.`
      );
      resetTableForm();
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to save table category.');
    } finally {
      setBusySaveTable(false);
    }
  };

  const handleSaveMembershipPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusySavePlan(true);
    onError('');
    try {
      await adminSaveMembershipPlanConfig(me.uid, {
        ...planForm,
        id: 'global',
        plusPriceInr: Math.max(1, Number(planForm.plusPriceInr) || 199),
        billingCycleDays: Math.max(1, Number(planForm.billingCycleDays) || 30),
        freeDailyLikeLimit: Math.max(1, Number(planForm.freeDailyLikeLimit) || 15),
        plusDailyLikeLimit: Math.max(1, Number(planForm.plusDailyLikeLimit) || 999999),
        plusFirstMoveCredits: Math.max(0, Number(planForm.plusFirstMoveCredits) || 0),
        spotlightCooldownDays: Math.max(1, Number(planForm.spotlightCooldownDays) || 7),
        spotlightDurationHours: Math.max(1, Number(planForm.spotlightDurationHours) || 24),
        checkoutHoldMinutes: Math.max(2, Number(planForm.checkoutHoldMinutes) || 10),
        tonightSubscriptionUpi:
          planForm.tonightSubscriptionUpi.trim() || TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
      });
      onStatus('TONIGHT membership plan pricing, perks, and limits updated globally.');
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Could not update membership plan configuration.');
    } finally {
      setBusySavePlan(false);
    }
  };

  // =========================================================================
  // RENDER 1: TABLE BOOKINGS & REFUND QUEUE
  // =========================================================================
  if (section === 'table_bookings') {
    const newCount = tableBookings.filter((b) => b.isNewAdminHighlight).length;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-amber-400" />
              <span>Table Bookings &amp; Direct-to-Club Reservations</span>
            </h2>
            <p className="text-xs text-zinc-400">
              Monitor live reservations, verify club settlement destinations, manage status changes, and process refunds.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {newCount > 0 && (
              <span className="px-3 py-1.5 rounded-xl bg-amber-500 text-black text-xs font-bold tabular-nums">
                {newCount} NEW PAID
              </span>
            )}
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'tonight_table_bookings.csv',
                  [
                    'Booking Code',
                    'Club',
                    'Table Tier',
                    'Date',
                    'Slot',
                    'Guests',
                    'Guest Name',
                    'Status',
                    'Payment Status',
                    'Paid INR',
                    'Club Settlement UPI',
                    'Payment TX',
                  ],
                  filteredBookings.map((b) => [
                    b.bookingCode,
                    b.clubName,
                    b.tableName,
                    b.bookingDate,
                    b.timeSlot,
                    b.guestCount,
                    b.customerName,
                    b.status,
                    b.paymentStatus,
                    b.amountPaidInr,
                    b.paymentDestinationUpi,
                    b.gatewayPaymentId || b.paymentTxId,
                  ])
                )
              }
              className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="rounded-2xl bg-[#100C1A] border border-violet-500/20 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={bookingSearch}
              onChange={(e) => setBookingSearch(e.target.value)}
              placeholder="Search TBL-code, guest, TON-ID..."
              className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white focus:outline-none focus:border-amber-400"
            />
          </div>
          <select
            value={bookingClubFilter}
            onChange={(e) => setBookingClubFilter(e.target.value)}
            className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
          >
            <option value="ALL">All Clubs</option>
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.city})
              </option>
            ))}
          </select>
          <select
            value={bookingStatusFilter}
            onChange={(e) => setBookingStatusFilter(e.target.value)}
            className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
          >
            <option value="ALL">All Statuses</option>
            {BOOKING_STATUS_OPTIONS.map((st) => (
              <option key={st} value={st}>
                {st.replace(/_/g, ' ').toUpperCase()}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={bookingDateFilter}
            onChange={(e) => setBookingDateFilter(e.target.value)}
            className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
          />
        </div>

        {/* Refund Queue */}
        {pendingRefunds.length > 0 && (
          <div className="rounded-3xl bg-[#110D1D] border border-amber-500/30 p-4 space-y-3">
            <h3 className="text-sm font-display font-bold text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400" />
              <span>Refund Requests &amp; Late-Payment Collisions ({pendingRefunds.length})</span>
            </h3>
            <div className="space-y-2.5">
              {pendingRefunds.map((ref) => {
                const isResolved = ref.status === 'refunded' || ref.status === 'rejected';
                return (
                  <div
                    key={ref.id}
                    className="rounded-2xl bg-[#08060F] border border-white/10 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-white">
                          {ref.bookingCode} · {ref.clubName} · {ref.customerName}
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          Trigger: <span className="text-amber-300">{ref.triggerType.replace(/_/g, ' ')}</span> ·
                          Reason: {ref.reason}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-bold text-amber-300 tabular-nums">₹{ref.amountInr}</p>
                        <span className="text-[10px] uppercase font-bold text-zinc-400">{ref.status}</span>
                      </div>
                    </div>
                    {!isResolved && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                        <input
                          type="text"
                          value={refundGatewayIdById[ref.id] || ''}
                          onChange={(e) =>
                            setRefundGatewayIdById((p) => ({ ...p, [ref.id]: e.target.value }))
                          }
                          placeholder="Gateway refund ref (rfnd_...)"
                          className="min-h-[36px] px-3 rounded-xl bg-black/50 border border-white/10 text-xs text-white"
                        />
                        <input
                          type="text"
                          value={refundNoteById[ref.id] || ''}
                          onChange={(e) =>
                            setRefundNoteById((p) => ({ ...p, [ref.id]: e.target.value }))
                          }
                          placeholder="Resolution note"
                          className="min-h-[36px] px-3 rounded-xl bg-black/50 border border-white/10 text-xs text-white"
                        />
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            disabled={busyBookingAction}
                            onClick={async () => {
                              setBusyBookingAction(true);
                              onError('');
                              try {
                                await adminProcessTableRefund({
                                  adminUid: me.uid,
                                  refund: ref,
                                  booking: bookingsById.get(ref.bookingId),
                                  nextStatus: 'refunded',
                                  gatewayRefundId: refundGatewayIdById[ref.id] || `rfnd_${Date.now()}`,
                                  adminNote: refundNoteById[ref.id] || 'Processed to original payment source',
                                });
                                onStatus(`Marked refund ${ref.bookingCode} as REFUNDED.`);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Failed to process refund.');
                              } finally {
                                setBusyBookingAction(false);
                              }
                            }}
                            className="flex-1 min-h-[36px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer"
                          >
                            Mark Refunded
                          </button>
                          <button
                            type="button"
                            disabled={busyBookingAction}
                            onClick={async () => {
                              setBusyBookingAction(true);
                              onError('');
                              try {
                                await adminProcessTableRefund({
                                  adminUid: me.uid,
                                  refund: ref,
                                  booking: bookingsById.get(ref.bookingId),
                                  nextStatus: 'rejected',
                                  gatewayRefundId: '',
                                  adminNote: refundNoteById[ref.id] || 'Declined per venue policy',
                                });
                                onStatus(`Rejected refund ${ref.bookingCode}.`);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Failed to update refund.');
                              } finally {
                                setBusyBookingAction(false);
                              }
                            }}
                            className="min-h-[36px] px-3 rounded-xl bg-rose-500/20 text-rose-200 text-[11px] font-semibold cursor-pointer"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Bookings List */}
        {filteredBookings.length === 0 ? (
          <div className="rounded-3xl bg-[#100C1A] border border-white/10 p-8 text-center text-xs text-zinc-400">
            No table bookings match the current filters.
          </div>
        ) : (
          <div className="space-y-3">
            {filteredBookings.map((b) => {
              const expanded = expandedBookingId === b.id;
              const selectedNext = nextStatusByBooking[b.id] || b.status;
              return (
                <div
                  key={b.id}
                  className={`rounded-3xl p-4 space-y-3 border transition-colors ${
                    b.isNewAdminHighlight
                      ? 'bg-[#171128] border-amber-400/60'
                      : 'bg-[#100C1A] border-violet-500/20'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono-tabular text-sm font-extrabold text-amber-300">
                          {b.bookingCode}
                        </span>
                        {b.isNewAdminHighlight && (
                          <span className="px-2 py-0.5 rounded-md bg-amber-500 text-black text-[10px] font-extrabold uppercase">
                            NEW PAID
                          </span>
                        )}
                        {b.inventoryException && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/20 text-rose-200 text-[10px] font-bold uppercase">
                            Inventory Conflict
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-md bg-violet-500/20 text-violet-200 text-[10px] font-bold uppercase">
                          {b.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-sm font-semibold text-white">
                        {b.clubName} · {b.tableName}
                      </p>
                      <p className="text-xs text-zinc-400 tabular-nums">
                        {b.bookingDate} at {b.timeSlot} · {b.guestCount} guests · {b.customerName} (
                        {b.customerTonightId || b.customerPhone || 'Verified user'})
                      </p>
                    </div>

                    <div className="text-right space-y-1">
                      <p className="text-base font-extrabold text-emerald-300 tabular-nums">
                        ₹{b.amountPaidInr}
                      </p>
                      <p className="text-[11px] text-zinc-400">
                        Direct to Club UPI:{' '}
                        <span className="text-zinc-200 font-semibold">{b.paymentDestinationUpi}</span>
                      </p>
                      <div className="flex items-center justify-end gap-2 pt-1">
                        {b.isNewAdminHighlight && (
                          <button
                            type="button"
                            onClick={() => adminDismissTableBookingHighlight(b.id)}
                            className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-amber-200 font-semibold cursor-pointer"
                          >
                            Acknowledge
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setExpandedBookingId(expanded ? null : b.id)}
                          className="px-2.5 py-1 rounded-lg bg-violet-600/25 text-violet-200 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <span>{expanded ? 'Hide Details' : 'Inspect & Update'}</span>
                          {expanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {expanded && (
                    <div className="pt-3 border-t border-white/10 grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
                      <div className="space-y-2 rounded-2xl bg-black/30 border border-white/10 p-3">
                        <p className="font-bold text-white">Price Breakdown &amp; Settlement Routing</p>
                        <div className="space-y-1 text-zinc-300 tabular-nums">
                          <div className="flex justify-between">
                            <span>Model</span>
                            <span className="font-semibold uppercase">
                              {b.priceBreakdown?.pricingModel?.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Online Table Charge</span>
                            <span>₹{b.priceBreakdown?.baseTableAmountInr || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Convenience Fee + Tax</span>
                            <span>
                              ₹{(b.priceBreakdown?.convenienceFeeInr || 0) + (b.priceBreakdown?.taxInr || 0)}
                            </span>
                          </div>
                          <div className="flex justify-between text-emerald-300 font-bold">
                            <span>Paid to Club ({b.paymentDestinationLabel})</span>
                            <span>₹{b.amountPaidInr}</span>
                          </div>
                          {(b.priceBreakdown?.balanceAtVenueInr || 0) > 0 && (
                            <div className="flex justify-between text-amber-300">
                              <span>Balance Due at Venue</span>
                              <span>₹{b.priceBreakdown.balanceAtVenueInr}</span>
                            </div>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 break-all">
                          Payment ID: {b.gatewayPaymentId || b.paymentTxId} · Order: {b.gatewayOrderId}
                        </p>
                        {b.specialRequests && (
                          <p className="text-[11px] text-zinc-300">Notes: {b.specialRequests}</p>
                        )}
                      </div>

                      <div className="space-y-3 rounded-2xl bg-black/30 border border-white/10 p-3">
                        <p className="font-bold text-white">Update Reservation Status</p>
                        <div className="flex flex-wrap gap-2">
                          <select
                            value={selectedNext}
                            onChange={(e) =>
                              setNextStatusByBooking((p) => ({
                                ...p,
                                [b.id]: e.target.value as TableBookingStatus,
                              }))
                            }
                            className="min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                          >
                            {BOOKING_STATUS_OPTIONS.map((st) => (
                              <option key={st} value={st}>
                                {st.replace(/_/g, ' ').toUpperCase()}
                              </option>
                            ))}
                          </select>
                          <input
                            type="text"
                            value={statusNoteByBooking[b.id] || ''}
                            onChange={(e) =>
                              setStatusNoteByBooking((p) => ({ ...p, [b.id]: e.target.value }))
                            }
                            placeholder="Optional guest update note..."
                            className="flex-1 min-w-[160px] min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                          />
                          <button
                            type="button"
                            disabled={busyBookingAction}
                            onClick={async () => {
                              setBusyBookingAction(true);
                              onError('');
                              try {
                                await adminUpdateTableBookingStatus({
                                  adminUid: me.uid,
                                  booking: b,
                                  newStatus: selectedNext,
                                  note: statusNoteByBooking[b.id] || '',
                                });
                                onStatus(`Updated booking ${b.bookingCode} to ${selectedNext}.`);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Status update failed.');
                              } finally {
                                setBusyBookingAction(false);
                              }
                            }}
                            className="min-h-[38px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-bold cursor-pointer"
                          >
                            Save Status
                          </button>
                        </div>

                        <div className="space-y-1 max-h-28 overflow-y-auto pt-1">
                          {(b.statusHistory || []).map((entry, idx) => (
                            <p key={idx} className="text-[11px] text-zinc-400">
                              <span className="text-zinc-200 font-semibold uppercase">{entry.status}</span> ·{' '}
                              {entry.note} ({new Date(entry.atIso).toLocaleString()})
                            </p>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER 2: CLUB TABLES & MERCHANT PAYOUT SETUP
  // =========================================================================
  if (section === 'club_tables_payment') {
    const routingPreview = validateClubPaymentRouting({
      clubId: selectedSetupClubId,
      clubName: selectedClub?.name || '',
      merchantDisplayName,
      upiId: clubUpiId,
      gatewayAccountId: clubGatewayAccountId,
      verificationStatus,
      isActive: configIsActive,
    });

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
              <Building2 className="w-5 h-5 text-amber-400" />
              <span>Club Table Inventory &amp; Direct Merchant Accounts</span>
            </h2>
            <p className="text-xs text-zinc-400">
              Configure each venue&apos;s verified settlement account and table tiers. Table money settles directly to the club — never to {TONIGHT_PLATFORM_UPI}.
            </p>
          </div>
          <select
            value={selectedSetupClubId}
            onChange={(e) => {
              setSelectedSetupClubId(e.target.value);
              resetTableForm();
            }}
            className="min-h-[42px] px-3 rounded-xl bg-[#100C1A] border border-amber-500/30 text-xs font-semibold text-white"
          >
            {clubs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.city})
              </option>
            ))}
          </select>
        </div>

        {!selectedClub ? (
          <div className="rounded-2xl bg-[#100C1A] border border-white/10 p-6 text-xs text-zinc-400">
            Create a Club first in the Clubs section before configuring tables or payouts.
          </div>
        ) : (
          <>
            {/* Club Direct Merchant Account Config */}
            <form
              onSubmit={handleSaveClubPayment}
              className="rounded-3xl bg-[#110D1D] border border-emerald-500/25 p-5 space-y-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-400" />
                    <span>Direct Club Payment Destination · {selectedClub.name}</span>
                  </h3>
                  <p className="text-[11px] text-zinc-400">
                    Online table booking is disabled for this club unless this account is Active and Verified.
                  </p>
                </div>
                <span
                  className={`px-3 py-1 rounded-xl text-[11px] font-bold ${
                    routingPreview.valid
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-rose-500/20 text-rose-200'
                  }`}
                >
                  {routingPreview.valid ? 'READY FOR BOOKINGS' : 'BOOKINGS PAUSED / UNVERIFIED'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-zinc-400">Club Merchant Legal / Display Name</span>
                  <input
                    type="text"
                    value={merchantDisplayName}
                    onChange={(e) => setMerchantDisplayName(e.target.value)}
                    required
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Club Merchant UPI ID (never TONIGHT UPI)</span>
                  <input
                    type="text"
                    value={clubUpiId}
                    onChange={(e) => setClubUpiId(e.target.value)}
                    placeholder="clubvenue@okhdfcbank"
                    required
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Razorpay Route / Linked Account ID</span>
                  <input
                    type="text"
                    value={clubGatewayAccountId}
                    onChange={(e) => setClubGatewayAccountId(e.target.value)}
                    placeholder="acc_xxxxxxxxxx"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Settlement Bank Label</span>
                  <input
                    type="text"
                    value={settlementBankLabel}
                    onChange={(e) => setSettlementBankLabel(e.target.value)}
                    placeholder="HDFC Current ···4821"
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Verification Status</span>
                  <select
                    value={verificationStatus}
                    onChange={(e) =>
                      setVerificationStatus(
                        e.target.value as 'unverified' | 'pending_kyc' | 'verified' | 'suspended'
                      )
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  >
                    <option value="unverified">Unverified</option>
                    <option value="pending_kyc">Pending KYC</option>
                    <option value="verified">Verified</option>
                    <option value="suspended">Suspended</option>
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="text-zinc-400">Provider Mode</span>
                  <select
                    value={clubGatewayProvider}
                    onChange={(e) =>
                      setClubGatewayProvider(
                        e.target.value as 'razorpay_route' | 'razorpay_direct' | 'manual_disabled'
                      )
                    }
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  >
                    <option value="razorpay_route">Razorpay Route Linked Account</option>
                    <option value="razorpay_direct">Club Direct Razorpay Key</option>
                    <option value="manual_disabled">Disabled</option>
                  </select>
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configIsActive}
                    onChange={(e) => setConfigIsActive(e.target.checked)}
                    className="w-4 h-4 accent-emerald-500"
                  />
                  <span>Enable Online Table Booking Payments for {selectedClub.name}</span>
                </label>

                <button
                  type="submit"
                  disabled={busySaveClubPay}
                  className="min-h-[40px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {busySaveClubPay ? 'Saving...' : 'Save Club Merchant Account'}
                </button>
              </div>
              {!routingPreview.valid && routingPreview.reason && (
                <p className="text-[11px] text-rose-300">{routingPreview.reason}</p>
              )}
            </form>

            {/* Existing Tables List */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-display font-bold text-white">
                    Configured Table Tiers ({clubTables.length})
                  </h3>
                  <button
                    type="button"
                    onClick={resetTableForm}
                    className="px-3 py-1.5 rounded-xl bg-amber-500/15 text-amber-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Table Tier</span>
                  </button>
                </div>

                {clubTables.length === 0 ? (
                  <div className="rounded-2xl bg-[#100C1A] border border-white/10 p-6 text-xs text-zinc-400">
                    No table categories configured yet for {selectedClub.name}. Use the editor on the right to add one.
                  </div>
                ) : (
                  clubTables.map((tbl) => (
                    <div
                      key={tbl.id}
                      className="rounded-2xl bg-[#100C1A] border border-violet-500/20 p-4 flex gap-3 items-start"
                    >
                      <img
                        src={getSafeImageSrc(tbl.images?.[0], VIP_TABLE_DEFAULT_IMAGE)}
                        alt={tbl.name}
                        className="w-16 h-16 rounded-xl object-cover border border-white/10 shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-bold text-white truncate">{tbl.name}</p>
                          <span
                            className={`text-[10px] px-2 py-0.5 rounded-md font-bold ${
                              tbl.isActive ? 'bg-emerald-500/20 text-emerald-300' : 'bg-zinc-700 text-zinc-300'
                            }`}
                          >
                            {tbl.isActive ? 'ACTIVE' : 'PAUSED'}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400 tabular-nums">
                          {tbl.minGuests}-{tbl.maxGuests} guests · {tbl.totalUnitsPerSlot} units/slot ·{' '}
                          {tbl.pricingModel.replace(/_/g, ' ')}
                        </p>
                        <p className="text-[11px] text-amber-300">
                          Slots: {(tbl.timeSlots || []).join(', ')}
                        </p>
                        <div className="pt-1">
                          <button
                            type="button"
                            onClick={() => loadTableIntoForm(tbl)}
                            className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                            <span>Edit Tier &amp; Inventory</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Create / Edit Table Form */}
              <form
                onSubmit={handleSaveTableCategory}
                className="rounded-3xl bg-[#110D1D] border border-violet-500/25 p-5 space-y-3 text-xs"
              >
                <h3 className="text-sm font-display font-bold text-white">
                  {editingTableId ? `Edit Table Tier · ${tblName}` : `Add Table Tier · ${selectedClub.name}`}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-zinc-400">Table Name</span>
                    <input
                      type="text"
                      value={tblName}
                      onChange={(e) => setTblName(e.target.value)}
                      placeholder="e.g. Owner Console Booth"
                      required
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Category Type</span>
                    <select
                      value={tblType}
                      onChange={(e) => setTblType(e.target.value as TableCategoryType)}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    >
                      {TABLE_TYPES.map((tp) => (
                        <option key={tp} value={tp}>
                          {tp.replace(/_/g, ' ').toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-zinc-400">Description</span>
                  <input
                    type="text"
                    value={tblDescription}
                    onChange={(e) => setTblDescription(e.target.value)}
                    placeholder="Prime front-stage lounge table with bottle parade"
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-zinc-400">Pricing Model</span>
                  <select
                    value={tblPricingModel}
                    onChange={(e) => setTblPricingModel(e.target.value as TablePricingModel)}
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  >
                    {PRICING_MODELS.map((pm) => (
                      <option key={pm.id} value={pm.id}>
                        {pm.label}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-zinc-400">Min Guests</span>
                    <input
                      type="number"
                      value={tblMinGuests}
                      onChange={(e) => setTblMinGuests(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Max Guests</span>
                    <input
                      type="number"
                      value={tblMaxGuests}
                      onChange={(e) => setTblMaxGuests(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Units / Slot</span>
                    <input
                      type="number"
                      value={tblUnitsPerSlot}
                      onChange={(e) => setTblUnitsPerSlot(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-zinc-400">Fixed Price (₹)</span>
                    <input
                      type="number"
                      value={tblFixedPrice}
                      onChange={(e) => setTblFixedPrice(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Min Spend (₹)</span>
                    <input
                      type="number"
                      value={tblMinSpend}
                      onChange={(e) => setTblMinSpend(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Online Deposit (₹)</span>
                    <input
                      type="number"
                      value={tblDeposit}
                      onChange={(e) => setTblDeposit(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>

                  <label className="space-y-1">
                    <span className="text-zinc-400">Cover / Guest (₹)</span>
                    <input
                      type="number"
                      value={tblCoverCharge}
                      onChange={(e) => setTblCoverCharge(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Conv Fee (₹)</span>
                    <input
                      type="number"
                      value={tblConvFee}
                      onChange={(e) => setTblConvFee(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Tax %</span>
                    <input
                      type="number"
                      value={tblTaxPct}
                      onChange={(e) => setTblTaxPct(Number(e.target.value))}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-zinc-400">Available Time Slots (comma separated)</span>
                  <input
                    type="text"
                    value={tblSlotsCsv}
                    onChange={(e) => setTblSlotsCsv(e.target.value)}
                    placeholder="21:00, 22:30, 00:00"
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-zinc-400">F&amp;B Inclusions (CSV)</span>
                    <input
                      type="text"
                      value={tblInclusionsCsv}
                      onChange={(e) => setTblInclusionsCsv(e.target.value)}
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-zinc-400">Blocked Dates (YYYY-MM-DD, CSV)</span>
                    <input
                      type="text"
                      value={tblBlockedDatesCsv}
                      onChange={(e) => setTblBlockedDatesCsv(e.target.value)}
                      placeholder="2026-12-31"
                      className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-zinc-400">Blocked Slots (YYYY-MM-DD|22:30, CSV)</span>
                  <input
                    type="text"
                    value={tblBlockedSlotsCsv}
                    onChange={(e) => setTblBlockedSlotsCsv(e.target.value)}
                    placeholder="2026-12-25|22:30"
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-zinc-400">Cancellation &amp; Refund Policy</span>
                  <input
                    type="text"
                    value={tblCancelPolicy}
                    onChange={(e) => setTblCancelPolicy(e.target.value)}
                    className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </label>

                <div className="flex items-center justify-between pt-1">
                  <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={tblActive}
                      onChange={(e) => setTblActive(e.target.checked)}
                      className="w-4 h-4 accent-amber-500"
                    />
                    <span>Table Tier Active for Guests</span>
                  </label>

                  <button
                    type="submit"
                    disabled={busySaveTable}
                    className="min-h-[40px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-black font-bold cursor-pointer"
                  >
                    {busySaveTable ? 'Saving...' : editingTableId ? 'Update Table Tier' : 'Create Table Tier'}
                  </button>
                </div>
              </form>
            </div>
          </>
        )}
      </div>
    );
  }

  // =========================================================================
  // RENDER 3: MEMBERSHIPS, SUBSCRIBERS & STRICTLY SEPARATED FINANCE
  // =========================================================================
  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
          <Crown className="w-5 h-5 text-amber-400" />
          <span>Memberships, First Move &amp; Separated Financial Ledger</span>
        </h2>
        <p className="text-xs text-zinc-400">
          TONIGHT subscription revenue settles to TONIGHT ({planForm.tonightSubscriptionUpi}). Club table booking values belong to each club&apos;s merchant account and are reported separately.
        </p>
      </div>

      {/* Live Payment Gateway Readiness Card */}
      <div className="rounded-3xl bg-[#110D1D] border border-violet-500/25 p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-display font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-violet-300" />
            <span>
              Gateway Mode:{' '}
              {gatewayStatus?.liveGatewayConfigured
                ? gatewayStatus.gatewayMode.toUpperCase()
                : 'SERVER-SIGNED DEV SANDBOX'}
            </span>
          </p>
          <span
            className={`px-3 py-1 rounded-xl text-[11px] font-bold ${
              gatewayStatus?.liveGatewayConfigured
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/20 text-amber-300'
            }`}
          >
            {gatewayStatus?.liveGatewayConfigured ? 'LIVE CREDENTIALS ACTIVE' : 'LIVE CREDENTIALS PENDING'}
          </span>
        </div>
        <p className="text-xs text-zinc-300">
          {gatewayStatus?.message ||
            'Checking server payment credentials & webhook secret readiness...'}
        </p>
        {gatewayStatus?.missingRequirements && gatewayStatus.missingRequirements.length > 0 && (
          <ul className="text-[11px] text-amber-200 list-disc pl-5 space-y-0.5">
            {gatewayStatus.missingRequirements.map((req, idx) => (
              <li key={idx}>{req}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Strictly Separated Financial Reports */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* GROUP A: TONIGHT SUBSCRIPTION REVENUE */}
        <div className="rounded-3xl bg-gradient-to-br from-[#1C1232] to-[#0E091A] border border-violet-500/35 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-bold text-violet-300">
                TONIGHT Platform Revenue (Own Account)
              </p>
              <h3 className="text-lg font-display font-extrabold text-white">
                TONIGHT PLUS Subscriptions
              </h3>
            </div>
            <Crown className="w-6 h-6 text-violet-300" />
          </div>
          <div className="grid grid-cols-3 gap-3 pt-1 tabular-nums">
            <div className="rounded-2xl bg-black/35 p-3">
              <p className="text-[10px] text-zinc-400">Net Collected</p>
              <p className="text-lg font-extrabold text-white">₹{financeReport.subPaidTotal}</p>
            </div>
            <div className="rounded-2xl bg-black/35 p-3">
              <p className="text-[10px] text-zinc-400">Paid Orders</p>
              <p className="text-lg font-extrabold text-violet-200">{financeReport.subPaidCount}</p>
            </div>
            <div className="rounded-2xl bg-black/35 p-3">
              <p className="text-[10px] text-zinc-400">Active PLUS Users</p>
              <p className="text-lg font-extrabold text-emerald-300">
                {financeReport.activePlusSubscribers}
              </p>
            </div>
          </div>
          <p className="text-[11px] text-zinc-300">
            Settlement Destination UPI:{' '}
            <span className="font-bold text-violet-200">{planForm.tonightSubscriptionUpi}</span>
          </p>
        </div>

        {/* GROUP B: CLUB TABLE BOOKING GROSS VALUE (DIRECT TO CLUBS) */}
        <div className="rounded-3xl bg-gradient-to-br from-[#23180A] to-[#0E091A] border border-amber-500/35 p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] uppercase tracking-wider font-bold text-amber-300">
                Venue Merchant Collections (Never Mixed With TONIGHT UPI)
              </p>
              <h3 className="text-lg font-display font-extrabold text-white">
                Club Table Booking Transaction Value
              </h3>
            </div>
            <IndianRupee className="w-6 h-6 text-amber-300" />
          </div>
          <div className="grid grid-cols-3 gap-3 pt-1 tabular-nums">
            <div className="rounded-2xl bg-black/35 p-3">
              <p className="text-[10px] text-zinc-400">Club Gross Settled</p>
              <p className="text-lg font-extrabold text-amber-300">₹{financeReport.clubPaidGross}</p>
            </div>
            <div className="rounded-2xl bg-black/35 p-3">
              <p className="text-[10px] text-zinc-400">Paid Reservations</p>
              <p className="text-lg font-extrabold text-white">{financeReport.clubPaidCount}</p>
            </div>
            <div className="rounded-2xl bg-black/35 p-3">
              <p className="text-[10px] text-zinc-400">Refund / Queued</p>
              <p className="text-lg font-extrabold text-rose-300">
                ₹{financeReport.clubRefundedOrPending}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-zinc-400">
              {financeReport.perClubRows.length} club merchant ledger(s)
            </span>
            <button
              type="button"
              onClick={() =>
                downloadCsv(
                  'tonight_separated_finance_ledger.csv',
                  [
                    'Transaction ID',
                    'Purpose',
                    'Destination Scope',
                    'Destination UPI',
                    'Club Name',
                    'User',
                    'Amount INR',
                    'Status',
                    'Gateway Payment ID',
                  ],
                  paymentTransactions.map((t) => [
                    t.id,
                    t.purpose,
                    t.destinationScope,
                    t.destinationUpi,
                    t.clubName || 'TONIGHT Platform',
                    t.userName,
                    t.amountInr,
                    t.status,
                    t.gatewayPaymentId,
                  ])
                )
              }
              className="px-3 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Export Financial Ledger</span>
            </button>
          </div>
        </div>
      </div>

      {/* Per-Club Table Breakdown */}
      {financeReport.perClubRows.length > 0 && (
        <div className="rounded-3xl bg-[#100C1A] border border-white/10 p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-white">
            Per-Club Table Settlement Breakdown (Direct to Club Merchants)
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs tabular-nums">
            {financeReport.perClubRows.map((row) => (
              <div
                key={row.clubId}
                className="rounded-2xl bg-black/35 border border-white/10 p-3.5 space-y-1"
              >
                <p className="font-bold text-white">{row.clubName}</p>
                <p className="text-[11px] text-zinc-400">Club UPI: {row.destinationUpi}</p>
                <div className="flex justify-between pt-1">
                  <span className="text-zinc-400">Paid Bookings ({row.paidCount})</span>
                  <span className="font-bold text-emerald-300">₹{row.paidTotalInr}</span>
                </div>
                {row.refundPendingOrDoneInr > 0 && (
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Refunds</span>
                    <span className="text-rose-300">₹{row.refundPendingOrDoneInr}</span>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Configurable TONIGHT PLUS Plan Settings */}
      <form
        onSubmit={handleSaveMembershipPlan}
        className="rounded-3xl bg-[#110D1D] border border-violet-500/25 p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-300" />
            <span>TONIGHT Plan Pricing, Benefits &amp; Limits Configuration</span>
          </h3>
          <button
            type="submit"
            disabled={busySavePlan}
            className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white font-bold cursor-pointer"
          >
            {busySavePlan ? 'Saving...' : 'Save Plan Config'}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <label className="space-y-1">
            <span className="text-zinc-400">PLUS Monthly Price (₹)</span>
            <input
              type="number"
              value={planForm.plusPriceInr}
              onChange={(e) => setPlanForm((p) => ({ ...p, plusPriceInr: Number(e.target.value) }))}
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400">Cycle Length (Days)</span>
            <input
              type="number"
              value={planForm.billingCycleDays}
              onChange={(e) =>
                setPlanForm((p) => ({ ...p, billingCycleDays: Number(e.target.value) }))
              }
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400">FREE Daily Likes Cap</span>
            <input
              type="number"
              value={planForm.freeDailyLikeLimit}
              onChange={(e) =>
                setPlanForm((p) => ({ ...p, freeDailyLikeLimit: Number(e.target.value) }))
              }
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400">First Move Credits / Cycle</span>
            <input
              type="number"
              value={planForm.plusFirstMoveCredits}
              onChange={(e) =>
                setPlanForm((p) => ({ ...p, plusFirstMoveCredits: Number(e.target.value) }))
              }
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </label>

          <label className="space-y-1">
            <span className="text-zinc-400">Spotlight Cooldown (Days)</span>
            <input
              type="number"
              value={planForm.spotlightCooldownDays}
              onChange={(e) =>
                setPlanForm((p) => ({ ...p, spotlightCooldownDays: Number(e.target.value) }))
              }
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </label>
          <label className="space-y-1">
            <span className="text-zinc-400">Table Hold Duration (Min)</span>
            <input
              type="number"
              value={planForm.checkoutHoldMinutes}
              onChange={(e) =>
                setPlanForm((p) => ({ ...p, checkoutHoldMinutes: Number(e.target.value) }))
              }
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </label>
          <label className="space-y-1 sm:col-span-2">
            <span className="text-zinc-400">TONIGHT Subscription Destination UPI</span>
            <input
              type="text"
              value={planForm.tonightSubscriptionUpi}
              onChange={(e) =>
                setPlanForm((p) => ({ ...p, tonightSubscriptionUpi: e.target.value }))
              }
              className="w-full min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-violet-200 font-semibold"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {[
            { key: 'plusEnabled', label: 'PLUS Upgrades Enabled' },
            { key: 'firstMoveEnabled', label: 'First Move Intros' },
            { key: 'seeLikesEnabled', label: 'See Who Liked You' },
            { key: 'advancedFiltersEnabled', label: 'Advanced Filters' },
            { key: 'rewindEnabled', label: 'Swipe Rewind' },
            { key: 'incognitoEnabled', label: 'Incognito Mode' },
            { key: 'travelModeEnabled', label: 'Travel Mode' },
            { key: 'spotlightEnabled', label: 'Weekly Spotlight' },
          ].map((flag) => (
            <label
              key={flag.key}
              className="flex items-center gap-2 rounded-xl bg-black/35 px-3 py-2 text-zinc-200 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(planForm[flag.key as keyof typeof planForm])}
                onChange={(e) =>
                  setPlanForm((p) => ({ ...p, [flag.key]: e.target.checked }))
                }
                className="w-4 h-4 accent-violet-500"
              />
              <span>{flag.label}</span>
            </label>
          ))}
        </div>
      </form>

      {/* Subscriber Directory: Grant / Revoke PLUS & Adjust First Move Credits */}
      <div className="rounded-3xl bg-[#100C1A] border border-white/10 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-display font-bold text-white">
              Subscriber Management &amp; First Move Credits
            </h3>
            <p className="text-[11px] text-zinc-400">
              Grant or revoke PLUS status, or credit/debit First Move allowances with ledger entries.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <input
              type="text"
              value={subSearch}
              onChange={(e) => setSubSearch(e.target.value)}
              placeholder="Search user name or TON-ID..."
              className="min-h-[36px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
            <input
              type="number"
              value={grantDays}
              onChange={(e) => setGrantDays(Number(e.target.value))}
              className="w-20 min-h-[36px] px-2 rounded-xl bg-[#07050C] border border-white/10 text-white"
              title="Grant days"
            />
            <input
              type="number"
              value={grantCredits}
              onChange={(e) => setGrantCredits(Number(e.target.value))}
              className="w-20 min-h-[36px] px-2 rounded-xl bg-[#07050C] border border-white/10 text-white"
              title="Grant First Move credits"
            />
            <input
              type="text"
              value={grantReason}
              onChange={(e) => setGrantReason(e.target.value)}
              placeholder="Admin reason..."
              className="min-h-[36px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </div>
        </div>

        <div className="space-y-2 max-h-96 overflow-y-auto">
          {memberDirectoryRows.slice(0, 40).map(({ user, sub }) => {
            const activePlus = isSubscriptionPlusActive(sub);
            return (
              <div
                key={user.uid}
                className="rounded-2xl bg-black/35 border border-white/10 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <p className="font-bold text-white flex items-center gap-2">
                    <span>{user.name}</span>
                    <span className="font-mono-tabular text-[11px] text-zinc-400">
                      {user.tonightId || user.uid.slice(0, 8)}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                        activePlus
                          ? 'bg-violet-600/30 text-violet-200'
                          : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {activePlus ? 'TONIGHT PLUS' : 'FREE'}
                    </span>
                  </p>
                  <p className="text-[11px] text-zinc-400 tabular-nums">
                    {user.city} · Credits: {sub?.firstMoveCreditsRemaining ?? 0} ·{' '}
                    {sub?.currentPeriodEndMs
                      ? `Ends ${new Date(sub.currentPeriodEndMs).toLocaleDateString()}`
                      : 'No active period'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activePlus && sub && (
                    <>
                      <button
                        type="button"
                        disabled={busySubAction}
                        onClick={async () => {
                          setBusySubAction(true);
                          try {
                            await adminAdjustFirstMoveCredits({
                              adminUid: me.uid,
                              sub,
                              delta: 1,
                              reason: grantReason || 'Admin +1 First Move credit',
                            });
                            onStatus(`Added +1 First Move credit for ${user.name}.`);
                          } catch (err) {
                            onError(err instanceof Error ? err.message : 'Credit update failed.');
                          } finally {
                            setBusySubAction(false);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer"
                      >
                        +1 Credit
                      </button>
                      <button
                        type="button"
                        disabled={busySubAction}
                        onClick={async () => {
                          setBusySubAction(true);
                          try {
                            await adminGrantOrRevokeSubscription({
                              adminUid: me.uid,
                              targetUser: user,
                              action: 'revoke',
                              reason: grantReason || 'Revoked by admin',
                            });
                            onStatus(`Revoked TONIGHT PLUS for ${user.name}.`);
                          } catch (err) {
                            onError(err instanceof Error ? err.message : 'Revoke failed.');
                          } finally {
                            setBusySubAction(false);
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold cursor-pointer"
                      >
                        Revoke PLUS
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={busySubAction}
                    onClick={async () => {
                      setBusySubAction(true);
                      try {
                        await adminGrantOrRevokeSubscription({
                          adminUid: me.uid,
                          targetUser: user,
                          action: 'grant',
                          days: Math.max(1, grantDays || 30),
                          credits: Math.max(0, grantCredits || 4),
                          reason: grantReason || 'Granted by TONIGHT OS admin',
                        });
                        onStatus(
                          `Granted ${grantDays} days of TONIGHT PLUS (${grantCredits} credits) to ${user.name}.`
                        );
                      } catch (err) {
                        onError(err instanceof Error ? err.message : 'Grant failed.');
                      } finally {
                        setBusySubAction(false);
                      }
                    }}
                    className="px-3 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
                  >
                    Grant PLUS
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Recent First Move Ledger */}
        {firstMoveLedger.length > 0 && (
          <div className="pt-3 border-t border-white/10 space-y-2">
            <h4 className="text-xs font-bold text-zinc-300">Recent First Move Credit Ledger</h4>
            <div className="space-y-1 max-h-40 overflow-y-auto text-[11px]">
              {firstMoveLedger.slice(0, 20).map((entry) => (
                <div
                  key={entry.id}
                  className="flex items-center justify-between text-zinc-400 bg-black/25 px-3 py-1.5 rounded-lg"
                >
                  <span>
                    <span className="text-white font-semibold">{entry.action}</span> · {entry.reason}
                  </span>
                  <span className="font-mono-tabular font-bold text-violet-300">
                    {entry.delta >= 0 ? `+${entry.delta}` : entry.delta} (bal: {entry.balanceAfter})
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
