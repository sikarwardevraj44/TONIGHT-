import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  DoorOpen,
  QrCode,
  Search,
  ShieldCheck,
  Star,
  UserX,
  XCircle,
} from 'lucide-react';
import type {
  AppTab,
  BookingGuestEntry,
  Club,
  ClubEvent,
  CrowdBooking,
  DisputeCategory,
  StaffRole,
  UserProfile,
} from '../types';
import {
  recordExplicitGuestExit,
  reportBookingDispute,
  submitStaffFeedback,
  verifyAndCheckInBookingGuests,
  verifyServerBookingQr,
} from '../lib/businessService';

interface StaffScannerViewProps {
  me: UserProfile;
  staffRole: StaffRole | null;
  isAdmin: boolean;
  clubs: Club[];
  events: ClubEvent[];
  bookings: CrowdBooking[];
  onNavigate: (tab: AppTab) => void;
}

export const StaffScannerView: React.FC<StaffScannerViewProps> = ({
  me,
  staffRole,
  isAdmin,
  clubs,
  events,
  bookings,
  onNavigate,
}) => {
  const authorized = isAdmin || Boolean(staffRole?.active);

  const authorizedClubs = useMemo(() => {
    if (isAdmin || staffRole?.accessLevel === 'ops_manager') {
      return clubs.filter((c) => c.isActive);
    }
    const allowedClubIds = new Set(staffRole?.assignedClubIds || []);
    return clubs.filter((c) => allowedClubIds.has(c.id));
  }, [clubs, isAdmin, staffRole]);

  const authorizedEvents = useMemo(() => {
    if (isAdmin || staffRole?.accessLevel === 'ops_manager') {
      return events.filter((e) => e.isPublished);
    }
    const allowedClubIds = new Set(staffRole?.assignedClubIds || []);
    const allowedEventIds = new Set(staffRole?.assignedEventIds || []);
    return events.filter(
      (e) => allowedClubIds.has(e.clubId) || allowedEventIds.has(e.id)
    );
  }, [events, isAdmin, staffRole]);

  const [selectedEventId, setSelectedEventId] = useState<string>(
    authorizedEvents[0]?.id || ''
  );
  const activeEvent = useMemo(
    () =>
      authorizedEvents.find((e) => e.id === selectedEventId) ||
      authorizedEvents[0] ||
      null,
    [authorizedEvents, selectedEventId]
  );

  const [qrInput, setQrInput] = useState('');
  const [searchCode, setSearchCode] = useState('');
  const [selectedBookingId, setSelectedBookingId] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Guest check-in selection map & explicit exit/feedback inputs
  const [guestDecisions, setGuestDecisions] = useState<
    Record<string, BookingGuestEntry['attendanceStatus']>
  >({});
  const [exitReason, setExitReason] = useState('Guest exited venue via main gate');
  const [rating, setRating] = useState(5);
  const [ratingReason, setRatingReason] = useState('');
  const [incidentCat, setIncidentCat] = useState<DisputeCategory>('invalid_or_duplicate_qr');
  const [incidentReason, setIncidentReason] = useState('');

  if (!authorized) {
    return (
      <div className="max-w-xl mx-auto p-6 rounded-3xl bg-[#100D18] border border-rose-500/30 text-center space-y-4">
        <ShieldCheck className="w-10 h-10 text-rose-400 mx-auto" />
        <h2 className="text-xl font-display font-bold text-white">Gate Staff Access Required</h2>
        <p className="text-sm text-zinc-400">
          Only authorized venue gate staff assigned to an active club or event can scan booking QR passes.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('profile')}
          className="px-4 py-2.5 rounded-xl bg-violet-600 text-xs font-semibold text-white cursor-pointer"
        >
          Back to Profile
        </button>
      </div>
    );
  }

  const eventBookings = useMemo(() => {
    const q = searchCode.trim().toLowerCase();
    return bookings.filter((b) => {
      if (activeEvent && b.eventId !== activeEvent.id) return false;
      if (!activeEvent && authorizedClubs.length > 0 && !authorizedClubs.some((c) => c.id === b.clubId)) {
        return false;
      }
      if (!q) return true;
      return (
        b.bookingCode.toLowerCase().includes(q) ||
        b.sourceName.toLowerCase().includes(q) ||
        (b.coordinatorName || '').toLowerCase().includes(q) ||
        (b.guests || []).some((g) => g.fullName.toLowerCase().includes(q))
      );
    });
  }, [activeEvent, authorizedClubs, bookings, searchCode]);

  const activeBooking =
    bookings.find((b) => b.id === selectedBookingId) || eventBookings[0] || null;

  const handleVerifyQrToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEvent) {
      setErrorMsg('Select your assigned event before scanning.');
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const payload = await verifyServerBookingQr({
        qrToken: qrInput.trim(),
        expectedEventId: activeEvent.id,
        expectedClubId: activeEvent.clubId,
      });
      setSelectedBookingId(payload.bookingId);
      setSearchCode(payload.bookingCode);
      setStatusMsg(
        `Verified QR pass ${payload.bookingCode} for ${activeEvent.title}. Select checked-in guests below.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'QR verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleApplyAttendance = async () => {
    if (!activeBooking || !activeEvent) return;
    const guestUpdates = activeBooking.guests
      .filter((g) => g.attendanceStatus === 'pending' && guestDecisions[g.guestKey])
      .map((g) => ({
        guestKey: g.guestKey,
        nextStatus: guestDecisions[g.guestKey],
        reason:
          guestDecisions[g.guestKey] === 'club_rejected'
            ? 'Denied entry at venue gate'
            : undefined,
      }));

    if (guestUpdates.length === 0) {
      setErrorMsg('Mark at least one pending guest (Check In / Reject / No Show) first.');
      return;
    }

    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const res = await verifyAndCheckInBookingGuests({
        bookingId: activeBooking.id,
        qrTokenInput: qrInput.trim() || undefined,
        selectedEventId: activeEvent.id,
        selectedClubId: activeEvent.clubId,
        staffUid: me.uid,
        guestUpdates,
      });
      setGuestDecisions({});
      setQrInput('');
      setStatusMsg(
        `Attendance saved: ${res.checkedInCount} entered. Couple Complete: ${
          res.coupleCompleted ? 'Yes' : 'No (partial or solo)'
        }. Sourcing: ₹${res.sourcingPayoutAmount} · Coord: ₹${res.coordinationFeeAmount}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not record attendance.');
    } finally {
      setBusy(false);
    }
  };

  const handleExplicitExit = async (guestKey: string) => {
    if (!activeBooking) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await recordExplicitGuestExit({
        booking: activeBooking,
        guestKey,
        staffUid: me.uid,
        reason: exitReason,
      });
      setStatusMsg('Explicit guest exit recorded with timestamp.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to log exit.');
    } finally {
      setBusy(false);
    }
  };

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBooking) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await submitStaffFeedback({
        booking: activeBooking,
        staffUid: me.uid,
        staffName: staffRole?.name || me.name,
        rating,
        reason: ratingReason,
      });
      setRatingReason('');
      setStatusMsg('Verified coordination rating saved.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not save rating.');
    } finally {
      setBusy(false);
    }
  };

  const handleReportGateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBooking) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await reportBookingDispute({
        booking: activeBooking,
        category: incidentCat,
        raisedByUid: me.uid,
        raisedByRole: 'gate_staff',
        responsibleUid: activeBooking.coordinatorUid || activeBooking.sourcePromoterUid,
        responsiblePartyLabel: activeBooking.coordinatorName || activeBooking.sourceName,
        reason: incidentReason,
      });
      setIncidentReason('');
      setStatusMsg('Gate incident recorded and escalated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not record incident.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <button
            type="button"
            onClick={() => onNavigate(isAdmin ? 'admin' : 'profile')}
            className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white mb-2 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <h1 className="text-2xl font-display font-bold text-white flex items-center gap-2">
            <QrCode className="w-6 h-6 text-violet-400" />
            <span>Venue Gate Scanner & Check-In</span>
          </h1>
          <p className="text-xs text-zinc-400 mt-1">
            Role: <span className="text-violet-300 font-semibold">{staffRole?.accessLevel || 'Admin Ops'}</span> · Scoped strictly to assigned venue/event passes.
          </p>
        </div>

        <div className="min-w-[240px]">
          <label className="block text-[11px] font-mono-tabular uppercase tracking-wider text-zinc-400 mb-1">
            Assigned Event Lock
          </label>
          <select
            value={activeEvent?.id || ''}
            onChange={(e) => {
              setSelectedEventId(e.target.value);
              setSelectedBookingId('');
              setGuestDecisions({});
            }}
            className="w-full rounded-xl bg-[#100D18] border border-white/15 px-3 py-2 text-xs text-white"
          >
            {authorizedEvents.length === 0 ? (
              <option value="">No assigned active events</option>
            ) : (
              authorizedEvents.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.clubName} — {ev.title} ({ev.eventDate})
                </option>
              ))
            )}
          </select>
        </div>
      </div>

      {/* QR Token Scanner + Booking Lookup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <form
          onSubmit={handleVerifyQrToken}
          className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3"
        >
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <QrCode className="w-4 h-4" />
            <span>1. Verify Event-Specific Booking QR</span>
          </div>
          <input
            type="text"
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            placeholder="Paste scanned TNQR1.... token here"
            className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2.5 text-xs text-white font-mono-tabular placeholder:text-zinc-500"
          />
          <button
            type="submit"
            disabled={busy || !qrInput.trim() || !activeEvent}
            className="px-4 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
          >
            Verify QR Signature & Event Binding
          </button>
        </form>

        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
            <Search className="w-4 h-4 text-fuchsia-400" />
            <span>2. Event Bookings Queue ({eventBookings.length})</span>
          </div>
          <input
            type="text"
            value={searchCode}
            onChange={(e) => setSearchCode(e.target.value)}
            placeholder="Filter by BK-XXXXXX, guest, or promoter name..."
            className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2.5 text-xs text-white placeholder:text-zinc-500"
          />
          <div className="flex gap-2 overflow-x-auto pb-1">
            {eventBookings.slice(0, 12).map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => {
                  setSelectedBookingId(b.id);
                  setGuestDecisions({});
                }}
                className={`px-3 py-2 rounded-xl border text-left shrink-0 cursor-pointer transition ${
                  activeBooking?.id === b.id
                    ? 'bg-violet-600/20 border-violet-400 text-white'
                    : 'bg-white/[0.03] border-white/10 text-zinc-300 hover:bg-white/5'
                }`}
              >
                <p className="text-xs font-mono-tabular font-bold">{b.bookingCode}</p>
                <p className="text-[11px] text-zinc-400">
                  {b.checkedInCount}/{b.totalGuests} entered
                </p>
              </button>
            ))}
          </div>
        </div>
      </div>

      {statusMsg && (
        <div className="p-3.5 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}
      {errorMsg && (
        <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex items-center gap-2">
          <XCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Selected Booking Attendance & Feedback */}
      {activeBooking ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-xs font-mono-tabular text-violet-300">
                  {activeBooking.bookingCode} · {activeBooking.supplyMode === 'i_have_crowd' ? 'Self Crowd' : 'Assigned Crowd'}
                </span>
                <h3 className="text-lg font-display font-bold text-white">
                  {activeBooking.sourceName} → Coord: {activeBooking.coordinatorName || 'Unassigned'}
                </h3>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span className="px-2.5 py-1 rounded-md bg-white/5 border border-white/10 font-mono-tabular text-zinc-200">
                  {activeBooking.checkedInCount}/{activeBooking.totalGuests} In Gate
                </span>
                {activeBooking.expectedCouples > 0 && (
                  <span
                    className={`px-2.5 py-1 rounded-md font-mono-tabular border ${
                      activeBooking.coupleCompleted
                        ? 'bg-emerald-500/20 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-500/20 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    Couples: {activeBooking.completedCouplesCount}/{activeBooking.expectedCouples}
                  </span>
                )}
              </div>
            </div>

            {/* Individual Guest Action Rows */}
            <div className="space-y-2.5">
              {activeBooking.guests.map((g) => {
                const chosen = guestDecisions[g.guestKey];
                return (
                  <div
                    key={g.guestKey}
                    className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-2xl bg-[#07050C] border border-white/10"
                  >
                    <div>
                      <p className="text-sm font-semibold text-white">{g.fullName}</p>
                      <p className="text-[11px] text-zinc-400 capitalize">
                        {g.guestType.replace('_', ' ')} · {g.gender} · Status:{' '}
                        <span className="text-zinc-200 font-semibold">{g.attendanceStatus}</span>
                      </p>
                    </div>

                    {g.attendanceStatus === 'pending' ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setGuestDecisions((prev) => ({ ...prev, [g.guestKey]: 'checked_in' }))
                          }
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                            chosen === 'checked_in'
                              ? 'bg-emerald-600 border-emerald-400 text-white'
                              : 'bg-white/5 border-white/10 text-zinc-300'
                          }`}
                        >
                          Check In
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGuestDecisions((prev) => ({ ...prev, [g.guestKey]: 'no_show' }))
                          }
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                            chosen === 'no_show'
                              ? 'bg-amber-600 border-amber-400 text-white'
                              : 'bg-white/5 border-white/10 text-zinc-300'
                          }`}
                        >
                          No Show
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setGuestDecisions((prev) => ({ ...prev, [g.guestKey]: 'club_rejected' }))
                          }
                          className={`px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                            chosen === 'club_rejected'
                              ? 'bg-rose-600 border-rose-400 text-white'
                              : 'bg-white/5 border-white/10 text-zinc-300'
                          }`}
                        >
                          Club Reject
                        </button>
                      </div>
                    ) : g.attendanceStatus === 'checked_in' ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleExplicitExit(g.guestKey)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-xs font-semibold text-sky-200 cursor-pointer"
                      >
                        <DoorOpen className="w-3.5 h-3.5" />
                        <span>Log Explicit Exit</span>
                      </button>
                    ) : (
                      <span className="text-[11px] font-mono-tabular text-zinc-500 uppercase">
                        Finalized
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {activeBooking.guests.some((g) => g.attendanceStatus === 'checked_in') && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-zinc-400 shrink-0">Exit note:</span>
                <input
                  type="text"
                  value={exitReason}
                  onChange={(e) => setExitReason(e.target.value)}
                  className="flex-1 rounded-xl bg-[#07050C] border border-white/10 px-3 py-1.5 text-xs text-white"
                />
              </div>
            )}

            <button
              type="button"
              disabled={busy || Object.keys(guestDecisions).length === 0}
              onClick={handleApplyAttendance}
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 text-sm font-semibold text-white disabled:opacity-40 cursor-pointer"
            >
              {busy ? 'Recording Attendance...' : 'Confirm Gate Attendance & Recalculate Earnings'}
            </button>
          </div>

          {/* Right Column: Post-Entry Staff Feedback + Gate Incident */}
          <div className="space-y-4">
            <form
              onSubmit={handleFeedbackSubmit}
              className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                  <Star className="w-4 h-4 text-amber-400" />
                  <span>Rate Coordination</span>
                </h4>
                <span className="text-[11px] text-zinc-400">
                  {activeBooking.feedbackSubmitted ? 'Already Rated' : '1 per booking'}
                </span>
              </div>

              {activeBooking.checkedInCount === 0 ? (
                <p className="text-xs text-zinc-400">
                  Unlocked automatically once at least 1 guest completes verified gate check-in.
                </p>
              ) : activeBooking.feedbackSubmitted ? (
                <p className="text-xs text-emerald-300">
                  Feedback has already been recorded for {activeBooking.bookingCode}. Duplicate ratings are blocked.
                </p>
              ) : (
                <>
                  <div className="flex gap-1.5">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setRating(star)}
                        className={`flex-1 py-2 rounded-xl text-xs font-bold border cursor-pointer ${
                          rating === star
                            ? 'bg-amber-500 border-amber-300 text-black'
                            : 'bg-white/5 border-white/10 text-zinc-300'
                        }`}
                      >
                        {star}★
                      </button>
                    ))}
                  </div>
                  <textarea
                    value={ratingReason}
                    onChange={(e) => setRatingReason(e.target.value)}
                    required={rating <= 3}
                    rows={2}
                    placeholder={
                      rating <= 3
                        ? 'Reason mandatory for negative/low ratings (min 5 chars)...'
                        : 'Optional arrival & crowd coordination notes...'
                    }
                    className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
                  />
                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white cursor-pointer"
                  >
                    Submit Verified Staff Rating
                  </button>
                </>
              )}
            </form>

            <form
              onSubmit={handleReportGateIncident}
              className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3"
            >
              <h4 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-rose-400" />
                <span>Log Gate Failure / Dispute</span>
              </h4>
              <select
                value={incidentCat}
                onChange={(e) => setIncidentCat(e.target.value as DisputeCategory)}
                className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2 text-xs text-white"
              >
                <option value="invalid_or_duplicate_qr">Invalid or duplicate QR</option>
                <option value="club_rejection_at_entry">Club rejection at entry</option>
                <option value="partial_attendance">Partial attendance issue</option>
                <option value="guest_no_show_or_cancel">Guest no-show / cancel</option>
                <option value="coordinator_failure_or_unavailable">Coordinator failure / no-show</option>
                <option value="event_or_club_cancelled">Event / club cancelled</option>
                <option value="duplicate_crowd_claim">Duplicate crowd claim</option>
              </select>
              <textarea
                value={incidentReason}
                onChange={(e) => setIncidentReason(e.target.value)}
                required
                minLength={5}
                rows={2}
                placeholder="Reason and responsible party details..."
                className="w-full rounded-xl bg-[#07050C] border border-white/10 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-2.5 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-xs font-semibold text-white cursor-pointer"
              >
                Record Incident to Audit Trail
              </button>
            </form>
          </div>
        </div>
      ) : (
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-8 text-center text-sm text-zinc-400">
          <UserX className="w-8 h-8 text-zinc-500 mx-auto mb-2" />
          No bookings found for this event filter yet.
        </div>
      )}
    </div>
  );
};
