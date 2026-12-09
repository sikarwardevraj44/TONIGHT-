import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  ExternalLink,
  Flag,
  Heart,
  MapPin,
  MessageSquarePlus,
  QrCode,
  Send,
  Ticket,
  X,
} from 'lucide-react';
import {
  AppNotification,
  AppSettings,
  Club,
  ClubEvent,
  CrowdBooking,
  DEFAULT_APP_SETTINGS,
  FirstMoveRequest,
  GuestListRequest,
  MatchRecord,
  Swipe,
  UserProfile,
} from '../types';
import { CLUB_DEFAULT_IMAGE, getSafeImageSrc } from '../lib/imageUtils';
import {
  buildWhatsAppGuestListUrl,
  ensureExpiryWarningNotification,
  formatWhatsAppMessage,
  recordGuestListWhatsAppLaunch,
  selectMatchClub,
  submitSafetyReport,
} from '../lib/nightlifeService';
import {
  blockOrReportFirstMoveRequest,
  ignoreFirstMoveRequest,
  replyToFirstMoveRequest,
} from '../lib/premiumService';
import { promoteMatchToCrowdBooking } from '../lib/businessService';
import { BookingQRPassModal } from './BookingQRPassModal';

interface MatchesViewProps {
  me: UserProfile;
  clubs: Club[];
  events?: ClubEvent[];
  myBookings?: CrowdBooking[];
  usersById: Record<string, UserProfile>;
  activeMatches: MatchRecord[];
  archivedMatches: MatchRecord[];
  guestListRequests: GuestListRequest[];
  notifications: AppNotification[];
  settings: AppSettings | null;
  isPlusUser?: boolean;
  firstMoveRequests?: FirstMoveRequest[];
  incomingLikes?: Swipe[];
  blockedUids?: Set<string>;
  onOpenPlusModal?: () => void;
  onOpenFirstMoveChat?: (chatId: string) => void;
}

function formatCountdown(msRemaining: number): string {
  if (msRemaining <= 0) return '00:00:00';
  const totalSec = Math.floor(msRemaining / 1000);
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return [hrs, mins, secs].map((v) => String(v).padStart(2, '0')).join(':');
}

