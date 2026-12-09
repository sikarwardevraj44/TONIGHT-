import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  QrCode,
  ShieldCheck,
  Star,
  Wallet,
} from 'lucide-react';
import type {
  AppTab,
  BookingDispute,
  BookingEarning,
  CrowdBooking,
  PromoterRole,
  StaffFeedback,
  StaffRole,
  UserProfile,
} from '../types';
import {
  computePerformanceGrade,
  disputeStaffFeedback,
  reportBookingDispute,
} from '../lib/businessService';

interface OpsEarningsPanelProps {
  me: UserProfile;
  promoterRole: PromoterRole | null;
  staffRole: StaffRole | null;
  isAdmin: boolean;
  bookings: CrowdBooking[];
  earnings: BookingEarning[];
  feedbacks: StaffFeedback[];
  disputes: BookingDispute[];
  onNavigate: (tab: AppTab) => void;
}

export const OpsEarningsPanel: React.FC<OpsEarningsPanelProps> = ({
  me,
  promoterRole,
  staffRole,
  isAdmin,
  bookings,
  earnings,
  feedbacks,
  disputes,
  onNavigate,
}) => {
  const [feedbackDisputeId, setFeedbackDisputeId] = useState<string | null>(null);
  const [feedbackDisputeReason, setFeedbackDisputeReason] = useState('');
  const [payDisputeEarning, setPayDisputeEarning] = useState<BookingEarning | null>(null);
  const [payDisputeReason, setPayDisputeReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const perf = useMemo(
    () =>
      computePerformanceGrade({
        uid: me.uid,
        bookings,
        feedbacks,
        earnings,
      }),
    [bookings, earnings, feedbacks, me.uid]
  );

  const myEarnings = useMemo(
    () =>
      earnings.filter(
        (e) =>
          e.sourcePromoterUid === me.uid ||
          e.coordinatorUid === me.uid ||
          (e.participantUids || []).includes(me.uid)
      ),
    [earnings, me.uid]
  );

  const myFeedbacks = useMemo(
    () => feedbacks.filter((f) => f.targetPromoterUid === me.uid),
    [feedbacks, me.uid]
  );

  const totals = useMemo(() => {
    let sourcingPaid = 0;
    let sourcingPending = 0;
    let coordPaid = 0;
    let coordPending = 0;
    for (const e of myEarnings) {
      const isSource = e.sourcePromoterUid === me.uid;
      const isCoord = e.coordinatorUid === me.uid && e.supplyMode === 'plus_crowd' && e.coordinatorUid !== e.sourcePromoterUid;
      if (isSource) {
        if (e.status === 'Paid') sourcingPaid += e.sourcingPayoutAmount;
        else if (e.status !== 'Reversed') sourcingPending += e.sourcingPayoutAmount;
      }
      if (isCoord) {
        if (e.status === 'Paid') coordPaid += e.coordinationFeeAmount;
        else if (e.status !== 'Reversed') coordPending += e.coordinationFeeAmount;
      }
    }
    return { sourcingPaid, sourcingPending, coordPaid, coordPending };
  }, [myEarnings, me.uid]);

  return (
    <div className="space-y-6">
      {/* Identity, TONIGHT ID & Staff Scanner Entry */}
      <div className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-mono-tabular uppercase tracking-widest text-violet-300">
            TONIGHT Operational Identity · {me.tonightId || me.uid.slice(0, 8)}
          </p>
          <h3 className="text-xl font-display font-bold text-white mt-0.5">
            Analytics, Performance Grade & Payouts
          </h3>
          <p className="text-xs text-zinc-400 mt-1">
            {promoterRole?.active ? 'Verified Promoter / Coordinator' : 'Guest & Crowd Contributor'}
            {staffRole?.active ? ` · Gate Staff (${staffRole.accessLevel})` : ''}
          </p>
        </div>

        {(isAdmin || staffRole?.active) && (
          <button
            type="button"
            onClick={() => onNavigate('scanner')}
            className="px-4 py-2.5 rounded-2xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-2 cursor-pointer"
          >
            <QrCode className="w-4 h-4" />
            <span>Open Venue Gate Scanner</span>
          </button>
        )}
      </div>

      {/* Performance Grade & Verified Attendance Analytics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Performance Grade</span>
            <Award className="w-4 h-4 text-violet-400" />
          </div>
          <p className="text-xl font-display font-bold text-white">{perf.gradeLabel}</p>
          <p className="text-[11px] text-zinc-400">
            {perf.isProvisional
              ? `Requires ${perf.minSampleRequired} verified ops (no penalty from 1 rating)`
              : `From ${perf.verifiedOpsCount} verified bookings`}
          </p>
        </div>

        <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Verified Check-Ins</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="text-xl font-display font-bold text-white font-mono-tabular">
            {perf.verifiedGuestsCheckedIn}
          </p>
          <p className="text-[11px] text-zinc-400">
            {perf.completedCouplesCount} completed couples · {perf.noShowCount} no-shows
          </p>
        </div>

        <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Sourcing Payouts</span>
            <Wallet className="w-4 h-4 text-fuchsia-400" />
          </div>
          <p className="text-xl font-display font-bold text-white font-mono-tabular">
            ₹{totals.sourcingPaid.toLocaleString()} Paid
          </p>
          <p className="text-[11px] text-zinc-400">
            ₹{totals.sourcingPending.toLocaleString()} pending/approved
          </p>
        </div>

        <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-1">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Coordination Fees</span>
            <ShieldCheck className="w-4 h-4 text-amber-400" />
          </div>
          <p className="text-xl font-display font-bold text-white font-mono-tabular">
            ₹{totals.coordPaid.toLocaleString()} Paid
          </p>
          <p className="text-[11px] text-zinc-400">
            ₹{totals.coordPending.toLocaleString()} pending/approved (separate from sourcing)
          </p>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
          {msg}
        </div>
      )}
      {err && (
        <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
          {err}
        </div>
      )}

      {/* Booking-Level Payout Breakdowns */}
      <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
        <h4 className="text-sm font-display font-bold text-white">
          Booking-Level Earnings & Settlement Ledger ({myEarnings.length})
        </h4>
        {myEarnings.length === 0 ? (
          <p className="text-xs text-zinc-400">
            No verified booking earnings recorded yet. Payouts activate only from verified gate check-ins.
          </p>
        ) : (
          <div className="space-y-3">
            {myEarnings.map((er) => (
              <div
                key={er.id}
                className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-xs font-mono-tabular font-bold text-violet-300">
                      {er.bookingCode} · {er.eventTitle} ({er.clubName})
                    </span>
                    <p className="text-[11px] text-zinc-400 mt-0.5">
                      Funding: {er.fundingSource} · Verified Guests: {er.verifiedCheckedInCount} · Couple Complete: {er.coupleCompleted ? 'Yes' : 'No'}
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-md text-xs font-mono-tabular font-bold border ${
                      er.status === 'Paid'
                        ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                        : er.status === 'Disputed' || er.status === 'Reversed'
                          ? 'bg-rose-500/20 border-rose-500/30 text-rose-300'
                          : er.status === 'Payable' || er.status === 'Approved'
                            ? 'bg-violet-500/20 border-violet-500/30 text-violet-200'
                            : 'bg-amber-500/20 border-amber-500/30 text-amber-200'
                    }`}
                  >
                    {er.status}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1">
                  <div className="p-2 rounded-xl bg-white/[0.03] border border-white/5">
                    <p className="text-[10px] text-zinc-400">Sourcing Payout</p>
                    <p className="font-mono-tabular font-bold text-white">₹{er.sourcingPayoutAmount}</p>
                    <p className="text-[10px] text-zinc-500">Locked ₹{er.lockedSourcingRatePerGuest}/guest</p>
                  </div>
                  <div className="p-2 rounded-xl bg-white/[0.03] border border-white/5">
                    <p className="text-[10px] text-zinc-400">Coordination Fee</p>
                    <p className="font-mono-tabular font-bold text-white">₹{er.coordinationFeeAmount}</p>
                    <p className="text-[10px] text-zinc-500">
                      {er.supplyMode === 'i_have_crowd' ? 'Self-managed (₹0)' : `Locked ₹${er.lockedCoordinationRatePerGuest}/guest`}
                    </p>
                  </div>
                  <div className="p-2 rounded-xl bg-white/[0.03] border border-white/5">
                    <p className="text-[10px] text-zinc-400">Adjustments</p>
                    <p className="font-mono-tabular font-bold text-white">
                      {er.adjustmentAmount >= 0 ? `+₹${er.adjustmentAmount}` : `-₹${Math.abs(er.adjustmentAmount)}`}
                    </p>
                    <p className="text-[10px] text-zinc-500 truncate">{er.adjustmentReason || 'None'}</p>
                  </div>
                  <div className="p-2 rounded-xl bg-white/[0.03] border border-white/5">
                    <p className="text-[10px] text-zinc-400">Settlement Ref</p>
                    <p className="font-mono-tabular font-bold text-white truncate">
                      {er.settlementConfirmedAt ? er.settlementReference || 'Confirmed' : 'Unsettled'}
                    </p>
                    <p className="text-[10px] text-zinc-500">Gross spread ₹{er.tonightGrossSpread}</p>
                  </div>
                </div>

                {er.status !== 'Paid' && er.status !== 'Reversed' && er.status !== 'Disputed' && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPayDisputeEarning(er);
                        setPayDisputeReason('');
                      }}
                      className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 flex items-center gap-1 cursor-pointer"
                    >
                      <AlertTriangle className="w-3 h-3" />
                      <span>Raise Payment / Rate Dispute</span>
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {payDisputeEarning && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr('');
            try {
              await reportBookingDispute({
                earning: payDisputeEarning,
                category: 'payment_dispute_or_delay',
                raisedByUid: me.uid,
                raisedByRole: 'promoter',
                responsibleUid: payDisputeEarning.sourcePromoterUid,
                responsiblePartyLabel: 'TONIGHT Finance / Operations',
                reason: payDisputeReason,
              });
              setPayDisputeEarning(null);
              setMsg('Payment dispute opened and flagged on settlement ledger.');
            } catch (error) {
              setErr(error instanceof Error ? error.message : 'Unable to submit payment dispute.');
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-3xl bg-[#100D18] border border-amber-500/30 p-5 space-y-3"
        >
          <h4 className="text-sm font-bold text-white">
            Raise Payment Dispute · {payDisputeEarning.bookingCode}
          </h4>
          <textarea
            value={payDisputeReason}
            onChange={(e) => setPayDisputeReason(e.target.value)}
            required
            minLength={5}
            rows={2}
            placeholder="Describe expected settlement discrepancy or delay..."
            className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2 text-xs text-white"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-2 rounded-xl bg-amber-600 text-xs font-semibold text-white cursor-pointer"
            >
              Submit Dispute
            </button>
            <button
              type="button"
              onClick={() => setPayDisputeEarning(null)}
              className="px-4 py-2 rounded-xl bg-white/5 text-xs text-zinc-300 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Staff Feedback & Admin Dispute Review */}
      <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
            <Star className="w-4 h-4 text-amber-400" />
            <span>Verified Gate Staff Feedback ({myFeedbacks.length})</span>
          </h4>
          <span className="text-xs text-zinc-400">
            {perf.ratedOpsCount > 0 ? `Avg: ${perf.averageStaffRating}/5` : 'No ratings yet'}
          </span>
        </div>

        {myFeedbacks.length === 0 ? (
          <p className="text-xs text-zinc-400">
            Feedback submitted by venue gate staff after verified entry appears here.
          </p>
        ) : (
          <div className="space-y-2.5">
            {myFeedbacks.map((fb) => (
              <div
                key={fb.id}
                className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white">
                    {fb.bookingCode} · {fb.clubName} — {fb.rating}★
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[11px] font-mono-tabular text-zinc-300">
                    {fb.disputed ? `Disputed (${fb.adminReviewStatus})` : 'Verified'}
                  </span>
                </div>
                {fb.reason && <p className="text-xs text-zinc-300">{fb.reason}</p>}
                {fb.adminReviewNote && (
                  <p className="text-[11px] text-violet-300">Admin review: {fb.adminReviewNote}</p>
                )}
                {!fb.disputed && (
                  <button
                    type="button"
                    onClick={() => {
                      setFeedbackDisputeId(fb.id);
                      setFeedbackDisputeReason('');
                    }}
                    className="text-[11px] font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
                  >
                    Dispute Feedback for Admin Review
                  </button>
                )}
                {feedbackDisputeId === fb.id && (
                  <div className="flex gap-2 pt-1">
                    <input
                      type="text"
                      value={feedbackDisputeReason}
                      onChange={(e) => setFeedbackDisputeReason(e.target.value)}
                      placeholder="Explain context for admin review..."
                      className="flex-1 rounded-xl bg-[#100D18] border border-white/10 px-3 py-1.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        setErr('');
                        try {
                          await disputeStaffFeedback({
                            feedback: fb,
                            promoterUid: me.uid,
                            disputeReason: feedbackDisputeReason,
                          });
                          setFeedbackDisputeId(null);
                          setMsg('Feedback sent to TONIGHT Operations for admin review.');
                        } catch (error) {
                          setErr(error instanceof Error ? error.message : 'Unable to dispute.');
                        } finally {
                          setBusy(false);
                        }
                      }}
                      className="px-3 py-1.5 rounded-xl bg-amber-600 text-xs font-semibold text-white cursor-pointer"
                    >
                      Submit
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Disputes Summary */}
      {disputes.length > 0 && (
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-2">
          <h4 className="text-sm font-display font-bold text-white">
            Active Incidents & Disputes ({disputes.length})
          </h4>
          {disputes.slice(0, 8).map((d) => (
            <div key={d.id} className="p-3 rounded-2xl bg-[#07050C] border border-white/10 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="font-semibold text-white">
                  {d.bookingCode || d.id} · {d.category.replace(/_/g, ' ')}
                </span>
                <span className="font-mono-tabular text-amber-300">{d.status}</span>
              </div>
              <p className="text-zinc-400">{d.reason}</p>
              {d.resolutionSummary && (
                <p className="text-emerald-300">Resolution: {d.resolutionSummary}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
