import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  ChevronLeft,
  ChevronRight,
  Crown,
  Eye,
  Filter,
  Flag,
  Heart,
  MapPin,
  MessageSquarePlus,
  Music,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { collection, getDocs, query, where } from 'firebase/firestore';
import {
  AppSettings,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MEMBERSHIP_PLAN_CONFIG,
  FirstMoveRequest,
  MUSIC_GENRE_OPTIONS,
  MatchRecord,
  MembershipPlanConfig,
  Swipe,
  UserPhoto,
  UserPrivate,
  UserProfile,
  UserSubscription,
} from '../types';
import { db } from '../lib/firebase';
import { getSafeImageSrc } from '../lib/imageUtils';
import {
  AdvancedDiscoveryFilters,
  blockUserAccount,
  isDiscoveryGenderCompatible,
  recordSwipeAndCheckMatch,
  submitSafetyReport,
} from '../lib/nightlifeService';
import {
  activateWeeklySpotlight,
  countTodaysLikes,
  isSubscriptionPlusActive,
  rewindPreviousSwipe,
  sendFirstMoveRequest,
} from '../lib/premiumService';
import { MatchCelebrationModal } from './MatchCelebrationModal';

interface SwipeViewProps {
  me: UserProfile;
  myPrivate: UserPrivate | null;
  profiles: UserProfile[];
  mySwipes?: Swipe[];
  activeMatches?: MatchRecord[];
  incomingLikes?: Swipe[];
  allUsersById?: Record<string, UserProfile>;
  activeMatchCount: number;
  maxActiveMatches: number;
  settings: AppSettings | null;
  planConfig?: MembershipPlanConfig;
  mySubscription?: UserSubscription | null;
  outgoingFirstMoves?: FirstMoveRequest[];
  advancedFilters?: AdvancedDiscoveryFilters;
  onChangeAdvancedFilters?: (filters: AdvancedDiscoveryFilters) => void;
  onOpenPlusModal?: () => void;
  inspectedProfile: UserProfile | null;
  onClearInspected: () => void;
  onViewMatches: () => void;
}

const PAGE_SIZE = 10;

