import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Layers,
  Plus,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  XCircle,
} from 'lucide-react';
import type {
  BookingGuestInput,
  Club,
  ClubEvent,
  CrowdBooking,
  CrowdSubmission,
  CrowdSupplyMode,
  GenderOption,
  JoinFlowType,
  PromoterRole,
  UserProfile,
} from '../types';
import {
  claimBookingAssignment,
  CoordinatorDirectoryEntry,
  fetchEligibleCoordinators,
  handoverBookingAssignment,
  markAssignmentNonResponseExpired,
  markCoordinatorUnavailableForBooking,
  rejectBookingAssignment,
  submitCrowdSupply,
  toggleCoordinatorAvailability,
} from '../lib/businessService';
import { BookingQRPassModal } from './BookingQRPassModal';

interface CrowdHubPanelProps {
  mode: 'crowd_hub' | 'assignments';
  me: UserProfile;
  promoterRole: PromoterRole | null;
  isAdmin: boolean;
  clubs: Club[];
  events: ClubEvent[];
  submissions: CrowdSubmission[];
  bookings: CrowdBooking[];
}

export const CrowdHubPanel: React.FC<CrowdHubPanelProps> = ({
  mode,
  me,
  promoterRole,
  isAdmin,
  clubs,
  events,
  submissions,
  bookings,
}) => {
  const activeClubs = useMemo(() => clubs.filter((c) => c.isActive), [clubs]);
  const publishedEvents = useMemo(() => events.filter((e) => e.isPublished), [events]);

  const [supplyMode, setSupplyMode] = useState<CrowdSupplyMode>('i_have_crowd');
  const [joinType, setJoinType] = useState<JoinFlowType>('direct_join');
  const [selectedClubId, setSelectedClubId] = useState<string>(activeClubs[0]?.id || '');
  const clubEvents = useMemo(
    () => publishedEvents.filter((e) => !selectedClubId || e.clubId === selectedClubId),
    [publishedEvents, selectedClubId]
  );
  const [selectedEventId, setSelectedEventId] = useState<string>(clubEvents[0]?.id || '');

  useEffect(() => {
    if (!selectedClubId && activeClubs[0]) {
      setSelectedClubId(activeClubs[0].id);
    }
  }, [activeClubs, selectedClubId]);

  useEffect(() => {
    if (!clubEvents.some((e) => e.id === selectedEventId)) {
      setSelectedEventId(clubEvents[0]?.id || '');
    }
  }, [clubEvents, selectedEventId]);

  const [guests, setGuests] = useState<BookingGuestInput[]>([
    {
      guestKey: '',
      fullName: me.name || '',
      guestType: 'couple_primary',
      gender: me.gender || 'Other',
      userUid: me.uid,
      tonightId: me.tonightId,
    },
    {
      guestKey: '',
      fullName: '',
      guestType: 'couple_partner',
      gender: 'Woman',
    },
  ]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [inspectBooking, setInspectBooking] = useState<CrowdBooking | null>(null);

  // Coordinator Assignment state
  const [coordinators, setCoordinators] = useState<CoordinatorDirectoryEntry[]>([]);
  const [rejectReasons, setRejectReasons] = useState<Record<string, string>>({});
  const [handoverTargets, setHandoverTargets] = useState<Record<string, string>>({});
  const [busyBookingId, setBusyBookingId] = useState<string | null>(null);

  useEffect(() => {
    fetchEligibleCoordinators().then(setCoordinators).catch(() => {});
  }, [mode]);

  const isCoordinator = Boolean(promoterRole?.active && (promoterRole.isCoordinatorEligible ?? true));

  const mySubmissions = useMemo(
    () => submissions.filter((s) => s.sourcePromoterUid === me.uid || isAdmin),
    [submissions, me.uid, isAdmin]
  );

  const myBookings = useMemo(
    () =>
      bookings.filter(
        (b) =>
          b.sourcePromoterUid === me.uid ||
          b.coordinatorUid === me.uid ||
          (b.participantUids || []).includes(me.uid)
      ),
    [bookings, me.uid]
  );

  const assignmentBookings = useMemo(
    () =>
      bookings.filter(
        (b) =>
          b.supplyMode === 'plus_crowd' &&
          (isAdmin ||
            b.coordinatorUid === me.uid ||
            b.handoverTargetUid === me.uid ||
            ['unassigned', 'offered', 'rejected_rerouting', 'expired_rerouting', 'unavailable_reopened'].includes(
              b.assignmentStatus
            ))
      ),
    [bookings, isAdmin, me.uid]
  );

  const addGuestRow = (type: BookingGuestInput['guestType']) => {
    setGuests((prev) => [
      ...prev,
      {
        guestKey: '',
        fullName: '',
        guestType: type,
        gender: type === 'female' ? 'Woman' : type === 'stag' ? 'Man' : 'Other',
      },
    ]);
  };

  const addCouplePair = () => {
    setGuests((prev) => [
      ...prev,
      { guestKey: '', fullName: '', guestType: 'couple_primary', gender: 'Man' },
      { guestKey: '', fullName: '', guestType: 'couple_partner', gender: 'Woman' },
    ]);
  };

  const handleSubmitCrowd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    const club = activeClubs.find((c) => c.id === selectedClubId);
    const event = clubEvents.find((ev) => ev.id === selectedEventId);
    if (!club || !event) {
      setErrorMsg('Select both an active partner club and published event.');
      return;
    }
    const cleanGuests = guests.filter((g) => g.fullName.trim().length > 0);
    if (cleanGuests.length === 0) {
      setErrorMsg('Enter at least one guest name.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitCrowdSupply({
        supplyMode,
        joinType,
        sourcePromoterUid: me.uid,
        sourceTonightId: me.tonightId || '',
        sourceName: me.name,
        club,
        event,
        guests: cleanGuests,
        lockedSourcingRatePerGuest: promoterRole?.sourcingRatePerGuest,
        lockedCoordinationRatePerGuest: promoterRole?.coordinationRatePerGuest,
        notes,
      });
      setNotes('');
      setStatusMsg(
        res.bookingCode
          ? `Direct Join validated & reserved (${res.bookingCode}). Your event-specific QR pass is ready.`
          : 'Request to Join submitted to TONIGHT Operations for review & approval.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit crowd request.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleAvailability = async () => {
    if (!promoterRole) return;
    setErrorMsg('');
    try {
      await toggleCoordinatorAvailability(
        promoterRole,
        !(promoterRole.coordinatorAvailable ?? true)
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not toggle availability.');
    }
  };

  if (mode === 'assignments') {
    return (
      <div className="space-y-6">
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 flex flex-wrap items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono-tabular uppercase tracking-widest text-violet-300">
              Coordinator Routing & Claims
            </p>
            <h2 className="text-xl font-display font-bold text-white mt-0.5">
              Assignment Queue & Handover
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Atomic single-claim lock prevents two coordinators from claiming the same group simultaneously. Three rejections auto-escalate to TONIGHT Operations.
            </p>
          </div>
          {promoterRole?.active && (
            <button
              type="button"
              onClick={handleToggleAvailability}
              className={`px-4 py-2.5 rounded-2xl text-xs font-semibold border cursor-pointer flex items-center gap-2 ${
                promoterRole.coordinatorAvailable ?? true
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
                  : 'bg-amber-500/20 border-amber-500/40 text-amber-200'
              }`}
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>
                {(promoterRole.coordinatorAvailable ?? true)
                  ? 'Coordinator Status: Available'
                  : 'Coordinator Status: Paused'}
              </span>
            </button>
          )}
        </div>

        {statusMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        {!isCoordinator && !isAdmin ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-8 text-center space-y-2">
            <ShieldAlert className="w-8 h-8 text-amber-400 mx-auto" />
            <p className="text-sm font-semibold text-white">Coordinator Authorization Required</p>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              Only approved promoters with Coordinator eligibility can claim or hand over PLUS CROWD assignments. You can still supply groups in the Crowd Hub tab.
            </p>
          </div>
        ) : assignmentBookings.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-8 text-center text-sm text-zinc-400">
            No TONIGHT-assigned crowd bookings in your coordinator queue right now.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {assignmentBookings.map((bk) => {
              const isAssignedToMe = bk.coordinatorUid === me.uid;
              const canClaim =
                ['unassigned', 'offered', 'rejected_rerouting', 'expired_rerouting', 'unavailable_reopened'].includes(
                  bk.assignmentStatus
                ) &&
                bk.sourcePromoterUid !== me.uid &&
                bk.workflowStatus !== 'cancelled';
              const busy = busyBookingId === bk.id;

              return (
                <div
                  key={bk.id}
                  className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-mono-tabular font-bold text-violet-300">
                          {bk.bookingCode}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[11px] font-mono-tabular text-zinc-300">
                          {bk.assignmentStatus}
                        </span>
                        {bk.operationsEscalated && (
                          <span className="px-2 py-0.5 rounded-md bg-rose-500/20 border border-rose-500/30 text-[11px] font-semibold text-rose-200">
                            Ops Escalated
                          </span>
                        )}
                      </div>
                      <h3 className="text-base font-display font-bold text-white mt-1">
                        {bk.eventTitle} · {bk.clubName}
                      </h3>
                      <p className="text-xs text-zinc-400 mt-0.5">
                        Original Supplier: <strong className="text-zinc-200">{bk.sourceName}</strong> ({bk.sourceTonightId || 'User'}) · {bk.totalGuests} guests
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        Current Coordinator:{' '}
                        <span className="text-zinc-200 font-semibold">
                          {bk.coordinatorName || 'Open Claim Pool'}
                        </span>
                        {' · '}Rejections: {(bk.rejectedCoordinatorUids || []).length}/3 · Expired offers: {(bk.nonResponseCoordinatorUids || []).length}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setInspectBooking(bk)}
                      className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs text-white flex items-center gap-1 cursor-pointer shrink-0"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      <span>Pass</span>
                    </button>
                  </div>

                  {/* Atomic Claim / Reject / Non-response / Handover / Unavailable */}
                  <div className="space-y-2.5 pt-2 border-t border-white/10">
                    {canClaim && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={async () => {
                            setBusyBookingId(bk.id);
                            setErrorMsg('');
                            setStatusMsg('');
                            try {
                              await claimBookingAssignment({
                                bookingId: bk.id,
                                coordinatorUid: me.uid,
                                coordinatorTonightId: me.tonightId || '',
                                coordinatorName: me.name,
                              });
                              setStatusMsg(`Claimed & confirmed ${bk.bookingCode} atomically.`);
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Claim failed.');
                            } finally {
                              setBusyBookingId(null);
                            }
                          }}
                          className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white cursor-pointer disabled:opacity-50"
                        >
                          {bk.assignmentStatus === 'offered' ? 'Accept & Confirm' : 'Atomic Claim Assignment'}
                        </button>

                        {bk.coordinatorUid === me.uid && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyBookingId(bk.id);
                              setErrorMsg('');
                              try {
                                const res = await rejectBookingAssignment({
                                  booking: bk,
                                  rejectingUid: me.uid,
                                  reason: rejectReasons[bk.id] || 'Capacity / schedule conflict',
                                });
                                setStatusMsg(
                                  res.escalatedToOps
                                    ? `${bk.bookingCode} reached 3 rejections and escalated to TONIGHT Operations.`
                                    : `${bk.bookingCode} rerouted to ${res.nextCoordinatorName}.`
                                );
                              } catch (err) {
                                setErrorMsg(err instanceof Error ? err.message : 'Reject failed.');
                              } finally {
                                setBusyBookingId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/30 text-xs font-semibold text-rose-200 cursor-pointer"
                          >
                            Reject & Reroute
                          </button>
                        )}
                      </div>
                    )}

                    {bk.coordinatorUid === me.uid && bk.assignmentStatus === 'offered' && (
                      <input
                        type="text"
                        value={rejectReasons[bk.id] || ''}
                        onChange={(e) =>
                          setRejectReasons((prev) => ({ ...prev, [bk.id]: e.target.value }))
                        }
                        placeholder="Optional rejection reason..."
                        className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-1.5 text-xs text-white placeholder:text-zinc-500"
                      />
                    )}

                    {isAssignedToMe && bk.assignmentStatus === 'confirmed' && (
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <select
                            value={handoverTargets[bk.id] || ''}
                            onChange={(e) =>
                              setHandoverTargets((prev) => ({ ...prev, [bk.id]: e.target.value }))
                            }
                            className="flex-1 min-w-[160px] rounded-xl bg-[#07050C] border border-white/10 px-3 py-2 text-xs text-white"
                          >
                            <option value="">Select coordinator for handover...</option>
                            {coordinators
                              .filter((c) => c.uid !== me.uid && c.uid !== bk.sourcePromoterUid)
                              .map((c) => (
                                <option key={c.uid} value={c.uid}>
                                  {c.name} ({c.coordinatorAvailable ? 'Available' : 'Paused'})
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            disabled={busy || !handoverTargets[bk.id]}
                            onClick={async () => {
                              const target = coordinators.find(
                                (c) => c.uid === handoverTargets[bk.id]
                              );
                              if (!target) return;
                              setBusyBookingId(bk.id);
                              setErrorMsg('');
                              try {
                                await handoverBookingAssignment({
                                  booking: bk,
                                  fromUid: me.uid,
                                  targetCoordinator: target,
                                  reason: 'Authorized coordinator handover',
                                  actorUid: me.uid,
                                });
                                setStatusMsg(
                                  `Handed over ${bk.bookingCode} to ${target.name} (original supplier preserved).`
                                );
                              } catch (err) {
                                setErrorMsg(err instanceof Error ? err.message : 'Handover failed.');
                              } finally {
                                setBusyBookingId(null);
                              }
                            }}
                            className="px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white disabled:opacity-40 cursor-pointer flex items-center gap-1"
                          >
                            <ArrowRightLeft className="w-3.5 h-3.5" />
                            <span>Handover</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setBusyBookingId(bk.id);
                              setErrorMsg('');
                              try {
                                await markCoordinatorUnavailableForBooking({
                                  booking: bk,
                                  coordinatorUid: me.uid,
                                  reason: 'Coordinator became unavailable prior to event',
                                });
                                setStatusMsg(`Marked unavailable — ${bk.bookingCode} reopened/rerouted.`);
                              } catch (err) {
                                setErrorMsg(err instanceof Error ? err.message : 'Failed to reopen.');
                              } finally {
                                setBusyBookingId(null);
                              }
                            }}
                            className="px-3 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/30 text-xs font-semibold text-amber-200 cursor-pointer"
                          >
                            Unavailable
                          </button>
                        </div>
                      </div>
                    )}

                    {isAdmin && bk.assignmentStatus === 'offered' && bk.coordinatorUid && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={async () => {
                          setBusyBookingId(bk.id);
                          try {
                            await markAssignmentNonResponseExpired({
                              booking: bk,
                              nonRespondingUid: bk.coordinatorUid,
                              actorUid: me.uid,
                            });
                            setStatusMsg(
                              `Offer expired (tracked separately from deliberate rejections) and rerouted.`
                            );
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Expiry update failed.');
                          } finally {
                            setBusyBookingId(null);
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-zinc-300 flex items-center gap-1 cursor-pointer"
                      >
                        <Clock className="w-3 h-3" />
                        <span>Mark Non-Response Expired</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {inspectBooking && (
          <BookingQRPassModal
            booking={inspectBooking}
            viewerUid={me.uid}
            onClose={() => setInspectBooking(null)}
          />
        )}
      </div>
    );
  }

  // CROWD HUB MODE
  return (
    <div className="space-y-6">
      {/* Submission Form */}
      <form
        onSubmit={handleSubmitCrowd}
        className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-mono-tabular uppercase tracking-widest text-violet-300">
              Crowd Submission & Event Booking
            </p>
            <h2 className="text-xl font-display font-bold text-white mt-0.5">
              Supply a Group or Reserve Event Pass
            </h2>
            <p className="text-xs text-zinc-400 mt-1">
              Original crowd supplier ({me.name} · {me.tonightId || 'UID'}) is permanently preserved even if another coordinator handles arrival. Duplicate guests on the same event are automatically blocked.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Crowd Supply Mode</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setSupplyMode('i_have_crowd')}
                className={`p-3 rounded-2xl border text-left cursor-pointer transition ${
                  supplyMode === 'i_have_crowd'
                    ? 'bg-violet-600/20 border-violet-400 text-white'
                    : 'bg-[#07050C] border-white/10 text-zinc-400'
                }`}
              >
                <p className="text-xs font-bold">I HAVE A CROWD</p>
                <p className="text-[11px] opacity-80 mt-0.5">Self-managed Sourcing Payout only</p>
              </button>
              <button
                type="button"
                onClick={() => setSupplyMode('plus_crowd')}
                className={`p-3 rounded-2xl border text-left cursor-pointer transition ${
                  supplyMode === 'plus_crowd'
                    ? 'bg-fuchsia-600/20 border-fuchsia-400 text-white'
                    : 'bg-[#07050C] border-white/10 text-zinc-400'
                }`}
              >
                <p className="text-xs font-bold">PLUS CROWD</p>
                <p className="text-[11px] opacity-80 mt-0.5">TONIGHT coordinator assigns & greets</p>
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-300">Reservation Path</label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setJoinType('direct_join')}
                className={`p-3 rounded-2xl border text-left cursor-pointer transition ${
                  joinType === 'direct_join'
                    ? 'bg-emerald-600/20 border-emerald-400 text-white'
                    : 'bg-[#07050C] border-white/10 text-zinc-400'
                }`}
              >
                <p className="text-xs font-bold">Direct Join</p>
                <p className="text-[11px] opacity-80 mt-0.5">Backend validated instant QR reserve</p>
              </button>
              <button
                type="button"
                onClick={() => setJoinType('request_to_join')}
                className={`p-3 rounded-2xl border text-left cursor-pointer transition ${
                  joinType === 'request_to_join'
                    ? 'bg-amber-600/20 border-amber-400 text-white'
                    : 'bg-[#07050C] border-white/10 text-zinc-400'
                }`}
              >
                <p className="text-xs font-bold">Request to Join</p>
                <p className="text-[11px] opacity-80 mt-0.5">Requires TONIGHT Ops approval</p>
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-zinc-300">Partner Club</label>
            <select
              value={selectedClubId}
              onChange={(e) => setSelectedClubId(e.target.value)}
              className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2.5 text-xs text-white"
            >
              {activeClubs.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.city})
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-zinc-300">Event / Lineup</label>
            <select
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2.5 text-xs text-white"
            >
              {clubEvents.length === 0 ? (
                <option value="">No active published events for this club</option>
              ) : (
                clubEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title} — {ev.eventDate}
                  </option>
                ))
              )}
            </select>
          </div>
        </div>

        {/* Guest Roster */}
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-xs font-semibold text-zinc-300">
              Individual Guest Roster ({guests.length})
            </label>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={addCouplePair}
                className="px-2.5 py-1 rounded-lg bg-violet-600/20 border border-violet-500/30 text-[11px] font-semibold text-violet-200 cursor-pointer"
              >
                + Add Couple Pair
              </button>
              <button
                type="button"
                onClick={() => addGuestRow('female')}
                className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] font-semibold text-zinc-200 cursor-pointer"
              >
                + Female Guest
              </button>
              <button
                type="button"
                onClick={() => addGuestRow('stag')}
                className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-[11px] font-semibold text-zinc-200 cursor-pointer"
              >
                + Stag / VIP
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {guests.map((g, idx) => (
              <div
                key={idx}
                className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2.5 rounded-2xl bg-[#07050C] border border-white/10"
              >
                <input
                  type="text"
                  value={g.fullName}
                  onChange={(e) =>
                    setGuests((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, fullName: e.target.value } : row))
                    )
                  }
                  placeholder={`Guest #${idx + 1} Full Name`}
                  className="sm:col-span-5 rounded-xl bg-[#100D18] border border-white/10 px-3 py-2 text-xs text-white"
                />
                <select
                  value={g.guestType}
                  onChange={(e) =>
                    setGuests((prev) =>
                      prev.map((row, i) =>
                        i === idx
                          ? { ...row, guestType: e.target.value as BookingGuestInput['guestType'] }
                          : row
                      )
                    )
                  }
                  className="sm:col-span-3 rounded-xl bg-[#100D18] border border-white/10 px-2.5 py-2 text-xs text-white"
                >
                  <option value="couple_primary">Couple Primary</option>
                  <option value="couple_partner">Couple Partner</option>
                  <option value="female">Female Entry</option>
                  <option value="stag">Stag Entry</option>
                  <option value="vip">VIP Table Guest</option>
                </select>
                <select
                  value={g.gender}
                  onChange={(e) =>
                    setGuests((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, gender: e.target.value as GenderOption } : row
                      )
                    )
                  }
                  className="sm:col-span-3 rounded-xl bg-[#100D18] border border-white/10 px-2.5 py-2 text-xs text-white"
                >
                  <option value="Woman">Woman</option>
                  <option value="Man">Man</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Other">Other</option>
                </select>
                <button
                  type="button"
                  disabled={guests.length <= 1}
                  onClick={() => setGuests((prev) => prev.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 p-2 rounded-xl bg-white/5 hover:bg-rose-500/20 text-zinc-400 hover:text-rose-300 disabled:opacity-30 flex items-center justify-center cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>

        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Optional arrival time or table/door notes..."
          className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2.5 text-xs text-white placeholder:text-zinc-500"
        />

        {statusMsg && (
          <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {statusMsg}
          </div>
        )}
        {errorMsg && (
          <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting || !selectedClubId || !selectedEventId}
          className="w-full py-3 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-sm font-semibold text-white disabled:opacity-40 cursor-pointer"
        >
          {submitting
            ? 'Validating Guests & Minting Booking...'
            : joinType === 'direct_join'
              ? 'Validate & Reserve Direct Booking QR'
              : 'Submit Request to Join (TONIGHT Ops Approval)'}
        </button>
      </form>

      {/* Active Submissions & Bookings List */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <QrCode className="w-4 h-4 text-violet-400" />
            <span>My Active Bookings & Gate Passes ({myBookings.length})</span>
          </h3>
          {myBookings.length === 0 ? (
            <p className="text-xs text-zinc-400">No bookings reserved yet.</p>
          ) : (
            <div className="space-y-2.5">
              {myBookings.map((bk) => (
                <div
                  key={bk.id}
                  className="p-3.5 rounded-2xl bg-[#07050C] border border-white/10 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono-tabular font-bold text-violet-300">
                      {bk.bookingCode} · {bk.workflowStatus}
                    </p>
                    <p className="text-sm font-semibold text-white truncate">
                      {bk.eventTitle} @ {bk.clubName}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      In Gate: {bk.checkedInCount}/{bk.totalGuests}
                      {bk.expectedCouples > 0 &&
                        ` · Couples: ${bk.completedCouplesCount}/${bk.expectedCouples}`}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectBooking(bk)}
                    className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white shrink-0 cursor-pointer"
                  >
                    Open QR
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-fuchsia-400" />
            <span>Crowd Submissions History ({mySubmissions.length})</span>
          </h3>
          {mySubmissions.length === 0 ? (
            <p className="text-xs text-zinc-400">No submissions recorded yet.</p>
          ) : (
            <div className="space-y-2.5">
              {mySubmissions.slice(0, 12).map((sub) => (
                <div
                  key={sub.id}
                  className="p-3.5 rounded-2xl bg-[#07050C] border border-white/10 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-white truncate">
                      {sub.eventTitle} ({sub.guestCount} guests)
                    </span>
                    <span className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 font-mono-tabular text-[11px] text-zinc-200">
                      {sub.status}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-400">
                    {sub.clubName} · {sub.supplyMode === 'i_have_crowd' ? 'I HAVE A CROWD' : 'PLUS CROWD'} · {sub.joinType}
                  </p>
                  {sub.reviewReason && (
                    <p className="text-[11px] text-zinc-300">Note: {sub.reviewReason}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {inspectBooking && (
        <BookingQRPassModal
          booking={inspectBooking}
          viewerUid={me.uid}
          onClose={() => setInspectBooking(null)}
        />
      )}
    </div>
  );
};
