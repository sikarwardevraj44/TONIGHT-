import React, { useEffect, useRef, useState } from 'react';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Flag,
  Heart,
  MapPin,
  Music,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import { AppSettings, CrewMode, DEFAULT_APP_SETTINGS, MatchRecord, UserPhoto, UserPrivate, UserProfile } from '../types';
import { db } from '../lib/firebase';
import { getSafeImageSrc } from '../lib/imageUtils';
import {
  blockUserAccount,
  recordSwipeAndCheckMatch,
  submitSafetyReport,
} from '../lib/nightlifeService';
import { MatchCelebrationModal } from './MatchCelebrationModal';

interface SwipeViewProps {
  me: UserProfile;
  myPrivate: UserPrivate | null;
  profiles: UserProfile[];
  activeMatchCount: number;
  maxActiveMatches: number;
  settings: AppSettings | null;
  inspectedProfile: UserProfile | null;
  onClearInspected: () => void;
  onViewMatches: () => void;
}

const PAGE_SIZE = 10;

export const SwipeView: React.FC<SwipeViewProps> = ({
  me,
  myPrivate,
  profiles,
  activeMatchCount,
  maxActiveMatches,
  settings,
  inspectedProfile,
  onClearInspected,
  onViewMatches,
}) => {
  const matchDurationHours = settings?.matchDurationHours || DEFAULT_APP_SETTINGS.matchDurationHours;
  const auraEnabled = settings?.features?.auraScoreEnabled ?? true;
  const discoveryEnabled = settings?.features?.discoveryEnabled ?? true;
  const [crewFilter, setCrewFilter] = useState<'ALL' | CrewMode>('ALL');
  const [pageLimit, setPageLimit] = useState(PAGE_SIZE);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [matchedModal, setMatchedModal] = useState<{
    match: MatchRecord;
    partner: UserProfile;
  } | null>(null);
  const [detailProfile, setDetailProfile] = useState<UserProfile | null>(null);
  const [detailPhotos, setDetailPhotos] = useState<UserPhoto[]>([]);
  const [detailPhotoIndex, setDetailPhotoIndex] = useState(0);
  const [reportMode, setReportMode] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or inappropriate behavior');
  const [reportDetails, setReportDetails] = useState('');
  const [reportSent, setReportSent] = useState(false);

  const startXRef = useRef(0);
  const movedRef = useRef(false);

  useEffect(() => {
    if (inspectedProfile) {
      setDetailProfile(inspectedProfile);
    }
  }, [inspectedProfile]);

  useEffect(() => {
    if (!detailProfile) {
      setDetailPhotos([]);
      setDetailPhotoIndex(0);
      setReportMode(false);
      setReportSent(false);
      return;
    }

    let cancelled = false;
    (async () => {
      try {
        const snap = await getDocs(
          query(
            collection(db, 'userPhotos'),
            where('userId', '==', detailProfile.uid),
            where('moderatedStatus', '==', 'approved')
          )
        );
        if (!cancelled) {
          const loaded = snap.docs
            .map((d) => d.data() as UserPhoto)
            .sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : a.order - b.order));
          setDetailPhotos(loaded);
          setDetailPhotoIndex(0);
        }
      } catch {
        // fallback to primaryPhotoUrl
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [detailProfile]);

  const filteredProfiles =
    crewFilter === 'ALL'
      ? profiles
      : profiles.filter((p) => p.crewMode.toUpperCase() === crewFilter.toUpperCase());

  const paginatedProfiles = filteredProfiles.slice(0, pageLimit);
  const topCard = paginatedProfiles[0] || null;
  const nextCard = paginatedProfiles[1] || null;

  const handleDecision = async (target: UserProfile, direction: 'like' | 'pass') => {
    if (busy) return;
    setBusy(true);
    setErrorMsg('');
    try {
      const result = await recordSwipeAndCheckMatch(
        me,
        target,
        direction,
        activeMatchCount,
        maxActiveMatches,
        matchDurationHours
      );
      if (result.matched && result.match) {
        setMatchedModal({ match: result.match, partner: target });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to record swipe.');
    } finally {
      setDragX(0);
      setBusy(false);
    }
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (busy || !topCard) return;
    startXRef.current = e.clientX;
    movedRef.current = false;
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - startXRef.current;
    if (Math.abs(dx) > 6) movedRef.current = true;
    setDragX(dx);
  };

  const handlePointerUp = () => {
    if (!isDragging || !topCard) return;
    setIsDragging(false);
    if (dragX > 95) {
      handleDecision(topCard, 'like');
    } else if (dragX < -95) {
      handleDecision(topCard, 'pass');
    } else {
      setDragX(0);
      if (!movedRef.current) {
        setDetailProfile(topCard);
      }
    }
  };

  const handleBlock = async (target: UserProfile) => {
    await blockUserAccount(me.uid, target.uid, myPrivate?.blockedUserIds || []);
    setDetailProfile(null);
    onClearInspected();
  };

  const handleReportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detailProfile) return;
    await submitSafetyReport(
      me.uid,
      detailProfile.uid,
      'user',
      detailProfile.uid,
      reportReason,
      reportDetails
    );
    setReportSent(true);
  };

  const detailSlides =
    detailPhotos.length > 0
      ? detailPhotos.map((p) => p.imageData)
      : detailProfile?.primaryPhotoUrl
        ? [detailProfile.primaryPhotoUrl]
        : [];

  return (
    <div className="space-y-5 pb-6">
      {/* Top Filter Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-display font-bold tracking-tight">Discover Tonight</h1>
          <p className="text-xs text-zinc-400">
            Ranked by same club, {me.city}, vibe & music · Tap card for full profile
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-[#100D18] p-1 rounded-2xl border border-white/10 w-fit">
          {(['ALL', 'Solo', 'Duo', 'Squad'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setCrewFilter(mode)}
              className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                crewFilter === mode
                  ? 'bg-violet-600 text-white'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              {mode === 'ALL' ? 'All' : mode}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* Swipe Deck Container */}
      <div className="max-w-md mx-auto">
        {!discoveryEnabled ? (
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-10 text-center space-y-3">
            <Users className="w-8 h-8 text-violet-400 mx-auto" />
            <h2 className="text-lg font-display font-bold text-white">
              Discovery Temporarily Paused
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              The platform administrator has temporarily paused discovery mode. Check Clubs or Matches in the meantime.
            </p>
          </div>
        ) : !topCard ? (
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-10 text-center space-y-4">
            <Users className="w-8 h-8 text-violet-400 mx-auto" />
            <div className="space-y-1.5">
              <h2 className="text-lg font-display font-bold text-white">
                You&apos;re caught up for now
              </h2>
              <p className="text-xs text-zinc-400 leading-relaxed">
                {profiles.length === 0
                  ? 'No other eligible profiles are in the discovery queue yet. As new members register and set their destinations, they appear here automatically.'
                  : 'Switch crew mode filter or check back shortly as more people head out tonight.'}
              </p>
            </div>
            {filteredProfiles.length > pageLimit && (
              <button
                type="button"
                onClick={() => setPageLimit((p) => p + PAGE_SIZE)}
                className="min-h-[44px] px-5 rounded-xl bg-violet-600 text-white text-xs font-semibold cursor-pointer"
              >
                Load Next Page
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="relative h-[530px] sm:h-[570px] select-none touch-pan-y">
              {/* Next card preview underneath */}
              {nextCard && (
                <div className="absolute inset-0 scale-[0.96] translate-y-2 rounded-3xl bg-[#100D18] border border-white/10 overflow-hidden opacity-60 pointer-events-none">
                  {getSafeImageSrc(nextCard.primaryPhotoUrl) && (
                    <img
                      src={getSafeImageSrc(nextCard.primaryPhotoUrl)}
                      alt={nextCard.name}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
              )}

              {/* Active top card */}
              <div
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                onPointerCancel={handlePointerUp}
                style={{
                  transform: `translateX(${dragX}px) rotate(${dragX * 0.035}deg)`,
                  transition: isDragging ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
                }}
                className="absolute inset-0 rounded-3xl bg-[#100D18] border border-violet-500/25 overflow-hidden shadow-2xl cursor-grab active:cursor-grabbing"
              >
                {getSafeImageSrc(topCard.primaryPhotoUrl) ? (
                  <img
                    src={getSafeImageSrc(topCard.primaryPhotoUrl)}
                    alt={`${topCard.name} profile`}
                    draggable={false}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-[#1B1136] to-[#08060F] flex items-center justify-center text-6xl font-display font-bold text-violet-300">
                    {topCard.name.slice(0, 1).toUpperCase()}
                  </div>
                )}

                <div className="absolute inset-0 bg-gradient-to-t from-[#06050A] via-[#06050A]/45 to-black/20" />

                {/* Swipe feedback stamps */}
                {dragX > 40 && (
                  <div className="absolute top-6 left-6 px-4 py-1.5 rounded-xl border-2 border-emerald-400 bg-black/70 text-emerald-300 font-display font-bold text-sm tracking-wider">
                    GOING OUT
                  </div>
                )}
                {dragX < -40 && (
                  <div className="absolute top-6 right-6 px-4 py-1.5 rounded-xl border-2 border-rose-400 bg-black/70 text-rose-300 font-display font-bold text-sm tracking-wider">
                    SKIP
                  </div>
                )}

                {/* Same destination indicator */}
                {me.selectedClubId && topCard.selectedClubId === me.selectedClubId && (
                  <div className="absolute top-4 right-4 px-3 py-1 rounded-lg bg-violet-600/90 text-white text-[11px] font-semibold tracking-wide">
                    SAME DESTINATION
                  </div>
                )}

                {/* Card Content Overlay */}
                <div className="absolute inset-x-0 bottom-0 p-5 space-y-3">
                  <div className="flex items-end justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-2xl sm:text-3xl font-display font-bold text-white truncate">
                          {topCard.name}, {topCard.age}
                        </h2>
                        {topCard.isVerified && (
                          <ShieldCheck className="w-5 h-5 text-violet-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-xs text-zinc-300 flex items-center gap-1 mt-0.5">
                        <MapPin className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span>
                          {topCard.city} · {topCard.crewMode} · {topCard.nightlifeStatus}
                        </span>
                      </p>
                    </div>

                    {auraEnabled && topCard.showAura && (
                      <div className="text-right shrink-0">
                        <p className="text-2xl font-display font-bold font-mono-tabular text-violet-300 leading-none">
                          {topCard.auraScore}
                        </p>
                        <p className="text-[10px] tracking-wider text-zinc-400 uppercase mt-1">
                          Aura
                        </p>
                      </div>
                    )}
                  </div>

                  {/* Glassmorphic Vibe & Intent Card */}
                  <div className="rounded-2xl bg-[#100D18]/85 backdrop-blur-md border border-violet-400/20 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-violet-300">{topCard.nightlifeVibe}</span>
                      <span className="text-zinc-400 truncate">
                        {topCard.musicPreferences.slice(0, 3).join(' · ')}
                      </span>
                    </div>

                    {topCard.selectedClubName && (
                      <p className="text-xs font-medium text-white flex items-center gap-1.5">
                        <Music className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        <span>Destination: {topCard.selectedClubName}</span>
                      </p>
                    )}

                    {topCard.bio && (
                      <p className="text-xs text-zinc-300 line-clamp-2 leading-relaxed">
                        {topCard.bio}
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-center gap-5">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleDecision(topCard, 'pass')}
                className="w-16 h-16 rounded-full bg-[#120E1D] hover:bg-rose-500/20 border border-white/15 hover:border-rose-400/50 text-rose-300 flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Skip profile"
              >
                <X className="w-7 h-7" />
              </button>

              <button
                type="button"
                onClick={() => setDetailProfile(topCard)}
                className="min-h-[44px] px-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 cursor-pointer"
              >
                Full Profile
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => handleDecision(topCard, 'like')}
                className="w-16 h-16 rounded-full bg-violet-600 hover:bg-violet-500 text-white flex items-center justify-center shadow-lg shadow-violet-600/30 transition-colors cursor-pointer"
                aria-label="Like profile for tonight"
              >
                <Heart className="w-7 h-7" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Full Profile Inspection Modal */}
      {detailProfile && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-lg rounded-t-3xl sm:rounded-3xl bg-[#100D18] border border-violet-500/25 max-h-[92vh] overflow-y-auto">
            <div className="relative aspect-[4/5] bg-[#161124]">
              {detailSlides.length > 0 ? (
                <img
                  src={getSafeImageSrc(detailSlides[detailPhotoIndex])}
                  alt={detailProfile.name}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-5xl font-display font-bold text-violet-300">
                  {detailProfile.name.slice(0, 1).toUpperCase()}
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-transparent to-black/30" />

              <button
                type="button"
                onClick={() => {
                  setDetailProfile(null);
                  onClearInspected();
                }}
                className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                aria-label="Close profile"
              >
                <X className="w-5 h-5" />
              </button>

              {detailSlides.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      setDetailPhotoIndex((i) => (i - 1 + detailSlides.length) % detailSlides.length)
                    }
                    className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                    aria-label="Previous photo"
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailPhotoIndex((i) => (i + 1) % detailSlides.length)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center cursor-pointer"
                    aria-label="Next photo"
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </>
              )}
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-2xl font-display font-bold text-white">
                      {detailProfile.name}, {detailProfile.age}
                    </h3>
                    {detailProfile.isVerified && (
                      <ShieldCheck className="w-5 h-5 text-violet-400" />
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {detailProfile.gender} · {detailProfile.city} · {detailProfile.crewMode}
                  </p>
                </div>
                {auraEnabled && detailProfile.showAura && (
                  <div className="text-right">
                    <p className="text-xl font-display font-bold font-mono-tabular text-violet-300">
                      {detailProfile.auraScore}
                    </p>
                    <p className="text-[10px] text-zinc-500 uppercase">Aura</p>
                  </div>
                )}
              </div>

              {detailProfile.auraBadges.length > 0 && (
                <p className="text-xs text-violet-300 font-medium">
                  Badges: {detailProfile.auraBadges.join(' · ')}
                </p>
              )}

              <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2 text-xs">
                <p className="text-zinc-200">
                  <span className="text-zinc-500">Status: </span>
                  {detailProfile.nightlifeStatus}
                </p>
                <p className="text-zinc-200">
                  <span className="text-zinc-500">Vibe: </span>
                  {detailProfile.nightlifeVibe}
                </p>
                <p className="text-zinc-200">
                  <span className="text-zinc-500">Music: </span>
                  {detailProfile.musicPreferences.join(' · ') || 'Open format'}
                </p>
                <p className="text-zinc-200">
                  <span className="text-zinc-500">Destination: </span>
                  {detailProfile.selectedClubName || 'Open to suggestions'}
                </p>
              </div>

              {detailProfile.bio && (
                <p className="text-sm text-zinc-300 leading-relaxed">{detailProfile.bio}</p>
              )}

              {/* Like / Pass if still in discovery queue */}
              {profiles.some((p) => p.uid === detailProfile.uid) && (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailProfile;
                      setDetailProfile(null);
                      onClearInspected();
                      handleDecision(target, 'pass');
                    }}
                    className="min-h-[46px] rounded-xl bg-white/5 hover:bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer"
                  >
                    Skip
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailProfile;
                      setDetailProfile(null);
                      onClearInspected();
                      handleDecision(target, 'like');
                    }}
                    className="min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                  >
                    Connect Tonight
                  </button>
                </div>
              )}

              {/* Safety Controls */}
              <div className="pt-3 border-t border-white/10 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setReportMode((v) => !v)}
                    className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Flag className="w-3.5 h-3.5 text-amber-400" />
                    <span>Report User</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBlock(detailProfile)}
                    className="min-h-[40px] px-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 text-xs text-rose-300 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    <span>Block User</span>
                  </button>
                </div>

                {reportMode && (
                  <form onSubmit={handleReportSubmit} className="space-y-2.5 p-3.5 rounded-2xl bg-[#07050C] border border-white/10">
                    {reportSent ? (
                      <p className="text-xs text-emerald-300">
                        Report submitted to TONIGHT moderation team.
                      </p>
                    ) : (
                      <>
                        <select
                          value={reportReason}
                          onChange={(e) => setReportReason(e.target.value)}
                          className="w-full min-h-[40px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                        >
                          <option value="Harassment or inappropriate behavior">
                            Harassment or inappropriate behavior
                          </option>
                          <option value="Fake profile or impersonation">
                            Fake profile or impersonation
                          </option>
                          <option value="Suspected underage user (under 18)">
                            Suspected underage user (under 18)
                          </option>
                          <option value="Spam or unauthorized solicitation">
                            Spam or unauthorized solicitation
                          </option>
                        </select>
                        <textarea
                          value={reportDetails}
                          onChange={(e) => setReportDetails(e.target.value)}
                          rows={2}
                          maxLength={500}
                          placeholder="Optional details for safety moderators..."
                          className="w-full p-2.5 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                        />
                        <button
                          type="submit"
                          className="w-full min-h-[38px] rounded-xl bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs cursor-pointer"
                        >
                          Submit Safety Report
                        </button>
                      </>
                    )}
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Cute Animated IT'S A MATCH Celebration */}
      <MatchCelebrationModal
        open={Boolean(matchedModal)}
        me={me}
        partner={matchedModal?.partner || null}
        match={matchedModal?.match || null}
        matchDurationHours={matchDurationHours}
        accentColor={settings?.accentColor || DEFAULT_APP_SETTINGS.accentColor}
        onViewMatches={() => {
          setMatchedModal(null);
          onViewMatches();
        }}
        onClose={() => setMatchedModal(null)}
      />
    </div>
  );
};