export const SwipeView: React.FC<SwipeViewProps> = ({
  me,
  myPrivate,
  profiles,
  mySwipes = [],
  activeMatches = [],
  incomingLikes = [],
  allUsersById = {},
  activeMatchCount,
  maxActiveMatches,
  settings,
  planConfig = DEFAULT_MEMBERSHIP_PLAN_CONFIG as MembershipPlanConfig,
  mySubscription = null,
  outgoingFirstMoves = [],
  advancedFilters = {},
  onChangeAdvancedFilters,
  onOpenPlusModal,
  inspectedProfile,
  onClearInspected,
  onViewMatches,
}) => {
  const isPlus = isSubscriptionPlusActive(mySubscription);
  const todaysLikes = useMemo(() => countTodaysLikes(mySwipes), [mySwipes]);
  const dailyLikeLimit = planConfig.freeDailyLikeLimit || 12;
  const likesRemaining = isPlus ? Infinity : Math.max(0, dailyLikeLimit - todaysLikes);

  const matchDurationHours = settings?.matchDurationHours || DEFAULT_APP_SETTINGS.matchDurationHours;
  const auraEnabled = settings?.features?.auraScoreEnabled ?? true;
  const discoveryEnabled = settings?.features?.discoveryEnabled ?? true;
  const [pageLimit, setPageLimit] = useState(PAGE_SIZE);
  const [dragX, setDragX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [likesDrawerOpen, setLikesDrawerOpen] = useState(false);
  const [firstMoveTarget, setFirstMoveTarget] = useState<UserProfile | null>(null);
  const [firstMoveDraft, setFirstMoveDraft] = useState('');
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

  const paginatedProfiles = profiles.slice(0, pageLimit);
  const topCard = paginatedProfiles[0] || null;
  const nextCard = paginatedProfiles[1] || null;

  const handleDecision = async (target: UserProfile, direction: 'like' | 'pass') => {
    if (busy) return;
    if (direction === 'like' && !isPlus && todaysLikes >= dailyLikeLimit) {
      setDragX(0);
      setErrorMsg(
        `Daily Free limit reached (${dailyLikeLimit} likes/day). Upgrade to TONIGHT PLUS for unlimited likes.`
      );
      onOpenPlusModal?.();
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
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

  const handleRewind = async () => {
    if (!isPlus) {
      onOpenPlusModal?.();
      return;
    }
    if (busy) return;
    setBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      await rewindPreviousSwipe(me, mySwipes, activeMatches);
      setNoticeMsg('Previous swipe rewound! Card returned to your deck.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to rewind previous swipe.');
    } finally {
      setBusy(false);
    }
  };

  const handleActivateSpotlight = async () => {
    if (!isPlus) {
      onOpenPlusModal?.();
      return;
    }
    setBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      await activateWeeklySpotlight(me, planConfig);
      setNoticeMsg(`Weekly Spotlight active for ${planConfig.spotlightDurationHours}h! Your profile is prioritized.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to activate Spotlight.');
    } finally {
      setBusy(false);
    }
  };

  const handleSendFirstMove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstMoveTarget) return;
    setBusy(true);
    setErrorMsg('');
    setNoticeMsg('');
    try {
      await sendFirstMoveRequest({
        me,
        recipient: firstMoveTarget,
        introMessage: firstMoveDraft,
        mySub: mySubscription,
        existingOutgoing: outgoingFirstMoves,
      });
      setNoticeMsg(
        `First Move sent to ${firstMoveTarget.name}! 1 credit used. Chat unlocks for 24h when they reply.`
      );
      setFirstMoveDraft('');
      setFirstMoveTarget(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send First Move.');
    } finally {
      setBusy(false);
    }
  };

  const matchedUidsSet = useMemo(
    () => new Set(activeMatches.flatMap((m) => m.participants)),
    [activeMatches]
  );
  const mySwipedToUids = useMemo(() => new Set(mySwipes.map((s) => s.toUid)), [mySwipes]);
  const incomingLikeUsers = useMemo(
    () =>
      incomingLikes
        .filter((s) => !matchedUidsSet.has(s.fromUid) && !mySwipedToUids.has(s.fromUid))
        .map((s) => ({
          swipe: s,
          user: allUsersById[s.fromUid],
        }))
        .filter(
          (x): x is { swipe: Swipe; user: UserProfile } =>
            Boolean(x.user) && isDiscoveryGenderCompatible(me.gender, x.user.gender)
        ),
    [incomingLikes, matchedUidsSet, mySwipedToUids, allUsersById, me.gender]
  );

  const handlePointerDown = (e: React.PointerEvent) => {
    if (busy || !topCard) return;
    startXRef.current = e.clientX;
    movedRef.current = false;
    setIsDragging(true);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - startXRef.current;
    if (Math.abs(dx) > 10) movedRef.current = true;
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
    }
  };

  const handlePointerCancel = () => {
    setIsDragging(false);
    setDragX(0);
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
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-display font-bold tracking-tight">Discover Tonight</h1>
            {me.travelCity && isPlus && (
              <span className="px-2.5 py-0.5 rounded-md bg-violet-600/30 border border-violet-400/40 text-[11px] font-semibold text-violet-200">
                Travel Mode · {me.travelCity}
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            Ranked by same club, {me.travelCity && isPlus ? me.travelCity : me.city}, vibe &amp; music · Swipe left or right
          </p>
        </div>
      </div>

      {/* PLUS Utility Strip */}
      <div className="rounded-2xl bg-[#100D18] border border-white/10 px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono-tabular font-semibold text-zinc-200">
            {isPlus
              ? 'TONIGHT PLUS · Unlimited Likes'
              : `Free Tier · ${likesRemaining}/${dailyLikeLimit} likes left today`}
          </span>
          {!isPlus && onOpenPlusModal && (
            <button
              type="button"
              onClick={onOpenPlusModal}
              className="px-2.5 py-1 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold text-[11px] flex items-center gap-1 cursor-pointer"
            >
              <Crown className="w-3 h-3" />
              <span>Go Unlimited</span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLikesDrawerOpen((v) => !v)}
            className="min-h-[36px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-violet-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Heart className="w-3.5 h-3.5 text-rose-400" />
            <span>Likes You ({incomingLikeUsers.length})</span>
          </button>

          <button
            type="button"
            onClick={() => (isPlus ? setFiltersOpen((v) => !v) : onOpenPlusModal?.())}
            className="min-h-[36px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Filter className="w-3.5 h-3.5 text-violet-300" />
            <span>{isPlus ? 'Filters' : 'Filters (PLUS)'}</span>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={handleActivateSpotlight}
            className="min-h-[36px] px-3 rounded-xl bg-violet-600/20 hover:bg-violet-600/35 border border-violet-400/40 text-xs font-semibold text-violet-200 flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#FACC15]" />
            <span>
              {me.spotlightExpiresAt && me.spotlightExpiresAt.toMillis() > Date.now()
                ? 'Spotlight On'
                : 'Spotlight'}
            </span>
          </button>
        </div>
      </div>

      {/* Advanced Filters Drawer (TONIGHT PLUS) */}
      {filtersOpen && isPlus && onChangeAdvancedFilters && (
        <div className="rounded-2xl bg-[#100D18] border border-violet-500/30 p-4 grid sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Min Age</label>
            <input
              type="number"
              min={18}
              max={99}
              value={advancedFilters.minAge || ''}
              placeholder="18"
              onChange={(e) =>
                onChangeAdvancedFilters({
                  ...advancedFilters,
                  minAge: e.target.value ? Number(e.target.value) : undefined,
                })
              }
              className="w-full min-h-[38px] px-2.5 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </div>
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Max Age</label>
            <input
              type="number"
              min={18}
              max={99}
              value={advancedFilters.maxAge || ''}
              placeholder="Any"
              onChange={(e) =>
                onChangeAdvancedFilters({
                  ...advancedFilters,
                  maxAge: e.target.value ? Number(e.target.value) : undefined,
                })
              }
              className="w-full min-h-[38px] px-2.5 rounded-xl bg-[#07050C] border border-white/10 text-white"
            />
          </div>
          <div>
            <label className="text-[11px] text-zinc-400 block mb-1">Music Genre</label>
            <select
              value={advancedFilters.musicGenre || 'ALL'}
              onChange={(e) =>
                onChangeAdvancedFilters({ ...advancedFilters, musicGenre: e.target.value })
              }
              className="w-full min-h-[38px] px-2.5 rounded-xl bg-[#07050C] border border-white/10 text-white"
            >
              <option value="ALL">All Sounds</option>
              {MUSIC_GENRE_OPTIONS.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </div>
          <div className="flex flex-col justify-end gap-2">
            <label className="flex items-center gap-2 text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(advancedFilters.verifiedOnly)}
                onChange={(e) =>
                  onChangeAdvancedFilters({
                    ...advancedFilters,
                    verifiedOnly: e.target.checked,
                  })
                }
                className="w-4 h-4 accent-violet-600"
              />
              <span>Verified Only</span>
            </label>
            <button
              type="button"
              onClick={() => onChangeAdvancedFilters({})}
              className="text-[11px] text-violet-300 hover:text-white text-left cursor-pointer"
            >
              Reset Filters
            </button>
          </div>
        </div>
      )}

      {/* Who Liked You Drawer */}
      {likesDrawerOpen && (
        <div className="rounded-3xl bg-[#100D18] border border-rose-500/30 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-sm font-display font-bold text-white">
              People Who Liked You ({incomingLikeUsers.length})
            </p>
            <button
              type="button"
              onClick={() => setLikesDrawerOpen(false)}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Close
            </button>
          </div>
          {!isPlus ? (
            <div className="rounded-2xl bg-[#07050C] border border-[#FACC15]/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <p className="text-xs text-zinc-300">
                {incomingLikeUsers.length > 0
                  ? `${incomingLikeUsers.length} member${incomingLikeUsers.length === 1 ? '' : 's'} already liked you tonight. Upgrade to TONIGHT PLUS to see who they are and match instantly.`
                  : 'Upgrade to TONIGHT PLUS to unlock instant visibility into everyone who likes you.'}
              </p>
              {onOpenPlusModal && (
                <button
                  type="button"
                  onClick={onOpenPlusModal}
                  className="min-h-[38px] px-4 rounded-xl bg-[#FACC15] text-black text-xs font-bold shrink-0 cursor-pointer"
                >
                  Unlock with PLUS
                </button>
              )}
            </div>
          ) : incomingLikeUsers.length === 0 ? (
            <p className="text-xs text-zinc-400">No pending incoming likes right now.</p>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-64 overflow-y-auto">
              {incomingLikeUsers.map(({ user }) => (
                <div
                  key={user.uid}
                  className="rounded-2xl bg-[#07050C] border border-white/10 p-3 flex items-center justify-between gap-2"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                      {getSafeImageSrc(user.primaryPhotoUrl) ? (
                        <img
                          src={getSafeImageSrc(user.primaryPhotoUrl)}
                          alt={user.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span className="text-xs font-bold text-violet-200">
                          {user.name.slice(0, 1)}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">
                        {user.name}, {user.age}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">{user.city}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => handleDecision(user, 'like')}
                    className="min-h-[34px] px-3 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold shrink-0 cursor-pointer"
                  >
                    Match Back
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {noticeMsg && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
          {noticeMsg}
        </div>
      )}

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
                  : 'Check back shortly as more people head out tonight.'}
              </p>
            </div>
            {profiles.length > pageLimit && (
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
                onPointerCancel={handlePointerCancel}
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

                {/* Explicit View Profile button — prevents accidental opens on scroll/touch */}
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDetailProfile(topCard);
                  }}
                  className="absolute top-4 left-4 min-h-[36px] px-3 rounded-xl bg-black/75 hover:bg-black/90 border border-white/20 text-white text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-violet-300" />
                  <span>View Profile</span>
                </button>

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
                          {topCard.city} · {topCard.nightlifeStatus}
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

            {/* Action Buttons: Rewind (PLUS), Pass, First Move (PLUS), Like */}
            <div className="flex items-center justify-center gap-3 sm:gap-4">
              <button
                type="button"
                disabled={busy}
                onClick={handleRewind}
                className="w-12 h-12 rounded-full bg-[#120E1D] hover:bg-amber-500/20 border border-white/15 text-[#FACC15] flex items-center justify-center transition-colors cursor-pointer"
                title={isPlus ? 'Rewind Previous Swipe' : 'Rewind requires TONIGHT PLUS'}
                aria-label="Rewind previous swipe"
              >
                <RotateCcw className="w-5 h-5" />
              </button>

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
                disabled={busy}
                onClick={() => {
                  if (!isPlus) {
                    onOpenPlusModal?.();
                    return;
                  }
                  setFirstMoveDraft('');
                  setFirstMoveTarget(topCard);
                }}
                className="min-h-[48px] px-3.5 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                title={
                  isPlus
                    ? `Send First Move (${mySubscription?.firstMoveCreditsRemaining || 0} left)`
                    : 'First Move requires TONIGHT PLUS'
                }
              >
                <MessageSquarePlus className="w-4 h-4" />
                <span>First Move</span>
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
                    {detailProfile.gender} · {detailProfile.city}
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

      {/* FIRST MOVE Composer Modal */}
      {firstMoveTarget && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form
            onSubmit={handleSendFirstMove}
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-[#100D18] border border-[#FACC15]/40 p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#FACC15]">
                  FIRST MOVE · {mySubscription?.firstMoveCreditsRemaining || 0} CREDITS LEFT
                </p>
                <h3 className="text-lg font-display font-bold text-white mt-0.5">
                  Intro Message to {firstMoveTarget.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setFirstMoveTarget(null)}
                className="w-9 h-9 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              Send 1 introductory note without needing a mutual match. Full conversation unlocks for 24 hours only if {firstMoveTarget.name} replies. Follow-ups are blocked until then.
            </p>

            <textarea
              required
              rows={3}
              maxLength={400}
              value={firstMoveDraft}
              onChange={(e) => setFirstMoveDraft(e.target.value)}
              placeholder={`Say hi to ${firstMoveTarget.name}...`}
              className="w-full p-3.5 rounded-2xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-[#FACC15]"
            />

            <button
              type="submit"
              disabled={busy || !firstMoveDraft.trim() || (mySubscription?.firstMoveCreditsRemaining || 0) < 1}
              className="w-full min-h-[46px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-45 text-black font-bold text-xs cursor-pointer"
            >
              {busy
                ? 'Deducting Credit & Sending...'
                : 'Send First Move (Uses 1 Credit)'}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};
