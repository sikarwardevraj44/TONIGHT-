import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  IndianRupee,
  QrCode,
  Star,
  XCircle,
} from 'lucide-react';
import type {
  AssignmentHistoryRecord,
  BookingDispute,
  BookingEarning,
  Club,
  ClubEvent,
  CrowdBooking,
  CrowdSubmission,
  DisputeStatus,
  EarningLifecycleStatus,
  PromoterRole,
  StaffAccessLevel,
  StaffFeedback,
  StaffRole,
  UserPrivate,
  UserProfile,
} from '../types';
import {
  adminReviewStaffFeedback,
  cancelGuestBooking,
  CoordinatorDirectoryEntry,
  handoverBookingAssignment,
  markAssignmentNonResponseExpired,
  reviewCrowdSubmission,
  syncCoordinatorDirectoryFromPromoter,
  updateDisputeResolution,
  updateEarningLifecycle,
  upsertStaffRole,
} from '../lib/businessService';
import { upsertPromoter } from '../lib/nightlifeService';
import { serverTimestamp } from 'firebase/firestore';

export type AdminBusinessSectionId =
  | 'crowd_ops'
  | 'staff_scanner'
  | 'settlements'
  | 'disputes'
  | 'audit';

interface AdminBusinessPanelsProps {
  section: AdminBusinessSectionId;
  me: UserProfile;
  users: UserProfile[];
  usersPrivateById: Record<string, UserPrivate>;
  clubs: Club[];
  events: ClubEvent[];
  promoters: PromoterRole[];
  staffRoles: StaffRole[];
  crowdSubmissions: CrowdSubmission[];
  crowdBookings: CrowdBooking[];
  bookingEarnings: BookingEarning[];
  bookingDisputes: BookingDispute[];
  staffFeedbacks: StaffFeedback[];
  assignmentHistory: AssignmentHistoryRecord[];
  businessAuditLogs: {
    id: string;
    action: string;
    entityType: string;
    entityId: string;
    bookingId: string;
    actorUid: string;
    actorRole: string;
    reason: string;
    previousStatus: string;
    newStatus: string;
    metadataSummary: string;
    createdAt: { toDate: () => Date } | null;
  }[];
  onOpenScanner?: () => void;
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}

const EARNING_STATUSES: EarningLifecycleStatus[] = [
  'Pending',
  'Approved',
  'Payable',
  'Processing',
  'Paid',
  'On Hold',
  'Disputed',
  'Reversed',
];

const DISPUTE_STATUSES: DisputeStatus[] = [
  'open',
  'investigating',
  'awaiting_party',
  'resolved_upheld',
  'resolved_adjusted',
  'dismissed',
];

