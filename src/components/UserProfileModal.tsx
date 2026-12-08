import React, { useEffect, useState } from 'react';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  Ban,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Flag,
  Globe,
  Lock,
  MapPin,
  Music,
  QrCode,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  Crew,
  CrewMember,
  FollowRecord,
  Network,
  NetworkMember,
  UserPhoto,
  UserPrivate,
  UserProfile,
} from '../types';
import { db } from '../lib/firebase';
import { getSafeImageSrc } from '../lib/imageUtils';
import { blockUserAccount, submitSafetyReport } from '../lib/nightlifeService';
import {
  fetchUserFollowersAndFollowing,
  followEntity,
  unfollowEntity,
} from '../lib/networkService';
import { QrShareModal } from './QrShareModal';

interface UserProfileModalProps {
  open: boolean;
  user: UserProfile | null;
  me: UserProfile;
  myPrivate: UserPrivate | null;
  allUsersById?: Record<string, UserProfile>;
  networks: Network[];
  crews: Crew[];
  networkMembers: NetworkMember[];
  crewMembers: CrewMember[];
  isFollowing: boolean;
  isBlocked: boolean;
  onClose: () => void;
  onOpenNetwork: (network: Network) => void;
  onOpenCrew: (crew: Crew) => void;
  onSelectUser?: (user: UserProfile) => void;
}

