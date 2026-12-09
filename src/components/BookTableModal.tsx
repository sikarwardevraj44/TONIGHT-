import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  MapPin,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import {
  Club,
  ClubPaymentConfig,
  MembershipPlanConfig,
  TableBooking,
  TableBookingPriceBreakdown,
  TableCategory,
  TableHold,
  UserPrivate,
  UserProfile,
} from '../types';
import { CLUB_DEFAULT_IMAGE, getSafeImageSrc, VIP_TABLE_DEFAULT_IMAGE } from '../lib/imageUtils';
import { computeTablePriceBreakdown, validateClubPaymentRouting } from '../lib/paymentEngine';
import {
  acquireTableCheckoutHold,
  createDirectClubTableOrder,
  getLiveSlotRemainingUnits,
  releaseTableCheckoutHold,
  verifyAndConfirmTableBooking,
} from '../lib/tableBookingService';
import { fetchGatewayStatus, GatewayStatusInfo } from '../lib/premiumService';
import { getLocalDateStr } from '../lib/nightlifeService';
import type { ServerHoldRecord, ServerOrderRecord } from '../lib/serverPaymentStore';
import { loadRazorpayCheckoutScript } from '../lib/razorpayClient';

interface BookTableModalProps {
  open: boolean;
  me: UserProfile;
  myPrivate: UserPrivate | null;
  clubs: Club[];
  clubPaymentConfigs: ClubPaymentConfig[];
  tableCategories: TableCategory[];
  tableBookings: TableBooking[];
  tableHolds: TableHold[];
  planConfig: MembershipPlanConfig;
  initialClubId?: string | null;
  onClose: () => void;
  onBookingCompleted?: (booking: TableBooking) => void;
}

type StepId = 'club' | 'table_slot' | 'details' | 'checkout' | 'confirmed';

