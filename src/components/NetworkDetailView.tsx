import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Camera,
  Check,
  Clock,
  Copy,
  Flag,
  Globe,
  Grid,
  ImagePlus,
  List,
  Lock,
  Plus,
  QrCode,
  Settings,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  Crew,
  CrewMember,
  EntityVisibility,
  FollowRecord,
  JoinRequest,
  Network,
  NetworkMember,
  UserProfile,
} from '../types';
import { compressImageFile, getSafeImageSrc } from '../lib/imageUtils';
import { submitSafetyReport } from '../lib/nightlifeService';
import {
  approveJoinRequest,
  cancelJoinRequest,
  createCrew,
  declineJoinRequest,
  deleteNetworkCompletely,
  fetchEntityFollowers,
  followEntity,
  removeOrLeaveNetworkMember,
  requestToJoinEntity,
  unfollowEntity,
  updateNetworkDetails,
} from '../lib/networkService';
import { QrShareModal } from './QrShareModal';

interface NetworkDetailViewProps {
  me: UserProfile;
  network: Network;
  allUsersById: Record<string, UserProfile>;
  crews: Crew[];
  networkMembers: NetworkMember[];
  crewMembers: CrewMember[];
  follows: FollowRecord[];
  joinRequests: JoinRequest[];
  blockedUids: Set<string>;
  isAdmin: boolean;
  onBack: () => void;
  onOpenUser: (user: UserProfile) => void;
  onOpenCrew: (crew: Crew) => void;
}

