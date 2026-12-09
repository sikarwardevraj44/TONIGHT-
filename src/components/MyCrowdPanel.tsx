import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Clock,
  Crown,
  Globe,
  Lock,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Club,
  ClubEvent,
  CrowdBooking,
  FollowRecord,
  Network,
  NetworkMember,
  TemporaryChatThread,
  TemporaryCrowdGroup,
  UserProfile,
} from '../types';
import {
  CoordinatorDirectoryEntry,
  fetchEligibleCoordinators,
} from '../lib/businessService';
import {
  getEffectiveNetworkPromoterUids,
  isNetworkVerifiedForHosting,
  resolveEntityByCode,
} from '../lib/networkService';
import { getSafeImageSrc } from '../lib/imageUtils';
import {
  canAssignPromoterToGroup,
  canModifyCrowdMembers,
  filterActiveTemporaryGroups,
  formatRemainingCountdown,
  partitionCrowdMembers,
} from '../lib/crowdChatLogic';
import {
  chooseHostForCrowdGroup,
  createTemporaryCrowdGroup,
  HostOption,
  inviteUserToCrowdGroup,
  openOrCreateCrowdGroupChat,
  removeCrowdGroupMember,
  respondToCrowdInvite,
  updateCrowdGroupDestination,
} from '../lib/crowdChatService';

interface MyCrowdPanelProps {
  me: UserProfile;
  users: UserProfile[];
  allUsersById: Record<string, UserProfile>;
  follows: FollowRecord[];
  blockedUids: Set<string>;
  clubs: Club[];
  events: ClubEvent[];
  bookings: CrowdBooking[];
  groups: TemporaryCrowdGroup[];
  networks?: Network[];
  networkMembers?: NetworkMember[];
  onOpenTempChat: (thread: TemporaryChatThread) => void;
  onOpenNetwork?: (network: Network) => void;
  onOpenUser?: (user: UserProfile) => void;
}