export const BookTableModal: React.FC<BookTableModalProps> = ({
  open,
  me,
  myPrivate,
  clubs,
  clubPaymentConfigs,
  tableCategories,
  tableBookings,
  tableHolds,
  planConfig,
  initialClubId = null,
  onClose,
  onBookingCompleted,
}) => {
  const activeClubs = useMemo(() => clubs.filter((c) => c.isActive), [clubs]);
  const paymentConfigByClubId = useMemo(
    () => new Map(clubPaymentConfigs.map((cfg) => [cfg.clubId, cfg])),
    [clubPaymentConfigs]
  );

  const [step, setStep] = useState<StepId>('club');
  const [cityFilter, setCityFilter] = useState<string>('ALL');
  const [selectedClubId, setSelectedClubId] = useState<string>('');
  const [selectedTableId, setSelectedTableId] = useState<string>('');
  const [bookingDate, setBookingDate] = useState<string>(() => getLocalDateStr());
  const [timeSlot, setTimeSlot] = useState<string>('');
  const [guestCount, setGuestCount] = useState<number>(4);
  const [customerName, setCustomerName] = useState(me.name);
  const [customerPhone, setCustomerPhone] = useState(myPrivate?.phone || '');
  const [customerEmail, setCustomerEmail] = useState(myPrivate?.email || '');
  const [specialRequests, setSpecialRequests] = useState('');

  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatusInfo | null>(null);
  const [activeHold, setActiveHold] = useState<ServerHoldRecord | null>(null);
  const [pendingOrder, setPendingOrder] = useState<{
    order: ServerOrderRecord;
    priceBreakdown: TableBookingPriceBreakdown;
    gatewayKeyId: string;
    sandboxEnabled: boolean;
  } | null>(null);
  const [confirmedBooking, setConfirmedBooking] = useState<{
    booking: TableBooking;
    refundRequired: boolean;
  } | null>(null);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) {
      return;
    }
    fetchGatewayStatus().then(setGatewayStatus).catch(() => {});
    setErrorMsg('');
    setCustomerName(me.name);
    setCustomerPhone(myPrivate?.phone || '');
    setCustomerEmail(myPrivate?.email || '');
    setConfirmedBooking(null);
    setPendingOrder(null);

    if (initialClubId) {
      setSelectedClubId(initialClubId);
      setStep('table_slot');
    } else {
      setStep('club');
    }
  }, [open, initialClubId, me.name, myPrivate?.phone, myPrivate?.email]);

  useEffect(() => {
    if (!activeHold) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [activeHold]);

  // Release hold cleanly if closing modal before completion
  const handleModalClose = () => {
    if (activeHold && step !== 'confirmed') {
      void releaseTableCheckoutHold(activeHold.id);
    }
    setActiveHold(null);
    setPendingOrder(null);
    onClose();
  };

  const cities = useMemo(
    () => Array.from(new Set(activeClubs.map((c) => c.city).filter(Boolean))),
    [activeClubs]
  );

  const filteredClubs = useMemo(
    () =>
      cityFilter === 'ALL'
        ? activeClubs
        : activeClubs.filter((c) => c.city.toLowerCase() === cityFilter.toLowerCase()),
    [activeClubs, cityFilter]
  );

  const selectedClub = useMemo(
    () => activeClubs.find((c) => c.id === selectedClubId) || null,
    [activeClubs, selectedClubId]
  );

  const selectedClubPayCfg = selectedClub
    ? paymentConfigByClubId.get(selectedClub.id)
    : undefined;
  const clubRoutingCheck = validateClubPaymentRouting(selectedClubPayCfg);

  const clubTables = useMemo(
    () =>
      tableCategories.filter((t) => t.clubId === selectedClubId && t.isActive),
    [tableCategories, selectedClubId]
  );

  const selectedTable = useMemo(
    () => clubTables.find((t) => t.id === selectedTableId) || null,
    [clubTables, selectedTableId]
  );

  useEffect(() => {
    if (!selectedTable) return;
    if (!timeSlot || !selectedTable.timeSlots.includes(timeSlot)) {
      setTimeSlot(selectedTable.timeSlots[0] || '');
    }
    setGuestCount((prev) =>
      Math.max(selectedTable.minGuests, Math.min(selectedTable.maxGuests, prev || selectedTable.minGuests))
    );
  }, [selectedTable, timeSlot]);

  const slotAvailability = useMemo(() => {
    if (!selectedTable || !bookingDate || !timeSlot) return null;
    return getLiveSlotRemainingUnits({
      table: selectedTable,
      bookingDate,
      timeSlot,
      bookings: tableBookings,
      holds: tableHolds,
      nowMs,
    });
  }, [selectedTable, bookingDate, timeSlot, tableBookings, tableHolds, nowMs]);

  const priceBreakdown = useMemo(() => {
    if (!selectedTable) return null;
    return computeTablePriceBreakdown(
      {
        pricingModel: selectedTable.pricingModel,
        fixedPriceInr: selectedTable.fixedPriceInr,
        minimumSpendInr: selectedTable.minimumSpendInr,
        coverChargeInr: selectedTable.coverChargeInr,
        depositInr: selectedTable.depositInr,
        convenienceFeeInr: selectedTable.convenienceFeeInr,
        taxPercent: selectedTable.taxPercent,
      },
      guestCount
    );
  }, [selectedTable, guestCount]);

  if (!open) return null;

  const holdSecondsLeft = activeHold
    ? Math.max(0, Math.floor((activeHold.expiresAtMs - nowMs) / 1000))
    : 0;
  const holdExpired = Boolean(activeHold && holdSecondsLeft <= 0);

  const handleLockSlotAndCreateOrder = async () => {
    if (!selectedClub || !selectedTable || !priceBreakdown) return;
    if (!customerName.trim() || !customerPhone.trim()) {
      setErrorMsg('Please enter guest full name and contact phone.');
      return;
    }
    if (!clubRoutingCheck.valid) {
      setErrorMsg(clubRoutingCheck.reason || 'Online payment unavailable for this venue.');
      return;
    }

    setBusy(true);
    setErrorMsg('');
    try {
      const hold = await acquireTableCheckoutHold({
        table: selectedTable,
        bookingDate,
        timeSlot,
        externalConfirmedCount: slotAvailability?.activeBookedCount || 0,
        holdDurationMinutes: planConfig.checkoutHoldMinutes || 10,
      });
      setActiveHold(hold);
      const orderResp = await createDirectClubTableOrder({
        me,
        holdId: hold.id,
        club: selectedClub,
        table: selectedTable,
        clubPaymentConfig: selectedClubPayCfg,
        bookingDate,
        timeSlot,
        guestCount,
      });
      setPendingOrder(orderResp);
      setStep('checkout');

      if (!orderResp.sandboxEnabled && orderResp.gatewayKeyId) {
        const loaded = await loadRazorpayCheckoutScript();
        if (loaded && window.Razorpay) {
          const rz = new window.Razorpay({
            key: orderResp.gatewayKeyId,
            amount: orderResp.order.amountInr * 100,
            currency: 'INR',
            name: selectedClub.name,
            description: `${selectedTable.name} · ${bookingDate} (${timeSlot})`,
            order_id: orderResp.order.gatewayOrderId,
            prefill: {
              name: customerName.trim(),
              email: customerEmail.trim() || undefined,
              contact: customerPhone.trim(),
            },
            notes: {
              clubId: selectedClub.id,
              tableCategoryId: selectedTable.id,
              destinationUpi: orderResp.order.destinationUpi,
            },
            theme: { color: '#7C3AED' },
            handler: async (resp) => {
              setBusy(true);
              try {
                const confirmed = await verifyAndConfirmTableBooking({
                  me,
                  club: selectedClub,
                  table: selectedTable,
                  holdId: hold.id,
                  order: orderResp.order,
                  priceBreakdown: orderResp.priceBreakdown,
                  customerName,
                  customerPhone,
                  customerEmail,
                  specialRequests,
                  verifyPayload: {
                    gatewayPaymentId: resp.razorpay_payment_id,
                    gatewaySignature: resp.razorpay_signature,
                  },
                });
                setConfirmedBooking(confirmed);
                setActiveHold(null);
                setStep('confirmed');
                onBookingCompleted?.(confirmed.booking);
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Payment verification failed.');
              } finally {
                setBusy(false);
              }
            },
            modal: {
              ondismiss: () => setBusy(false),
            },
          });
          rz.open();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reserve this table slot.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifySandboxTablePayment = async (outcome: 'success' | 'failed' | 'pending') => {
    if (!selectedClub || !selectedTable || !pendingOrder || !activeHold) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const confirmed = await verifyAndConfirmTableBooking({
        me,
        club: selectedClub,
        table: selectedTable,
        holdId: activeHold.id,
        order: pendingOrder.order,
        priceBreakdown: pendingOrder.priceBreakdown,
        customerName,
        customerPhone,
        customerEmail,
        specialRequests,
        verifyPayload: {
          sandboxChallengeToken: pendingOrder.order.sandboxChallengeToken,
          sandboxOutcome: outcome,
        },
      });
      setConfirmedBooking(confirmed);
      setActiveHold(null);
      setStep('confirmed');
      onBookingCompleted?.(confirmed.booking);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment verification failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-3xl rounded-t-3xl sm:rounded-3xl bg-[#0D0A14] border border-violet-500/30 max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Top Modal Header */}
        <div className="sticky top-0 z-20 bg-[#0D0A14]/95 backdrop-blur-md border-b border-white/10 px-5 py-4 flex items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#FACC15]">
              VIP TABLE RESERVATIONS · DIRECT TO VENUE
            </p>
            <h2 className="text-xl font-display font-bold text-white">Book a Table</h2>
          </div>
          <button
            type="button"
            onClick={handleModalClose}
            className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
            aria-label="Close table booking modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {errorMsg && (
            <div className="rounded-2xl bg-rose-500/10 border border-rose-500/35 p-3.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* STEP 1: CITY & CLUB PICKER */}
          {step === 'club' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCityFilter('ALL')}
                  className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    cityFilter === 'ALL'
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#161124] border border-white/10 text-zinc-300'
                  }`}
                >
                  All Cities
                </button>
                {cities.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCityFilter(c)}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                      cityFilter === c
                        ? 'bg-violet-600 text-white'
                        : 'bg-[#161124] border border-white/10 text-zinc-300'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>

              {filteredClubs.length === 0 ? (
                <div className="rounded-2xl bg-[#161124] border border-white/10 p-8 text-center text-xs text-zinc-400">
                  No partner clubs found in this city yet.
                </div>
              ) : (
                <div className="grid sm:grid-cols-2 gap-3.5">
                  {filteredClubs.map((club) => {
                    const cfg = paymentConfigByClubId.get(club.id);
                    const check = validateClubPaymentRouting(cfg);
                    const clubTableCount = tableCategories.filter(
                      (t) => t.clubId === club.id && t.isActive
                    ).length;

                    return (
                      <button
                        key={club.id}
                        type="button"
                        onClick={() => {
                          setSelectedClubId(club.id);
                          setSelectedTableId('');
                          setStep('table_slot');
                        }}
                        className="text-left rounded-2xl bg-[#130E20] hover:bg-[#19122B] border border-white/10 hover:border-violet-400/50 overflow-hidden transition-colors cursor-pointer flex flex-col justify-between"
                      >
                        <div className="relative h-32 w-full bg-[#1C1530]">
                          <img
                            src={getSafeImageSrc(club.coverImage, CLUB_DEFAULT_IMAGE)}
                            alt={club.name}
                            className="w-full h-full object-cover"
                          />
                          <div className="absolute inset-0 bg-gradient-to-t from-[#130E20] via-black/35 to-transparent" />
                          <div className="absolute bottom-2.5 left-3 right-3">
                            <p className="text-base font-display font-bold text-white truncate">
                              {club.name}
                            </p>
                            <p className="text-[11px] text-zinc-300 flex items-center gap-1 truncate">
                              <MapPin className="w-3 h-3 text-violet-400 shrink-0" />
                              <span>
                                {club.city} · {club.address}
                              </span>
                            </p>
                          </div>
                        </div>
                        <div className="p-3.5 space-y-1.5 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono-tabular text-zinc-300">
                              {clubTableCount} table {clubTableCount === 1 ? 'tier' : 'tiers'}
                            </span>
                            {check.valid && clubTableCount > 0 ? (
                              <span className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1">
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>Direct Pay Ready</span>
                              </span>
                            ) : (
                              <span className="text-[11px] font-semibold text-amber-300">
                                {clubTableCount === 0
                                  ? 'No tables published'
                                  : 'Online Pay Pending'}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* STEP 2: TABLE CATEGORY, DATE, SLOT & GUEST COUNT */}
          {step === 'table_slot' && selectedClub && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setStep('club')}
                  className="text-xs font-semibold text-violet-300 hover:text-white cursor-pointer"
                >
                  ← Change Club
                </button>
                <span className="text-xs font-semibold text-zinc-300">
                  {selectedClub.name} · {selectedClub.city}
                </span>
              </div>

              {!clubRoutingCheck.valid && (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/35 p-4 text-xs text-amber-200 flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold">Online Table Payment Disabled for {selectedClub.name}</p>
                    <p className="mt-0.5">{clubRoutingCheck.reason}</p>
                  </div>
                </div>
              )}

              {clubTables.length === 0 ? (
                <div className="rounded-2xl bg-[#161124] border border-white/10 p-8 text-center text-xs text-zinc-400">
                  {selectedClub.name} has not published bookable VIP table tiers yet. Ask TONIGHT OS admin to configure tables for this venue.
                </div>
              ) : (
                <>
                  <div className="space-y-2.5">
                    <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                      1. Select Table Tier
                    </p>
                    <div className="grid sm:grid-cols-2 gap-3">
                      {clubTables.map((t) => {
                        const isPicked = t.id === selectedTableId;
                        const bd = computeTablePriceBreakdown(
                          {
                            pricingModel: t.pricingModel,
                            fixedPriceInr: t.fixedPriceInr,
                            minimumSpendInr: t.minimumSpendInr,
                            coverChargeInr: t.coverChargeInr,
                            depositInr: t.depositInr,
                            convenienceFeeInr: t.convenienceFeeInr,
                            taxPercent: t.taxPercent,
                          },
                          t.minGuests
                        );
                        return (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setSelectedTableId(t.id)}
                            className={`text-left rounded-2xl border overflow-hidden transition-colors cursor-pointer ${
                              isPicked
                                ? 'bg-violet-600/20 border-[#FACC15]'
                                : 'bg-[#130E20] border-white/10 hover:border-violet-400/50'
                            }`}
                          >
                            <div className="h-28 bg-[#1B152C] relative">
                              <img
                                src={getSafeImageSrc(t.images?.[0], VIP_TABLE_DEFAULT_IMAGE)}
                                alt={t.name}
                                className="w-full h-full object-cover"
                              />
                              <div className="absolute inset-0 bg-gradient-to-t from-[#130E20] via-black/30 to-transparent" />
                              <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-mono-tabular uppercase text-[#FACC15]">
                                {t.pricingModel.replace(/_/g, ' ')}
                              </span>
                            </div>
                            <div className="p-3.5 space-y-1.5 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-display font-bold text-white truncate">{t.name}</p>
                                <p className="font-mono-tabular font-bold text-[#FACC15] shrink-0">
                                  ₹{bd.payableNowInr}
                                </p>
                              </div>
                              <p className="text-[11px] text-zinc-400">
                                {t.minGuests}–{t.maxGuests} Guests · {t.totalUnitsPerSlot} units/slot
                              </p>
                              {t.fbInclusions && t.fbInclusions.length > 0 && (
                                <p className="text-[11px] text-emerald-300 line-clamp-1">
                                  {t.fbInclusions.join(', ')}
                                </p>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {selectedTable && (
                    <div className="rounded-2xl bg-[#130E20] border border-white/10 p-4 space-y-4">
                      <div className="grid sm:grid-cols-3 gap-3">
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">Date</label>
                          <input
                            type="date"
                            min={getLocalDateStr()}
                            value={bookingDate}
                            onChange={(e) => setBookingDate(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white font-mono-tabular"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">Time Slot</label>
                          <select
                            value={timeSlot}
                            onChange={(e) => setTimeSlot(e.target.value)}
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                          >
                            {selectedTable.timeSlots.map((sl) => (
                              <option key={sl} value={sl}>
                                {sl}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[11px] text-zinc-400 block mb-1">
                            Guests ({selectedTable.minGuests}–{selectedTable.maxGuests})
                          </label>
                          <input
                            type="number"
                            min={selectedTable.minGuests}
                            max={selectedTable.maxGuests}
                            value={guestCount}
                            onChange={(e) =>
                              setGuestCount(
                                Math.max(
                                  selectedTable.minGuests,
                                  Math.min(selectedTable.maxGuests, Number(e.target.value) || selectedTable.minGuests)
                                )
                              )
                            }
                            className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white font-mono-tabular"
                          />
                        </div>
                      </div>

                      {slotAvailability && (
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-1 border-t border-white/10">
                          <span
                            className={
                              !slotAvailability.isBlocked && slotAvailability.availableUnits > 0
                                ? 'text-emerald-300 font-semibold'
                                : 'text-rose-300 font-semibold'
                            }
                          >
                            {!slotAvailability.isBlocked && slotAvailability.availableUnits > 0
                              ? `${slotAvailability.availableUnits} of ${selectedTable.totalUnitsPerSlot} tables available`
                              : slotAvailability.reason || 'Sold Out for Selected Slot'}
                          </span>
                          {priceBreakdown && (
                            <span className="font-mono-tabular font-bold text-[#FACC15]">
                              Payable Online: ₹{priceBreakdown.payableNowInr}
                            </span>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        disabled={
                          !clubRoutingCheck.valid ||
                          !slotAvailability ||
                          slotAvailability.isBlocked ||
                          slotAvailability.availableUnits <= 0 ||
                          !bookingDate ||
                          !timeSlot
                        }
                        onClick={() => setStep('details')}
                        className="w-full min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-45 text-white font-bold text-xs cursor-pointer"
                      >
                        {!clubRoutingCheck.valid
                          ? 'Online Booking Unavailable (Venue Merchant Pending)'
                          : !slotAvailability || slotAvailability.isBlocked || slotAvailability.availableUnits <= 0
                            ? 'Selected Date / Slot Unavailable'
                            : 'Continue to Guest Details & Pricing'}
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {/* STEP 3: GUEST DETAILS + PRICE BREAKDOWN + POLICY */}
          {step === 'details' && selectedClub && selectedTable && priceBreakdown && (
            <div className="space-y-4">
              <button
                type="button"
                onClick={() => setStep('table_slot')}
                className="text-xs font-semibold text-violet-300 hover:text-white cursor-pointer"
              >
                ← Back to Table &amp; Slot
              </button>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Lead Guest Name</label>
                  <input
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Phone Number</label>
                  <input
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="+91..."
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Email Address</label>
                  <input
                    type="email"
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-zinc-400 block mb-1">Special Requests</label>
                  <input
                    value={specialRequests}
                    onChange={(e) => setSpecialRequests(e.target.value)}
                    placeholder="Birthday setup, corner booth, etc."
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              {/* Transparent Price Breakdown */}
              <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2 text-xs">
                <p className="font-bold text-white uppercase tracking-wider text-[11px]">
                  Price Breakdown ({selectedTable.pricingModel.replace(/_/g, ' ')})
                </p>
                <div className="flex justify-between text-zinc-300">
                  <span>Base / Advance / Cover</span>
                  <span className="font-mono-tabular">₹{priceBreakdown.baseTableAmountInr}</span>
                </div>
                <div className="flex justify-between text-zinc-300">
                  <span>Convenience Fee</span>
                  <span className="font-mono-tabular">₹{priceBreakdown.convenienceFeeInr}</span>
                </div>
                <div className="flex justify-between text-zinc-300">
                  <span>Taxes ({selectedTable.taxPercent}%)</span>
                  <span className="font-mono-tabular">₹{priceBreakdown.taxInr}</span>
                </div>
                <div className="flex justify-between text-white font-bold pt-2 border-t border-white/10">
                  <span>Total Payable Online Now</span>
                  <span className="font-mono-tabular text-[#FACC15]">
                    ₹{priceBreakdown.payableNowInr}
                  </span>
                </div>
                {priceBreakdown.balanceAtVenueInr > 0 && (
                  <p className="text-[11px] text-violet-300 pt-1">
                    Minimum spend balance due at venue: ₹{priceBreakdown.balanceAtVenueInr}
                  </p>
                )}
              </div>

              {/* Direct-to-Club Routing Confirmation */}
              <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs space-y-1">
                <p className="font-bold text-emerald-300 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4" />
                  <span>Direct Settlement to {selectedClub.name}</span>
                </p>
                <p className="text-zinc-200">
                  Merchant: <strong>{selectedClubPayCfg?.merchantDisplayName}</strong> · Club UPI:{' '}
                  <span className="font-mono-tabular text-[#FACC15]">{selectedClubPayCfg?.upiId}</span>
                </p>
                {selectedTable.cancellationPolicy && (
                  <p className="text-[11px] text-zinc-400 pt-1">
                    Cancellation Policy: {selectedTable.cancellationPolicy}
                  </p>
                )}
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleLockSlotAndCreateOrder}
                className="w-full min-h-[48px] rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 text-black font-display font-extrabold text-sm cursor-pointer"
              >
                {busy
                  ? 'Holding Table & Creating Direct Order...'
                  : `Hold Table & Proceed to Pay ₹${priceBreakdown.payableNowInr}`}
              </button>
            </div>
          )}

          {/* STEP 4: LIVE HOLD COUNTDOWN & DIRECT PAYMENT */}
          {step === 'checkout' && selectedClub && selectedTable && pendingOrder && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-[#151024] border border-[#FACC15]/45 p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs">
                  <Clock className="w-4 h-4 text-[#FACC15]" />
                  <span className="text-white font-semibold">
                    {holdExpired
                      ? 'Checkout hold expired — settling now checks live slot availability'
                      : `Table Held for ${Math.floor(holdSecondsLeft / 60)}m ${String(holdSecondsLeft % 60).padStart(2, '0')}s`}
                  </span>
                </div>
                <span className="text-xs font-mono-tabular text-emerald-300 font-bold">
                  → {pendingOrder.order.destinationUpi}
                </span>
              </div>

              {gatewayStatus && !gatewayStatus.liveGatewayConfigured && (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-3.5 text-[11px] text-amber-200">
                  Live Razorpay Route keys ({gatewayStatus.missingRequirements.join(', ')}) are not configured yet. Use server-verified Sandbox buttons below to confirm direct club settlement or test failure/pending rejection.
                </div>
              )}

              <div className="grid sm:grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleVerifySandboxTablePayment('success')}
                  className="min-h-[44px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs cursor-pointer"
                >
                  Confirm Direct-to-Club Pay
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleVerifySandboxTablePayment('failed')}
                  className="min-h-[44px] px-3 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 font-semibold text-xs cursor-pointer"
                >
                  Simulate Failed Pay
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleVerifySandboxTablePayment('pending')}
                  className="min-h-[44px] px-3 rounded-xl bg-amber-500/20 border border-amber-500/40 text-amber-200 font-semibold text-xs cursor-pointer"
                >
                  Simulate Pending Pay
                </button>
              </div>
            </div>
          )}

          {/* STEP 5: CONFIRMATION */}
          {step === 'confirmed' && confirmedBooking && (
            <div className="rounded-2xl bg-[#130E20] border border-emerald-500/40 p-6 text-center space-y-4">
              {confirmedBooking.refundRequired ? (
                <AlertTriangle className="w-10 h-10 text-amber-300 mx-auto" />
              ) : (
                <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
              )}
              <div>
                <p className="text-xs font-mono-tabular uppercase tracking-widest text-[#FACC15]">
                  {confirmedBooking.booking.bookingCode}
                </p>
                <h3 className="text-2xl font-display font-extrabold text-white mt-1">
                  {confirmedBooking.refundRequired
                    ? 'Slot Sold Out · Refund Queued'
                    : 'VIP Table Reserved'}
                </h3>
                <p className="text-xs text-zinc-300 mt-1">
                  {confirmedBooking.refundRequired
                    ? confirmedBooking.booking.inventoryExceptionReason
                    : `${confirmedBooking.booking.clubName} · ${confirmedBooking.booking.tableName} on ${confirmedBooking.booking.bookingDate} (${confirmedBooking.booking.timeSlot})`}
                </p>
              </div>

              <div className="rounded-xl bg-[#07050C] border border-white/10 p-3.5 text-xs text-left space-y-1">
                <p className="text-zinc-300">
                  Amount Paid: <strong className="text-white font-mono-tabular">₹{confirmedBooking.booking.amountPaidInr}</strong>
                </p>
                <p className="text-zinc-300">
                  Paid Direct To: <strong className="text-emerald-300">{confirmedBooking.booking.paymentDestinationLabel} ({confirmedBooking.booking.paymentDestinationUpi})</strong>
                </p>
                <p className="text-zinc-400 font-mono-tabular text-[11px]">
                  Ref: {confirmedBooking.booking.gatewayPaymentId}
                </p>
              </div>

              <button
                type="button"
                onClick={handleModalClose}
                className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs cursor-pointer"
              >
                Done · View in Profile → My Table Bookings
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