export const NetworkDetailView: React.FC<NetworkDetailViewProps> = ({
  me,
  network,
  allUsersById,
  crews,
  networkMembers,
  crewMembers,
  follows,
  joinRequests,
  blockedUids,
  isAdmin,
  onBack,
  onOpenUser,
  onOpenCrew,
}) => {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showAllMembers, setShowAllMembers] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [showFollowersModal, setShowFollowersModal] = useState(false);
  const [loadedFollowers, setLoadedFollowers] = useState<FollowRecord[] | null>(null);
  const [showManageModal, setShowManageModal] = useState(false);
  const [manageTab, setManageTab] = useState<'requests' | 'crews' | 'members' | 'edit'>('requests');
  const [showCreateCrew, setShowCreateCrew] = useState(false);
  const [showJoinPrompt, setShowJoinPrompt] = useState(false);
  const [joinMessage, setJoinMessage] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Inappropriate content or spam');
  const [busyAction, setBusyAction] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Edit Network Form State
  const [editName, setEditName] = useState(network.name);
  const [editCity, setEditCity] = useState(network.city);
  const [editDesc, setEditDesc] = useState(network.description);
  const [editVisibility, setEditVisibility] = useState<EntityVisibility>(network.visibility);
  const [editCover, setEditCover] = useState(network.coverImage);
  const [editAvatar, setEditAvatar] = useState(network.avatarImage);
  const editCoverRef = useRef<HTMLInputElement | null>(null);
  const editAvatarRef = useRef<HTMLInputElement | null>(null);
  const heroCoverRef = useRef<HTMLInputElement | null>(null);
  const heroAvatarRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditName(network.name);
    setEditCity(network.city);
    setEditDesc(network.description);
    setEditVisibility(network.visibility);
    setEditCover(network.coverImage);
    setEditAvatar(network.avatarImage);
  }, [
    network.id,
    network.name,
    network.city,
    network.description,
    network.visibility,
    network.coverImage,
    network.avatarImage,
  ]);

  // Create Crew State
  const [crewName, setCrewName] = useState('');
  const [crewDesc, setCrewDesc] = useState('');
  const [crewVisibility, setCrewVisibility] = useState<EntityVisibility>('public');
  const [crewCover, setCrewCover] = useState('');
  const [crewAvatar, setCrewAvatar] = useState('');
  const crewCoverRef = useRef<HTMLInputElement | null>(null);
  const crewAvatarRef = useRef<HTMLInputElement | null>(null);

  const isOwner = network.ownerUid === me.uid;
  const approvedNetworkMembers = useMemo(
    () =>
      networkMembers.filter(
        (m) =>
          m.networkId === network.id &&
          m.status === 'approved' &&
          !blockedUids.has(m.userUid)
      ),
    [networkMembers, network.id, blockedUids]
  );

  const myMembership = approvedNetworkMembers.find((m) => m.userUid === me.uid) || null;
  const isMember = isOwner || Boolean(myMembership);
  const canViewCrowd =
    network.visibility === 'public' || isOwner || isMember || isAdmin;

  const isFollowing = follows.some(
    (f) =>
      f.followerUid === me.uid &&
      f.targetType === 'network' &&
      f.targetId === network.id
  );

  const networkFollowers = useMemo(() => {
    const source = loadedFollowers !== null ? loadedFollowers : follows;
    return source.filter(
      (f) =>
        f.targetType === 'network' &&
        f.targetId === network.id &&
        !blockedUids.has(f.followerUid)
    );
  }, [loadedFollowers, follows, network.id, blockedUids]);

  const openFollowersModal = async () => {
    setShowFollowersModal(true);
    try {
      const list = await fetchEntityFollowers('network', network.id);
      setLoadedFollowers(list);
    } catch {
      // Fall back to locally cached follows
    }
  };

  const myJoinRequest = joinRequests.find(
    (r) =>
      r.targetType === 'network' &&
      r.targetId === network.id &&
      r.applicantUid === me.uid
  );

  const pendingRequests = useMemo(
    () =>
      joinRequests.filter(
        (r) =>
          r.targetType === 'network' &&
          r.targetId === network.id &&
          r.status === 'pending' &&
          !blockedUids.has(r.applicantUid)
      ),
    [joinRequests, network.id, blockedUids]
  );

  const networkCrews = useMemo(
    () =>
      crews.filter(
        (c) =>
          c.networkId === network.id &&
          c.status === 'active' &&
          (c.visibility === 'public' ||
            c.ownerUid === me.uid ||
            c.adminUids.includes(me.uid) ||
            crewMembers.some((cm) => cm.crewId === c.id && cm.userUid === me.uid) ||
            isAdmin)
      ),
    [crews, network.id, me.uid, crewMembers, isAdmin]
  );

  // Organize ONLY approved members into crew clusters + unaffiliated crowd cluster
  const { crewClusters, generalMembers } = useMemo(() => {
    const approvedByUid = new Map<string, NetworkMember>();
    approvedNetworkMembers.forEach((m) => approvedByUid.set(m.userUid, m));

    const assignedToAnyCrew = new Set<string>();
    const clusters = networkCrews.map((crew) => {
      const membersInCrew = crewMembers
        .filter(
          (cm) =>
            cm.crewId === crew.id &&
            cm.status === 'approved' &&
            !blockedUids.has(cm.userUid)
        )
        .map((cm) => {
          assignedToAnyCrew.add(cm.userUid);
          const profile = allUsersById[cm.userUid];
          return {
            uid: cm.userUid,
            name: profile?.name || cm.userName,
            tonightId: profile?.tonightId || cm.userTonightId,
            photoUrl: profile?.primaryPhotoUrl || cm.userPhotoUrl,
            role: cm.role,
            profile,
          };
        });
      return {
        crew,
        members: membersInCrew,
      };
    });

    const unaffiliated = approvedNetworkMembers
      .filter((m) => !assignedToAnyCrew.has(m.userUid))
      .map((m) => {
        const profile = allUsersById[m.userUid];
        return {
          uid: m.userUid,
          name: profile?.name || m.userName,
          tonightId: profile?.tonightId || m.userTonightId,
          photoUrl: profile?.primaryPhotoUrl || m.userPhotoUrl,
          role: m.role,
          profile,
        };
      });

    return { crewClusters: clusters, generalMembers: unaffiliated };
  }, [approvedNetworkMembers, networkCrews, crewMembers, blockedUids, allUsersById]);

  const ownerUser = allUsersById[network.ownerUid] || null;
  const displayMemberCount = Math.max(network.memberCount || 0, approvedNetworkMembers.length);
  const displayFollowerCount = Math.max(network.followerCount || 0, networkFollowers.length);

  const openPersonByUid = (uid: string, fallbackName: string, fallbackPhoto: string, fallbackTid: string) => {
    const found = allUsersById[uid];
    if (found) {
      onOpenUser(found);
      return;
    }
    onOpenUser({
      uid,
      tonightId: fallbackTid,
      username: '',
      name: fallbackName,
      age: 21,
      gender: 'Other',
      city: network.city,
      bio: '',
      musicPreferences: [],
      nightlifeVibe: 'Nightlife',
      crewMode: 'Solo',
      nightlifeStatus: 'Going Out Tonight',
      selectedClubId: '',
      selectedClubName: '',
      primaryPhotoId: '',
      primaryPhotoUrl: fallbackPhoto,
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
    });
  };

  const handleCopyNetId = async () => {
    try {
      await navigator.clipboard.writeText(network.netId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleToggleFollow = async () => {
    setBusyAction(true);
    setErrorMsg('');
    try {
      if (isFollowing) {
        await unfollowEntity(me, { type: 'network', network });
      } else {
        await followEntity(me, { type: 'network', network });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update follow status.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRequestJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorMsg('');
    try {
      await requestToJoinEntity(me, { type: 'network', network }, joinMessage);
      setShowJoinPrompt(false);
      setJoinMessage('');
      setStatusMsg('Join request sent to the network owner.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to submit join request.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleCreateCrew = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorMsg('');
    try {
      const created = await createCrew(me, network, {
        name: crewName,
        description: crewDesc,
        coverImage: crewCover,
        avatarImage: crewAvatar,
        visibility: crewVisibility,
      });
      setCrewName('');
      setCrewDesc('');
      setCrewCover('');
      setCrewAvatar('');
      setShowCreateCrew(false);
      setStatusMsg(`Crew "${created.name}" (${created.crewId}) created.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to create crew.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveNetworkEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorMsg('');
    try {
      await updateNetworkDetails(network, {
        name: editName,
        description: editDesc,
        city: editCity,
        coverImage: editCover,
        avatarImage: editAvatar,
        visibility: editVisibility,
      });
      setStatusMsg('Network details updated.');
      setShowManageModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update network.');
    } finally {
      setBusyAction(false);
    }
  };

  const filteredModalMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    return approvedNetworkMembers.filter((m) => {
      if (!q) return true;
      return (
        m.userName.toLowerCase().includes(q) ||
        (m.userTonightId || '').toLowerCase().includes(q)
      );
    });
  }, [approvedNetworkMembers, memberSearch]);

  const coverSrc = getSafeImageSrc(network.coverImage);
  const avatarSrc = getSafeImageSrc(network.avatarImage);

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="min-h-[40px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Networks</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleCopyNetId}
            className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono-tabular font-semibold text-[#FACC15] flex items-center gap-1.5 cursor-pointer"
          >
            <span>{network.netId}</span>
            {copiedId ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
          >
            <QrCode className="w-4 h-4 text-violet-300" />
            <span className="hidden sm:inline">Share / QR</span>
          </button>
        </div>
      </div>

      {/* Network Hero Card */}
      <section className="rounded-[28px] overflow-hidden bg-[#100D18] border border-violet-500/25">
        <div className="relative h-44 sm:h-56 bg-gradient-to-br from-violet-950/70 via-[#150E26] to-[#0B0813]">
          {coverSrc && (
            <img
              src={coverSrc}
              alt={network.name}
              className="w-full h-full object-cover"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-[#100D18]/40 to-transparent" />
          {isOwner && (
            <>
              <input
                ref={heroCoverRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setBusyAction(true);
                  setErrorMsg('');
                  try {
                    const nextCover = await compressImageFile(file, 960);
                    await updateNetworkDetails(network, {
                      name: network.name,
                      description: network.description,
                      city: network.city,
                      coverImage: nextCover,
                      avatarImage: network.avatarImage || '',
                      visibility: network.visibility,
                    });
                    setStatusMsg('Network cover photo updated.');
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Unable to update cover photo.');
                  } finally {
                    setBusyAction(false);
                  }
                }}
              />
              <button
                type="button"
                disabled={busyAction}
                onClick={() => heroCoverRef.current?.click()}
                className="absolute top-3 right-3 z-10 min-h-[34px] px-3 rounded-xl bg-black/70 hover:bg-black/85 border border-white/15 text-[11px] font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 text-[#FACC15]" />
                <span>{coverSrc ? 'Change Cover' : 'Add Cover'}</span>
              </button>
            </>
          )}
        </div>

        <div className="px-5 sm:px-7 pb-6 -mt-12 relative z-10 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="flex items-end gap-4 min-w-0">
              <div className="relative shrink-0">
                <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-full overflow-hidden border-4 border-[#100D18] bg-[#181228] shadow-xl">
                  {avatarSrc ? (
                    <img
                      src={avatarSrc}
                      alt={network.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-display font-bold text-2xl text-violet-300">
                      {network.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
                {isOwner && (
                  <>
                    <input
                      ref={heroAvatarRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setBusyAction(true);
                        setErrorMsg('');
                        try {
                          const nextAvatar = await compressImageFile(file, 512);
                          await updateNetworkDetails(network, {
                            name: network.name,
                            description: network.description,
                            city: network.city,
                            coverImage: network.coverImage || '',
                            avatarImage: nextAvatar,
                            visibility: network.visibility,
                          });
                          setStatusMsg('Network avatar updated.');
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Unable to update avatar.');
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={() => heroAvatarRef.current?.click()}
                      className="absolute -bottom-0.5 -right-0.5 w-8 h-8 rounded-full bg-[#FACC15] hover:bg-[#EAB308] border-2 border-[#100D18] text-black flex items-center justify-center shadow-lg cursor-pointer"
                      aria-label="Upload Network Avatar"
                      title="Upload Network Avatar"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>

              <div className="min-w-0 space-y-1 pb-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-2xl sm:text-3xl font-display font-bold text-white tracking-tight truncate">
                    {network.name}
                  </h1>
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-300 flex items-center gap-1">
                    {network.visibility === 'private' ? (
                      <>
                        <Lock className="w-3.5 h-3.5 text-amber-300" />
                        <span>Private</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Public</span>
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {network.city} · <span className="font-mono-tabular text-zinc-300">{network.netId}</span>
                </p>
              </div>
            </div>

            {/* Separate Follow + Join / Manage Actions */}
            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={busyAction}
                onClick={handleToggleFollow}
                className={`min-h-[42px] px-4 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  isFollowing
                    ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
                    : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
                }`}
              >
                {isFollowing ? (
                  <>
                    <UserCheck className="w-4 h-4 text-emerald-400" />
                    <span>Following</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-4 h-4" />
                    <span>Follow Network</span>
                  </>
                )}
              </button>

              {isOwner ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setCrewName('');
                      setCrewDesc('');
                      setCrewCover('');
                      setCrewAvatar('');
                      setShowCreateCrew(true);
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create Crew</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setManageTab(pendingRequests.length > 0 ? 'requests' : 'edit');
                      setShowManageModal(true);
                    }}
                    className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Settings className="w-4 h-4" />
                    <span>Manage</span>
                    {pendingRequests.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-black text-[10px] font-mono-tabular font-bold">
                        {pendingRequests.length}
                      </span>
                    )}
                  </button>
                </>
              ) : isMember && myMembership ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      await removeOrLeaveNetworkMember(myMembership, network);
                      setStatusMsg(`You left ${network.name}.`);
                    } catch (err) {
                      setErrorMsg(err instanceof Error ? err.message : 'Unable to leave network.');
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <UserMinus className="w-4 h-4" />
                  <span>Leave Network</span>
                </button>
              ) : myJoinRequest?.status === 'pending' ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      await cancelJoinRequest(myJoinRequest);
                      setStatusMsg('Join request cancelled.');
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Clock className="w-4 h-4" />
                  <span>Cancel Request</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowJoinPrompt((v) => !v)}
                  className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Request to Join
                </button>
              )}
            </div>
          </div>

          {network.description && (
            <p className="text-sm text-zinc-300 leading-relaxed max-w-3xl">
              {network.description}
            </p>
          )}

          {/* Owner Identity + Metrics Strip */}
          <div className="grid sm:grid-cols-4 gap-3 pt-1">
            <button
              type="button"
              onClick={() =>
                openPersonByUid(
                  network.ownerUid,
                  ownerUser?.name || network.ownerName,
                  ownerUser?.primaryPhotoUrl || network.ownerPhotoUrl,
                  ownerUser?.tonightId || network.ownerTonightId
                )
              }
              className="sm:col-span-2 rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-500/35 px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0">
                  {getSafeImageSrc(ownerUser?.primaryPhotoUrl || network.ownerPhotoUrl) ? (
                    <img
                      src={getSafeImageSrc(ownerUser?.primaryPhotoUrl || network.ownerPhotoUrl)}
                      alt={network.ownerName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-sm font-bold text-violet-300">
                      {(ownerUser?.name || network.ownerName).slice(0, 1)}
                    </div>
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] uppercase tracking-wider text-zinc-400">
                    Network Owner
                  </p>
                  <p className="text-xs font-bold text-white truncate">
                    {ownerUser?.name || network.ownerName}
                  </p>
                </div>
              </div>
              <span className="text-[11px] font-mono-tabular text-amber-300 shrink-0">
                {ownerUser?.tonightId || network.ownerTonightId || 'Owner'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => canViewCrowd && setShowAllMembers(true)}
              className="rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-500/35 px-4 py-3 text-left cursor-pointer"
            >
              <p className="text-xl font-display font-bold text-white font-mono-tabular">
                {displayMemberCount}
              </p>
              <p className="text-[11px] text-zinc-400">Approved Members</p>
            </button>

            <button
              type="button"
              onClick={() => void openFollowersModal()}
              className="rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-500/35 px-4 py-3 text-left cursor-pointer"
            >
              <p className="text-xl font-display font-bold text-white font-mono-tabular">
                {displayFollowerCount}
              </p>
              <p className="text-[11px] text-zinc-400">Followers</p>
            </button>
          </div>

          {/* Join Request Inline Form */}
          {showJoinPrompt && !isMember && !isOwner && (
            <form
              onSubmit={handleRequestJoin}
              className="rounded-2xl bg-[#07050C] border border-violet-500/35 p-4 space-y-3"
            >
              <p className="text-xs font-semibold text-white">
                Request membership in {network.name}
              </p>
              <input
                value={joinMessage}
                onChange={(e) => setJoinMessage(e.target.value)}
                maxLength={240}
                placeholder="Optional note to owner (e.g. Regular at Friday techno nights)"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
              />
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busyAction}
                  className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Send Join Request
                </button>
                <button
                  type="button"
                  onClick={() => setShowJoinPrompt(false)}
                  className="min-h-[38px] px-3 rounded-xl bg-white/5 text-zinc-300 text-xs cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {!isOwner && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setReportOpen((v) => !v)}
                className="text-[11px] text-zinc-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
              >
                <Flag className="w-3 h-3" />
                <span>Report Network</span>
              </button>
            </div>
          )}

          {reportOpen && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await submitSafetyReport(
                  me.uid,
                  network.ownerUid,
                  'network',
                  network.id,
                  reportReason,
                  `${network.name} (${network.netId})`
                );
                setReportOpen(false);
                setStatusMsg('Network safety report submitted to TONIGHT moderation.');
              }}
              className="rounded-2xl bg-[#07050C] border border-amber-500/30 p-4 space-y-3 text-xs"
            >
              <p className="font-semibold text-white">Report {network.name}</p>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
              >
                <option value="Inappropriate content or spam">Inappropriate content or spam</option>
                <option value="Impersonation or fake community">Impersonation or fake community</option>
                <option value="Harassment or unsafe behaviour">Harassment or unsafe behaviour</option>
              </select>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="min-h-[36px] px-4 rounded-xl bg-amber-500 text-black font-bold cursor-pointer"
                >
                  Submit
                </button>
                <button
                  type="button"
                  onClick={() => setReportOpen(false)}
                  className="min-h-[36px] px-3 rounded-xl bg-white/5 text-zinc-300 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </section>

      {statusMsg && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 px-4 py-3 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 px-4 py-3 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* Signature Interactive Crowd Circle Grid */}
      <section className="rounded-[28px] bg-[#100D18] border border-violet-500/20 p-5 sm:p-7 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-display font-bold text-white">
              The Crowd Circle Grid
            </h2>
            <p className="text-xs text-zinc-400">
              Approved members organised into crew clusters. Followers & pending applicants are kept separate.
            </p>
          </div>

          {canViewCrowd && (
            <div className="flex items-center gap-2 self-start sm:self-auto">
              <div className="inline-flex rounded-xl bg-[#07050C] border border-white/10 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    viewMode === 'grid' ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <Grid className="w-3.5 h-3.5" />
                  <span>Circles</span>
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('list')}
                  className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                    viewMode === 'list' ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <List className="w-3.5 h-3.5" />
                  <span>List</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowAllMembers(true)}
                className="min-h-[38px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white cursor-pointer"
              >
                View All ({approvedNetworkMembers.length})
              </button>
            </div>
          )}
        </div>

        {!canViewCrowd ? (
          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-8 text-center space-y-3">
            <Lock className="w-8 h-8 text-amber-300 mx-auto" />
            <h3 className="text-base font-display font-bold text-white">Private Crowd Directory</h3>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              Only approved members of {network.name} can inspect member circles and private crews. Submit a join request to request access.
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="space-y-6">
            {/* Crew Clusters */}
            {crewClusters.map(({ crew, members }) => (
              <div
                key={crew.id}
                className="rounded-3xl bg-[#08060F] border border-violet-500/20 p-4 sm:p-5 space-y-4"
              >
                <button
                  type="button"
                  onClick={() => onOpenCrew(crew)}
                  className="w-full flex items-center justify-between gap-3 text-left group cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-full overflow-hidden border border-violet-500/40 bg-violet-950 shrink-0">
                      {getSafeImageSrc(crew.avatarImage) ? (
                        <img
                          src={getSafeImageSrc(crew.avatarImage)}
                          alt={crew.name}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-sm font-bold text-violet-300">
                          {crew.name.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <h3 className="text-base font-display font-bold text-white group-hover:text-[#FACC15] transition-colors truncate">
                          {crew.name}
                        </h3>
                        {crew.visibility === 'private' && (
                          <Lock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-400 font-mono-tabular">
                        {crew.crewId} · {Math.max(crew.memberCount, members.length)} crew members
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-violet-300 group-hover:text-white shrink-0">
                    Open Crew →
                  </span>
                </button>

                {members.length === 0 ? (
                  <p className="text-xs text-zinc-500">No visible approved members in this crew yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-4 sm:gap-5">
                    {members.slice(0, 24).map((m) => {
                      const img = getSafeImageSrc(m.photoUrl);
                      return (
                        <button
                          key={m.uid}
                          type="button"
                          onClick={() => openPersonByUid(m.uid, m.name, m.photoUrl, m.tonightId)}
                          className="group flex flex-col items-center gap-1.5 w-16 sm:w-[72px] cursor-pointer"
                        >
                          <div
                            className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden p-0.5 transition-transform duration-150 group-hover:scale-105 ${
                              m.role === 'owner'
                                ? 'bg-[#FACC15]'
                                : m.role === 'admin'
                                  ? 'bg-violet-500'
                                  : 'bg-white/20'
                            }`}
                          >
                            <div className="w-full h-full rounded-full overflow-hidden bg-[#120D1E]">
                              {img ? (
                                <img
                                  src={img}
                                  alt={m.name}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <div className="w-full h-full flex items-center justify-center font-display font-bold text-lg text-violet-300">
                                  {m.name.slice(0, 1).toUpperCase()}
                                </div>
                              )}
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-zinc-200 truncate w-full text-center">
                            {m.name.split(' ')[0]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}

            {/* Unaffiliated / General Approved Members Cluster */}
            {generalMembers.length > 0 && (
              <div className="rounded-3xl bg-[#08060F] border border-white/10 p-4 sm:p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-display font-bold text-white">
                      {crewClusters.length > 0 ? 'General Network Crowd' : 'Approved Network Members'}
                    </h3>
                    <p className="text-[11px] text-zinc-400 font-mono-tabular">
                      {generalMembers.length} {generalMembers.length === 1 ? 'member' : 'members'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 sm:gap-5">
                  {generalMembers.slice(0, 36).map((m) => {
                    const img = getSafeImageSrc(m.photoUrl);
                    return (
                      <button
                        key={m.uid}
                        type="button"
                        onClick={() => openPersonByUid(m.uid, m.name, m.photoUrl, m.tonightId)}
                        className="group flex flex-col items-center gap-1.5 w-16 sm:w-[72px] cursor-pointer"
                      >
                        <div
                          className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden p-0.5 transition-transform duration-150 group-hover:scale-105 ${
                            m.role === 'owner'
                              ? 'bg-[#FACC15]'
                              : m.role === 'admin'
                                ? 'bg-violet-500'
                                : 'bg-white/20'
                          }`}
                        >
                          <div className="w-full h-full rounded-full overflow-hidden bg-[#120D1E]">
                            {img ? (
                              <img
                                src={img}
                                alt={m.name}
                                loading="lazy"
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center font-display font-bold text-lg text-violet-300">
                                {m.name.slice(0, 1).toUpperCase()}
                              </div>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] font-medium text-zinc-200 truncate w-full text-center">
                          {m.name.split(' ')[0]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {crewClusters.length === 0 && generalMembers.length === 0 && (
              <p className="text-xs text-zinc-400">
                No approved members visible yet.
              </p>
            )}
          </div>
        ) : (
          /* List Alternative */
          <div className="space-y-2.5">
            {approvedNetworkMembers.map((m) => {
              const profile = allUsersById[m.userUid];
              const photo = getSafeImageSrc(profile?.primaryPhotoUrl || m.userPhotoUrl);
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() =>
                    openPersonByUid(
                      m.userUid,
                      profile?.name || m.userName,
                      profile?.primaryPhotoUrl || m.userPhotoUrl,
                      profile?.tonightId || m.userTonightId
                    )
                  }
                  className="w-full rounded-2xl bg-[#07050C] hover:bg-white/5 border border-white/10 px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-full overflow-hidden bg-violet-950 shrink-0">
                      {photo ? (
                        <img
                          src={photo}
                          alt={profile?.name || m.userName}
                          loading="lazy"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-bold text-sm text-violet-300">
                          {(profile?.name || m.userName).slice(0, 1)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white truncate">
                        {profile?.name || m.userName}
                      </p>
                      <p className="text-[11px] text-zinc-400 font-mono-tabular">
                        {profile?.tonightId || m.userTonightId || 'Member'} · {m.role.toUpperCase()}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-violet-300 shrink-0">
                    Profile →
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* View All Approved Members Modal */}
      {showAllMembers && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-lg w-full max-h-[85vh] flex flex-col rounded-3xl bg-[#100D18] border border-violet-500/30 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-white">
                Approved Members ({approvedNetworkMembers.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowAllMembers(false)}
                className="w-9 h-9 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              value={memberSearch}
              onChange={(e) => setMemberSearch(e.target.value)}
              placeholder="Search members by name or TON-XXXXXX..."
              className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
            />
            <div className="flex-1 overflow-y-auto space-y-2 pr-1">
              {filteredModalMembers.map((m) => {
                const profile = allUsersById[m.userUid];
                const img = getSafeImageSrc(profile?.primaryPhotoUrl || m.userPhotoUrl);
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setShowAllMembers(false);
                      openPersonByUid(
                        m.userUid,
                        profile?.name || m.userName,
                        profile?.primaryPhotoUrl || m.userPhotoUrl,
                        profile?.tonightId || m.userTonightId
                      );
                    }}
                    className="w-full rounded-xl bg-[#07050C] hover:bg-white/5 border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0">
                        {img ? (
                          <img src={img} alt={m.userName} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center text-xs font-bold text-violet-300">
                            {m.userName.slice(0, 1)}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">
                          {profile?.name || m.userName}
                        </p>
                        <p className="text-[11px] font-mono-tabular text-zinc-400">
                          {profile?.tonightId || m.userTonightId || m.role}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] uppercase text-violet-300 font-semibold">
                      {m.role}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Followers Modal */}
      {showFollowersModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full max-h-[80vh] flex flex-col rounded-3xl bg-[#100D18] border border-violet-500/30 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Network Followers ({networkFollowers.length})
              </h3>
              <button
                type="button"
                onClick={() => setShowFollowersModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-2">
              {networkFollowers.length === 0 ? (
                <p className="text-xs text-zinc-400">No followers yet.</p>
              ) : (
                networkFollowers.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => {
                      setShowFollowersModal(false);
                      openPersonByUid(
                        f.followerUid,
                        f.followerName,
                        f.followerPhotoUrl,
                        f.followerTonightId
                      );
                    }}
                    className="w-full rounded-xl bg-[#07050C] hover:bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {getSafeImageSrc(f.followerPhotoUrl) && (
                        <img
                          src={getSafeImageSrc(f.followerPhotoUrl)}
                          alt={f.followerName}
                          className="w-8 h-8 rounded-full object-cover shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{f.followerName}</p>
                        <p className="text-[10px] font-mono-tabular text-zinc-400">
                          {f.followerTonightId || 'TONIGHT Member'}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] text-violet-300">View</span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Owner Create Crew Modal */}
      {showCreateCrew && isOwner && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateCrew}
            className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-[#100D18] border border-violet-500/35 p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-display font-bold text-white">
                Create Crew in {network.name}
              </h3>
              <button
                type="button"
                onClick={() => setShowCreateCrew(false)}
                className="w-8 h-8 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-300">
                    Crew Avatar (Circle)
                  </span>
                  {crewAvatar && (
                    <button
                      type="button"
                      onClick={() => setCrewAvatar('')}
                      className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full overflow-hidden border border-violet-500/40 bg-[#140E22] shrink-0 flex items-center justify-center">
                    {crewAvatar ? (
                      <img src={crewAvatar} alt="Crew avatar preview" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-sm font-display font-bold text-violet-300">
                        {(crewName || 'C').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <input
                    ref={crewAvatarRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        setCrewAvatar(await compressImageFile(file, 512));
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Unable to process crew avatar.');
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => crewAvatarRef.current?.click()}
                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-violet-400" />
                    <span>{crewAvatar ? 'Change Avatar' : 'Upload Avatar'}</span>
                  </button>
                </div>
              </div>

              <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-300">
                    Crew Cover (Banner)
                  </span>
                  {crewCover && (
                    <button
                      type="button"
                      onClick={() => setCrewCover('')}
                      className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-20 h-12 rounded-xl overflow-hidden border border-white/15 bg-gradient-to-br from-violet-950/70 to-[#140E22] shrink-0 flex items-center justify-center">
                    {crewCover ? (
                      <img src={crewCover} alt="Crew cover preview" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-[10px] text-zinc-500">Banner</span>
                    )}
                  </div>
                  <input
                    ref={crewCoverRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      if (!file) return;
                      try {
                        setCrewCover(await compressImageFile(file, 960));
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Unable to process crew cover.');
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => crewCoverRef.current?.click()}
                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#FACC15]" />
                    <span>{crewCover ? 'Change Cover' : 'Upload Cover'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Crew Name *</label>
              <input
                value={crewName}
                onChange={(e) => setCrewName(e.target.value)}
                required
                maxLength={80}
                placeholder="e.g. Friday Afterhours Core"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Description</label>
              <textarea
                value={crewDesc}
                onChange={(e) => setCrewDesc(e.target.value)}
                rows={3}
                maxLength={400}
                placeholder="Describe this crew's music vibe, venue rituals, or squad focus..."
                className="w-full p-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Visibility</label>
              <select
                value={crewVisibility}
                onChange={(e) => setCrewVisibility(e.target.value as EntityVisibility)}
                className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                <option value="public">Public Crew</option>
                <option value="private">Private Crew</option>
              </select>
            </div>

            <button
              type="submit"
              disabled={busyAction}
              className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-sm cursor-pointer"
            >
              {busyAction ? 'Minting CREW ID...' : 'Create Crew'}
            </button>
          </form>
        </div>
      )}

      {/* Owner Management Dashboard Modal */}
      {showManageModal && isOwner && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6">
          <div className="max-w-2xl w-full max-h-[90vh] flex flex-col rounded-3xl bg-[#100D18] border border-violet-500/35 overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-display font-bold text-white">
                  Manage {network.name}
                </h3>
                <p className="text-xs text-zinc-400 font-mono-tabular">{network.netId}</p>
              </div>
              <button
                type="button"
                onClick={() => setShowManageModal(false)}
                className="w-9 h-9 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 pt-3 flex gap-2 border-b border-white/10 overflow-x-auto">
              {[
                { id: 'requests', label: `Requests (${pendingRequests.length})` },
                { id: 'members', label: `Members (${approvedNetworkMembers.length})` },
                { id: 'crews', label: `Crews (${networkCrews.length})` },
                { id: 'edit', label: 'Edit Details' },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setManageTab(t.id as typeof manageTab)}
                  className={`pb-3 px-2 text-xs font-semibold border-b-2 whitespace-nowrap cursor-pointer ${
                    manageTab === t.id
                      ? 'border-[#FACC15] text-white'
                      : 'border-transparent text-zinc-400 hover:text-white'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {manageTab === 'requests' && (
                <div className="space-y-2.5">
                  {pendingRequests.length === 0 ? (
                    <p className="text-xs text-zinc-400 py-8 text-center">
                      No pending join requests for {network.name}.
                    </p>
                  ) : (
                    pendingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-2xl bg-[#07050C] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {getSafeImageSrc(req.applicantPhotoUrl) && (
                            <img
                              src={getSafeImageSrc(req.applicantPhotoUrl)}
                              alt={req.applicantName}
                              className="w-11 h-11 rounded-full object-cover shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-white truncate">
                              {req.applicantName}
                            </p>
                            <p className="text-[11px] font-mono-tabular text-amber-300">
                              {req.applicantTonightId || req.applicantUid.slice(0, 10)}
                            </p>
                            {req.message && (
                              <p className="text-xs text-zinc-400 mt-1">{req.message}</p>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={async () => {
                              setBusyAction(true);
                              try {
                                await approveJoinRequest(me.uid, req, network, null);
                                setStatusMsg(`Approved ${req.applicantName}.`);
                              } finally {
                                setBusyAction(false);
                              }
                            }}
                            className="min-h-[38px] px-4 rounded-xl bg-emerald-500 text-black text-xs font-bold cursor-pointer"
                          >
                            Accept
                          </button>
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={async () => {
                              setBusyAction(true);
                              try {
                                await declineJoinRequest(me.uid, req);
                                setStatusMsg(`Declined ${req.applicantName}.`);
                              } finally {
                                setBusyAction(false);
                              }
                            }}
                            className="min-h-[38px] px-4 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer"
                          >
                            Decline
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {manageTab === 'members' && (
                <div className="space-y-2.5">
                  {approvedNetworkMembers.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0">
                          {getSafeImageSrc(m.userPhotoUrl) && (
                            <img
                              src={getSafeImageSrc(m.userPhotoUrl)}
                              alt={m.userName}
                              className="w-full h-full object-cover"
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{m.userName}</p>
                          <p className="text-[11px] font-mono-tabular text-zinc-400">
                            {m.userTonightId || 'Member'} · {m.role.toUpperCase()}
                          </p>
                        </div>
                      </div>
                      {m.userUid !== network.ownerUid && (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={async () => {
                            setBusyAction(true);
                            try {
                              await removeOrLeaveNetworkMember(m, network);
                              setStatusMsg(`Removed ${m.userName} from ${network.name}.`);
                            } finally {
                              setBusyAction(false);
                            }
                          }}
                          className="min-h-[34px] px-3 rounded-lg bg-rose-500/15 text-rose-300 text-xs font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {manageTab === 'crews' && (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => {
                      setShowManageModal(false);
                      setShowCreateCrew(true);
                    }}
                    className="w-full min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add New Crew</span>
                  </button>

                  {networkCrews.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-white truncate">{c.name}</p>
                        <p className="text-[11px] font-mono-tabular text-zinc-400">
                          {c.crewId} · {c.memberCount} members · {c.visibility}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setShowManageModal(false);
                          onOpenCrew(c);
                        }}
                        className="min-h-[36px] px-3 rounded-lg bg-white/10 text-xs font-semibold text-white cursor-pointer"
                      >
                        Open
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {manageTab === 'edit' && (
                <form onSubmit={handleSaveNetworkEdit} className="space-y-4 text-xs">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-zinc-300">
                          Network Avatar (Circle)
                        </span>
                        {editAvatar && (
                          <button
                            type="button"
                            onClick={() => setEditAvatar('')}
                            className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-12 h-12 rounded-full overflow-hidden border border-violet-500/40 bg-[#140E22] shrink-0 flex items-center justify-center">
                          {getSafeImageSrc(editAvatar) ? (
                            <img
                              src={getSafeImageSrc(editAvatar)}
                              alt="Avatar preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-sm font-display font-bold text-violet-300">
                              {(editName || network.name).slice(0, 1).toUpperCase()}
                            </span>
                          )}
                        </div>
                        <input
                          ref={editAvatarRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f) return;
                            try {
                              setEditAvatar(await compressImageFile(f, 512));
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Unable to process avatar image.');
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => editAvatarRef.current?.click()}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <ImagePlus className="w-3.5 h-3.5 text-violet-400" />
                          <span>{editAvatar ? 'Change Avatar' : 'Upload Avatar'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-zinc-300">
                          Cover Banner (Header)
                        </span>
                        {editCover && (
                          <button
                            type="button"
                            onClick={() => setEditCover('')}
                            className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="w-20 h-12 rounded-xl overflow-hidden border border-white/15 bg-gradient-to-br from-violet-950/70 to-[#140E22] shrink-0 flex items-center justify-center">
                          {getSafeImageSrc(editCover) ? (
                            <img
                              src={getSafeImageSrc(editCover)}
                              alt="Cover preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-[10px] text-zinc-500">Banner</span>
                          )}
                        </div>
                        <input
                          ref={editCoverRef}
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            e.target.value = '';
                            if (!f) return;
                            try {
                              setEditCover(await compressImageFile(f, 960));
                            } catch (err) {
                              setErrorMsg(err instanceof Error ? err.message : 'Unable to process cover image.');
                            }
                          }}
                        />
                        <button
                          type="button"
                          onClick={() => editCoverRef.current?.click()}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <ImagePlus className="w-3.5 h-3.5 text-[#FACC15]" />
                          <span>{editCover ? 'Change Cover' : 'Upload Cover'}</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className="text-zinc-400 block mb-1">Network Name *</label>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      required
                      maxLength={80}
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400 block mb-1">City *</label>
                    <input
                      value={editCity}
                      onChange={(e) => setEditCity(e.target.value)}
                      required
                      maxLength={80}
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="text-zinc-400 block mb-1">Visibility</label>
                    <select
                      value={editVisibility}
                      onChange={(e) => setEditVisibility(e.target.value as EntityVisibility)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    >
                      <option value="public">Public Network</option>
                      <option value="private">Private Network</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-zinc-400 block mb-1">Description</label>
                    <textarea
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      rows={3}
                      maxLength={500}
                      className="w-full p-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold cursor-pointer"
                    >
                      Save Network Changes
                    </button>
                    <button
                      type="button"
                      disabled={busyAction}
                      onClick={async () => {
                        setBusyAction(true);
                        try {
                          await deleteNetworkCompletely(network);
                          setShowManageModal(false);
                          onBack();
                        } finally {
                          setBusyAction(false);
                        }
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-rose-500/15 text-rose-300 font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete Network</span>
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      <QrShareModal
        open={shareOpen}
        entityType="network"
        code={network.netId}
        title={network.name}
        subtitle={`${network.city} · ${displayMemberCount} members`}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
};