export const MyCrowdPanel: React.FC<MyCrowdPanelProps> = ({
  me,
  users,
  allUsersById,
  follows,
  blockedUids,
  clubs,
  events,
  bookings,
  groups,
  networks = [],
  networkMembers = [],
  onOpenTempChat,
  onOpenNetwork,
  onOpenUser,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newClubId, setNewClubId] = useState('');
  const [newEventId, setNewEventId] = useState('');
  const [creating, setCreating] = useState(false);

  const [inviteSourceTab, setInviteSourceTab] = useState<Record<string, 'following' | 'followers' | 'tonight_id'>>({});
  const [inviteSearchByGroup, setInviteSearchByGroup] = useState<Record<string, string>>({});
  const [remoteLookupByGroup, setRemoteLookupByGroup] = useState<Record<string, UserProfile | null>>({});

  const [hostPickerGroupId, setHostPickerGroupId] = useState<string | null>(null);
  const [coordinators, setCoordinators] = useState<CoordinatorDirectoryEntry[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!hostPickerGroupId) return;
    fetchEligibleCoordinators().then(setCoordinators).catch(() => {});
  }, [hostPickerGroupId]);

  const activeClubs = useMemo(() => clubs.filter((c) => c.isActive), [clubs]);
  const publishedEvents = useMemo(() => events.filter((e) => e.isPublished), [events]);

  const networkById = useMemo(() => {
    const map: Record<string, Network> = {};
    networks.forEach((n) => {
      map[n.id] = n;
    });
    return map;
  }, [networks]);

  const activeGroups = useMemo(
    () => filterActiveTemporaryGroups(groups, blockedUids, nowMs),
    [groups, blockedUids, nowMs]
  );

  const pendingInvitations = useMemo(
    () => activeGroups.filter((g) => g.pendingUids.includes(me.uid)),
    [activeGroups, me.uid]
  );

  const myJoinedOrHostedGroups = useMemo(
    () => activeGroups.filter((g) => g.hostUid === me.uid || g.acceptedUids.includes(me.uid)),
    [activeGroups, me.uid]
  );

  // Deduplicated Followers & Following people for quick 1-tap invites
  const followingUsers = useMemo(() => {
    const out: UserProfile[] = [];
    const seen = new Set<string>();
    follows
      .filter((f) => f.followerUid === me.uid && f.targetType === 'user')
      .forEach((f) => {
        if (seen.has(f.targetId) || blockedUids.has(f.targetId) || f.targetId === me.uid) return;
        const u = allUsersById[f.targetId] || users.find((x) => x.uid === f.targetId);
        if (u && u.accountStatus === 'active') {
          seen.add(u.uid);
          out.push(u);
        }
      });
    return out;
  }, [follows, me.uid, blockedUids, allUsersById, users]);

  const followerUsers = useMemo(() => {
    const out: UserProfile[] = [];
    const seen = new Set<string>();
    follows
      .filter((f) => f.targetType === 'user' && f.targetId === me.uid)
      .forEach((f) => {
        if (seen.has(f.followerUid) || blockedUids.has(f.followerUid) || f.followerUid === me.uid) return;
        const u = allUsersById[f.followerUid] || users.find((x) => x.uid === f.followerUid);
        if (u && u.accountStatus === 'active') {
          seen.add(u.uid);
          out.push(u);
        }
      });
    return out;
  }, [follows, me.uid, blockedUids, allUsersById, users]);

  // Host options combining admin-verified permanent networks + verified coordinators + active club hosts
  const hostOptions = useMemo<HostOption[]>(() => {
    const map = new Map<string, HostOption>();

    // 1. ONLY admin-verified permanent networks (unverified/rejected/suspended networks are strictly excluded)
    networks.forEach((net) => {
      if (!isNetworkVerifiedForHosting(net)) return;
      const membersInNet = networkMembers.filter((m) => m.networkId === net.id);
      const rawHostUids = getEffectiveNetworkPromoterUids(net, membersInNet).filter(
        (uid) => Boolean(uid) && !blockedUids.has(uid)
      );
      // Prefer non-self hosts first; if the creator/current user is the only non-blocked host
      // on a verified network, keep the network listed so verified networks always appear in Choose Your Host.
      const externalHosts = rawHostUids.filter((uid) => uid !== me.uid);
      const hostUidsToShow =
        externalHosts.length > 0
          ? externalHosts
          : rawHostUids.length > 0
            ? rawHostUids
            : net.ownerUid && !blockedUids.has(net.ownerUid)
              ? [net.ownerUid]
              : [];

      hostUidsToShow.forEach((hostUid) => {
        const profile = allUsersById[hostUid];
        const memRecord = membersInNet.find((m) => m.userUid === hostUid);
        const hostName =
          profile?.name ||
          memRecord?.userName ||
          (hostUid === net.ownerUid ? net.ownerName : 'Network Host');
        const hostTonightId =
          profile?.tonightId ||
          memRecord?.userTonightId ||
          (hostUid === net.ownerUid ? net.ownerTonightId : '');
        const isSelfHost = hostUid === me.uid;
        const key = `net_${net.id}_${hostUid}`;
        map.set(key, {
          optionKey: key,
          uid: hostUid,
          tonightId: hostTonightId || net.netId,
          name: hostName,
          photoUrl: net.avatarImage || profile?.primaryPhotoUrl || net.ownerPhotoUrl || '',
          subtitle: isSelfHost
            ? `Verified Network (Your Network) · ${net.netId} · ${net.city}`
            : `Verified Network · ${net.name} (${net.netId}) · ${net.city}`,
          networkId: net.id,
          networkNetId: net.netId,
          networkName: net.name,
          isVerifiedNetwork: true,
        });
      });
    });

    // 2. Verified club coordinators
    const coveredUids = new Set(Array.from(map.values()).map((v) => v.uid));
    coordinators.forEach((c) => {
      if (!c.active || c.uid === me.uid || blockedUids.has(c.uid) || coveredUids.has(c.uid)) return;
      const profile = allUsersById[c.uid];
      coveredUids.add(c.uid);
      map.set(`coord_${c.uid}`, {
        optionKey: `coord_${c.uid}`,
        uid: c.uid,
        tonightId: c.tonightId || profile?.tonightId || '',
        name: c.name || profile?.name || 'Verified Host',
        photoUrl: profile?.primaryPhotoUrl || '',
        subtitle: c.coordinatorAvailable
          ? 'Verified Coordinator · Available Tonight'
          : 'Verified Coordinator',
      });
    });

    // 3. Partner club hosts
    activeClubs.forEach((club) => {
      if (
        !club.promoterUid ||
        club.promoterUid === me.uid ||
        blockedUids.has(club.promoterUid) ||
        coveredUids.has(club.promoterUid)
      ) {
        return;
      }
      const profile = allUsersById[club.promoterUid];
      coveredUids.add(club.promoterUid);
      map.set(`club_${club.promoterUid}`, {
        optionKey: `club_${club.promoterUid}`,
        uid: club.promoterUid,
        tonightId: club.promoterCode || profile?.tonightId || '',
        name: profile?.name || `${club.name} Host`,
        photoUrl: profile?.primaryPhotoUrl || club.logoUrl || '',
        subtitle: `Partner Host · ${club.name}`,
      });
    });

    return Array.from(map.values());
  }, [networks, networkMembers, coordinators, activeClubs, allUsersById, me.uid, blockedUids]);

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const club = activeClubs.find((c) => c.id === newClubId) || null;
      const ev = publishedEvents.find((x) => x.id === newEventId) || null;
      const created = await createTemporaryCrowdGroup(me, {
        title: newTitle,
        club,
        event: ev,
      });
      setNewTitle('');
      setNewClubId('');
      setNewEventId('');
      setCreateOpen(false);
      setStatusMsg(
        `MY CROWD "${created.title}" created. Invite members or tap CHOOSE YOUR HOST.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create MY CROWD group.');
    } finally {
      setCreating(false);
    }
  };

  const handleLookupTonightId = async (groupId: string, rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    setInviteSearchByGroup((prev) => ({ ...prev, [groupId]: rawCode }));
    if (!/^TON-[A-Z0-9]{6,10}$/.test(code)) {
      setRemoteLookupByGroup((prev) => ({ ...prev, [groupId]: null }));
      return;
    }
    const localHit = users.find((u) => (u.tonightId || '').toUpperCase() === code) || null;
    if (localHit) {
      setRemoteLookupByGroup((prev) => ({ ...prev, [groupId]: localHit }));
      return;
    }
    const resolved = await resolveEntityByCode(code);
    if (resolved?.kind === 'user' && resolved.user) {
      setRemoteLookupByGroup((prev) => ({ ...prev, [groupId]: resolved.user! }));
    } else {
      setRemoteLookupByGroup((prev) => ({ ...prev, [groupId]: null }));
    }
  };

  const createEvents = useMemo(
    () => publishedEvents.filter((e) => !newClubId || e.clubId === newClubId),
    [publishedEvents, newClubId]
  );

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-3xl bg-[#100D18] border border-violet-500/20 p-5">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#FACC15]">
            Crowd Builder
          </p>
          <h2 className="text-xl font-display font-bold text-white">MY CROWD</h2>
          <p className="text-xs text-zinc-400">
            Invite friends from Followers, Following, or TONIGHT ID. Add or remove members freely until you choose a promoter host.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setErrorMsg('');
            setCreateOpen((v) => !v);
          }}
          className="min-h-[44px] px-5 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold text-xs flex items-center gap-2 self-start sm:self-auto whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{createOpen ? 'Close Form' : 'New Crowd'}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg('')} className="text-emerald-300 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="text-rose-300 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Create Group Form */}
      {createOpen && (
        <form
          onSubmit={handleCreateGroup}
          className="rounded-3xl bg-[#100D18] border border-[#FACC15]/30 p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-display font-bold text-white">Create Crowd Group</h3>
          </div>

          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="text-zinc-400 block mb-1">Group Name *</label>
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                required
                maxLength={80}
                placeholder="e.g. Saturday Boiler Squad"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Club (Optional)</label>
              <select
                value={newClubId}
                onChange={(e) => {
                  setNewClubId(e.target.value);
                  setNewEventId('');
                }}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                <option value="">Select club tonight...</option>
                {activeClubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.city}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Event (Optional)</label>
              <select
                value={newEventId}
                onChange={(e) => setNewEventId(e.target.value)}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                <option value="">Any tonight event...</option>
                {createEvents.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.title} · {ev.eventDate}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="min-h-[44px] px-4 rounded-xl bg-white/5 text-zinc-300 font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={creating}
              className="min-h-[44px] px-5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold cursor-pointer"
            >
              {creating ? 'Creating...' : 'Launch MY CROWD'}
            </button>
          </div>
        </form>
      )}

      {/* Pending Crowd Invitations for Me */}
      {pendingInvitations.length > 0 && (
        <div className="rounded-3xl bg-[#100D18] border border-amber-500/30 p-5 space-y-3">
          <h3 className="text-sm font-display font-bold text-amber-300">
            Pending Crowd Invitations ({pendingInvitations.length})
          </h3>
          <div className="grid md:grid-cols-2 gap-3">
            {pendingInvitations.map((g) => (
              <div
                key={g.id}
                className="rounded-2xl bg-[#07050C] border border-white/10 p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold text-white truncate">{g.title}</p>
                    <span className="text-[11px] font-mono-tabular text-amber-300 whitespace-nowrap shrink-0">
                      {formatRemainingCountdown(g.expiresAt, nowMs)}
                    </span>
                  </div>
                  <p className="text-xs text-zinc-400">
                    Host: {g.hostName} · {g.acceptedCount} accepted
                    {g.clubName ? ` · ${g.clubName}` : ''}
                    {g.eventTitle ? ` (${g.eventTitle})` : ''}
                  </p>
                </div>

                {g.hostLocked ? (
                  <p className="text-[11px] text-zinc-500">
                    Host already selected a promoter for this crowd.
                  </p>
                ) : (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busyKey === `resp_${g.id}`}
                      onClick={async () => {
                        setBusyKey(`resp_${g.id}`);
                        setErrorMsg('');
                        try {
                          await respondToCrowdInvite(me, g, true);
                          setStatusMsg(`Joined "${g.title}".`);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Unable to accept invite.');
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className="flex-1 min-h-[42px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Accept</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyKey === `resp_${g.id}`}
                      onClick={async () => {
                        setBusyKey(`resp_${g.id}`);
                        setErrorMsg('');
                        try {
                          await respondToCrowdInvite(me, g, false);
                          setStatusMsg(`Declined invite for "${g.title}".`);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Unable to decline invite.');
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-semibold cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Active MY CROWD Groups */}
      {myJoinedOrHostedGroups.length === 0 ? (
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-3">
          <Users className="w-10 h-10 text-violet-400 mx-auto opacity-80" />
          <h3 className="text-base font-display font-bold text-white">No Active Crowds</h3>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            Create a MY CROWD group to invite friends, confirm your crew, pick tonight&apos;s club, and choose a promoter host.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {myJoinedOrHostedGroups.map((group) => {
            const isHost = group.hostUid === me.uid;
            const canEditMembers = canModifyCrowdMembers(group, me.uid, nowMs);
            const { accepted, pending } = partitionCrowdMembers(group.members);
            const activeInviteTab = inviteSourceTab[group.id] || 'following';
            const rawQuery = inviteSearchByGroup[group.id] || '';
            const remoteUser = remoteLookupByGroup[group.id] || null;
            const existingUids = new Set(group.members.map((m) => m.uid));

            const invitePool =
              activeInviteTab === 'following'
                ? followingUsers
                : activeInviteTab === 'followers'
                  ? followerUsers
                  : remoteUser
                    ? [remoteUser]
                    : users.filter((u) => {
                        const q = rawQuery.trim().toLowerCase();
                        if (!q) return false;
                        return (
                          (u.tonightId || '').toLowerCase() === q ||
                          u.name.toLowerCase().includes(q) ||
                          (u.username || '').toLowerCase().includes(q)
                        );
                      });

            const filteredInvitePool = invitePool.filter(
              (u) => u.uid !== me.uid && !blockedUids.has(u.uid) && !existingUids.has(u.uid)
            );

            const groupEvents = publishedEvents.filter(
              (ev) => !group.clubId || ev.clubId === group.clubId
            );
            const assignCheck = canAssignPromoterToGroup(group, me.uid, nowMs);

            return (
              <article
                key={group.id}
                className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-5 space-y-4"
              >
                {/* Group Header & 24h Timer */}
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-display font-bold text-white">{group.title}</h3>
                      <span className="text-xs font-mono-tabular text-amber-300 flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5" />
                        <span>{formatRemainingCountdown(group.expiresAt, nowMs)}</span>
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400">
                      Host: {group.hostName}
                      {' · '}
                      Accepted: <span className="text-emerald-300 font-mono-tabular font-semibold">{accepted.length}</span>
                      {' · '}
                      Pending: <span className="text-amber-300 font-mono-tabular font-semibold">{pending.length}</span>
                      {group.clubName ? ` · ${group.clubName}` : ' · No club chosen yet'}
                      {group.eventTitle ? ` (${group.eventTitle})` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={busyKey === `grp_chat_${group.id}`}
                      onClick={async () => {
                        setBusyKey(`grp_chat_${group.id}`);
                        setErrorMsg('');
                        try {
                          const thread = await openOrCreateCrowdGroupChat(me, group);
                          onOpenTempChat(thread);
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Unable to open group chat.');
                        } finally {
                          setBusyKey(null);
                        }
                      }}
                      className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      <MessageSquare className="w-4 h-4 text-violet-300" />
                      <span>Group Chat</span>
                    </button>

                    {isHost && !group.hostLocked && (
                      <button
                        type="button"
                        disabled={!assignCheck.allowed}
                        onClick={() =>
                          setHostPickerGroupId((cur) => (cur === group.id ? null : group.id))
                        }
                        className="min-h-[42px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 text-black text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <Crown className="w-4 h-4" />
                        <span>CHOOSE YOUR HOST</span>
                      </button>
                    )}

                    {group.hostLocked && group.selectedPromoterName && (
                      <button
                        type="button"
                        disabled={busyKey === `open_host_${group.id}`}
                        onClick={async () => {
                          setBusyKey(`open_host_${group.id}`);
                          setErrorMsg('');
                          try {
                            const promoterProfile = allUsersById[group.selectedPromoterUid];
                            const linkedBooking =
                              bookings.find((b) => b.id === group.bookingId) || null;
                            const thread = await chooseHostForCrowdGroup(
                              me,
                              group,
                              {
                                uid: group.selectedPromoterUid,
                                tonightId: group.selectedPromoterTonightId,
                                name: group.selectedPromoterName,
                                photoUrl: promoterProfile?.primaryPhotoUrl || '',
                              },
                              linkedBooking
                            );
                            onOpenTempChat(thread);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Unable to open host chat.');
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="min-h-[42px] px-4 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/35 text-emerald-200 text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      >
                        <UserCheck className="w-4 h-4" />
                        <span>Host: {group.selectedPromoterName}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Club & Event Picker (Host Editable while active) */}
                {isHost && !group.hostLocked && (
                  <div className="grid sm:grid-cols-2 gap-3 rounded-2xl bg-[#07050C] border border-white/10 p-3.5 text-xs">
                    <div>
                      <label className="text-[11px] text-zinc-400 block mb-1">
                        Selected Club
                      </label>
                      <select
                        value={group.clubId}
                        onChange={async (e) => {
                          const club = activeClubs.find((c) => c.id === e.target.value) || null;
                          try {
                            await updateCrowdGroupDestination(me.uid, group, club, null);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Failed to update club.');
                          }
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
                      >
                        <option value="">Choose club...</option>
                        {activeClubs.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} · {c.city}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] text-zinc-400 block mb-1 flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-violet-400" />
                        <span>Selected Event</span>
                      </label>
                      <select
                        value={group.eventId}
                        onChange={async (e) => {
                          const club = activeClubs.find((c) => c.id === group.clubId) || null;
                          const ev = publishedEvents.find((x) => x.id === e.target.value) || null;
                          try {
                            await updateCrowdGroupDestination(me.uid, group, club, ev);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Failed to update event.');
                          }
                        }}
                        className="w-full min-h-[40px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
                      >
                        <option value="">Any event at club...</option>
                        {groupEvents.map((ev) => (
                          <option key={ev.id} value={ev.id}>
                            {ev.title} · {ev.eventDate}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}

                {/* CHOOSE YOUR HOST Selector — Full Profile Cards with Open & Choose Host */}
                {isHost && hostPickerGroupId === group.id && !group.hostLocked && (
                  <div className="rounded-2xl bg-[#07050C] border border-[#FACC15]/40 p-4 space-y-4">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-bold text-[#FACC15]">
                          Select Promoter / Host for &ldquo;{group.title}&rdquo;
                        </p>
                        <p className="text-[11px] text-zinc-400">
                          Explore any verified network or host profile with Open before choosing. Choosing a host locks the roster and opens your promoter chat.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setHostPickerGroupId(null)}
                        className="text-zinc-400 hover:text-white cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    {hostOptions.length === 0 ? (
                      <p className="text-xs text-zinc-500">
                        No admin-verified permanent networks or club coordinators are currently active.
                      </p>
                    ) : (
                      <div className="grid md:grid-cols-2 gap-4">
                        {hostOptions.map((opt) => {
                          const optKey = opt.optionKey || opt.uid;
                          const net = opt.networkId ? networkById[opt.networkId] : undefined;
                          const hostUser = allUsersById[opt.uid];
                          const img = getSafeImageSrc(
                            net?.avatarImage || opt.photoUrl || hostUser?.primaryPhotoUrl
                          );
                          const coverSrc = net ? getSafeImageSrc(net.coverImage) : '';

                          const handlePickHost = async () => {
                            setBusyKey(`pick_${group.id}_${optKey}`);
                            setErrorMsg('');
                            try {
                              const linkedBooking =
                                bookings.find(
                                  (b) =>
                                    b.id === group.bookingId ||
                                    (group.eventId &&
                                      b.eventId === group.eventId &&
                                      b.sourcePromoterUid === me.uid)
                                ) || null;
                              const thread = await chooseHostForCrowdGroup(
                                me,
                                group,
                                opt,
                                linkedBooking
                              );
                              setHostPickerGroupId(null);
                              setStatusMsg(
                                `Chosen ${opt.networkName || opt.name} as host. Opening chat...`
                              );
                              onOpenTempChat(thread);
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to assign promoter host.'
                              );
                            } finally {
                              setBusyKey(null);
                            }
                          };

                          if (net) {
                            const approvedCount = Math.max(
                              net.memberCount || 0,
                              networkMembers.filter(
                                (m) => m.networkId === net.id && m.status === 'approved'
                              ).length
                            );
                            const followerCount = Math.max(
                              net.followerCount || 0,
                              follows.filter(
                                (f) => f.targetType === 'network' && f.targetId === net.id
                              ).length
                            );
                            const ownerPhoto = getSafeImageSrc(
                              hostUser?.primaryPhotoUrl || net.ownerPhotoUrl
                            );

                            return (
                              <article
                                key={optKey}
                                className="rounded-2xl overflow-hidden bg-[#100D18] border border-emerald-500/30 flex flex-col justify-between"
                              >
                                <div>
                                  <div
                                    onClick={() => onOpenNetwork?.(net)}
                                    className="relative h-28 bg-gradient-to-br from-violet-950/80 via-[#150E26] to-[#08060F] cursor-pointer"
                                  >
                                    {coverSrc && (
                                      <img
                                        src={coverSrc}
                                        alt={net.name}
                                        className="w-full h-full object-cover"
                                      />
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/35 to-transparent" />
                                    <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5 text-[10px] font-mono-tabular font-bold text-[#FACC15] bg-black/75 px-2 py-1 rounded-lg">
                                      <span>{net.netId}</span>
                                      <span className="inline-flex items-center gap-0.5 font-sans text-emerald-300 border-l border-white/15 pl-1.5">
                                        <ShieldCheck className="w-3 h-3" />
                                        Verified
                                      </span>
                                    </div>
                                    <div className="absolute top-2.5 right-2.5 text-[10px] font-semibold text-zinc-200 bg-black/75 px-2 py-1 rounded-lg flex items-center gap-1">
                                      {net.visibility === 'private' ? (
                                        <>
                                          <Lock className="w-3 h-3 text-amber-300" />
                                          <span>Private</span>
                                        </>
                                      ) : (
                                        <>
                                          <Globe className="w-3 h-3 text-emerald-400" />
                                          <span>Public</span>
                                        </>
                                      )}
                                    </div>
                                  </div>

                                  <div className="px-4 pb-3 -mt-7 relative z-10 space-y-2.5">
                                    <div className="flex items-end gap-3">
                                      <button
                                        type="button"
                                        onClick={() => onOpenNetwork?.(net)}
                                        className="w-14 h-14 rounded-full overflow-hidden border-4 border-[#100D18] bg-[#19122B] shrink-0 cursor-pointer flex items-center justify-center"
                                      >
                                        {img ? (
                                          <img
                                            src={img}
                                            alt={net.name}
                                            className="w-full h-full object-cover"
                                          />
                                        ) : (
                                          <span className="font-display font-bold text-lg text-violet-300">
                                            {net.name.slice(0, 1).toUpperCase()}
                                          </span>
                                        )}
                                      </button>
                                      <div className="min-w-0 flex-1 pb-0.5">
                                        <button
                                          type="button"
                                          onClick={() => onOpenNetwork?.(net)}
                                          className="text-left block w-full cursor-pointer"
                                        >
                                          <h4 className="text-base font-display font-bold text-white hover:text-[#FACC15] transition-colors truncate">
                                            {net.name}
                                          </h4>
                                        </button>
                                        <p className="text-[11px] text-zinc-400 truncate">{net.city}</p>
                                      </div>
                                    </div>

                                    {net.description && (
                                      <p className="text-xs text-zinc-300 line-clamp-2 leading-relaxed">
                                        {net.description}
                                      </p>
                                    )}

                                    <div className="rounded-xl bg-[#07050C] border border-white/10 px-3 py-2 flex items-center justify-between gap-2">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <div className="w-6 h-6 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                                          {ownerPhoto ? (
                                            <img
                                              src={ownerPhoto}
                                              alt={opt.name}
                                              className="w-full h-full object-cover"
                                            />
                                          ) : (
                                            <span className="text-[10px] font-bold text-violet-300">
                                              {opt.name.slice(0, 1).toUpperCase()}
                                            </span>
                                          )}
                                        </div>
                                        <span className="text-xs font-medium text-zinc-200 truncate">
                                          Host: {opt.name}
                                        </span>
                                      </div>
                                      <span className="text-[10px] font-mono-tabular text-amber-300 shrink-0">
                                        {opt.tonightId || net.netId}
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-4 text-[11px] text-zinc-400 font-mono-tabular">
                                      <span>
                                        <strong className="text-white">{approvedCount}</strong> members
                                      </span>
                                      <span>
                                        <strong className="text-white">{followerCount}</strong> followers
                                      </span>
                                      <span>
                                        <strong className="text-violet-300">
                                          {net.crewCount || 0}
                                        </strong>{' '}
                                        crews
                                      </span>
                                    </div>
                                  </div>
                                </div>

                                <div className="px-4 py-3 border-t border-white/10 flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => onOpenNetwork?.(net)}
                                    className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                                  >
                                    Open
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busyKey === `pick_${group.id}_${optKey}`}
                                    onClick={handlePickHost}
                                    className="flex-1 min-h-[38px] px-3.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold whitespace-nowrap cursor-pointer"
                                  >
                                    Choose Host
                                  </button>
                                </div>
                              </article>
                            );
                          }

                          return (
                            <article
                              key={optKey}
                              className="rounded-2xl p-4 bg-[#100D18] border border-white/10 flex flex-col justify-between gap-3"
                            >
                              <div className="flex items-start gap-3 min-w-0">
                                <div className="w-12 h-12 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                                  {img ? (
                                    <img
                                      src={img}
                                      alt={opt.name}
                                      className="w-full h-full object-cover"
                                    />
                                  ) : (
                                    <span className="text-sm font-bold text-violet-300">
                                      {opt.name.slice(0, 1).toUpperCase()}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0 flex-1 space-y-0.5">
                                  <p className="text-sm font-bold text-white truncate">{opt.name}</p>
                                  <p className="text-[11px] font-mono-tabular text-amber-300 truncate">
                                    {opt.tonightId || 'VERIFIED HOST'}
                                  </p>
                                  <p className="text-xs text-zinc-400">{opt.subtitle}</p>
                                  {hostUser?.bio && (
                                    <p className="text-[11px] text-zinc-300 line-clamp-2 pt-1">
                                      {hostUser.bio}
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex items-center gap-2 pt-2 border-t border-white/10">
                                {hostUser && onOpenUser && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenUser(hostUser)}
                                    className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                                  >
                                    Open
                                  </button>
                                )}
                                <button
                                  type="button"
                                  disabled={busyKey === `pick_${group.id}_${optKey}`}
                                  onClick={handlePickHost}
                                  className="flex-1 min-h-[38px] px-3.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold whitespace-nowrap cursor-pointer"
                                >
                                  Choose Host
                                </button>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Confirmed Group Roster (ONLY accepted profiles appear here!) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[11px] text-zinc-400">
                    <span className="font-semibold text-white">
                      Confirmed Group Profiles ({accepted.length})
                    </span>
                    {group.hostLocked && (
                      <span className="text-emerald-300 flex items-center gap-1">
                        <Lock className="w-3 h-3" />
                        <span>Roster locked after choosing host</span>
                      </span>
                    )}
                  </div>

                  <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {accepted.map((m) => {
                      const img = getSafeImageSrc(allUsersById[m.uid]?.primaryPhotoUrl || m.photoUrl);
                      return (
                        <div
                          key={m.uid}
                          className="rounded-xl bg-[#07050C] border border-white/10 p-3 flex items-center justify-between gap-2.5"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                              {img ? (
                                <img src={img} alt={m.name} className="w-full h-full object-cover" />
                              ) : (
                                <span className="text-xs font-bold text-violet-300">
                                  {m.name.slice(0, 1).toUpperCase()}
                                </span>
                              )}
                            </div>
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-white truncate">
                                {m.name}
                                {m.role === 'host' ? ' · Host' : ''}
                              </p>
                              <p className="text-[10px] font-mono-tabular text-amber-300 truncate">
                                {m.tonightId || 'Accepted'}
                              </p>
                            </div>
                          </div>

                          {canEditMembers && m.uid !== group.hostUid && (
                            <button
                              type="button"
                              disabled={busyKey === `rm_${group.id}_${m.uid}`}
                              onClick={async () => {
                                setBusyKey(`rm_${group.id}_${m.uid}`);
                                setErrorMsg('');
                                try {
                                  await removeCrowdGroupMember(me, group, m.uid);
                                  setStatusMsg(`Removed ${m.name} from "${group.title}".`);
                                } catch (err) {
                                  setErrorMsg(
                                    err instanceof Error ? err.message : 'Unable to remove member.'
                                  );
                                } finally {
                                  setBusyKey(null);
                                }
                              }}
                              className="w-9 h-9 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 flex items-center justify-center shrink-0 cursor-pointer"
                              aria-label={`Remove ${m.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Pending Invitations Section (shown separately from confirmed members) */}
                {pending.length > 0 && (
                  <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2">
                    <p className="text-[11px] font-semibold text-amber-300">
                      Pending Invitations ({pending.length}) — appears in confirmed group only after acceptance
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {pending.map((p) => (
                        <div
                          key={p.uid}
                          className="rounded-xl bg-[#100D18] border border-white/10 px-3 py-1.5 flex items-center gap-2 text-xs text-zinc-300"
                        >
                          <span>{p.name}</span>
                          {p.tonightId && (
                            <span className="font-mono-tabular text-[10px] text-zinc-500">
                              {p.tonightId}
                            </span>
                          )}
                          {canEditMembers && (
                            <button
                              type="button"
                              onClick={() => removeCrowdGroupMember(me, group, p.uid)}
                              className="text-zinc-500 hover:text-rose-300 cursor-pointer"
                              aria-label={`Cancel invite for ${p.name}`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Add Members Drawer (Host only, until CHOOSE YOUR HOST) */}
                {canEditMembers && (
                  <div className="rounded-2xl bg-[#07050C] border border-violet-500/20 p-3.5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <UserPlus className="w-3.5 h-3.5 text-[#FACC15]" />
                        <span>Invite Friends</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {(
                          [
                            { id: 'following', label: `Following (${followingUsers.length})` },
                            { id: 'followers', label: `Followers (${followerUsers.length})` },
                            { id: 'tonight_id', label: 'TONIGHT ID' },
                          ] as const
                        ).map((src) => (
                          <button
                            key={src.id}
                            type="button"
                            onClick={() =>
                              setInviteSourceTab((prev) => ({ ...prev, [group.id]: src.id }))
                            }
                            className={`min-h-[34px] px-3 rounded-lg text-[11px] font-semibold whitespace-nowrap cursor-pointer ${
                              activeInviteTab === src.id
                                ? 'bg-violet-600 text-white'
                                : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                            }`}
                          >
                            {src.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {activeInviteTab === 'tonight_id' && (
                      <div className="relative">
                        <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          value={rawQuery}
                          onChange={(e) => void handleLookupTonightId(group.id, e.target.value)}
                          placeholder="Enter exact TON-XXXXXX ID or name..."
                          className="w-full min-h-[42px] pl-9 pr-4 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                        />
                      </div>
                    )}

                    {filteredInvitePool.length === 0 ? (
                      <p className="text-[11px] text-zinc-500">
                        {activeInviteTab === 'tonight_id'
                          ? 'Enter a valid TON-XXXXXX ID or friend name to send a crowd invitation.'
                          : `No uninvited users in ${activeInviteTab}.`}
                      </p>
                    ) : (
                      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-52 overflow-y-auto pr-1">
                        {filteredInvitePool.slice(0, 12).map((u) => {
                          const img = getSafeImageSrc(u.primaryPhotoUrl);
                          return (
                            <div
                              key={u.uid}
                              className="rounded-xl bg-[#100D18] border border-white/10 p-2.5 flex items-center justify-between gap-2"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <div className="w-8 h-8 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                                  {img ? (
                                    <img src={img} alt={u.name} className="w-full h-full object-cover" />
                                  ) : (
                                    <span className="text-xs font-bold text-violet-300">
                                      {u.name.slice(0, 1).toUpperCase()}
                                    </span>
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="text-xs font-semibold text-white truncate">{u.name}</p>
                                  <p className="text-[10px] font-mono-tabular text-amber-300 truncate">
                                    {u.tonightId || u.city}
                                  </p>
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={busyKey === `inv_${group.id}_${u.uid}`}
                                onClick={async () => {
                                  setBusyKey(`inv_${group.id}_${u.uid}`);
                                  setErrorMsg('');
                                  try {
                                    await inviteUserToCrowdGroup(me, group, u, blockedUids);
                                    setStatusMsg(`Sent crowd invite to ${u.name}.`);
                                  } catch (err) {
                                    setErrorMsg(
                                      err instanceof Error ? err.message : 'Unable to send invite.'
                                    );
                                  } finally {
                                    setBusyKey(null);
                                  }
                                }}
                                className="min-h-[34px] px-2.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-black text-[11px] font-bold shrink-0 cursor-pointer"
                              >
                                Invite
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