export const MatchesView: React.FC<MatchesViewProps> = ({
  me,
  clubs,
  events = [],
  myBookings = [],
  usersById,
  activeMatches,
  archivedMatches,
  guestListRequests,
  notifications,
  settings,
  isPlusUser = false,
  firstMoveRequests = [],
  incomingLikes = [],
  blockedUids = new Set<string>(),
  onOpenPlusModal,
  onOpenFirstMoveChat,
}) => {
  const [nowMs, setNowMs] = useState(Date.now());
  const [selectedMatchId, setSelectedMatchId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [updatingClub, setUpdatingClub] = useState(false);
  const [creatingQrPass, setCreatingQrPass] = useState(false);
  const [passMsg, setPassMsg] = useState('');
  const [inspectPass, setInspectPass] = useState<CrowdBooking | null>(null);
  const [reportMatch, setReportMatch] = useState<MatchRecord | null>(null);
  const [reportReason, setReportReason] = useState('No-show or misleading plans');
  const [reportDone, setReportDone] = useState(false);
  const [fmReplyDrafts, setFmReplyDrafts] = useState<Record<string, string>>({});
  const [fmBusyId, setFmBusyId] = useState<string | null>(null);
  const [fmMsg, setFmMsg] = useState('');

  const matchDurationHours = settings?.matchDurationHours || DEFAULT_APP_SETTINGS.matchDurationHours;
  const whatsappNumber = settings?.whatsappNumber || DEFAULT_APP_SETTINGS.whatsappNumber;
  const whatsappTemplate =
    settings?.whatsappMessageTemplate || DEFAULT_APP_SETTINGS.whatsappMessageTemplate;
  const guestListEnabled = settings?.features?.guestListEnabled ?? true;

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    activeMatches.forEach((m) => {
      const rem = m.expiresAt.toMillis() - nowMs;
      if (rem > 0 && rem < 2 * 60 * 60 * 1000) {
        ensureExpiryWarningNotification(me.uid, m, notifications);
      }
    });
  }, [activeMatches, me.uid, notifications, nowMs]);

  const activeClubs = clubs.filter((c) => c.isActive);
  const selectedMatch = activeMatches.find((m) => m.id === selectedMatchId) || null;

  const getPartner = (m: MatchRecord) => {
    const isA = me.uid === m.userA;
    const partnerUid = isA ? m.userB : m.userA;
    const partnerProfile = usersById[partnerUid];
    return {
      isA,
      partnerUid,
      partnerName: partnerProfile?.name || (isA ? m.userBName : m.userAName),
      partnerPhoto: partnerProfile?.primaryPhotoUrl || (isA ? m.userBPhoto : m.userAPhoto),
      partnerProfileDest: partnerProfile?.selectedClubName || '',
      myMatchClubId: isA ? m.userAClubId : m.userBClubId,
      myMatchClubName: isA ? m.userAClubName : m.userBClubName,
      partnerMatchClubId: isA ? m.userBClubId : m.userAClubId,
      partnerMatchClubName: isA ? m.userBClubName : m.userAClubName,
    };
  };

  const handleRecordWhatsAppLaunch = (match: MatchRecord, club: Club) => {
    const existingReq = guestListRequests.find((r) => r.matchId === match.id);
    recordGuestListWhatsAppLaunch(match, club, existingReq).catch(() => {
      // Non-blocking audit log
    });
  };

  return (
    <div className="space-y-6 pb-6">
      {/* Match Expiry Urgency Banner */}
      <div className="rounded-3xl bg-gradient-to-r from-violet-950/80 via-[#19102F] to-fuchsia-950/60 border border-violet-400/35 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h1 className="text-xl sm:text-2xl font-display font-extrabold tracking-tight text-white">
            ⏳ MATCHES LAST ONLY {matchDurationHours} HOURS!
          </h1>
          <p className="text-xs sm:text-sm text-violet-200">
            Make your plan before the night expires. Confirm the same club to unlock guest-list access.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setShowArchived(false)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
              !showArchived ? 'bg-violet-600 text-white' : 'bg-white/5 text-zinc-300'
            }`}
          >
            Active ({activeMatches.length})
          </button>
          <button
            type="button"
            onClick={() => setShowArchived(true)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
              showArchived ? 'bg-violet-600 text-white' : 'bg-white/5 text-zinc-300'
            }`}
          >
            Expired ({archivedMatches.length})
          </button>
        </div>
      </div>

      {/* FIRST MOVE REQUESTS + SEE WHO LIKED YOU */}
      {(firstMoveRequests.length > 0 || incomingLikes.length > 0) && (
        <div className="space-y-4">
          {incomingLikes.length > 0 && !isPlusUser && onOpenPlusModal && (
            <div className="rounded-2xl bg-[#100D18] border border-rose-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs">
                <Heart className="w-4 h-4 text-rose-400 shrink-0" />
                <span className="text-zinc-200">
                  <strong>{incomingLikes.length}</strong> member{incomingLikes.length === 1 ? '' : 's'} liked your profile tonight. Unlock See Who Liked You with TONIGHT PLUS.
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenPlusModal}
                className="min-h-[36px] px-4 rounded-xl bg-[#FACC15] text-black text-xs font-bold shrink-0 cursor-pointer"
              >
                See Who Liked You
              </button>
            </div>
          )}

          {firstMoveRequests.filter((r) => !blockedUids.has(r.senderUid) && !blockedUids.has(r.recipientUid)).length > 0 && (
            <div className="rounded-3xl bg-[#100D18] border border-[#FACC15]/30 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-[#FACC15] flex items-center gap-1.5">
                  <MessageSquarePlus className="w-4 h-4" />
                  <span>FIRST MOVE · Priority Intros</span>
                </p>
                {fmMsg && <span className="text-[11px] text-emerald-300">{fmMsg}</span>}
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                {firstMoveRequests
                  .filter(
                    (r) =>
                      !blockedUids.has(r.senderUid) &&
                      !blockedUids.has(r.recipientUid) &&
                      (r.status === 'pending' ||
                        (r.status === 'replied' && r.chatExpiresAtMs > nowMs))
                  )
                  .map((req) => {
                    const isIncoming = req.recipientUid === me.uid;
                    const peerName = isIncoming ? req.senderName : req.recipientName;
                    const peerId = isIncoming ? req.senderTonightId : req.recipientTonightId;
                    const draft = fmReplyDrafts[req.id] || '';
                    return (
                      <div
                        key={req.id}
                        className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2.5 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="font-bold text-white truncate">
                            {isIncoming ? `From ${peerName}` : `Sent to ${peerName}`}{' '}
                            {peerId && (
                              <span className="font-mono-tabular text-zinc-400">({peerId})</span>
                            )}
                          </p>
                          <span className="text-[10px] font-mono-tabular uppercase text-[#FACC15]">
                            {req.status === 'replied'
                              ? `UNLOCKED · ${formatCountdown(Math.max(0, req.chatExpiresAtMs - nowMs))}`
                              : req.status.toUpperCase()}
                          </span>
                        </div>
                        <p className="text-zinc-200 leading-relaxed bg-white/5 rounded-xl p-2.5">
                          “{req.introMessage}”
                        </p>

                        {req.status === 'pending' && isIncoming && (
                          <div className="space-y-2 pt-1">
                            <div className="flex gap-2">
                              <input
                                value={draft}
                                onChange={(e) =>
                                  setFmReplyDrafts((prev) => ({
                                    ...prev,
                                    [req.id]: e.target.value,
                                  }))
                                }
                                maxLength={300}
                                placeholder="Write reply to unlock 24h chat..."
                                className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                              />
                              <button
                                type="button"
                                disabled={fmBusyId === req.id || !draft.trim()}
                                onClick={async () => {
                                  setFmBusyId(req.id);
                                  setFmMsg('');
                                  try {
                                    await replyToFirstMoveRequest({
                                      me,
                                      req,
                                      replyText: draft,
                                    });
                                    setFmMsg(`24h chat unlocked with ${peerName}!`);
                                  } finally {
                                    setFmBusyId(null);
                                  }
                                }}
                                className="min-h-[38px] px-3 rounded-xl bg-emerald-500 text-black font-bold text-xs flex items-center gap-1 cursor-pointer disabled:opacity-45"
                              >
                                <Send className="w-3.5 h-3.5" />
                                <span>Reply</span>
                              </button>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={fmBusyId === req.id}
                                onClick={() => ignoreFirstMoveRequest(me, req)}
                                className="px-3 py-1.5 rounded-lg bg-white/5 text-zinc-300 text-[11px] cursor-pointer"
                              >
                                Ignore
                              </button>
                              <button
                                type="button"
                                disabled={fmBusyId === req.id}
                                onClick={() =>
                                  blockOrReportFirstMoveRequest({
                                    me,
                                    req,
                                    mode: 'block',
                                    blockedUserIds: Array.from(blockedUids),
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 text-[11px] flex items-center gap-1 cursor-pointer"
                              >
                                <Ban className="w-3 h-3" />
                                <span>Block</span>
                              </button>
                              <button
                                type="button"
                                disabled={fmBusyId === req.id}
                                onClick={() =>
                                  blockOrReportFirstMoveRequest({
                                    me,
                                    req,
                                    mode: 'report',
                                    blockedUserIds: Array.from(blockedUids),
                                  })
                                }
                                className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 text-[11px] flex items-center gap-1 cursor-pointer"
                              >
                                <Flag className="w-3 h-3" />
                                <span>Report</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {req.status === 'pending' && !isIncoming && (
                          <p className="text-[11px] text-zinc-400">
                            Waiting for {peerName} to reply. Unsolicited follow-ups stay disabled until they accept.
                          </p>
                        )}

                        {req.status === 'replied' && onOpenFirstMoveChat && (
                          <button
                            type="button"
                            onClick={() => onOpenFirstMoveChat(req.chatId)}
                            className="w-full min-h-[38px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs cursor-pointer"
                          >
                            Open 24h Unlocked Chat
                          </button>
                        )}
                      </div>
                    );
                  })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Matches Grid */}
      {!showArchived ? (
        activeMatches.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-2">
            <Ticket className="w-8 h-8 text-violet-400 mx-auto" />
            <h2 className="text-lg font-display font-bold text-white">No Active Matches Yet</h2>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              When you and someone else mutually like each other in Swipe, your {matchDurationHours}-hour match appears here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {activeMatches.map((match) => {
              const info = getPartner(match);
              const remainingMs = Math.max(0, match.expiresAt.toMillis() - nowMs);
              const glReq = guestListRequests.find((g) => g.matchId === match.id);
              const matchedTime = match.createdAt
                ? match.createdAt.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'Tonight';

              return (
                <div
                  key={match.id}
                  className="rounded-3xl bg-[#100D18] border border-violet-500/25 overflow-hidden flex flex-col justify-between"
                >
                  <div className="relative aspect-square bg-[#161124]">
                    {getSafeImageSrc(info.partnerPhoto) ? (
                      <img
                        src={getSafeImageSrc(info.partnerPhoto)}
                        alt={info.partnerName}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-5xl font-display font-bold text-violet-300">
                        {info.partnerName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B0812] via-[#0B0812]/35 to-transparent" />

                    <div className="absolute top-3 inset-x-3 flex items-center justify-between gap-2">
                      <div className="px-2.5 py-1 rounded-lg bg-black/80 border border-white/15 text-xs font-mono-tabular font-semibold text-amber-300 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{formatCountdown(remainingMs)}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setReportMatch(match);
                          setReportDone(false);
                        }}
                        className="w-9 h-9 rounded-lg bg-black/70 text-zinc-300 hover:text-white flex items-center justify-center cursor-pointer"
                        aria-label="Report match"
                      >
                        <Flag className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="absolute bottom-3 left-4 right-4 space-y-1">
                      <h2 className="text-xl font-display font-bold text-white truncate">
                        {info.partnerName}
                      </h2>
                      <p className="text-xs text-zinc-300 flex items-center gap-1 truncate">
                        <MapPin className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span>
                          {match.confirmationStatus === 'confirmed'
                            ? `Confirmed: ${match.confirmedClubName}`
                            : info.partnerMatchClubName || info.partnerProfileDest || 'Destination undecided'}
                        </span>
                      </p>
                      <p className="text-[11px] text-zinc-400 font-mono-tabular">
                        Matched at {matchedTime}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 space-y-2.5">
                    {match.confirmationStatus === 'confirmed' && (
                      <div className="text-xs font-semibold text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>DESTINATION CONFIRMED · {match.confirmedClubName}</span>
                      </div>
                    )}
                    {match.confirmationStatus === 'mismatch' && (
                      <div className="text-xs text-amber-300 flex items-center gap-1.5">
                        <AlertCircle className="w-4 h-4 shrink-0" />
                        <span>
                          {info.partnerName} picked {info.partnerMatchClubName}
                        </span>
                      </div>
                    )}
                    {glReq && (
                      <p className="text-[11px] text-zinc-400">
                        Promoter Status:{' '}
                        <span className="text-zinc-200 font-semibold capitalize">
                          {glReq.clubConfirmationStatus.replace('_', ' ')}
                        </span>
                      </p>
                    )}

                    <button
                      type="button"
                      onClick={() => setSelectedMatchId(match.id)}
                      className="w-full min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs tracking-wide uppercase flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <Ticket className="w-4 h-4" />
                      <span>GET LISTED</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="space-y-3">
          {archivedMatches.length === 0 ? (
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-8 text-center text-xs text-zinc-400">
              No expired or archived matches yet.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {archivedMatches.map((m) => {
                const info = getPartner(m);
                return (
                  <div
                    key={m.id}
                    className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex items-center gap-3.5 opacity-80"
                  >
                    <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#1B142C] shrink-0">
                      {getSafeImageSrc(info.partnerPhoto) ? (
                        <img
                          src={getSafeImageSrc(info.partnerPhoto)}
                          alt={info.partnerName}
                          className="w-full h-full object-cover grayscale"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-display font-bold text-lg text-zinc-400">
                          {info.partnerName.slice(0, 1)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="font-display font-bold text-sm text-zinc-200 truncate">
                        {info.partnerName}
                      </p>
                      <p className="text-xs text-zinc-400 truncate">
                        {m.confirmedClubName || 'No club finalized'}
                      </p>
                      <p className="text-[11px] text-zinc-500 uppercase mt-0.5">{m.status}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* GET LISTED Shared Club Finalization Modal */}
      {selectedMatch && (() => {
        const info = getPartner(selectedMatch);
        const confirmedClub =
          selectedMatch.confirmationStatus === 'confirmed'
            ? activeClubs.find((c) => c.id === selectedMatch.confirmedClubId) || null
            : null;
        const glReq = guestListRequests.find((g) => g.matchId === selectedMatch.id);
        const effectiveNumber = confirmedClub?.promoterWhatsapp || whatsappNumber;
        const formattedMsg = confirmedClub
          ? formatWhatsAppMessage(confirmedClub.name, whatsappTemplate)
          : '';

        return (
          <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
            <div className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl bg-[#100D18] border border-violet-500/30 max-h-[90vh] overflow-y-auto p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-semibold tracking-wider text-violet-400 uppercase">
                    Shared Destination & Guest-List
                  </p>
                  <h3 className="text-xl font-display font-bold text-white mt-0.5">
                    Plan Night with {info.partnerName}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedMatchId(null)}
                  className="w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
                  aria-label="Close modal"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-1">
                  <p className="text-zinc-500">Your Selection</p>
                  <p className="font-semibold text-white truncate">
                    {info.myMatchClubName || 'Not picked yet'}
                  </p>
                </div>
                <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-1">
                  <p className="text-zinc-500">{info.partnerName}&apos;s Selection</p>
                  <p className="font-semibold text-white truncate">
                    {info.partnerMatchClubName || 'Waiting for selection'}
                  </p>
                </div>
              </div>

              {selectedMatch.confirmationStatus === 'mismatch' && (
                <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 text-xs text-amber-200 space-y-1">
                  <p className="font-semibold">Different clubs selected</p>
                  <p>
                    {info.partnerName} selected <strong>{info.partnerMatchClubName}</strong>. Choose the same club below (or ask {info.partnerName} to match yours) to unlock WhatsApp guest-list entry.
                  </p>
                </div>
              )}

              {selectedMatch.confirmationStatus === 'confirmed' && confirmedClub && (
                <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-emerald-300 font-display font-bold text-base">
                    <CheckCircle2 className="w-5 h-5 shrink-0" />
                    <span>DESTINATION CONFIRMED!</span>
                  </div>
                  {guestListEnabled ? (
                    <>
                      <p className="text-xs text-zinc-200 leading-relaxed">
                        Both of you confirmed <strong>{confirmedClub.name}</strong>. Tap below to send your pre-filled guest-list message (<span className="font-mono-tabular">{formattedMsg}</span>) to our promoter desk on WhatsApp.
                      </p>
                      <a
                        href={buildWhatsAppGuestListUrl(
                          confirmedClub.name,
                          effectiveNumber,
                          whatsappTemplate
                        )}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => handleRecordWhatsAppLaunch(selectedMatch, confirmedClub)}
                        className="w-full min-h-[48px] rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                      >
                        <span>GET LISTED ON WHATSAPP</span>
                        <ExternalLink className="w-4 h-4" />
                      </a>
                      {(() => {
                        const existingQrBooking = myBookings.find(
                          (b) =>
                            b.notes.includes(selectedMatch.id) &&
                            b.workflowStatus !== 'cancelled'
                        );
                        const matchingEvent = events.find(
                          (ev) => ev.clubId === confirmedClub.id && ev.isPublished
                        );
                        return existingQrBooking ? (
                          <button
                            type="button"
                            onClick={() => setInspectPass(existingQrBooking)}
                            className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                          >
                            <QrCode className="w-4 h-4" />
                            <span>OPEN COUPLE GATE QR ({existingQrBooking.bookingCode})</span>
                          </button>
                        ) : matchingEvent ? (
                          <button
                            type="button"
                            disabled={creatingQrPass}
                            onClick={async () => {
                              setCreatingQrPass(true);
                              setPassMsg('');
                              try {
                                const created = await promoteMatchToCrowdBooking({
                                  match: selectedMatch,
                                  club: confirmedClub,
                                  event: matchingEvent,
                                  actorUid: me.uid,
                                  actorTonightId: me.tonightId || '',
                                  actorName: me.name,
                                });
                                setPassMsg(`Couple Gate QR Booking ${created.bookingCode} created! Open it anytime in Home or Crowd Hub.`);
                              } catch (err) {
                                setPassMsg(err instanceof Error ? err.message : 'Unable to generate couple QR pass.');
                              } finally {
                                setCreatingQrPass(false);
                              }
                            }}
                            className="w-full min-h-[44px] rounded-xl bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/40 text-violet-100 font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                          >
                            <QrCode className="w-4 h-4" />
                            <span>{creatingQrPass ? 'Generating Couple QR...' : `Mint Tracked Gate QR (${matchingEvent.title})`}</span>
                          </button>
                        ) : null;
                      })()}
                      {passMsg && (
                        <p className="text-[11px] text-violet-200 font-medium">{passMsg}</p>
                      )}
                      <p className="text-[11px] text-zinc-400 leading-relaxed">
                        Note: Opening WhatsApp submits your request to {effectiveNumber}. Official listing confirmation is handled directly by the club or promoter.
                        {glReq && (
                          <> Current status: <strong className="text-zinc-200 capitalize">{glReq.clubConfirmationStatus.replace('_', ' ')}</strong>.</>
                        )}
                      </p>
                    </>
                  ) : (
                    <p className="text-xs text-zinc-300">
                      Guest-list submissions are currently paused by admin settings.
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-zinc-300">
                  Select Club for This Match
                </p>
                {activeClubs.length === 0 ? (
                  <p className="text-xs text-zinc-400 py-4">
                    No active clubs available yet. Ask an admin to add partner venues.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                    {activeClubs.map((club) => {
                      const isMine = info.myMatchClubId === club.id;
                      const isPartners = info.partnerMatchClubId === club.id;
                      return (
                        <button
                          key={club.id}
                          type="button"
                          disabled={updatingClub}
                          onClick={async () => {
                            setUpdatingClub(true);
                            try {
                              await selectMatchClub(selectedMatch, me.uid, me.name, club);
                            } finally {
                              setUpdatingClub(false);
                            }
                          }}
                          className={`w-full text-left rounded-2xl p-3 border flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isMine
                              ? 'bg-violet-600/20 border-violet-400'
                              : 'bg-[#07050C] border-white/10 hover:border-violet-500/40'
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <img
                              src={getSafeImageSrc(club.coverImage, CLUB_DEFAULT_IMAGE)}
                              alt={club.name}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-xl object-cover shrink-0"
                            />
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-white truncate">{club.name}</p>
                              <p className="text-xs text-zinc-400 truncate">
                                {club.city} · {club.entryInfo}
                              </p>
                            </div>
                          </div>
                          <div className="text-right shrink-0 space-y-0.5">
                            {isMine && (
                              <span className="block text-[11px] font-semibold text-violet-300">
                                Your pick
                              </span>
                            )}
                            {isPartners && (
                              <span className="block text-[11px] font-semibold text-emerald-300">
                                {info.partnerName}&apos;s pick
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Report Match Modal */}
      {reportMatch && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-white/15 p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-white">Report Match</h3>
              <button
                type="button"
                onClick={() => setReportMatch(null)}
                className="w-9 h-9 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {reportDone ? (
              <p className="text-xs text-emerald-300">
                Report submitted. TONIGHT moderation will review this match.
              </p>
            ) : (
              <div className="space-y-3">
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                >
                  <option value="No-show or misleading plans">No-show or misleading plans</option>
                  <option value="Harassment or safety concern">Harassment or safety concern</option>
                  <option value="Fraudulent or spam match">Fraudulent or spam match</option>
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const targetUid =
                      reportMatch.userA === me.uid ? reportMatch.userB : reportMatch.userA;
                    await submitSafetyReport(
                      me.uid,
                      targetUid,
                      'match',
                      reportMatch.id,
                      reportReason,
                      ''
                    );
                    setReportDone(true);
                  }}
                  className="w-full min-h-[44px] rounded-xl bg-amber-500 text-black font-semibold text-xs cursor-pointer"
                >
                  Submit Report
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {inspectPass && (
        <BookingQRPassModal
          booking={inspectPass}
          viewerUid={me.uid}
          onClose={() => setInspectPass(null)}
        />
      )}
    </div>
  );
};