export const AdminBusinessPanels: React.FC<AdminBusinessPanelsProps> = ({
  section,
  me,
  users,
  usersPrivateById,
  clubs,
  events,
  promoters,
  staffRoles,
  crowdSubmissions,
  crowdBookings,
  bookingEarnings,
  bookingDisputes,
  staffFeedbacks,
  assignmentHistory,
  businessAuditLogs,
  onOpenScanner,
  onStatus,
  onError,
}) => {
  const [busyKey, setBusyKey] = useState('');

  // Crowd Ops state
  const [submissionCoordinator, setSubmissionCoordinator] = useState<Record<string, string>>({});
  const [submissionReason, setSubmissionReason] = useState<Record<string, string>>({});
  const [handoverTargetByBooking, setHandoverTargetByBooking] = useState<Record<string, string>>({});
  const [handoverReasonByBooking, setHandoverReasonByBooking] = useState<Record<string, string>>({});
  const [rateEditUid, setRateEditUid] = useState('');
  const [rateSourcing, setRateSourcing] = useState('300');
  const [rateCoord, setRateCoord] = useState('150');
  const [rateEligible, setRateEligible] = useState(true);
  const [rateAvailable, setRateAvailable] = useState(true);

  // Staff assignment state
  const [staffUid, setStaffUid] = useState('');
  const [staffAccess, setStaffAccess] = useState<StaffAccessLevel>('gate_staff');
  const [staffClubIds, setStaffClubIds] = useState<string[]>([]);
  const [staffEventIds, setStaffEventIds] = useState<string[]>([]);

  // Settlements state
  const [earningFilter, setEarningFilter] = useState<'ALL' | EarningLifecycleStatus>('ALL');
  const [settlementRefByEarning, setSettlementRefByEarning] = useState<Record<string, string>>({});
  const [adjAmtByEarning, setAdjAmtByEarning] = useState<Record<string, string>>({});
  const [adjReasonByEarning, setAdjReasonByEarning] = useState<Record<string, string>>({});

  // Disputes & Feedback state
  const [disputeFilter, setDisputeFilter] = useState<'ALL' | 'OPEN' | 'RESOLVED'>('OPEN');
  const [disputeNoteById, setDisputeNoteById] = useState<Record<string, string>>({});
  const [disputeStatusById, setDisputeStatusById] = useState<Record<string, DisputeStatus>>({});
  const [feedbackNoteById, setFeedbackNoteById] = useState<Record<string, string>>({});

  // Audit state
  const [auditSearch, setAuditSearch] = useState('');
  const [auditTab, setAuditTab] = useState<'audit' | 'assignments'>('audit');

  const coordinatorDirectoryOptions: CoordinatorDirectoryEntry[] = useMemo(
    () =>
      promoters
        .filter((p) => p.active && (p.isCoordinatorEligible ?? true))
        .map((p) => ({
          uid: p.uid,
          tonightId: p.tonightId || '',
          name: p.name,
          assignedClubIds: p.assignedClubIds || [],
          isCoordinatorEligible: p.isCoordinatorEligible ?? true,
          coordinatorAvailable: p.coordinatorAvailable ?? true,
          active: p.active,
        })),
    [promoters]
  );

  const pendingSubmissions = useMemo(
    () =>
      crowdSubmissions.filter(
        (s) => s.status === 'pending_ops' || s.status === 'pending_review'
      ),
    [crowdSubmissions]
  );

  const escalatedOrOpenBookings = useMemo(
    () =>
      crowdBookings.filter(
        (b) =>
          b.operationsEscalated ||
          b.assignmentStatus === 'ops_escalated' ||
          b.assignmentStatus === 'unassigned' ||
          b.assignmentStatus === 'unavailable_reopened' ||
          b.assignmentStatus === 'offered' ||
          b.assignmentStatus === 'rejected_rerouting' ||
          b.assignmentStatus === 'expired_rerouting'
      ),
    [crowdBookings]
  );

  const filteredEarnings = useMemo(() => {
    if (earningFilter === 'ALL') return bookingEarnings;
    return bookingEarnings.filter((e) => e.status === earningFilter);
  }, [bookingEarnings, earningFilter]);

  const earningTotals = useMemo(() => {
    return bookingEarnings.reduce(
      (acc, e) => {
        if (e.status !== 'Reversed') {
          acc.sourcing += e.sourcingPayoutAmount || 0;
          acc.coordination += e.coordinationFeeAmount || 0;
          acc.spread += e.tonightGrossSpread || 0;
        }
        if (e.status === 'Paid') {
          acc.paid += e.netTotalPayable || 0;
        }
        return acc;
      },
      { sourcing: 0, coordination: 0, spread: 0, paid: 0 }
    );
  }, [bookingEarnings]);

  const filteredDisputes = useMemo(() => {
    return bookingDisputes.filter((d) => {
      if (disputeFilter === 'OPEN') {
        return ['open', 'investigating', 'awaiting_party'].includes(d.status);
      }
      if (disputeFilter === 'RESOLVED') {
        return ['resolved_upheld', 'resolved_adjusted', 'dismissed'].includes(d.status);
      }
      return true;
    });
  }, [bookingDisputes, disputeFilter]);

  const disputedFeedbacks = useMemo(
    () =>
      staffFeedbacks.filter(
        (f) => f.disputed || f.adminReviewStatus === 'under_review' || f.rating <= 3
      ),
    [staffFeedbacks]
  );

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return businessAuditLogs;
    return businessAuditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.bookingId.toLowerCase().includes(q) ||
        l.actorUid.toLowerCase().includes(q) ||
        l.reason.toLowerCase().includes(q)
    );
  }, [businessAuditLogs, auditSearch]);

  const filteredAssignmentHistory = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return assignmentHistory;
    return assignmentHistory.filter(
      (h) =>
        h.bookingCode.toLowerCase().includes(q) ||
        h.action.toLowerCase().includes(q) ||
        h.reason.toLowerCase().includes(q)
    );
  }, [assignmentHistory, auditSearch]);

  // 1. CROWD OPS SECTION
  if (section === 'crowd_ops') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Request-to-Join Queue</p>
            <p className="text-2xl font-display font-bold text-amber-300 font-mono-tabular mt-1">
              {pendingSubmissions.length}
            </p>
          </div>
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Escalated / Open Routing</p>
            <p className="text-2xl font-display font-bold text-rose-300 font-mono-tabular mt-1">
              {escalatedOrOpenBookings.length}
            </p>
          </div>
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Total Live Bookings</p>
            <p className="text-2xl font-display font-bold text-white font-mono-tabular mt-1">
              {crowdBookings.length}
            </p>
          </div>
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Eligible Coordinators</p>
            <p className="text-2xl font-display font-bold text-emerald-300 font-mono-tabular mt-1">
              {coordinatorDirectoryOptions.filter((c) => c.coordinatorAvailable).length}/
              {coordinatorDirectoryOptions.length}
            </p>
          </div>
        </div>

        {/* Request to Join Ops Approvals */}
        <div className="rounded-3xl bg-[#100D18] border border-amber-500/25 p-5 space-y-4">
          <div>
            <h2 className="text-base font-display font-bold text-white">
              Request-to-Join TONIGHT Operations Approval ({pendingSubmissions.length})
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">
              Approving mints an event-locked QR pass, locks rates permanently, and assigns an eligible coordinator while preserving original attribution.
            </p>
          </div>
          {pendingSubmissions.length === 0 ? (
            <p className="text-xs text-zinc-500">No pending Request-to-Join submissions.</p>
          ) : (
            <div className="space-y-3">
              {pendingSubmissions.map((sub) => (
                <div
                  key={sub.id}
                  className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-display font-bold text-white">
                        {sub.eventTitle} · {sub.clubName}
                      </p>
                      <p className="text-xs text-zinc-400">
                        Source: <span className="text-violet-300 font-semibold">{sub.sourceName}</span>
                        {sub.sourceTonightId ? ` (${sub.sourceTonightId})` : ''} ·{' '}
                        {sub.supplyMode === 'i_have_crowd' ? 'Self-Coordinated' : 'Needs Coordinator'} ·{' '}
                        {sub.guestCount} guests ({sub.coupleCount} couples)
                      </p>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Locked Rates: Sourcing ₹{sub.lockedSourcingRatePerGuest}/g · Coord ₹{sub.lockedCoordinationRatePerGuest}/g · Funding: {sub.fundingSource}
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 text-amber-300 text-[11px] font-semibold">
                      Pending Ops
                    </span>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {sub.guests.map((g) => (
                      <span
                        key={g.guestKey}
                        className="px-2 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] text-zinc-300"
                      >
                        {g.fullName} ({g.guestType.replace('_', ' ')})
                      </span>
                    ))}
                  </div>

                  <div className="grid sm:grid-cols-2 gap-2.5">
                    {sub.supplyMode === 'plus_crowd' && (
                      <select
                        value={submissionCoordinator[sub.id] || ''}
                        onChange={(e) =>
                          setSubmissionCoordinator((prev) => ({ ...prev, [sub.id]: e.target.value }))
                        }
                        className="min-h-[38px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                      >
                        <option value="">Auto-assign eligible coordinator...</option>
                        {coordinatorDirectoryOptions
                          .filter((c) => c.uid !== sub.sourcePromoterUid)
                          .map((c) => (
                            <option key={c.uid} value={c.uid}>
                              {c.name} {c.coordinatorAvailable ? '(Online)' : '(Busy)'}
                            </option>
                          ))}
                      </select>
                    )}
                    <input
                      value={submissionReason[sub.id] || ''}
                      onChange={(e) =>
                        setSubmissionReason((prev) => ({ ...prev, [sub.id]: e.target.value }))
                      }
                      placeholder="Ops note or decline reason..."
                      className="min-h-[38px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busyKey === sub.id}
                      onClick={async () => {
                        setBusyKey(sub.id);
                        onError('');
                        try {
                          const res = await reviewCrowdSubmission({
                            submission: sub,
                            decision: 'approve',
                            reviewerUid: me.uid,
                            reviewReason: submissionReason[sub.id] || 'Approved by TONIGHT Operations',
                            assignCoordinatorUid: submissionCoordinator[sub.id] || undefined,
                          });
                          onStatus(`Submission approved. Booking ${res.bookingCode || ''} & QR pass active.`);
                        } catch (err) {
                          onError(err instanceof Error ? err.message : 'Unable to approve submission.');
                        } finally {
                          setBusyKey('');
                        }
                      }}
                      className="min-h-[38px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Approve & Mint QR</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === sub.id}
                      onClick={async () => {
                        setBusyKey(sub.id);
                        onError('');
                        try {
                          await reviewCrowdSubmission({
                            submission: sub,
                            decision: 'reject',
                            reviewerUid: me.uid,
                            reviewReason: submissionReason[sub.id] || 'Declined by TONIGHT Operations',
                          });
                          onStatus('Submission declined and guest event locks released.');
                        } catch (err) {
                          onError(err instanceof Error ? err.message : 'Unable to reject submission.');
                        } finally {
                          setBusyKey('');
                        }
                      }}
                      className="min-h-[38px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Decline & Release Locks</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Escalated / Reassignable Assignments */}
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-4">
          <h2 className="text-base font-display font-bold text-white">
            Booking Assignment Control & Escalations ({crowdBookings.length})
          </h2>
          {crowdBookings.length === 0 ? (
            <p className="text-xs text-zinc-500">No crowd bookings recorded yet.</p>
          ) : (
            <div className="space-y-3">
              {crowdBookings.slice(0, 40).map((b) => (
                <div
                  key={b.id}
                  className={`rounded-2xl bg-[#07050C] border p-4 space-y-3 ${
                    b.operationsEscalated
                      ? 'border-rose-500/40'
                      : 'border-white/10'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-display font-bold text-white flex items-center gap-2">
                        <span className="font-mono-tabular text-violet-300">{b.bookingCode}</span>
                        <span>· {b.eventTitle}</span>
                      </p>
                      <p className="text-xs text-zinc-400">
                        {b.clubName} · Permanent Source:{' '}
                        <span className="text-white font-semibold">{b.sourceName}</span> · Coordinator:{' '}
                        <span className="text-emerald-300 font-semibold">
                          {b.coordinatorName || 'Unassigned'}
                        </span>
                      </p>
                      <p className="text-[11px] text-zinc-500 mt-0.5">
                        Attendance: {b.checkedInCount}/{b.totalGuests} · Couple:{' '}
                        {b.expectedCouples === 0
                          ? 'N/A'
                          : b.coupleCompleted
                            ? 'Complete'
                            : `Partial (${b.completedCouplesCount}/${b.expectedCouples})`}
                        {' · '}Rejections: {(b.rejectedCoordinatorUids || []).length}/3 · Non-responses:{' '}
                        {(b.nonResponseCoordinatorUids || []).length}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      {b.operationsEscalated && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-300 font-semibold">
                          Ops Escalated
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-white/10 text-zinc-200 font-semibold">
                        {b.assignmentStatus.replace(/_/g, ' ')}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-violet-500/20 text-violet-300 font-semibold">
                        {b.workflowStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                  </div>

                  {b.workflowStatus !== 'cancelled' && b.workflowStatus !== 'event_cancelled' && (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        value={handoverTargetByBooking[b.id] || ''}
                        onChange={(e) =>
                          setHandoverTargetByBooking((prev) => ({
                            ...prev,
                            [b.id]: e.target.value,
                          }))
                        }
                        className="min-h-[36px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                      >
                        <option value="">Assign / Handover to Coordinator...</option>
                        {coordinatorDirectoryOptions.map((c) => (
                          <option key={c.uid} value={c.uid}>
                            {c.name} ({c.tonightId || c.uid.slice(0, 6)})
                          </option>
                        ))}
                      </select>
                      <input
                        value={handoverReasonByBooking[b.id] || ''}
                        onChange={(e) =>
                          setHandoverReasonByBooking((prev) => ({
                            ...prev,
                            [b.id]: e.target.value,
                          }))
                        }
                        placeholder="Assignment / cancellation reason..."
                        className="min-h-[36px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white min-w-[180px]"
                      />
                      <button
                        type="button"
                        disabled={!handoverTargetByBooking[b.id] || busyKey === b.id}
                        onClick={async () => {
                          const target = coordinatorDirectoryOptions.find(
                            (c) => c.uid === handoverTargetByBooking[b.id]
                          );
                          if (!target) return;
                          setBusyKey(b.id);
                          onError('');
                          try {
                            await handoverBookingAssignment({
                              booking: b,
                              fromUid: b.coordinatorUid || me.uid,
                              targetCoordinator: target,
                              reason: handoverReasonByBooking[b.id] || 'TONIGHT Operations coordinator assignment',
                              actorUid: me.uid,
                            });
                            onStatus(`Assigned ${b.bookingCode} to ${target.name} (source promoter attribution preserved).`);
                          } catch (err) {
                            onError(err instanceof Error ? err.message : 'Unable to assign coordinator.');
                          } finally {
                            setBusyKey('');
                          }
                        }}
                        className="min-h-[36px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        <span>Assign / Handover</span>
                      </button>

                      {b.assignmentStatus === 'offered' && b.coordinatorUid && (
                        <button
                          type="button"
                          disabled={busyKey === b.id}
                          onClick={async () => {
                            setBusyKey(b.id);
                            onError('');
                            try {
                              await markAssignmentNonResponseExpired({
                                booking: b,
                                nonRespondingUid: b.coordinatorUid,
                                actorUid: me.uid,
                              });
                              onStatus(`Marked non-response expiry separately from rejection for ${b.bookingCode}.`);
                            } catch (err) {
                              onError(err instanceof Error ? err.message : 'Unable to mark non-response.');
                            } finally {
                              setBusyKey('');
                            }
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 text-xs font-semibold flex items-center gap-1 cursor-pointer"
                        >
                          <Clock className="w-3.5 h-3.5" />
                          <span>Expire Non-Response</span>
                        </button>
                      )}

                      {b.checkedInCount === 0 && (
                        <button
                          type="button"
                          disabled={busyKey === b.id}
                          onClick={async () => {
                            setBusyKey(b.id);
                            onError('');
                            try {
                              await cancelGuestBooking({
                                booking: b,
                                actorUid: me.uid,
                                reason: handoverReasonByBooking[b.id] || 'Cancelled by TONIGHT Operations',
                              });
                              onStatus(`Booking ${b.bookingCode} cancelled and locks released.`);
                            } catch (err) {
                              onError(err instanceof Error ? err.message : 'Unable to cancel booking.');
                            } finally {
                              setBusyKey('');
                            }
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold cursor-pointer"
                        >
                          Cancel Booking
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Coordinator Eligibility & Default Locked Rates Editor */}
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-4">
          <h2 className="text-base font-display font-bold text-white">
            Coordinator Eligibility & Locked Default Rates
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const prom = promoters.find((p) => p.uid === rateEditUid);
              if (!prom) {
                onError('Select a promoter to update coordinator eligibility and rates.');
                return;
              }
              setBusyKey('rate_edit');
              onError('');
              try {
                const sourcingRate = Math.max(0, Number(rateSourcing) || 0);
                const coordRate = Math.max(0, Number(rateCoord) || 0);
                await upsertPromoter({
                  ...prom,
                  isCoordinatorEligible: rateEligible,
                  coordinatorAvailable: rateAvailable,
                  sourcingRatePerGuest: sourcingRate,
                  coordinationRatePerGuest: coordRate,
                  updatedAt: serverTimestamp() as unknown as PromoterRole['updatedAt'],
                });
                await syncCoordinatorDirectoryFromPromoter({
                  uid: prom.uid,
                  tonightId: prom.tonightId,
                  name: prom.name,
                  assignedClubIds: prom.assignedClubIds || [],
                  isCoordinatorEligible: rateEligible,
                  coordinatorAvailable: rateAvailable,
                  active: prom.active,
                });
                onStatus(`Updated rates & coordinator directory for ${prom.name}.`);
              } catch (err) {
                onError(err instanceof Error ? err.message : 'Failed updating coordinator rates.');
              } finally {
                setBusyKey('');
              }
            }}
            className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs items-end"
          >
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Promoter</label>
              <select
                value={rateEditUid}
                onChange={(e) => {
                  const p = promoters.find((x) => x.uid === e.target.value);
                  setRateEditUid(e.target.value);
                  if (p) {
                    setRateSourcing(String(p.sourcingRatePerGuest ?? 300));
                    setRateCoord(String(p.coordinationRatePerGuest ?? 150));
                    setRateEligible(p.isCoordinatorEligible ?? true);
                    setRateAvailable(p.coordinatorAvailable ?? true);
                  }
                }}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
              >
                <option value="">Choose promoter...</option>
                {promoters.map((p) => (
                  <option key={p.uid} value={p.uid}>
                    {p.name} ({p.referralCode})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Sourcing ₹ / Guest</label>
              <input
                type="number"
                value={rateSourcing}
                onChange={(e) => setRateSourcing(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
              />
            </div>
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">Coord ₹ / Guest</label>
              <input
                type="number"
                value={rateCoord}
                onChange={(e) => setRateCoord(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rateEligible}
                  onChange={(e) => setRateEligible(e.target.checked)}
                />
                <span>Coordinator Eligible</span>
              </label>
              <label className="flex items-center gap-2 text-zinc-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={rateAvailable}
                  onChange={(e) => setRateAvailable(e.target.checked)}
                />
                <span>Available Now</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={busyKey === 'rate_edit'}
              className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
            >
              Save Rates & Directory
            </button>
          </form>
        </div>
      </div>
    );
  }

  // 2. GATE STAFF & SCANNER SECTION
  if (section === 'staff_scanner') {
    return (
      <div className="space-y-6">
        <div className="rounded-3xl bg-gradient-to-br from-emerald-950/50 via-[#100D18] to-[#100D18] border border-emerald-500/25 p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              Authorized Venue Gate Access
            </p>
            <h2 className="text-lg font-display font-bold text-white mt-0.5">
              Gate Staff Role Management & Live Scanner
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Assign club/event-scoped Gate Staff permissions. Scanners can only check in guests for their authorized venues and events.
            </p>
          </div>
          {onOpenScanner && (
            <button
              type="button"
              onClick={onOpenScanner}
              className="min-h-[42px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <QrCode className="w-4 h-4" />
              <span>Open Live Gate Scanner</span>
            </button>
          )}
        </div>

        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const targetUser = users.find((u) => u.uid === staffUid);
            if (!targetUser) {
              onError('Select a registered user to assign Gate Staff access.');
              return;
            }
            setBusyKey('save_staff');
            onError('');
            try {
              await upsertStaffRole({
                uid: targetUser.uid,
                tonightId: targetUser.tonightId || '',
                name: targetUser.name,
                email: usersPrivateById[targetUser.uid]?.email || '',
                assignedClubIds: staffClubIds,
                assignedEventIds: staffEventIds,
                accessLevel: staffAccess,
                active: true,
                actorUid: me.uid,
              });
              onStatus(`Authorized ${targetUser.name} as ${staffAccess.replace('_', ' ')}.`);
              setStaffUid('');
              setStaffClubIds([]);
              setStaffEventIds([]);
            } catch (err) {
              onError(err instanceof Error ? err.message : 'Unable to save gate staff role.');
            } finally {
              setBusyKey('');
            }
          }}
          className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-4 text-xs"
        >
          <h3 className="text-sm font-display font-bold text-white">Authorize Venue / Event Gate Staff</h3>
          <div className="grid sm:grid-cols-2 gap-3">
            <select
              value={staffUid}
              onChange={(e) => setStaffUid(e.target.value)}
              className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            >
              <option value="">Select Registered User...</option>
              {users.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.name} ({u.tonightId || u.city})
                </option>
              ))}
            </select>
            <select
              value={staffAccess}
              onChange={(e) => setStaffAccess(e.target.value as StaffAccessLevel)}
              className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
            >
              <option value="gate_staff">Gate Staff (Assigned Clubs/Events)</option>
              <option value="lead_scanner">Lead Scanner (Assigned Venues)</option>
              <option value="ops_manager">TONIGHT Ops Manager (All Venues)</option>
            </select>
          </div>

          <div>
            <p className="text-[11px] text-zinc-400 mb-1.5">Authorized Clubs</p>
            <div className="flex flex-wrap gap-1.5">
              {clubs.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() =>
                    setStaffClubIds((prev) =>
                      prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                    staffClubIds.includes(c.id)
                      ? 'bg-emerald-600/25 border-emerald-400 text-white'
                      : 'bg-[#07050C] border-white/10 text-zinc-400'
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          </div>

          <div>
            <p className="text-[11px] text-zinc-400 mb-1.5">Specific Event Restrictions (Optional — leave empty for all events at assigned clubs)</p>
            <div className="flex flex-wrap gap-1.5">
              {events.slice(0, 20).map((ev) => (
                <button
                  key={ev.id}
                  type="button"
                  onClick={() =>
                    setStaffEventIds((prev) =>
                      prev.includes(ev.id) ? prev.filter((x) => x !== ev.id) : [...prev, ev.id]
                    )
                  }
                  className={`px-3 py-1.5 rounded-lg border cursor-pointer ${
                    staffEventIds.includes(ev.id)
                      ? 'bg-violet-600/25 border-violet-400 text-white'
                      : 'bg-[#07050C] border-white/10 text-zinc-400'
                  }`}
                >
                  {ev.title} ({ev.eventDate})
                </button>
              ))}
            </div>
          </div>

          <button
            type="submit"
            disabled={busyKey === 'save_staff'}
            className="min-h-[40px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer"
          >
            Save Staff Authorization
          </button>
        </form>

        <div className="space-y-2.5">
          <h3 className="text-sm font-display font-bold text-white">
            Authorized Staff Accounts ({staffRoles.length})
          </h3>
          {staffRoles.length === 0 ? (
            <p className="text-xs text-zinc-500">No gate staff accounts configured yet.</p>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {staffRoles.map((sr) => (
                <div
                  key={sr.uid}
                  className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-display font-bold text-white truncate">
                      {sr.name} <span className="text-zinc-500 font-mono-tabular">{sr.tonightId}</span>
                    </p>
                    <p className="text-zinc-400 capitalize">
                      {sr.accessLevel.replace('_', ' ')} ·{' '}
                      {sr.assignedClubIds.length} club(s), {sr.assignedEventIds.length} event(s)
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await upsertStaffRole({
                        ...sr,
                        active: !sr.active,
                        actorUid: me.uid,
                      });
                      onStatus(`${sr.name} gate access ${!sr.active ? 'activated' : 'revoked'}.`);
                    }}
                    className={`min-h-[34px] px-3 rounded-lg font-semibold cursor-pointer ${
                      sr.active
                        ? 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                        : 'bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30'
                    }`}
                  >
                    {sr.active ? 'Revoke' : 'Restore'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 3. EARNINGS & SETTLEMENTS SECTION
  if (section === 'settlements') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Sourcing Payouts</p>
            <p className="text-xl font-display font-bold text-emerald-300 font-mono-tabular mt-1">
              ₹{earningTotals.sourcing.toLocaleString()}
            </p>
          </div>
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Coordination Fees</p>
            <p className="text-xl font-display font-bold text-violet-300 font-mono-tabular mt-1">
              ₹{earningTotals.coordination.toLocaleString()}
            </p>
          </div>
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">TONIGHT Gross Spread</p>
            <p className="text-xl font-display font-bold text-amber-300 font-mono-tabular mt-1">
              ₹{earningTotals.spread.toLocaleString()}
            </p>
          </div>
          <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4">
            <p className="text-[11px] text-zinc-400">Confirmed Settled (Paid)</p>
            <p className="text-xl font-display font-bold text-white font-mono-tabular mt-1">
              ₹{earningTotals.paid.toLocaleString()}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(['ALL', ...EARNING_STATUSES] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setEarningFilter(st)}
              className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                earningFilter === st
                  ? 'bg-violet-600 text-white'
                  : 'bg-[#100D18] border border-white/10 text-zinc-400'
              }`}
            >
              {st}
            </button>
          ))}
        </div>

        <div className="space-y-3">
          {filteredEarnings.length === 0 ? (
            <p className="text-xs text-zinc-500">No earnings records match this status filter.</p>
          ) : (
            filteredEarnings.map((er) => (
              <div
                key={er.id}
                className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-display font-bold text-white flex items-center gap-2">
                      <IndianRupee className="w-4 h-4 text-emerald-400" />
                      <span>{er.bookingCode}</span>
                      <span className="text-zinc-400 font-normal">· {er.eventTitle} ({er.clubName})</span>
                    </p>
                    <p className="text-zinc-400 mt-0.5">
                      Source: <span className="text-white font-semibold">{er.sourceName}</span> (₹{er.sourcingPayoutAmount.toLocaleString()}) · Coordinator:{' '}
                      <span className="text-white font-semibold">{er.coordinatorName || 'None'}</span> (₹{er.coordinationFeeAmount.toLocaleString()}) · Checked-in: {er.verifiedCheckedInCount}
                    </p>
                    <p className="text-[11px] text-zinc-500 mt-0.5">
                      Locked Rates: Sourcing ₹{er.lockedSourcingRatePerGuest} | Coord ₹{er.lockedCoordinationRatePerGuest} | Club Billing ₹{er.lockedClubBillingRatePerGuest} · Pool: {er.fundingSource} · Net Payable: <strong className="text-emerald-300">₹{er.netTotalPayable.toLocaleString()}</strong>
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-violet-500/20 text-violet-300 font-semibold">
                    {er.status}
                  </span>
                </div>

                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    value={adjAmtByEarning[er.id] ?? String(er.adjustmentAmount || 0)}
                    onChange={(e) =>
                      setAdjAmtByEarning((prev) => ({ ...prev, [er.id]: e.target.value }))
                    }
                    type="number"
                    placeholder="Adjustment ₹ (+/-)"
                    className="min-h-[36px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
                  />
                  <input
                    value={adjReasonByEarning[er.id] ?? er.adjustmentReason ?? ''}
                    onChange={(e) =>
                      setAdjReasonByEarning((prev) => ({ ...prev, [er.id]: e.target.value }))
                    }
                    placeholder="Adjustment note..."
                    className="min-h-[36px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                  <input
                    value={settlementRefByEarning[er.id] ?? er.settlementReference ?? ''}
                    onChange={(e) =>
                      setSettlementRefByEarning((prev) => ({ ...prev, [er.id]: e.target.value }))
                    }
                    placeholder="UTR / Bank Ref (required for Paid)"
                    className="min-h-[36px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
                  />
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {EARNING_STATUSES.map((st) => (
                    <button
                      key={st}
                      type="button"
                      disabled={busyKey === er.id}
                      onClick={async () => {
                        setBusyKey(er.id);
                        onError('');
                        try {
                          const adj = Number(adjAmtByEarning[er.id] ?? er.adjustmentAmount ?? 0) || 0;
                          await updateEarningLifecycle({
                            earning: er,
                            nextStatus: st,
                            actorUid: me.uid,
                            settlementReference:
                              settlementRefByEarning[er.id] ?? er.settlementReference ?? '',
                            adjustmentAmount: adj,
                            adjustmentReason:
                              adjReasonByEarning[er.id] ?? er.adjustmentReason ?? '',
                          });
                          onStatus(`Updated ${er.bookingCode} settlement status to ${st}.`);
                        } catch (err) {
                          onError(err instanceof Error ? err.message : 'Unable to update settlement status.');
                        } finally {
                          setBusyKey('');
                        }
                      }}
                      className={`min-h-[32px] px-3 rounded-lg font-semibold cursor-pointer ${
                        er.status === st
                          ? 'bg-emerald-600 text-white'
                          : 'bg-white/5 hover:bg-white/10 text-zinc-300'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    );
  }

  // 4. DISPUTES & FEEDBACK REVIEW SECTION
  if (section === 'disputes') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-display font-bold text-white">
            Failure, Incident & Dispute Center ({filteredDisputes.length})
          </h2>
          <div className="flex gap-1.5">
            {(['OPEN', 'RESOLVED', 'ALL'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setDisputeFilter(f)}
                className={`min-h-[34px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                  disputeFilter === f
                    ? 'bg-rose-600 text-white'
                    : 'bg-[#100D18] border border-white/10 text-zinc-400'
                }`}
              >
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {filteredDisputes.length === 0 ? (
            <p className="text-xs text-zinc-500">No incidents in this filter.</p>
          ) : (
            filteredDisputes.map((d) => (
              <div
                key={d.id}
                className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-display font-bold text-white flex items-center gap-2">
                      <AlertTriangle className="w-4 h-4 text-rose-400" />
                      <span className="capitalize">{d.category.replace(/_/g, ' ')}</span>
                      {d.bookingCode && (
                        <span className="font-mono-tabular text-violet-300">{d.bookingCode}</span>
                      )}
                    </p>
                    <p className="text-zinc-300 mt-1">{d.reason}</p>
                    <p className="text-zinc-500 mt-0.5">
                      Club: {d.clubName || 'N/A'} · Responsible: {d.responsiblePartyLabel} · Raised by:{' '}
                      {d.raisedByRole}
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 font-semibold capitalize">
                    {d.status.replace(/_/g, ' ')}
                  </span>
                </div>

                {d.history && d.history.length > 0 && (
                  <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-1 max-h-32 overflow-y-auto">
                    {d.history.map((h, i) => (
                      <p key={i} className="text-[11px] text-zinc-400">
                        <span className="text-zinc-500 font-mono-tabular">{h.atIso.slice(0, 16)}</span> ·{' '}
                        <span className="text-white font-semibold">{h.status}</span> — {h.note}
                      </p>
                    ))}
                  </div>
                )}

                <div className="grid sm:grid-cols-3 gap-2">
                  <select
                    value={disputeStatusById[d.id] || d.status}
                    onChange={(e) =>
                      setDisputeStatusById((prev) => ({
                        ...prev,
                        [d.id]: e.target.value as DisputeStatus,
                      }))
                    }
                    className="min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  >
                    {DISPUTE_STATUSES.map((st) => (
                      <option key={st} value={st}>
                        {st.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                  <input
                    value={disputeNoteById[d.id] ?? d.resolutionSummary ?? ''}
                    onChange={(e) =>
                      setDisputeNoteById((prev) => ({ ...prev, [d.id]: e.target.value }))
                    }
                    placeholder="Resolution summary / admin decision..."
                    className="min-h-[38px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white sm:col-span-2"
                  />
                </div>
                <button
                  type="button"
                  disabled={busyKey === d.id}
                  onClick={async () => {
                    setBusyKey(d.id);
                    onError('');
                    try {
                      await updateDisputeResolution({
                        dispute: d,
                        nextStatus: disputeStatusById[d.id] || d.status,
                        resolutionSummary:
                          disputeNoteById[d.id] || d.resolutionSummary || 'Reviewed by TONIGHT Ops',
                        actorUid: me.uid,
                        actorRole: 'admin',
                      });
                      onStatus(`Updated dispute ${d.id}.`);
                    } catch (err) {
                      onError(err instanceof Error ? err.message : 'Unable to update dispute.');
                    } finally {
                      setBusyKey('');
                    }
                  }}
                  className="min-h-[36px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
                >
                  Save Dispute Update
                </button>
              </div>
            ))
          )}
        </div>

        {/* Disputed Staff Feedback Review */}
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-4">
          <h3 className="text-base font-display font-bold text-white flex items-center gap-2">
            <Star className="w-4 h-4 text-amber-400" />
            <span>Staff Feedback Moderation & Grade Impact ({disputedFeedbacks.length})</span>
          </h3>
          {disputedFeedbacks.length === 0 ? (
            <p className="text-xs text-zinc-500">No disputed or low-star gate ratings require review.</p>
          ) : (
            <div className="space-y-3">
              {disputedFeedbacks.map((fb) => (
                <div
                  key={fb.id}
                  className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-semibold text-white">
                      {fb.bookingCode} · {fb.targetName} ({fb.rating}/5 ★ by {fb.staffName})
                    </p>
                    <span className="px-2 py-0.5 rounded bg-white/10 text-zinc-300 capitalize">
                      Review: {fb.adminReviewStatus.replace('_', ' ')} ·{' '}
                      {fb.countsTowardGrade ? 'Counts in grade' : 'Excluded from grade'}
                    </span>
                  </div>
                  <p className="text-zinc-400">Staff Reason: {fb.reason || 'No comment'}</p>
                  {fb.disputeReason && (
                    <p className="text-amber-300">Promoter Appeal: {fb.disputeReason}</p>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      value={feedbackNoteById[fb.id] ?? fb.adminReviewNote ?? ''}
                      onChange={(e) =>
                        setFeedbackNoteById((prev) => ({ ...prev, [fb.id]: e.target.value }))
                      }
                      placeholder="Admin review explanation..."
                      className="flex-1 min-w-[200px] min-h-[36px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
                    />
                    <button
                      type="button"
                      disabled={busyKey === fb.id}
                      onClick={async () => {
                        setBusyKey(fb.id);
                        onError('');
                        try {
                          await adminReviewStaffFeedback({
                            feedback: fb,
                            adminUid: me.uid,
                            decision: 'upheld',
                            adminReviewNote: feedbackNoteById[fb.id] || 'Staff rating verified & upheld',
                          });
                          onStatus('Rating upheld in performance metrics.');
                        } catch (err) {
                          onError(err instanceof Error ? err.message : 'Failed reviewing feedback.');
                        } finally {
                          setBusyKey('');
                        }
                      }}
                      className="min-h-[36px] px-3 rounded-xl bg-emerald-600 text-white font-semibold cursor-pointer"
                    >
                      Uphold Rating
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === fb.id}
                      onClick={async () => {
                        setBusyKey(fb.id);
                        onError('');
                        try {
                          await adminReviewStaffFeedback({
                            feedback: fb,
                            adminUid: me.uid,
                            decision: 'overturned',
                            adminReviewNote: feedbackNoteById[fb.id] || 'Rating overturned — excluded from grade',
                          });
                          onStatus('Rating overturned and excluded from promoter grade.');
                        } catch (err) {
                          onError(err instanceof Error ? err.message : 'Failed overturning feedback.');
                        } finally {
                          setBusyKey('');
                        }
                      }}
                      className="min-h-[36px] px-3 rounded-xl bg-rose-500/20 text-rose-300 font-semibold cursor-pointer"
                    >
                      Overturn & Exclude
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. AUDIT & ASSIGNMENT LEDGER SECTION
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setAuditTab('audit')}
            className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
              auditTab === 'audit'
                ? 'bg-violet-600 text-white'
                : 'bg-[#100D18] border border-white/10 text-zinc-400'
            }`}
          >
            Business Audit Trail ({businessAuditLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setAuditTab('assignments')}
            className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
              auditTab === 'assignments'
                ? 'bg-violet-600 text-white'
                : 'bg-[#100D18] border border-white/10 text-zinc-400'
            }`}
          >
            Assignment History ({assignmentHistory.length})
          </button>
        </div>
        <input
          value={auditSearch}
          onChange={(e) => setAuditSearch(e.target.value)}
          placeholder="Search action, booking code, actor, reason..."
          className="min-h-[38px] px-3.5 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white min-w-[240px]"
        />
      </div>

      {auditTab === 'audit' ? (
        <div className="space-y-2">
          {filteredAuditLogs.length === 0 ? (
            <p className="text-xs text-zinc-500">No business audit records match your search.</p>
          ) : (
            filteredAuditLogs.map((l) => (
              <div
                key={l.id}
                className="rounded-2xl bg-[#100D18] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-white">
                    {l.action} ·{' '}
                    <span className="font-mono-tabular text-violet-300">
                      {l.entityType}/{l.entityId}
                    </span>
                    {l.bookingId ? ` (Booking: ${l.bookingId})` : ''}
                  </p>
                  <p className="text-zinc-400">
                    Actor: {l.actorUid} ({l.actorRole}) · {l.reason || l.metadataSummary}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-emerald-300 font-semibold">
                    {l.previousStatus ? `${l.previousStatus} → ` : ''}
                    {l.newStatus}
                  </p>
                  <p className="text-[11px] text-zinc-500 font-mono-tabular">
                    {l.createdAt ? l.createdAt.toDate().toLocaleString() : 'Just now'}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-2">
          {filteredAssignmentHistory.length === 0 ? (
            <p className="text-xs text-zinc-500">No assignment history records match your search.</p>
          ) : (
            filteredAssignmentHistory.map((h) => (
              <div
                key={h.id}
                className="rounded-2xl bg-[#100D18] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-semibold text-white">
                    {h.bookingCode} · <span className="capitalize">{h.action.replace(/_/g, ' ')}</span>
                  </p>
                  <p className="text-zinc-400">
                    From: {h.fromUid || 'Unassigned'} → To: {h.toUid || 'Open'} · {h.reason}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-violet-300 font-semibold">
                    {h.previousStatus} → {h.newStatus}
                  </p>
                  <p className="text-[11px] text-zinc-500 font-mono-tabular">
                    {h.createdAt ? h.createdAt.toDate().toLocaleString() : 'Just now'}
                  </p>
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
