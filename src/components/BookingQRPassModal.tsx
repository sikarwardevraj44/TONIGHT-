import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Copy,
  MapPin,
  QrCode,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import type { CrowdBooking, DisputeCategory } from '../types';
import { cancelGuestBooking, reportBookingDispute } from '../lib/businessService';

interface BookingQRPassModalProps {
  booking: CrowdBooking;
  viewerUid: string;
  onClose: () => void;
}

export const BookingQRPassModal: React.FC<BookingQRPassModalProps> = ({
  booking,
  viewerUid,
  onClose,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [disputeOpen, setDisputeOpen] = useState(false);
  const [disputeCategory, setDisputeCategory] = useState<DisputeCategory>('partial_attendance');
  const [disputeReason, setDisputeReason] = useState('');

  useEffect(() => {
    let active = true;
    const tokenValue = booking.qrToken || booking.bookingCode;
    QRCode.toDataURL(tokenValue, {
      width: 320,
      margin: 2,
      color: { dark: '#0B0814', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [booking.bookingCode, booking.qrToken]);

  const handleCopyToken = async () => {
    try {
      await navigator.clipboard.writeText(booking.qrToken || booking.bookingCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCancelBooking = async () => {
    setBusy(true);
    setActionErr('');
    setActionMsg('');
    try {
      await cancelGuestBooking({
        booking,
        actorUid: viewerUid,
        reason: 'Cancelled by booking participant before entry',
      });
      setActionMsg('Booking cancelled and coordinator slot released.');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Unable to cancel booking.');
    } finally {
      setBusy(false);
    }
  };

  const handleReportDispute = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setActionErr('');
    setActionMsg('');
    try {
      await reportBookingDispute({
        booking,
        category: disputeCategory,
        raisedByUid: viewerUid,
        raisedByRole: 'participant',
        responsibleUid: booking.coordinatorUid || booking.sourcePromoterUid,
        responsiblePartyLabel: booking.coordinatorName || booking.sourceName,
        reason: disputeReason,
      });
      setDisputeOpen(false);
      setDisputeReason('');
      setActionMsg('Incident / dispute logged and linked to booking audit trail.');
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Could not log dispute.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-3xl bg-[#100D18] border border-white/15 shadow-2xl p-6 space-y-5 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-mono-tabular uppercase tracking-widest text-violet-300">
              <QrCode className="w-4 h-4" />
              <span>Event-Specific Gate Pass · {booking.bookingCode}</span>
            </div>
            <h3 className="text-xl font-display font-bold text-white mt-1">
              {booking.eventTitle}
            </h3>
            <p className="text-xs text-zinc-400 flex items-center gap-2 mt-1">
              <MapPin className="w-3.5 h-3.5 text-fuchsia-400" />
              <span>{booking.clubName}</span>
              <span>·</span>
              <Calendar className="w-3.5 h-3.5 text-violet-400" />
              <span>{booking.eventDate}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 flex items-center justify-center text-zinc-300 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* QR Display */}
        <div className="rounded-2xl bg-[#0B0814] border border-white/10 p-4 flex flex-col sm:flex-row items-center gap-4">
          <div className="w-40 h-40 rounded-2xl bg-white p-2 flex items-center justify-center shrink-0">
            {qrDataUrl ? (
              <img src={qrDataUrl} alt={`QR ${booking.bookingCode}`} className="w-full h-full object-contain" />
            ) : (
              <QrCode className="w-16 h-16 text-zinc-900" />
            )}
          </div>
          <div className="flex-1 space-y-2 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-md bg-violet-600/20 border border-violet-500/30 text-violet-200 font-mono-tabular">
                {booking.workflowStatus}
              </span>
              <span className="px-2.5 py-1 rounded-md bg-white/5 border border-white/10 text-zinc-300 font-mono-tabular">
                Checked In: {booking.checkedInCount}/{booking.totalGuests}
              </span>
            </div>
            <p className="text-zinc-300">
              Original Crowd Source:{' '}
              <span className="text-white font-semibold">{booking.sourceName}</span>
              {booking.sourceTonightId ? ` (${booking.sourceTonightId})` : ''}
            </p>
            <p className="text-zinc-300">
              Coordinator:{' '}
              <span className="text-white font-semibold">
                {booking.coordinatorName || (booking.operationsEscalated ? 'TONIGHT Operations' : 'Awaiting Assignment')}
              </span>
            </p>
            {booking.expectedCouples > 0 && (
              <p className="text-zinc-400">
                Couple Status:{' '}
                <span className={booking.coupleCompleted ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                  {booking.coupleCompleted
                    ? `Completed (${booking.completedCouplesCount}/${booking.expectedCouples})`
                    : booking.checkedInCount > 0
                      ? `Partial Couple (${booking.completedCouplesCount}/${booking.expectedCouples} complete)`
                      : `Pending (${booking.expectedCouples} couple)`}
                </span>
              </p>
            )}
            <button
              type="button"
              onClick={handleCopyToken}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-medium cursor-pointer"
            >
              {copied ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'QR Token Copied' : 'Copy Signed QR Token'}</span>
            </button>
          </div>
        </div>

        {/* Guest Roster */}
        <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-400">
            <Users className="w-3.5 h-3.5" />
            <span>Registered Guests</span>
          </div>
          {booking.guests.map((g) => (
            <div
              key={g.guestKey}
              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-xs"
            >
              <div>
                <p className="text-white font-medium">{g.fullName}</p>
                <p className="text-[11px] text-zinc-400 capitalize">
                  {g.guestType.replace('_', ' ')} · {g.gender}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-md font-mono-tabular text-[11px] ${
                  g.attendanceStatus === 'checked_in'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : g.attendanceStatus === 'exited'
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                      : g.attendanceStatus === 'club_rejected' || g.attendanceStatus === 'cancelled'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                        : g.attendanceStatus === 'no_show'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                          : 'bg-white/5 text-zinc-300 border border-white/10'
                }`}
              >
                {g.attendanceStatus}
              </span>
            </div>
          ))}
        </div>

        {actionMsg && (
          <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200">
            {actionMsg}
          </div>
        )}
        {actionErr && (
          <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
            {actionErr}
          </div>
        )}

        {disputeOpen ? (
          <form onSubmit={handleReportDispute} className="space-y-3 p-3.5 rounded-2xl bg-[#0B0814] border border-white/10">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">Report Issue or Dispute</span>
              <button
                type="button"
                onClick={() => setDisputeOpen(false)}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            <select
              value={disputeCategory}
              onChange={(e) => setDisputeCategory(e.target.value as DisputeCategory)}
              className="w-full rounded-xl bg-[#141020] border border-white/10 px-3 py-2 text-xs text-white"
            >
              <option value="partial_attendance">Partial attendance / Couple issue</option>
              <option value="club_rejection_at_entry">Club rejection at entry</option>
              <option value="guest_no_show_or_cancel">Guest no-show or cancellation</option>
              <option value="coordinator_failure_or_unavailable">Coordinator unavailable / failure</option>
              <option value="payment_dispute_or_delay">Payment dispute or delay</option>
              <option value="invalid_or_duplicate_qr">QR validation issue</option>
              <option value="event_or_club_cancelled">Event or club cancelled</option>
              <option value="duplicate_crowd_claim">Duplicate crowd claim</option>
            </select>
            <textarea
              value={disputeReason}
              onChange={(e) => setDisputeReason(e.target.value)}
              required
              minLength={5}
              rows={2}
              placeholder="Describe what happened at the venue or with this booking..."
              className="w-full rounded-xl bg-[#141020] border border-white/10 px-3 py-2 text-xs text-white placeholder:text-zinc-500"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white disabled:opacity-50 cursor-pointer"
            >
              {busy ? 'Submitting...' : 'Submit Incident / Dispute'}
            </button>
          </form>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>Single-event HMAC verified QR</span>
            </div>
            <div className="flex items-center gap-2">
              {booking.checkedInCount === 0 && booking.workflowStatus !== 'cancelled' && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleCancelBooking}
                  className="px-3 py-2 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-xs font-semibold text-rose-200 cursor-pointer"
                >
                  Cancel Booking
                </button>
              )}
              <button
                type="button"
                onClick={() => setDisputeOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                <span>Report Issue</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
