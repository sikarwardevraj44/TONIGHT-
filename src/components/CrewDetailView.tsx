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
  declineJoinRequest,
  deleteCrewCompletely,
  fetchEntityFollowers,
  followEntity,
  removeOrLeaveCrewMember,
  requestToJoinEntity,
  unfollowEntity,
  updateCrewDetails,
} from '../lib/networkService';
import { QrShareModal } from './QrShareModal';

interface CrewDetailViewProps {
  me: UserProfile;
  crew: Crew;
  parentNetwork: Network | null;
  allUsersById: Record<string, UserProfile>;
  networkMembers: NetworkMember[];
  crewMembers: CrewMember[];
  follows: FollowRecord[];
  joinRequests: JoinRequest[];
  blockedUids: Set<string>;
  isAdmin: boolean;
  onBack: () => void;
  onOpenNetwork: (network: Network) => void;
  onOpenUser: (user: UserProfile) => void;
}

export const CrewDetailView: React.FC<CrewDetailViewProps> = ({
  me,
  crew,
  parentNetwork,
  allUsersById,
  networkMembers,
  crewMembers,
  follows,
  joinRequests,
  blockedUids,
  isAdmin,
  onBack,
  onOpenNetwork,
  onOpenUser,
}) => {
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showFollowersModal, setShowFollowersModal] = useState(false);
  const [loadedFollowers, setLoadedFollowers] = useState<FollowRecord[] | null>(null);
  const [showManageModal, setShowManageModal] = useState(false);
  const [manageTab, setManageTab] = useState<'requests' | 'members' | 'admins' | 'edit'>('requests');
  const [showJoinPrompt, setShowJoinPrompt] = useState(false);
  const [joinMessage, setJoinMessage] = useState('');
  const [copiedId, setCopiedId] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Inappropriate content or spam');
  const [busyAction, setBusyAction] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Edit Crew State
  const [editName, setEditName] = useState(crew.name);
  const [editDesc, setEditDesc] = useState(crew.description);
  const [editVisibility, setEditVisibility] = useState<EntityVisibility>(crew.visibility);
  const [editCover, setEditCover] = useState(crew.coverImage);
  const [editAvatar, setEditAvatar] = useState(crew.avatarImage);
  const editCoverRef = useRef<HTMLInputElement | null>(null);
  const editAvatarRef = useRef<HTMLInputElement | null>(null);
  const heroCoverRef = useRef<HTMLInputElement | null>(null);
  const heroAvatarRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setEditName(crew.name);
    setEditDesc(crew.description);
    setEditVisibility(crew.visibility);
    setEditCover(crew.coverImage);
    setEditAvatar(crew.avatarImage);
  }, [
    crew.id,
    crew.name,
    crew.description,
    crew.visibility,
    crew.coverImage,
    crew.avatarImage,
  ]);

  const isOwner = crew.ownerUid === me.uid;
  const isCrewAdmin = isOwner || crew.adminUids.includes(me.uid);

  const approvedCrewMembers = useMemo(
    () =>
      crewMembers.filter(
        (cm) =>
          cm.crewId === crew.id &&
          cm.status === 'approved' &&
          !blockedUids.has(cm.userUid)
      ),
    [crewMembers, crew.id, blockedUids]
  );

  const myCrewMembership = approvedCrewMembers.find((m) => m.userUid === me.uid) || null;
  const isMember = isOwner || Boolean(myCrewMembership);
  const canViewMembers = crew.visibility === 'public' || isCrewAdmin || isMember || isAdmin;

  const isFollowing = follows.some(
    (f) => f.followerUid === me.uid && f.targetType === 'crew' && f.targetId === crew.id
  );

  const crewFollowers = useMemo(() => {
    const source = loadedFollowers !== null ? loadedFollowers : follows;
    return source.filter(
      (f) =>
        f.targetType === 'crew' &&
        f.targetId === crew.id &&
        !blockedUids.has(f.followerUid)
    );
  }, [loadedFollowers, follows, crew.id, blockedUids]);

  const openFollowersModal = async () => {
    setShowFollowersModal(true);
    try {
      const list = await fetchEntityFollowers('crew', crew.id);
      setLoadedFollowers(list);
    } catch {
      // Fall back to locally cached follows
    }
  };

  const myJoinRequest = joinRequests.find(
    (r) =>
      r.targetType === 'crew' &&
      r.targetId === crew.id &&
      r.applicantUid === me.uid
  );

  const pendingRequests = useMemo(
    () =>
      joinRequests.filter(
        (r) =>
          r.targetType === 'crew' &&
          r.targetId === crew.id &&
          r.status === 'pending' &&
          !blockedUids.has(r.applicantUid)
      ),
    [joinRequests, crew.id, blockedUids]
  );

  const parentApprovedMembers = useMemo(
    () =>
      networkMembers.filter(
        (m) => m.networkId === crew.networkId && m.status === 'approved'
      ),
    [networkMembers, crew.networkId]
  );

  const displayMemberCount = Math.max(crew.memberCount || 0, approvedCrewMembers.length);
  const displayFollowerCount = Math.max(crew.followerCount || 0, crewFollowers.length);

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
      city: parentNetwork?.city || me.city,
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

  const handleToggleFollow = async () => {
    setBusyAction(true);
    setErrorMsg('');
    try {
      if (isFollowing) {
        await unfollowEntity(me, { type: 'crew', crew });
      } else {
        await followEntity(me, { type: 'crew', crew });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update crew follow.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleRequestJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorMsg('');
    try {
      await requestToJoinEntity(me, { type: 'crew', crew }, joinMessage);
      setShowJoinPrompt(false);
      setJoinMessage('');
      setStatusMsg('Crew join request sent.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send crew request.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleSaveCrewEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusyAction(true);
    setErrorMsg('');
    try {
      await updateCrewDetails(
        crew,
        {
          name: editName,
          description: editDesc,
          coverImage: editCover,
          avatarImage: editAvatar,
          visibility: editVisibility,
        },
        isOwner
      );
      setStatusMsg('Crew updated.');
      setShowManageModal(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to update crew.');
    } finally {
      setBusyAction(false);
    }
  };

  const toggleCrewAdmin = async (uid: string) => {
    if (!isOwner || uid === crew.ownerUid) return;
    const exists = crew.adminUids.includes(uid);
    const nextAdmins = exists
      ? crew.adminUids.filter((id) => id !== uid)
      : [...crew.adminUids, uid];
    await updateCrewDetails(
      crew,
      {
        name: crew.name,
        description: crew.description,
        coverImage: crew.coverImage,
        avatarImage: crew.avatarImage,
        visibility: crew.visibility,
        adminUids: nextAdmins,
      },
      true
    );
    setStatusMsg('Crew admin permissions updated.');
  };

  const coverSrc = getSafeImageSrc(crew.coverImage);
  const avatarSrc = getSafeImageSrc(crew.avatarImage);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="min-h-[40px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back</span>
          </button>
          {parentNetwork && (
            <button
              type="button"
              onClick={() => onOpenNetwork(parentNetwork)}
              className="min-h-[40px] px-3.5 rounded-xl bg-violet-600/15 hover:bg-violet-600/25 border border-violet-500/30 text-xs font-semibold text-violet-200 cursor-pointer"
            >
              {parentNetwork.name} · {parentNetwork.netId}
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(crew.crewId);
                setCopiedId(true);
                window.setTimeout(() => setCopiedId(false), 1800);
              } catch {
                // Ignore
              }
            }}
            className="min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono-tabular font-semibold text-[#FACC15] flex items-center gap-1.5 cursor-pointer"
          >
            <span>{crew.crewId}</span>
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

      {/* Crew Hero Card */}
      <section className="rounded-[28px] overflow-hidden bg-[#100D18] border border-violet-500/25">
        <div className="relative h-40 sm:h-48 bg-gradient-to-br from-[#1B1034] via-[#120B20] to-[#08060F]">
          {coverSrc && (
            <img src={coverSrc} alt={crew.name} className="w-full h-full object-cover" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-[#100D18]/40 to-transparent" />
          {isCrewAdmin && (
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
                    await updateCrewDetails(
                      crew,
                      {
                        name: crew.name,
                        description: crew.description,
                        coverImage: nextCover,
                        avatarImage: crew.avatarImage || '',
                        visibility: crew.visibility,
                      },
                      false
                    );
                    setStatusMsg('Crew cover photo updated.');
                  } catch (err) {
                    setErrorMsg(err instanceof Error ? err.message : 'Unable to update crew cover.');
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
                <div className="w-20 h-20 rounded-full overflow-hidden border-4 border-[#100D18] bg-[#181228] shadow-xl">
                  {avatarSrc ? (
                    <img src={avatarSrc} alt={crew.name} className="w-full h-full object-cover" />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-display font-bold text-2xl text-[#FACC15]">
                      {crew.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
                {isCrewAdmin && (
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
                          await updateCrewDetails(
                            crew,
                            {
                              name: crew.name,
                              description: crew.description,
                              coverImage: crew.coverImage || '',
                              avatarImage: nextAvatar,
                              visibility: crew.visibility,
                            },
                            false
                          );
                          setStatusMsg('Crew avatar updated.');
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Unable to update crew avatar.');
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
                      aria-label="Upload Crew Avatar"
                      title="Upload Crew Avatar"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                  </>
                )}
              </div>

              <div className="min-w-0 space-y-1 pb-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-2xl sm:text-3xl font-display font-bold text-white truncate">
                    {crew.name}
                  </h1>
                  <span className="text-[11px] font-semibold uppercase text-zinc-300 flex items-center gap-1">
                    {crew.visibility === 'private' ? (
                      <>
                        <Lock className="w-3.5 h-3.5 text-amber-300" />
                        <span>Private Crew</span>
                      </>
                    ) : (
                      <>
                        <Globe className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Public Crew</span>
                      </>
                    )}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  {crew.networkName} · <span className="font-mono-tabular text-zinc-300">{crew.crewId}</span>
                </p>
              </div>
            </div>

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
                    <span>Follow Crew</span>
                  </>
                )}
              </button>

              {isCrewAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    setManageTab(pendingRequests.length > 0 ? 'requests' : 'edit');
                    setShowManageModal(true);
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings className="w-4 h-4" />
                  <span>Manage Crew</span>
                  {pendingRequests.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded-md bg-amber-500 text-black text-[10px] font-mono-tabular font-bold">
                      {pendingRequests.length}
                    </span>
                  )}
                </button>
              ) : isMember && myCrewMembership ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      await removeOrLeaveCrewMember(myCrewMembership, crew);
                      setStatusMsg(`You left ${crew.name}.`);
                    } finally {
                      setBusyAction(false);
                    }
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                >
                  <UserMinus className="w-4 h-4" />
                  <span>Leave Crew</span>
                </button>
              ) : myJoinRequest?.status === 'pending' ? (
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={async () => {
                    setBusyAction(true);
                    try {
                      await cancelJoinRequest(myJoinRequest);
                      setStatusMsg('Crew request cancelled.');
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
                  Request to Join Crew
                </button>
              )}
            </div>
          </div>

          {crew.description && (
            <p className="text-sm text-zinc-300 leading-relaxed max-w-3xl">{crew.description}</p>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3">
              <p className="text-xl font-display font-bold text-white font-mono-tabular">
                {displayMemberCount}
              </p>
              <p className="text-[11px] text-zinc-400">Approved Crew Members</p>
            </div>
            <button
              type="button"
              onClick={() => void openFollowersModal()}
              className="rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-500/35 px-4 py-3 text-left cursor-pointer"
            >
              <p className="text-xl font-display font-bold text-white font-mono-tabular">
                {displayFollowerCount}
              </p>
              <p className="text-[11px] text-zinc-400">Crew Followers</p>
            </button>
            <div className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3">
              <p className="text-xl font-display font-bold text-violet-300 font-mono-tabular">
                {crew.adminUids.length}
              </p>
              <p className="text-[11px] text-zinc-400">Crew Admins</p>
            </div>
          </div>

          {showJoinPrompt && !isMember && !isCrewAdmin && (
            <form
              onSubmit={handleRequestJoin}
              className="rounded-2xl bg-[#07050C] border border-violet-500/35 p-4 space-y-3"
            >
              <p className="text-xs font-semibold text-white">Request to join {crew.name}</p>
              <input
                value={joinMessage}
                onChange={(e) => setJoinMessage(e.target.value)}
                maxLength={240}
                placeholder="Optional intro message..."
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
              />
              <div className="flex gap-2">
                <button
                  type="submit"
                  disabled={busyAction}
                  className="min-h-[38px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Send Request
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
                <span>Report Crew</span>
              </button>
            </div>
          )}

          {reportOpen && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await submitSafetyReport(
                  me.uid,
                  crew.ownerUid,
                  'crew',
                  crew.id,
                  reportReason,
                  `${crew.name} (${crew.crewId})`
                );
                setReportOpen(false);
                setStatusMsg('Crew safety report submitted.');
              }}
              className="rounded-2xl bg-[#07050C] border border-amber-500/30 p-4 space-y-3 text-xs"
            >
              <p className="font-semibold text-white">Report {crew.name}</p>
              <select
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
              >
                <option value="Inappropriate content or spam">Inappropriate content or spam</option>
                <option value="Harassment or unsafe behaviour">Harassment or unsafe behaviour</option>
                <option value="Impersonation">Impersonation</option>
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

      {/* Crew Crowd Circles */}
      <section className="rounded-[28px] bg-[#100D18] border border-violet-500/20 p-5 sm:p-7 space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-[#FACC15]" />
              <span>Crew Members</span>
            </h2>
            <p className="text-xs text-zinc-400">Tap any member circle to open their profile.</p>
          </div>
          {canViewMembers && (
            <div className="inline-flex rounded-xl bg-[#07050C] border border-white/10 p-1">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                  viewMode === 'grid' ? 'bg-violet-600 text-white' : 'text-zinc-400'
                }`}
              >
                <Grid className="w-3.5 h-3.5" />
                <span>Circles</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                  viewMode === 'list' ? 'bg-violet-600 text-white' : 'text-zinc-400'
                }`}
              >
                <List className="w-3.5 h-3.5" />
                <span>List</span>
              </button>
            </div>
          )}
        </div>

        {!canViewMembers ? (
          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-8 text-center space-y-2">
            <Lock className="w-7 h-7 text-amber-300 mx-auto" />
            <p className="text-sm font-bold text-white">Private Crew Roster</p>
            <p className="text-xs text-zinc-400">
              Request to join this crew to view approved members.
            </p>
          </div>
        ) : viewMode === 'grid' ? (
          <div className="flex flex-wrap gap-4 sm:gap-5">
            {approvedCrewMembers.map((cm) => {
              const profile = allUsersById[cm.userUid];
              const img = getSafeImageSrc(profile?.primaryPhotoUrl || cm.userPhotoUrl);
              const name = profile?.name || cm.userName;
              const isCrewsAdmin = crew.adminUids.includes(cm.userUid);
              return (
                <button
                  key={cm.id}
                  type="button"
                  onClick={() =>
                    openPersonByUid(
                      cm.userUid,
                      name,
                      profile?.primaryPhotoUrl || cm.userPhotoUrl,
                      profile?.tonightId || cm.userTonightId
                    )
                  }
                  className="group flex flex-col items-center gap-1.5 w-16 sm:w-[72px] cursor-pointer"
                >
                  <div
                    className={`w-14 h-14 sm:w-16 sm:h-16 rounded-full overflow-hidden p-0.5 transition-transform duration-150 group-hover:scale-105 ${
                      cm.role === 'owner'
                        ? 'bg-[#FACC15]'
                        : isCrewsAdmin
                          ? 'bg-violet-500'
                          : 'bg-white/20'
                    }`}
                  >
                    <div className="w-full h-full rounded-full overflow-hidden bg-[#120D1E]">
                      {img ? (
                        <img
                          src={img}
                          alt={name}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-display font-bold text-lg text-violet-300">
                          {name.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-zinc-200 truncate w-full text-center">
                    {name.split(' ')[0]}
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2.5">
            {approvedCrewMembers.map((cm) => {
              const profile = allUsersById[cm.userUid];
              const img = getSafeImageSrc(profile?.primaryPhotoUrl || cm.userPhotoUrl);
              const name = profile?.name || cm.userName;
              return (
                <button
                  key={cm.id}
                  type="button"
                  onClick={() =>
                    openPersonByUid(
                      cm.userUid,
                      name,
                      profile?.primaryPhotoUrl || cm.userPhotoUrl,
                      profile?.tonightId || cm.userTonightId
                    )
                  }
                  className="w-full rounded-2xl bg-[#07050C] hover:bg-white/5 border border-white/10 px-4 py-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0">
                      {img && <img src={img} alt={name} className="w-full h-full object-cover" />}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-white truncate">{name}</p>
                      <p className="text-[11px] font-mono-tabular text-zinc-400">
                        {profile?.tonightId || cm.userTonightId} · {cm.role.toUpperCase()}
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-semibold text-violet-300">Profile →</span>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Followers Modal */}
      {showFollowersModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full max-h-[80vh] flex flex-col rounded-3xl bg-[#100D18] border border-violet-500/30 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white">
                Crew Followers ({crewFollowers.length})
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
              {crewFollowers.length === 0 ? (
                <p className="text-xs text-zinc-400">No followers yet.</p>
              ) : (
                crewFollowers.map((f) => (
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
                    <span className="text-xs font-semibold text-white truncate">
                      {f.followerName}
                    </span>
                    <span className="text-[10px] font-mono-tabular text-zinc-400">
                      {f.followerTonightId}
                    </span>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Crew Admin / Owner Management Modal */}
      {showManageModal && isCrewAdmin && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-6">
          <div className="max-w-xl w-full max-h-[90vh] flex flex-col rounded-3xl bg-[#100D18] border border-violet-500/35 overflow-hidden">
            <div className="p-5 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-lg font-display font-bold text-white">Manage {crew.name}</h3>
                <p className="text-xs text-zinc-400 font-mono-tabular">{crew.crewId}</p>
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
                { id: 'members', label: `Members (${approvedCrewMembers.length})` },
                ...(isOwner ? [{ id: 'admins', label: 'Crew Admins' }] : []),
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
                      No pending join requests for {crew.name}.
                    </p>
                  ) : (
                    pendingRequests.map((req) => (
                      <div
                        key={req.id}
                        className="rounded-2xl bg-[#07050C] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-white truncate">
                            {req.applicantName}
                          </p>
                          <p className="text-[11px] font-mono-tabular text-amber-300">
                            {req.applicantTonightId}
                          </p>
                          {req.message && (
                            <p className="text-xs text-zinc-400 mt-1">{req.message}</p>
                          )}
                        </div>
                        <div className="flex gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={busyAction}
                            onClick={async () => {
                              setBusyAction(true);
                              try {
                                await approveJoinRequest(me.uid, req, parentNetwork, crew);
                                setStatusMsg(`Approved ${req.applicantName} into ${crew.name}.`);
                              } finally {
                                setBusyAction(false);
                              }
                            }}
                            className="min-h-[36px] px-4 rounded-xl bg-emerald-500 text-black text-xs font-bold cursor-pointer"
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
                            className="min-h-[36px] px-4 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer"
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
                  {approvedCrewMembers.map((m) => (
                    <div
                      key={m.id}
                      className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex items-center justify-between gap-3"
                    >
                      <div>
                        <p className="text-xs font-bold text-white">{m.userName}</p>
                        <p className="text-[11px] font-mono-tabular text-zinc-400">
                          {m.userTonightId} · {m.role.toUpperCase()}
                        </p>
                      </div>
                      {m.userUid !== crew.ownerUid && (
                        <button
                          type="button"
                          disabled={busyAction}
                          onClick={async () => {
                            setBusyAction(true);
                            try {
                              await removeOrLeaveCrewMember(m, crew);
                              setStatusMsg(`Removed ${m.userName}.`);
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

              {manageTab === 'admins' && isOwner && (
                <div className="space-y-2.5">
                  <p className="text-xs text-zinc-400">
                    Assign crew admins from approved members of {crew.networkName}.
                  </p>
                  {parentApprovedMembers
                    .filter((m) => m.userUid !== crew.ownerUid)
                    .map((m) => {
                      const assigned = crew.adminUids.includes(m.userUid);
                      return (
                        <div
                          key={m.id}
                          className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex items-center justify-between gap-3"
                        >
                          <div>
                            <p className="text-xs font-bold text-white">{m.userName}</p>
                            <p className="text-[11px] font-mono-tabular text-zinc-400">
                              {m.userTonightId}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => toggleCrewAdmin(m.userUid)}
                            className={`min-h-[34px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1 cursor-pointer ${
                              assigned
                                ? 'bg-violet-600 text-white'
                                : 'bg-white/10 text-zinc-300 hover:text-white'
                            }`}
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>{assigned ? 'Crew Admin' : 'Make Admin'}</span>
                          </button>
                        </div>
                      );
                    })}
                </div>
              )}

              {manageTab === 'edit' && (
                <form onSubmit={handleSaveCrewEdit} className="space-y-4 text-xs">
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-zinc-300">
                          Crew Avatar (Circle)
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
                              alt="Crew avatar preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span className="text-sm font-display font-bold text-[#FACC15]">
                              {(editName || crew.name).slice(0, 1).toUpperCase()}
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
                              setErrorMsg(err instanceof Error ? err.message : 'Unable to process crew avatar.');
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
                          Crew Cover (Banner)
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
                              alt="Crew cover preview"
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
                              setErrorMsg(err instanceof Error ? err.message : 'Unable to process crew cover.');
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
                    <label className="text-zinc-400 block mb-1">Crew Name *</label>
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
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
                      <option value="public">Public Crew</option>
                      <option value="private">Private Crew</option>
                    </select>
                  </div>
                  <div>
                    <label className="text-zinc-400 block mb-1">Description</label>
                    <textarea
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      rows={3}
                      maxLength={400}
                      className="w-full p-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                    <button
                      type="submit"
                      disabled={busyAction}
                      className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold cursor-pointer"
                    >
                      Save Crew Changes
                    </button>
                    {isOwner && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={async () => {
                          setBusyAction(true);
                          try {
                            await deleteCrewCompletely(crew, parentNetwork);
                            setShowManageModal(false);
                            onBack();
                          } finally {
                            setBusyAction(false);
                          }
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-rose-500/15 text-rose-300 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Crew</span>
                      </button>
                    )}
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      <QrShareModal
        open={shareOpen}
        entityType="crew"
        code={crew.crewId}
        title={crew.name}
        subtitle={`${crew.networkName} · ${displayMemberCount} members`}
        onClose={() => setShareOpen(false)}
      />
    </div>
  );
};