export const UserProfileModal: React.FC<UserProfileModalProps> = ({
  open,
  user,
  me,
  myPrivate,
  allUsersById = {},
  networks,
  crews,
  networkMembers,
  crewMembers,
  isFollowing,
  isBlocked,
  onClose,
  onOpenNetwork,
  onOpenCrew,
  onSelectUser,
}) => {
  const [liveUser, setLiveUser] = useState<UserProfile | null>(null);
  const [liveIsFollowing, setLiveIsFollowing] = useState<boolean | null>(null);
  const [photos, setPhotos] = useState<UserPhoto[]>([]);
  const [photoIdx, setPhotoIdx] = useState(0);
  const [busyFollow, setBusyFollow] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [followDrawer, setFollowDrawer] = useState<'followers' | 'following' | null>(null);
  const [followersList, setFollowersList] = useState<FollowRecord[]>([]);
  const [followingList, setFollowingList] = useState<FollowRecord[]>([]);
  const [loadingFollowList, setLoadingFollowList] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Inappropriate behaviour');
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    setPhotoIdx(0);
    setFollowDrawer(null);
    setReportOpen(false);
    setFeedback('');
    setErrorMsg('');
    setLiveUser(null);
    setLiveIsFollowing(null);
    if (!open || !user) {
      setPhotos([]);
      return;
    }

    const unsubUser = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          setLiveUser(snap.data() as UserProfile);
        }
      },
      () => {
        // Keep initial user snapshot if doc read temporarily fails
      }
    );

    const unsubPhotos = onSnapshot(
      query(
        collection(db, 'userPhotos'),
        where('userId', '==', user.uid),
        where('moderatedStatus', '==', 'approved')
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as UserPhoto)
          .sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : a.order - b.order));
        setPhotos(list);
      },
      () => setPhotos([])
    );

    let unsubFollow: (() => void) | undefined;
    if (user.uid !== me.uid) {
      unsubFollow = onSnapshot(
        doc(db, 'follows', `${me.uid}_user_${user.uid}`),
        (snap) => setLiveIsFollowing(snap.exists()),
        () => {
          // Fall back to prop isFollowing
        }
      );
    }

    return () => {
      unsubUser();
      unsubPhotos();
      if (unsubFollow) unsubFollow();
    };
  }, [open, user?.uid, me.uid]);

  if (!open || !user) return null;

  const activeUser = liveUser && liveUser.uid === user.uid ? liveUser : user;
  const effectiveIsFollowing = liveIsFollowing !== null ? liveIsFollowing : isFollowing;
  const isSelf = activeUser.uid === me.uid;
  const restrictedPrivate = Boolean(
    activeUser.isPrivateProfile && !isSelf && !effectiveIsFollowing
  );
  const gallery =
    photos.length > 0
      ? photos.map((p) => getSafeImageSrc(p.imageData)).filter(Boolean)
      : [getSafeImageSrc(activeUser.primaryPhotoUrl)].filter(Boolean);
  const activePhoto = gallery[Math.min(photoIdx, Math.max(0, gallery.length - 1))] || '';

  const userPublicNetworks = networks.filter(
    (n) =>
      n.status === 'active' &&
      (n.visibility === 'public' || n.ownerUid === me.uid) &&
      (n.ownerUid === activeUser.uid ||
        networkMembers.some((m) => m.networkId === n.id && m.userUid === activeUser.uid))
  );

  const userPublicCrews = crews.filter(
    (c) =>
      c.status === 'active' &&
      c.visibility === 'public' &&
      (c.ownerUid === activeUser.uid ||
        crewMembers.some((m) => m.crewId === c.id && m.userUid === activeUser.uid))
  );

  const handleToggleFollow = async () => {
    if (busyFollow || isSelf || isBlocked) return;
    setBusyFollow(true);
    setErrorMsg('');
    setFeedback('');
    try {
      if (effectiveIsFollowing) {
        await unfollowEntity(me, { type: 'user', user: activeUser });
        setLiveIsFollowing(false);
        setFeedback(`Unfollowed ${activeUser.name}.`);
      } else {
        await followEntity(me, { type: 'user', user: activeUser });
        setLiveIsFollowing(true);
        setFeedback(`Now following ${activeUser.name}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update follow status.');
    } finally {
      setBusyFollow(false);
    }
  };

  const openFollowersDrawer = async (mode: 'followers' | 'following') => {
    if (restrictedPrivate) return;
    setFollowDrawer(mode);
    setLoadingFollowList(true);
    try {
      const data = await fetchUserFollowersAndFollowing(activeUser.uid);
      setFollowersList(data.followers);
      setFollowingList(data.following);
    } catch {
      setFollowersList([]);
      setFollowingList([]);
    } finally {
      setLoadingFollowList(false);
    }
  };

  const handleCopyTonightId = async () => {
    const code = activeUser.tonightId || '';
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleBlock = async () => {
    await blockUserAccount(me.uid, activeUser.uid, myPrivate?.blockedUserIds || []);
    setFeedback(`${activeUser.name} blocked.`);
    window.setTimeout(onClose, 900);
  };

  const handleReport = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitSafetyReport(me.uid, activeUser.uid, 'user', activeUser.uid, reportReason, '');
    setReportOpen(false);
    setFeedback('Safety report submitted.');
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-2 sm:p-6">
      <div className="max-w-lg w-full max-h-[92vh] overflow-y-auto rounded-[28px] bg-[#0B0812] border border-violet-500/30 shadow-2xl">
        {/* Top Controls */}
        <div className="sticky top-0 z-20 px-4 py-3 bg-[#0B0812]/95 backdrop-blur-md border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {activeUser.tonightId && (
              <button
                type="button"
                onClick={handleCopyTonightId}
                className="min-h-[34px] px-2.5 sm:px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono-tabular font-semibold text-amber-300 flex items-center gap-1.5 cursor-pointer"
              >
                <span className="truncate">{activeUser.tonightId}</span>
                {copiedId ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
            )}
            {activeUser.isPrivateProfile && (
              <span className="text-[11px] font-medium text-zinc-400 flex items-center gap-1 shrink-0">
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Private</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isSelf && !isBlocked && (
              <button
                type="button"
                disabled={busyFollow}
                onClick={handleToggleFollow}
                className={`min-h-[36px] px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60 ${
                  effectiveIsFollowing
                    ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
                    : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
                }`}
              >
                {effectiveIsFollowing ? (
                  <>
                    <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{busyFollow ? 'Updating...' : 'Following'}</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>{busyFollow ? 'Following...' : 'Follow'}</span>
                  </>
                )}
              </button>
            )}
            {activeUser.tonightId && (
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="w-9 h-9 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-200 flex items-center justify-center cursor-pointer"
                aria-label="Share profile"
              >
                <QrCode className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/15 text-white flex items-center justify-center cursor-pointer"
              aria-label="Close profile"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {isBlocked ? (
          <div className="p-8 text-center space-y-3">
            <Ban className="w-8 h-8 text-rose-400 mx-auto" />
            <h3 className="text-lg font-display font-bold text-white">Profile Unavailable</h3>
            <p className="text-xs text-zinc-400">
              Interaction is disabled because a safety block is active between these accounts.
            </p>
          </div>
        ) : (
          <div className="p-4 sm:p-5 space-y-4">
            {feedback && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/25 p-3 text-xs text-emerald-300">
                {feedback}
              </div>
            )}
            {errorMsg && (
              <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 p-3 text-xs text-rose-300">
                {errorMsg}
              </div>
            )}

            {/* Bumble-Style Full Portrait Frame (zero text clutter over center/face!) */}
            <div className="relative rounded-[24px] overflow-hidden bg-[#140F21] border border-white/10">
              <div className="relative aspect-[4/4.3] sm:aspect-[3/4] max-h-[46vh] sm:max-h-none w-full bg-[#120D1E]">
                {activePhoto ? (
                  <img
                    src={activePhoto}
                    alt={activeUser.name}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center font-display font-bold text-6xl text-violet-300 bg-gradient-to-br from-violet-900/40 to-amber-900/20">
                    {activeUser.name.slice(0, 1).toUpperCase()}
                  </div>
                )}

                {gallery.length > 1 && (
                  <>
                    <div className="absolute top-3 inset-x-3 flex gap-1.5 z-10">
                      {gallery.map((_, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setPhotoIdx(idx)}
                          aria-label={`Photo ${idx + 1}`}
                          className={`h-1 flex-1 rounded-full cursor-pointer transition-colors ${
                            idx === photoIdx ? 'bg-[#FACC15]' : 'bg-white/30'
                          }`}
                        />
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPhotoIdx((p) => (p - 1 + gallery.length) % gallery.length)}
                      className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                      aria-label="Previous photo"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setPhotoIdx((p) => (p + 1) % gallery.length)}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-black/50 text-white flex items-center justify-center cursor-pointer"
                      aria-label="Next photo"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </>
                )}
              </div>

              {/* Clean Stepped Editorial Identity Strip Below Image Edge */}
              <div className="p-4 sm:p-5 bg-gradient-to-b from-[#130E1F] to-[#0D0A15] border-t border-white/10 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl sm:text-2xl font-display font-bold text-white tracking-tight truncate">
                        {activeUser.name}, {activeUser.age}
                      </h2>
                      {activeUser.isVerified && <ShieldCheck className="w-5 h-5 text-[#FACC15] shrink-0" />}
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5 truncate">
                      {activeUser.username ? `@${activeUser.username} · ` : ''}
                      {activeUser.gender} · {activeUser.city} · {activeUser.crewMode}
                    </p>
                  </div>

                  {!isSelf && (
                    <button
                      type="button"
                      disabled={busyFollow}
                      onClick={handleToggleFollow}
                      className={`min-h-[42px] px-4 rounded-2xl text-xs font-bold flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-60 ${
                        effectiveIsFollowing
                          ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
                          : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
                      }`}
                    >
                      {effectiveIsFollowing ? (
                        <>
                          <UserCheck className="w-4 h-4 text-emerald-400" />
                          <span>Following</span>
                        </>
                      ) : (
                        <>
                          <UserPlus className="w-4 h-4" />
                          <span>Follow</span>
                        </>
                      )}
                    </button>
                  )}
                </div>

                {/* Follower & Following Counters */}
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <button
                    type="button"
                    disabled={restrictedPrivate}
                    onClick={() => openFollowersDrawer('followers')}
                    className="rounded-2xl bg-[#07050C] border border-white/10 py-2.5 px-3 text-center hover:border-violet-500/40 cursor-pointer disabled:opacity-60"
                  >
                    <p className="text-base font-display font-bold text-white font-mono-tabular">
                      {activeUser.followerCount ?? 0}
                    </p>
                    <p className="text-[11px] text-zinc-400">Followers</p>
                  </button>
                  <button
                    type="button"
                    disabled={restrictedPrivate}
                    onClick={() => openFollowersDrawer('following')}
                    className="rounded-2xl bg-[#07050C] border border-white/10 py-2.5 px-3 text-center hover:border-violet-500/40 cursor-pointer disabled:opacity-60"
                  >
                    <p className="text-base font-display font-bold text-white font-mono-tabular">
                      {activeUser.followingCount ?? 0}
                    </p>
                    <p className="text-[11px] text-zinc-400">Following</p>
                  </button>
                  <div className="rounded-2xl bg-[#07050C] border border-white/10 py-2.5 px-3 text-center">
                    <p className="text-base font-display font-bold text-violet-300 font-mono-tabular">
                      {activeUser.showAura ? activeUser.auraScore : '—'}
                    </p>
                    <p className="text-[11px] text-zinc-400">Aura</p>
                  </div>
                </div>
              </div>
            </div>

            {restrictedPrivate ? (
              <div className="rounded-2xl bg-[#100D18] border border-white/10 p-5 text-center space-y-2">
                <Lock className="w-6 h-6 text-zinc-400 mx-auto" />
                <p className="text-sm font-semibold text-white">This profile is private</p>
                <p className="text-xs text-zinc-400">
                  Follow {activeUser.name} to view their nightlife bio, destination, and public network affiliations.
                </p>
              </div>
            ) : (
              <>
                {activeUser.bio && (
                  <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                      About
                    </p>
                    <p className="text-sm text-zinc-200 leading-relaxed">{activeUser.bio}</p>
                  </div>
                )}

                <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#FACC15]" />
                      <span>Vibe</span>
                    </span>
                    <span className="font-semibold text-white">{activeUser.nightlifeVibe}</span>
                  </div>
                  {activeUser.selectedClubName && (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-violet-400" />
                        <span>Tonight&apos;s Club</span>
                      </span>
                      <span className="font-semibold text-violet-300">{activeUser.selectedClubName}</span>
                    </div>
                  )}
                  {activeUser.musicPreferences.length > 0 && (
                    <div className="pt-2 border-t border-white/10 flex items-start gap-2 text-xs">
                      <Music className="w-3.5 h-3.5 text-violet-400 shrink-0 mt-0.5" />
                      <p className="text-zinc-300">{activeUser.musicPreferences.join(' · ')}</p>
                    </div>
                  )}
                </div>

                {/* Public Networks & Crews */}
                {(userPublicNetworks.length > 0 || userPublicCrews.length > 0) && (
                  <div className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-3">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-violet-400" />
                      <span>Networks & Crews</span>
                    </p>
                    <div className="space-y-2">
                      {userPublicNetworks.map((net) => (
                        <button
                          key={net.id}
                          type="button"
                          onClick={() => {
                            onOpenNetwork(net);
                            onClose();
                          }}
                          className="w-full rounded-xl bg-[#07050C] hover:bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-9 h-9 rounded-full overflow-hidden bg-violet-950 shrink-0">
                              {getSafeImageSrc(net.avatarImage) ? (
                                <img
                                  src={getSafeImageSrc(net.avatarImage)}
                                  alt={net.name}
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center text-xs font-bold text-violet-300">
                                  {net.name.slice(0, 1)}
                                </div>
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">{net.name}</p>
                              <p className="text-[11px] text-zinc-400 font-mono-tabular">
                                {net.netId} · {net.memberCount} members
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-violet-300 shrink-0">
                            Open
                          </span>
                        </button>
                      ))}

                      {userPublicCrews.map((crew) => (
                        <button
                          key={crew.id}
                          type="button"
                          onClick={() => {
                            onOpenCrew(crew);
                            onClose();
                          }}
                          className="w-full rounded-xl bg-[#07050C] hover:bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Users className="w-4 h-4 text-[#FACC15] shrink-0" />
                            <div className="min-w-0">
                              <p className="text-xs font-semibold text-white truncate">{crew.name}</p>
                              <p className="text-[11px] text-zinc-400 font-mono-tabular">
                                {crew.crewId} · {crew.networkName}
                              </p>
                            </div>
                          </div>
                          <span className="text-[11px] font-semibold text-[#FACC15] shrink-0">
                            Crew
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Followers / Following Inline Drawer */}
                {followDrawer && (
                  <div className="rounded-2xl bg-[#100D18] border border-violet-500/30 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold uppercase tracking-wider text-white">
                        {followDrawer === 'followers' ? 'Followers' : 'Following'}
                      </p>
                      <button
                        type="button"
                        onClick={() => setFollowDrawer(null)}
                        className="text-xs text-zinc-400 hover:text-white cursor-pointer"
                      >
                        Close
                      </button>
                    </div>
                    {loadingFollowList ? (
                      <p className="text-xs text-zinc-400">Loading...</p>
                    ) : (
                      <div className="space-y-2 max-h-48 overflow-y-auto">
                        {(followDrawer === 'followers' ? followersList : followingList).length ===
                        0 ? (
                          <p className="text-xs text-zinc-500">No entries yet.</p>
                        ) : (
                          (followDrawer === 'followers' ? followersList : followingList).map(
                            (row) => {
                              const label =
                                followDrawer === 'followers' ? row.followerName : row.targetName;
                              const code =
                                followDrawer === 'followers'
                                  ? row.followerTonightId
                                  : row.targetCode;
                              const pic =
                                followDrawer === 'followers' ? row.followerPhotoUrl : '';
                              const targetPersonUid =
                                followDrawer === 'followers'
                                  ? row.followerUid
                                  : row.targetType === 'user'
                                    ? row.targetId
                                    : null;
                              const handleOpenRow = () => {
                                if (targetPersonUid && onSelectUser) {
                                  const known = allUsersById[targetPersonUid];
                                  onSelectUser(
                                    known || {
                                      uid: targetPersonUid,
                                      tonightId: code || '',
                                      username: '',
                                      name: label || 'Member',
                                      age: 21,
                                      gender: 'Other',
                                      city: activeUser.city,
                                      bio: '',
                                      musicPreferences: [],
                                      nightlifeVibe: 'Nightlife',
                                      crewMode: 'Solo',
                                      nightlifeStatus: 'Going Out Tonight',
                                      selectedClubId: '',
                                      selectedClubName: '',
                                      primaryPhotoId: '',
                                      primaryPhotoUrl: pic || '',
                                      auraScore: 0,
                                      auraBadges: [],
                                      isVerified: false,
                                      isFeatured: false,
                                      accountStatus: 'active',
                                      showAura: false,
                                      discoverable: true,
                                      isPrivateProfile: false,
                                      followerCount: 0,
                                      followingCount: 0,
                                      referralCode: '',
                                      referredByCode: '',
                                      createdAt: me.createdAt,
                                      updatedAt: me.updatedAt,
                                    }
                                  );
                                } else if (followDrawer === 'following' && row.targetType === 'network') {
                                  const net = networks.find((n) => n.id === row.targetId);
                                  if (net) {
                                    onOpenNetwork(net);
                                    onClose();
                                  }
                                } else if (followDrawer === 'following' && row.targetType === 'crew') {
                                  const crew = crews.find((c) => c.id === row.targetId);
                                  if (crew) {
                                    onOpenCrew(crew);
                                    onClose();
                                  }
                                }
                              };
                              return (
                                <button
                                  key={row.id}
                                  type="button"
                                  onClick={handleOpenRow}
                                  className="w-full text-left rounded-xl bg-[#07050C] hover:bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs cursor-pointer"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    {getSafeImageSrc(pic) && (
                                      <img
                                        src={getSafeImageSrc(pic)}
                                        alt={label}
                                        className="w-7 h-7 rounded-full object-cover shrink-0"
                                      />
                                    )}
                                    <div className="min-w-0">
                                      <p className="font-semibold text-white truncate">{label}</p>
                                      {code && (
                                        <p className="text-[10px] font-mono-tabular text-zinc-400">
                                          {code}
                                        </p>
                                      )}
                                    </div>
                                  </div>
                                  <span className="text-[10px] uppercase text-violet-300 shrink-0">
                                    {followDrawer === 'followers' ? 'Open' : row.targetType}
                                  </span>
                                </button>
                              );
                            }
                          )
                        )}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* Safety Block / Report */}
            {!isSelf && (
              <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setReportOpen((v) => !v)}
                  className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs text-zinc-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Flag className="w-3.5 h-3.5 text-amber-400" />
                  <span>Report</span>
                </button>
                <button
                  type="button"
                  onClick={handleBlock}
                  className="min-h-[38px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-300 flex items-center gap-1.5 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Block User</span>
                </button>
              </div>
            )}

            {reportOpen && (
              <form
                onSubmit={handleReport}
                className="rounded-2xl bg-[#100D18] border border-amber-500/25 p-4 space-y-3 text-xs"
              >
                <p className="font-semibold text-white">Report {activeUser.name}</p>
                <select
                  value={reportReason}
                  onChange={(e) => setReportReason(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                >
                  <option value="Inappropriate behaviour">Inappropriate behaviour</option>
                  <option value="Fake profile or impersonation">Fake profile or impersonation</option>
                  <option value="Harassment or spam">Harassment or spam</option>
                  <option value="Safety concern">Safety concern</option>
                </select>
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="min-h-[38px] px-4 rounded-xl bg-amber-500 text-black font-bold cursor-pointer"
                  >
                    Submit Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportOpen(false)}
                    className="min-h-[38px] px-3 rounded-xl bg-white/5 text-zinc-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>

      {activeUser.tonightId && (
        <QrShareModal
          open={shareOpen}
          entityType="profile"
          code={activeUser.tonightId}
          title={activeUser.name}
          subtitle={activeUser.city}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  );
};
