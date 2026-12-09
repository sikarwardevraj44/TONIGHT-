import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Globe,
  ImagePlus,
  Lock,
  MessageSquare,
  Plus,
  Search,
  ShieldCheck,
  Sparkles,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import {
  BookingDispute,
  Club,
  ClubEvent,
  CrowdBooking,
  CrowdSubmission,
  Crew,
  CrewMember,
  EntityVisibility,
  FollowRecord,
  JoinRequest,
  Network,
  NetworkMember,
  PromoterRole,
  TemporaryChatThread,
  TemporaryCrowdGroup,
  UserPrivate,
  UserProfile,
} from '../types';
import { compressImageFile, getSafeImageSrc } from '../lib/imageUtils';
import {
  filterActiveTemporaryChats,
  filterActiveTemporaryGroups,
} from '../lib/crowdChatLogic';
import {
  approveJoinRequest,
  cancelJoinRequest,
  createNetwork,
  declineJoinRequest,
  followEntity,
  isNetworkVerifiedForHosting,
  rankGlobalSearchResults,
  requestToJoinEntity,
  resolveEntityByCode,
  searchUsersFallback,
  unfollowEntity,
} from '../lib/networkService';
import { CrewDetailView } from './CrewDetailView';
import { NetworkDetailView } from './NetworkDetailView';
import { CrowdHubPanel } from './CrowdHubPanel';
import { MyCrowdPanel } from './MyCrowdPanel';
import { TempChatsPanel } from './TempChatsPanel';

export type NetworkMainEntry = 'my_crowd' | 'chats' | 'create_network';

export type NetworksSubTab =
  | 'my_crowd'
  | 'chats'
  | 'discover'
  | 'my_networks'
  | 'following'
  | 'my_crews'
  | 'requests'
  | 'crowd_hub'
  | 'assignments';

interface NetworksViewProps {
  me: UserProfile;
  myPrivate: UserPrivate | null;
  users: UserProfile[];
  allUsersById: Record<string, UserProfile>;
  networks: Network[];
  crews: Crew[];
  networkMembers: NetworkMember[];
  crewMembers: CrewMember[];
  follows: FollowRecord[];
  joinRequests: JoinRequest[];
  blockedUids: Set<string>;
  isAdmin: boolean;
  promoterRole?: PromoterRole | null;
  clubs?: Club[];
  events?: ClubEvent[];
  crowdSubmissions?: CrowdSubmission[];
  crowdBookings?: CrowdBooking[];
  bookingDisputes?: BookingDispute[];
  temporaryGroups: TemporaryCrowdGroup[];
  temporaryChats: TemporaryChatThread[];
  firstMoveRequests?: import('../types').FirstMoveRequest[];
  activeTempChatId: string | null;
  onSelectTempChatId: (chatId: string | null) => void;
  onExpiredTrigger?: () => void;
  subTab: NetworksSubTab;
  onSubTabChange: (tab: NetworksSubTab) => void;
  selectedNetworkId: string | null;
  selectedCrewId: string | null;
  onSelectNetwork: (network: Network | null) => void;
  onSelectCrew: (crew: Crew | null) => void;
  onOpenUser: (user: UserProfile) => void;
  searchModalOpen?: boolean;
  onOpenSearchModal?: () => void;
  onCloseSearchModal?: () => void;
}

export const NetworksView: React.FC<NetworksViewProps> = ({
  me,
  myPrivate,
  users,
  allUsersById,
  networks,
  crews,
  networkMembers,
  crewMembers,
  follows,
  joinRequests,
  blockedUids,
  isAdmin,
  promoterRole = null,
  clubs = [],
  events = [],
  crowdSubmissions = [],
  crowdBookings = [],
  temporaryGroups,
  temporaryChats,
  firstMoveRequests = [],
  activeTempChatId,
  onSelectTempChatId,
  onExpiredTrigger,
  subTab,
  onSubTabChange,
  selectedNetworkId,
  selectedCrewId,
  onSelectNetwork,
  onSelectCrew,
  onOpenUser,
  searchModalOpen = false,
  onOpenSearchModal,
  onCloseSearchModal,
}) => {
  const [globalQuery, setGlobalQuery] = useState('');
  const [cityFilter, setCityFilter] = useState('ALL');
  const [internalSearchOpen, setInternalSearchOpen] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [netName, setNetName] = useState('');
  const [netCity, setNetCity] = useState(me.city || 'New Delhi');
  const [netDesc, setNetDesc] = useState('');
  const [netVisibility, setNetVisibility] = useState<EntityVisibility>('public');
  const [netCover, setNetCover] = useState('');
  const [netAvatar, setNetAvatar] = useState('');
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [remoteUsers, setRemoteUsers] = useState<UserProfile[]>([]);
  const [remoteNetworks, setRemoteNetworks] = useState<Network[]>([]);
  const [remoteCrews, setRemoteCrews] = useState<Crew[]>([]);

  const coverRef = useRef<HTMLInputElement | null>(null);
  const avatarRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const raw = globalQuery.trim();
    const clean = raw.toUpperCase();
    const isCode = /^(TON|NET|CREW)-[A-Z0-9]{6,10}$/.test(clean);

    if (isCode) {
      const alreadyLocal =
        users.some((u) => (u.tonightId || '').toUpperCase() === clean) ||
        networks.some((n) => n.netId.toUpperCase() === clean) ||
        crews.some((c) => c.crewId.toUpperCase() === clean);
      if (alreadyLocal) return;

      let cancelled = false;
      const timer = window.setTimeout(async () => {
        const resolved = await resolveEntityByCode(clean);
        if (cancelled || !resolved) return;
        if (resolved.kind === 'user' && resolved.user) {
          setRemoteUsers((prev) =>
            prev.some((u) => u.uid === resolved.user!.uid) ? prev : [...prev, resolved.user!]
          );
        } else if (resolved.kind === 'network' && resolved.network) {
          setRemoteNetworks((prev) =>
            prev.some((n) => n.id === resolved.network!.id) ? prev : [...prev, resolved.network!]
          );
        } else if (resolved.kind === 'crew' && resolved.crew) {
          setRemoteCrews((prev) =>
            prev.some((c) => c.id === resolved.crew!.id) ? prev : [...prev, resolved.crew!]
          );
        }
      }, 220);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }

    const cleanLower = raw.replace(/^@/, '').toLowerCase();
    if (cleanLower.length < 2) return;
    const hasLocalUserHit = users.some(
      (u) =>
        (u.username || '').toLowerCase().includes(cleanLower) ||
        u.name.toLowerCase().includes(cleanLower)
    );
    if (hasLocalUserHit) return;

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const found = await searchUsersFallback(raw);
      if (cancelled || found.length === 0) return;
      setRemoteUsers((prev) => {
        const map = new Map(prev.map((u) => [u.uid, u]));
        found.forEach((u) => map.set(u.uid, u));
        return Array.from(map.values());
      });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [globalQuery, users, networks, crews]);

  const myMemberNetworkIds = useMemo(
    () =>
      new Set(
        networkMembers
          .filter((m) => m.userUid === me.uid && m.status === 'approved')
          .map((m) => m.networkId)
      ),
    [networkMembers, me.uid]
  );

  const myMemberCrewIds = useMemo(
    () =>
      new Set(
        crewMembers
          .filter((cm) => cm.userUid === me.uid && cm.status === 'approved')
          .map((cm) => cm.crewId)
      ),
    [crewMembers, me.uid]
  );

  const visibleNetworks = useMemo(
    () =>
      networks.filter(
        (n) =>
          n.status === 'active' &&
          !blockedUids.has(n.ownerUid) &&
          (n.visibility === 'public' ||
            n.ownerUid === me.uid ||
            myMemberNetworkIds.has(n.id) ||
            isAdmin)
      ),
    [networks, blockedUids, me.uid, myMemberNetworkIds, isAdmin]
  );

  const visibleCrews = useMemo(
    () =>
      crews.filter(
        (c) =>
          c.status === 'active' &&
          !blockedUids.has(c.ownerUid) &&
          (c.visibility === 'public' ||
            c.ownerUid === me.uid ||
            c.adminUids.includes(me.uid) ||
            myMemberCrewIds.has(c.id) ||
            isAdmin)
      ),
    [crews, blockedUids, me.uid, myMemberCrewIds, isAdmin]
  );

  const cityOptions = useMemo(() => {
    const set = new Set<string>();
    visibleNetworks.forEach((n) => {
      if (n.city) set.add(n.city);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [visibleNetworks]);

  const mergedUsers = useMemo(() => {
    if (remoteUsers.length === 0) return users;
    const map = new Map<string, UserProfile>();
    users.forEach((u) => map.set(u.uid, u));
    remoteUsers.forEach((u) => {
      if (!map.has(u.uid)) map.set(u.uid, u);
    });
    return Array.from(map.values());
  }, [users, remoteUsers]);

  const mergedNetworks = useMemo(() => {
    if (remoteNetworks.length === 0) return networks;
    const map = new Map<string, Network>();
    networks.forEach((n) => map.set(n.id, n));
    remoteNetworks.forEach((n) => {
      if (!map.has(n.id)) map.set(n.id, n);
    });
    return Array.from(map.values());
  }, [networks, remoteNetworks]);

  const mergedCrews = useMemo(() => {
    if (remoteCrews.length === 0) return crews;
    const map = new Map<string, Crew>();
    crews.forEach((c) => map.set(c.id, c));
    remoteCrews.forEach((c) => {
      if (!map.has(c.id)) map.set(c.id, c);
    });
    return Array.from(map.values());
  }, [crews, remoteCrews]);

  const searchHits = useMemo(
    () =>
      rankGlobalSearchResults(
        globalQuery,
        mergedUsers,
        mergedNetworks,
        mergedCrews,
        me.uid,
        blockedUids,
        myMemberNetworkIds
      ),
    [globalQuery, mergedUsers, mergedNetworks, mergedCrews, me.uid, blockedUids, myMemberNetworkIds]
  );

  const myNetworks = useMemo(
    () =>
      visibleNetworks.filter(
        (n) => n.ownerUid === me.uid || myMemberNetworkIds.has(n.id)
      ),
    [visibleNetworks, me.uid, myMemberNetworkIds]
  );

  const followedNetworks = useMemo(() => {
    const ids = new Set(
      follows
        .filter((f) => f.followerUid === me.uid && f.targetType === 'network')
        .map((f) => f.targetId)
    );
    return networks.filter((n) => n.status === 'active' && ids.has(n.id));
  }, [follows, me.uid, networks]);

  const followedCrews = useMemo(() => {
    const ids = new Set(
      follows
        .filter((f) => f.followerUid === me.uid && f.targetType === 'crew')
        .map((f) => f.targetId)
    );
    return crews.filter((c) => c.status === 'active' && ids.has(c.id));
  }, [follows, me.uid, crews]);

  const myCrews = useMemo(
    () =>
      visibleCrews.filter(
        (c) =>
          c.ownerUid === me.uid ||
          c.adminUids.includes(me.uid) ||
          myMemberCrewIds.has(c.id)
      ),
    [visibleCrews, me.uid, myMemberCrewIds]
  );

  const incomingRequests = useMemo(() => {
    const myAdminCrewIds = new Set(
      crews
        .filter((c) => c.ownerUid === me.uid || c.adminUids.includes(me.uid))
        .map((c) => c.id)
    );
    return joinRequests.filter(
      (r) =>
        r.status === 'pending' &&
        !blockedUids.has(r.applicantUid) &&
        (r.ownerUid === me.uid || (r.targetType === 'crew' && myAdminCrewIds.has(r.targetId)))
    );
  }, [joinRequests, crews, me.uid, blockedUids]);

  const myOutgoingRequests = useMemo(
    () => joinRequests.filter((r) => r.applicantUid === me.uid),
    [joinRequests, me.uid]
  );

  const discoverList = useMemo(() => {
    const q = globalQuery.trim().toLowerCase();
    return visibleNetworks
      .filter((n) => (cityFilter === 'ALL' ? true : n.city.toLowerCase() === cityFilter.toLowerCase()))
      .filter((n) => {
        if (!q) return true;
        return (
          n.name.toLowerCase().includes(q) ||
          n.netId.toLowerCase().includes(q) ||
          n.city.toLowerCase().includes(q) ||
          n.description.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.memberCount || 0) - (a.memberCount || 0));
  }, [visibleNetworks, cityFilter, globalQuery]);

  const mainEntry: NetworkMainEntry =
    subTab === 'my_crowd' ? 'my_crowd' : subTab === 'chats' ? 'chats' : 'create_network';

  const activeTempGroups = useMemo(
    () => filterActiveTemporaryGroups(temporaryGroups, blockedUids, Date.now()),
    [temporaryGroups, blockedUids]
  );

  const activeTempChats = useMemo(
    () => filterActiveTemporaryChats(temporaryChats, me.uid, blockedUids, Date.now()),
    [temporaryChats, me.uid, blockedUids]
  );

  const pendingCrowdInvitesCount = useMemo(
    () =>
      activeTempGroups.filter((g) =>
        g.members.some((m) => m.uid === me.uid && m.status === 'pending')
      ).length,
    [activeTempGroups, me.uid]
  );

  const pendingChatRequestsCount = useMemo(
    () =>
      activeTempChats.filter(
        (c) => c.status === 'pending' && c.recipientUid === me.uid
      ).length,
    [activeTempChats, me.uid]
  );

  const isSearchOpen = Boolean(searchModalOpen || internalSearchOpen);
  const handleOpenSearch = () => {
    if (onOpenSearchModal) onOpenSearchModal();
    else setInternalSearchOpen(true);
  };
  const handleCloseSearch = () => {
    setInternalSearchOpen(false);
    onCloseSearchModal?.();
  };

  const renderGlobalSearchModal = () => {
    if (!isSearchOpen) return null;
    const suggestedProfiles = mergedUsers
      .filter((u) => u.uid !== me.uid && u.accountStatus === 'active' && !blockedUids.has(u.uid))
      .slice(0, 12);

    return (
      <div
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-start justify-center p-4 pt-12 sm:pt-16"
        onClick={handleCloseSearch}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="max-w-2xl w-full max-h-[84vh] overflow-y-auto rounded-3xl bg-[#100D18] border border-violet-500/35 p-5 space-y-4 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.2em] text-[#FACC15]">
                TONIGHT Directory Search
              </p>
              <h3 className="text-lg font-display font-bold text-white">
                Search Profiles, Networks &amp; Crews
              </h3>
            </div>
            <button
              type="button"
              onClick={handleCloseSearch}
              className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              aria-label="Close directory search"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                autoFocus
                value={globalQuery}
                onChange={(e) => setGlobalQuery(e.target.value)}
                placeholder="Search profiles by name, @username, TON-XXXXXX, NET-XXXXXX, or CREW-XXXXXX..."
                className="w-full min-h-[44px] pl-10 pr-10 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
              />
              {globalQuery && (
                <button
                  type="button"
                  onClick={() => setGlobalQuery('')}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <select
              value={cityFilter}
              onChange={(e) => setCityFilter(e.target.value)}
              className="min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-xs font-semibold text-white"
            >
              <option value="ALL">All Cities</option>
              {cityOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          {globalQuery.trim().length === 0 ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 px-1">
                <span>Active Profiles ({suggestedProfiles.length})</span>
                <span>Type a name, @username, or TON / NET / CREW ID</span>
              </div>
              {suggestedProfiles.length === 0 ? (
                <div className="rounded-2xl bg-[#07050C] border border-white/10 p-5 text-center space-y-1">
                  <p className="text-xs font-semibold text-zinc-200">
                    Type a name, @username, or exact TON / NET / CREW ID
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    Works across profiles, permanent promoter networks, and nightlife crews.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 max-h-[50vh] overflow-y-auto pr-1">
                  {suggestedProfiles.map((u) => {
                    const img = getSafeImageSrc(u.primaryPhotoUrl);
                    const isFollowingUser = follows.some(
                      (f) => f.followerUid === me.uid && f.targetType === 'user' && f.targetId === u.uid
                    );
                    return (
                      <div
                        key={`suggest_${u.uid}`}
                        className="rounded-xl p-3 border bg-[#07050C] border-white/10 flex items-center justify-between gap-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            handleCloseSearch();
                            onOpenUser(u);
                          }}
                          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="w-11 h-11 rounded-full overflow-hidden bg-violet-950 shrink-0">
                            {img ? (
                              <img src={img} alt={u.name} className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center font-bold text-sm text-violet-300">
                                {u.name.slice(0, 1).toUpperCase()}
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white truncate">{u.name}</p>
                            <p className="text-[11px] font-mono-tabular text-amber-300 truncate">
                              {u.tonightId || 'TONIGHT'} {u.username ? `· @${u.username}` : ''}
                            </p>
                            <p className="text-[10px] text-zinc-400 truncate">
                              {u.city} · {u.nightlifeVibe}
                            </p>
                          </div>
                        </button>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyId === `modal_follow_${u.uid}`}
                            onClick={async () => {
                              setBusyId(`modal_follow_${u.uid}`);
                              setErrorMsg('');
                              try {
                                if (isFollowingUser) {
                                  await unfollowEntity(me, { type: 'user', user: u });
                                } else {
                                  await followEntity(me, { type: 'user', user: u });
                                }
                              } catch (err) {
                                setErrorMsg(
                                  err instanceof Error ? err.message : 'Unable to update follow status.'
                                );
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                              isFollowingUser
                                ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
                                : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
                            }`}
                          >
                            {isFollowingUser ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Following</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3.5 h-3.5" />
                                <span>Follow</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              handleCloseSearch();
                              onOpenUser(u);
                            }}
                            className="min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            Open
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : searchHits.length === 0 ? (
            <div className="rounded-2xl bg-[#07050C] border border-white/10 p-5 text-center">
              <p className="text-xs text-zinc-400">
                No people, networks, or crews matched &ldquo;{globalQuery}&rdquo;.
              </p>
            </div>
          ) : (
            <div className="space-y-2 max-h-[52vh] overflow-y-auto pr-1">
              <p className="text-[11px] text-zinc-400 px-1">
                Matches ({searchHits.length}) — Exact IDs ranked first
              </p>
              {searchHits.slice(0, 24).map((hit) => {
                const img = getSafeImageSrc(hit.imageUrl);
                const hitUser = hit.kind === 'user' ? hit.user : undefined;
                const isSelfHit = Boolean(hitUser && hitUser.uid === me.uid);
                const isFollowingHitUser = Boolean(
                  hitUser &&
                    follows.some(
                      (f) =>
                        f.followerUid === me.uid &&
                        f.targetType === 'user' &&
                        f.targetId === hitUser.uid
                    )
                );
                const openHit = () => {
                  handleCloseSearch();
                  if (hit.kind === 'user' && hit.user) {
                    onOpenUser(hit.user);
                  } else if (hit.kind === 'network' && hit.network) {
                    onSelectCrew(null);
                    onSelectNetwork(hit.network);
                  } else if (hit.kind === 'crew' && hit.crew) {
                    onSelectCrew(hit.crew);
                  }
                };
                return (
                  <div
                    key={`modal_${hit.kind}_${hit.id}`}
                    className={`rounded-xl p-3 border flex items-center justify-between gap-2.5 ${
                      hit.exactIdMatch
                        ? 'bg-violet-950/40 border-[#FACC15]/50'
                        : 'bg-[#07050C] border-white/10'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={openHit}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="w-11 h-11 rounded-full overflow-hidden bg-violet-950 shrink-0">
                        {img ? (
                          <img src={img} alt={hit.name} className="w-full h-full object-cover" />
                        ) : (
                          <div className="w-full h-full flex items-center justify-center font-bold text-sm text-violet-300">
                            {hit.name.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-bold text-white truncate">{hit.name}</p>
                          {hit.exactIdMatch && (
                            <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#FACC15] text-black shrink-0">
                              Exact ID
                            </span>
                          )}
                          {hit.kind === 'network' &&
                            hit.network &&
                            isNetworkVerifiedForHosting(hit.network) && (
                              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 shrink-0">
                                Verified Host
                              </span>
                            )}
                        </div>
                        <p className="text-[11px] font-mono-tabular text-amber-300 truncate">
                          {hit.code} · {hit.kind.toUpperCase()}
                        </p>
                        <p className="text-[10px] text-zinc-400 truncate">{hit.subtitle}</p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {hitUser && !isSelfHit && (
                        <button
                          type="button"
                          disabled={busyId === `modal_follow_${hitUser.uid}`}
                          onClick={async () => {
                            setBusyId(`modal_follow_${hitUser.uid}`);
                            setErrorMsg('');
                            try {
                              if (isFollowingHitUser) {
                                await unfollowEntity(me, { type: 'user', user: hitUser });
                              } else {
                                await followEntity(me, { type: 'user', user: hitUser });
                              }
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error
                                  ? err.message
                                  : 'Unable to update follow status.'
                              );
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                            isFollowingHitUser
                              ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
                              : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
                          }`}
                        >
                          {isFollowingHitUser ? (
                            <>
                              <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                              <span>Following</span>
                            </>
                          ) : (
                            <>
                              <UserPlus className="w-3.5 h-3.5" />
                              <span>Follow</span>
                            </>
                          )}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={openHit}
                        className="min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        Open
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  };

  // If a Crew is opened -> render CrewDetailView
  const activeCrew = selectedCrewId
    ? mergedCrews.find((c) => c.id === selectedCrewId) || null
    : null;
  if (activeCrew) {
    const parentNet = mergedNetworks.find((n) => n.id === activeCrew.networkId) || null;
    return (
      <>
        <CrewDetailView
          me={me}
          crew={activeCrew}
          parentNetwork={parentNet}
          allUsersById={allUsersById}
          networkMembers={networkMembers}
          crewMembers={crewMembers}
          follows={follows}
          joinRequests={joinRequests}
          blockedUids={blockedUids}
          isAdmin={isAdmin}
          onBack={() => onSelectCrew(null)}
          onOpenNetwork={(net) => {
            onSelectCrew(null);
            onSelectNetwork(net);
          }}
          onOpenUser={onOpenUser}
        />
        {renderGlobalSearchModal()}
      </>
    );
  }

  // If a Network is opened -> render NetworkDetailView
  const activeNetwork = selectedNetworkId
    ? mergedNetworks.find((n) => n.id === selectedNetworkId) || null
    : null;
  if (activeNetwork) {
    return (
      <>
        <NetworkDetailView
          me={me}
          network={activeNetwork}
          allUsersById={allUsersById}
          crews={crews}
          networkMembers={networkMembers}
          crewMembers={crewMembers}
          follows={follows}
          joinRequests={joinRequests}
          blockedUids={blockedUids}
          isAdmin={isAdmin}
          onBack={() => onSelectNetwork(null)}
          onOpenUser={onOpenUser}
          onOpenCrew={(crew) => onSelectCrew(crew)}
        />
        {renderGlobalSearchModal()}
      </>
    );
  }

  const handleCreateNetwork = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setErrorMsg('');
    try {
      const created = await createNetwork(me, {
        name: netName,
        city: netCity,
        description: netDesc,
        coverImage: netCover,
        avatarImage: netAvatar,
        visibility: netVisibility,
      });
      setNetName('');
      setNetDesc('');
      setNetCover('');
      setNetAvatar('');
      setShowCreateModal(false);
      setStatusMsg(`Network "${created.name}" (${created.netId}) launched!`);
      onSelectNetwork(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create network.');
    } finally {
      setCreating(false);
    }
  };

  const renderNetworkCard = (net: Network) => {
    const coverSrc = getSafeImageSrc(net.coverImage);
    const avatarSrc = getSafeImageSrc(net.avatarImage);
    const ownerProfile = allUsersById[net.ownerUid];
    const ownerPhoto = getSafeImageSrc(ownerProfile?.primaryPhotoUrl || net.ownerPhotoUrl);
    const ownerName = ownerProfile?.name || net.ownerName;
    const ownerTid = ownerProfile?.tonightId || net.ownerTonightId;

    const approvedMemberCount = Math.max(
      net.memberCount || 0,
      networkMembers.filter((m) => m.networkId === net.id && m.status === 'approved').length
    );
    const followerCount = Math.max(
      net.followerCount || 0,
      follows.filter((f) => f.targetType === 'network' && f.targetId === net.id).length
    );

    const isOwner = net.ownerUid === me.uid;
    const isMember = isOwner || myMemberNetworkIds.has(net.id);
    const isFollowing = follows.some(
      (f) => f.followerUid === me.uid && f.targetType === 'network' && f.targetId === net.id
    );
    const pendingReq = joinRequests.find(
      (r) =>
        r.targetType === 'network' &&
        r.targetId === net.id &&
        r.applicantUid === me.uid &&
        r.status === 'pending'
    );
    const publicCrews = crews
      .filter((c) => c.networkId === net.id && c.status === 'active' && c.visibility === 'public')
      .slice(0, 3);

    return (
      <article
        key={net.id}
        className="rounded-[26px] overflow-hidden bg-[#100D18] border border-white/10 hover:border-violet-500/35 transition-colors flex flex-col justify-between"
      >
        <div>
          <div
            onClick={() => onSelectNetwork(net)}
            className="relative h-36 bg-gradient-to-br from-violet-950/70 via-[#150E26] to-[#08060F] cursor-pointer"
          >
            {coverSrc && (
              <img
                src={coverSrc}
                alt={net.name}
                loading="lazy"
                className="w-full h-full object-cover"
              />
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/30 to-transparent" />
            <div className="absolute top-3 left-3 flex items-center gap-1.5 text-[11px] font-mono-tabular font-bold text-[#FACC15] bg-black/70 px-2.5 py-1 rounded-lg">
              <span>{net.netId}</span>
              {isNetworkVerifiedForHosting(net) && (
                <span className="inline-flex items-center gap-0.5 text-[10px] font-sans font-semibold text-emerald-300 border-l border-white/15 pl-1.5">
                  <ShieldCheck className="w-3 h-3" />
                  Verified
                </span>
              )}
            </div>
            <div className="absolute top-3 right-3 text-[11px] font-semibold text-zinc-200 bg-black/70 px-2.5 py-1 rounded-lg flex items-center gap-1">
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

          <div className="px-5 pb-4 -mt-8 relative z-10 space-y-3">
            <div className="flex items-end gap-3">
              <button
                type="button"
                onClick={() => onSelectNetwork(net)}
                className="w-16 h-16 rounded-full overflow-hidden border-4 border-[#100D18] bg-[#19122B] shrink-0 cursor-pointer"
              >
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt={net.name}
                    loading="lazy"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center font-display font-bold text-xl text-violet-300">
                    {net.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </button>
              <div className="min-w-0 flex-1 pb-0.5">
                <button
                  type="button"
                  onClick={() => onSelectNetwork(net)}
                  className="text-left block w-full cursor-pointer"
                >
                  <h3 className="text-lg font-display font-bold text-white hover:text-[#FACC15] transition-colors truncate">
                    {net.name}
                  </h3>
                </button>
                <p className="text-xs text-zinc-400 truncate">{net.city}</p>
              </div>
            </div>

            {net.description && (
              <p className="text-xs text-zinc-300 line-clamp-2 leading-relaxed">
                {net.description}
              </p>
            )}

            {/* Owner Profile Chip */}
            <button
              type="button"
              onClick={() => {
                onOpenUser(
                  ownerProfile || {
                    uid: net.ownerUid,
                    tonightId: net.ownerTonightId || '',
                    username: '',
                    name: net.ownerName || 'Host',
                    age: 21,
                    gender: 'Other',
                    city: net.city,
                    bio: '',
                    musicPreferences: [],
                    nightlifeVibe: 'Nightlife',
                    crewMode: 'Solo',
                    nightlifeStatus: 'Going Out Tonight',
                    selectedClubId: '',
                    selectedClubName: '',
                    primaryPhotoId: '',
                    primaryPhotoUrl: net.ownerPhotoUrl || '',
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
              }}
              className="w-full rounded-xl bg-[#07050C] hover:bg-white/5 border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-left cursor-pointer"
            >
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-6 h-6 rounded-full overflow-hidden bg-violet-950 shrink-0">
                  {ownerPhoto && (
                    <img src={ownerPhoto} alt={ownerName} className="w-full h-full object-cover" />
                  )}
                </div>
                <span className="text-xs font-medium text-zinc-200 truncate">
                  Host: {ownerName}
                </span>
              </div>
              <span className="text-[10px] font-mono-tabular text-amber-300 shrink-0">
                {ownerTid || 'Owner'}
              </span>
            </button>

            <div className="flex items-center gap-4 text-xs text-zinc-400 font-mono-tabular">
              <span>
                <strong className="text-white">{approvedMemberCount}</strong> members
              </span>
              <span>
                <strong className="text-white">{followerCount}</strong> followers
              </span>
              <span>
                <strong className="text-violet-300">{net.crewCount || publicCrews.length}</strong>{' '}
                crews
              </span>
            </div>

            {publicCrews.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[10px] uppercase tracking-wider font-semibold text-zinc-500">
                  Public Crews
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {publicCrews.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => onSelectCrew(c)}
                      className="px-2.5 py-1 rounded-lg bg-violet-600/15 hover:bg-violet-600/30 border border-violet-500/25 text-[11px] font-medium text-violet-200 cursor-pointer"
                    >
                      {c.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="p-4 pt-3 border-t border-white/10 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busyId === `follow_${net.id}`}
            onClick={async () => {
              setBusyId(`follow_${net.id}`);
              setErrorMsg('');
              try {
                if (isFollowing) {
                  await unfollowEntity(me, { type: 'network', network: net });
                } else {
                  await followEntity(me, { type: 'network', network: net });
                }
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : 'Unable to update follow status.');
              } finally {
                setBusyId(null);
              }
            }}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
              isFollowing
                ? 'bg-white/10 text-white border border-white/15'
                : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
            }`}
          >
            {isFollowing ? (
              <>
                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Following</span>
              </>
            ) : (
              <>
                <UserPlus className="w-3.5 h-3.5" />
                <span>Follow</span>
              </>
            )}
          </button>

          {!isMember && (
            <button
              type="button"
              disabled={busyId === `join_${net.id}` || Boolean(pendingReq)}
              onClick={async () => {
                setBusyId(`join_${net.id}`);
                setErrorMsg('');
                try {
                  await requestToJoinEntity(me, { type: 'network', network: net });
                  setStatusMsg(`Requested to join ${net.name}.`);
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Unable to send request.');
                } finally {
                  setBusyId(null);
                }
              }}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                pendingReq
                  ? 'bg-amber-500/15 text-amber-200 border border-amber-500/25'
                  : 'bg-violet-600/25 hover:bg-violet-600/40 text-violet-100 border border-violet-500/30'
              }`}
            >
              {pendingReq ? 'Pending' : 'Request to Join'}
            </button>
          )}

          <button
            type="button"
            onClick={() => onSelectNetwork(net)}
            className="min-h-[38px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-white ml-auto cursor-pointer"
          >
            View Network
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="space-y-6">
      {/* Network Top Entry — Strictly Three Main Entry Buttons */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-[#FACC15]">
              Nightlife Social Graph
            </p>
            <h1 className="text-3xl font-display font-bold text-white tracking-tight">
              Network
            </h1>
            <p className="text-xs text-zinc-400">
              Build crowds, manage chats, or run permanent nightlife networks.
            </p>
          </div>

          <button
            type="button"
            onClick={handleOpenSearch}
            className="min-h-[42px] px-4 rounded-2xl bg-[#100D18] hover:bg-white/10 border border-violet-500/35 text-xs font-bold text-[#FACC15] flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>Search Profiles</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => onSubTabChange('my_crowd')}
            className={`min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
              mainEntry === 'my_crowd'
                ? 'bg-violet-600/25 border-violet-400 text-white shadow-[0_0_24px_rgba(139,92,246,0.2)]'
                : 'bg-[#100D18] border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <Users
                className={`w-4 h-4 shrink-0 ${
                  mainEntry === 'my_crowd' ? 'text-[#FACC15]' : 'text-violet-400'
                }`}
              />
              {(pendingCrowdInvitesCount > 0 || activeTempGroups.length > 0) && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular font-bold ${
                    pendingCrowdInvitesCount > 0
                      ? 'bg-[#FACC15] text-black'
                      : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  {pendingCrowdInvitesCount > 0
                    ? `${pendingCrowdInvitesCount} new`
                    : activeTempGroups.length}
                </span>
              )}
            </div>
            <span className="text-xs sm:text-sm font-display font-bold tracking-wide mt-1.5 block truncate">
              MY CROWD
            </span>
          </button>

          <button
            type="button"
            onClick={() => onSubTabChange('chats')}
            className={`min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
              mainEntry === 'chats'
                ? 'bg-violet-600/25 border-violet-400 text-white shadow-[0_0_24px_rgba(139,92,246,0.2)]'
                : 'bg-[#100D18] border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <MessageSquare
                className={`w-4 h-4 shrink-0 ${
                  mainEntry === 'chats' ? 'text-[#FACC15]' : 'text-violet-400'
                }`}
              />
              {(pendingChatRequestsCount > 0 || activeTempChats.length > 0) && (
                <span
                  className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular font-bold ${
                    pendingChatRequestsCount > 0
                      ? 'bg-[#FACC15] text-black'
                      : 'bg-white/10 text-zinc-200'
                  }`}
                >
                  {pendingChatRequestsCount > 0
                    ? `${pendingChatRequestsCount} req`
                    : activeTempChats.length}
                </span>
              )}
            </div>
            <span className="text-xs sm:text-sm font-display font-bold tracking-wide mt-1.5 block truncate">
              CHATS
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (mainEntry !== 'create_network') {
                onSubTabChange('discover');
              }
            }}
            className={`min-h-[54px] px-3 py-2.5 rounded-2xl border text-left transition-all cursor-pointer flex flex-col justify-between ${
              mainEntry === 'create_network'
                ? 'bg-[#FACC15]/15 border-[#FACC15] text-white shadow-[0_0_24px_rgba(250,204,21,0.14)]'
                : 'bg-[#100D18] border-white/10 text-zinc-300 hover:border-white/25 hover:text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <Globe
                className={`w-4 h-4 shrink-0 ${
                  mainEntry === 'create_network' ? 'text-[#FACC15]' : 'text-violet-400'
                }`}
              />
              {incomingRequests.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono-tabular font-bold bg-[#FACC15] text-black">
                  {incomingRequests.length} req
                </span>
              )}
            </div>
            <span className="text-xs sm:text-sm font-display font-bold tracking-wide mt-1.5 block truncate">
              CREATE NETWORK
            </span>
          </button>
        </div>
      </section>

      {mainEntry === 'my_crowd' && (
        <MyCrowdPanel
          me={me}
          users={mergedUsers}
          allUsersById={allUsersById}
          follows={follows}
          blockedUids={blockedUids}
          clubs={clubs}
          events={events}
          bookings={crowdBookings}
          groups={temporaryGroups}
          networks={networks}
          networkMembers={networkMembers}
          onOpenTempChat={(thread) => {
            onSelectTempChatId(thread.id);
            onSubTabChange('chats');
          }}
          onOpenNetwork={(net) => {
            onSelectCrew(null);
            onSelectNetwork(net);
          }}
          onOpenUser={onOpenUser}
        />
      )}

      {mainEntry === 'chats' && (
        <TempChatsPanel
          me={me}
          myPrivate={myPrivate}
          users={mergedUsers}
          allUsersById={allUsersById}
          follows={follows}
          blockedUids={blockedUids}
          clubs={clubs}
          chats={temporaryChats}
          firstMoveRequests={firstMoveRequests}
          activeChatId={activeTempChatId}
          onSelectChatId={onSelectTempChatId}
          onExpiredTrigger={onExpiredTrigger}
        />
      )}

      {mainEntry === 'create_network' && (
        <>
          {/* Permanent Network Management Header + Create Network Modal Trigger */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-3xl bg-[#100D18] border border-violet-500/20 p-5">
            <div>
              <h2 className="text-xl font-display font-bold text-white">
                Permanent Networks &amp; Crews
              </h2>
              <p className="text-xs text-zinc-400">
                Create permanent NET/CREW IDs, manage members, followers, and club crowd operations.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                setNetAvatar('');
                setNetCover('');
                setErrorMsg('');
                setShowCreateModal(true);
              }}
              className="min-h-[42px] px-5 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold text-xs flex items-center gap-2 self-start sm:self-auto cursor-pointer shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>New Permanent Network</span>
            </button>
          </div>

          {/* Global Search Bar */}
      <div className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder="Search TON-XXXXXX, NET-XXXXXX, CREW-XXXXXX, name, or @username..."
              className="w-full min-h-[44px] pl-10 pr-10 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
            />
            {globalQuery && (
              <button
                type="button"
                onClick={() => setGlobalQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
                aria-label="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={cityFilter}
            onChange={(e) => setCityFilter(e.target.value)}
            className="min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-xs font-semibold text-white"
          >
            <option value="ALL">All Cities</option>
            {cityOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {/* Live Global Search Results Dropdown / Panel when typing */}
        {globalQuery.trim().length > 0 && (
          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-zinc-400 px-1">
              <span>
                Global Results ({searchHits.length}) — Exact ID matches ranked first
              </span>
            </div>
            {searchHits.length === 0 ? (
              <p className="text-xs text-zinc-500 px-2 py-3">
                No people, networks, or crews matched &ldquo;{globalQuery}&rdquo;.
              </p>
            ) : (
              <div className="grid sm:grid-cols-2 gap-2 max-h-80 overflow-y-auto pr-1">
                {searchHits.slice(0, 20).map((hit) => {
                  const img = getSafeImageSrc(hit.imageUrl);
                  const hitUser = hit.kind === 'user' ? hit.user : undefined;
                  const isSelfHit = Boolean(hitUser && hitUser.uid === me.uid);
                  const isFollowingHitUser = Boolean(
                    hitUser &&
                      follows.some(
                        (f) =>
                          f.followerUid === me.uid &&
                          f.targetType === 'user' &&
                          f.targetId === hitUser.uid
                      )
                  );
                  return (
                    <div
                      key={`${hit.kind}_${hit.id}`}
                      className={`rounded-xl p-3 border flex items-center justify-between gap-2.5 ${
                        hit.exactIdMatch
                          ? 'bg-violet-950/40 border-[#FACC15]/50'
                          : 'bg-[#100D18] border-white/10'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          if (hit.kind === 'user' && hit.user) onOpenUser(hit.user);
                          else if (hit.kind === 'network' && hit.network) onSelectNetwork(hit.network);
                          else if (hit.kind === 'crew' && hit.crew) onSelectCrew(hit.crew);
                        }}
                        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="w-11 h-11 rounded-full overflow-hidden bg-violet-950 shrink-0">
                          {img ? (
                            <img
                              src={img}
                              alt={hit.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center font-bold text-sm text-violet-300">
                              {hit.name.slice(0, 1).toUpperCase()}
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-xs font-bold text-white truncate">{hit.name}</p>
                            {hit.exactIdMatch && (
                              <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-[#FACC15] text-black shrink-0">
                                Exact ID
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] font-mono-tabular text-amber-300 truncate">
                            {hit.code} · {hit.kind.toUpperCase()}
                          </p>
                          <p className="text-[10px] text-zinc-400 truncate">{hit.subtitle}</p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {hitUser && !isSelfHit && (
                          <button
                            type="button"
                            disabled={busyId === `follow_user_${hitUser.uid}`}
                            onClick={async () => {
                              setBusyId(`follow_user_${hitUser.uid}`);
                              setErrorMsg('');
                              setStatusMsg('');
                              try {
                                if (isFollowingHitUser) {
                                  await unfollowEntity(me, { type: 'user', user: hitUser });
                                  setStatusMsg(`Unfollowed ${hitUser.name}.`);
                                } else {
                                  await followEntity(me, { type: 'user', user: hitUser });
                                  setStatusMsg(`Now following ${hitUser.name}.`);
                                }
                              } catch (err) {
                                setErrorMsg(
                                  err instanceof Error
                                    ? err.message
                                    : 'Unable to update follow status.'
                                );
                              } finally {
                                setBusyId(null);
                              }
                            }}
                            className={`min-h-[36px] px-2.5 rounded-lg text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-60 ${
                              isFollowingHitUser
                                ? 'bg-white/10 hover:bg-white/15 border border-white/15 text-white'
                                : 'bg-[#FACC15] hover:bg-[#EAB308] text-black'
                            }`}
                          >
                            {isFollowingHitUser ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5 text-emerald-400" />
                                <span>Following</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3.5 h-3.5" />
                                <span>Follow</span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            if (hit.kind === 'user' && hit.user) onOpenUser(hit.user);
                            else if (hit.kind === 'network' && hit.network) onSelectNetwork(hit.network);
                            else if (hit.kind === 'crew' && hit.crew) onSelectCrew(hit.crew);
                          }}
                          className="min-h-[36px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Open
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'discover', label: `Discover Networks (${discoverList.length})` },
          { id: 'my_networks', label: `My Networks (${myNetworks.length})` },
          {
            id: 'following',
            label: `Following (${followedNetworks.length + followedCrews.length})`,
          },
          { id: 'my_crews', label: `My Crews (${myCrews.length})` },
          {
            id: 'requests',
            label: `Join Requests (${incomingRequests.length + myOutgoingRequests.filter((r) => r.status === 'pending').length})`,
          },
          {
            id: 'crowd_hub',
            label: `Crowd Hub (${crowdBookings.length})`,
          },
          ...(promoterRole?.active || isAdmin
            ? [
                {
                  id: 'assignments',
                  label: `Assignments (${crowdBookings.filter((b) => b.supplyMode === 'plus_crowd').length})`,
                },
              ]
            : []),
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSubTabChange(item.id as NetworksSubTab)}
            className={`min-h-[40px] px-4 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              subTab === item.id
                ? 'bg-violet-600 text-white'
                : 'bg-[#100D18] border border-white/10 text-zinc-300 hover:text-white'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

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

      {/* Sub-Tab Content */}
      {subTab === 'discover' && (
        discoverList.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-3">
            <Globe className="w-8 h-8 text-violet-400 mx-auto" />
            <p className="text-sm font-bold text-white">No networks match this filter yet</p>
            <p className="text-xs text-zinc-400">
              Launch the first nightlife network in your city and invite crews in.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {discoverList.map(renderNetworkCard)}
          </div>
        )
      )}

      {subTab === 'my_networks' && (
        myNetworks.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-3">
            <Users className="w-8 h-8 text-violet-400 mx-auto" />
            <p className="text-sm font-bold text-white">You haven&apos;t joined a network yet</p>
            <p className="text-xs text-zinc-400">
              Create your own network or request to join one from Discover Networks.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
            {myNetworks.map(renderNetworkCard)}
          </div>
        )
      )}

      {subTab === 'following' && (
        <div className="space-y-6">
          <div className="space-y-3">
            <h2 className="text-base font-display font-bold text-white">
              Followed Networks ({followedNetworks.length})
            </h2>
            {followedNetworks.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Networks you follow appear here. Following keeps you connected without granting automatic membership.
              </p>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
                {followedNetworks.map(renderNetworkCard)}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <h2 className="text-base font-display font-bold text-white">
              Followed Crews ({followedCrews.length})
            </h2>
            {followedCrews.length === 0 ? (
              <p className="text-xs text-zinc-400">No followed crews yet.</p>
            ) : (
              <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
                {followedCrews.map((c) => (
                  <div
                    key={c.id}
                    className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{c.name}</p>
                      <p className="text-[11px] font-mono-tabular text-zinc-400">
                        {c.crewId} · {c.networkName}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectCrew(c)}
                      className="min-h-[36px] px-3 rounded-xl bg-violet-600/20 text-violet-200 text-xs font-semibold cursor-pointer shrink-0"
                    >
                      Open
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {subTab === 'my_crews' && (
        myCrews.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-2">
            <Sparkles className="w-8 h-8 text-[#FACC15] mx-auto" />
            <p className="text-sm font-bold text-white">No crew memberships yet</p>
            <p className="text-xs text-zinc-400">
              Open any network and tap a Crew cluster to request joining or create one inside a network you own.
            </p>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
            {myCrews.map((c) => (
              <div
                key={c.id}
                className="rounded-2xl bg-[#100D18] border border-violet-500/20 p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-12 h-12 rounded-full overflow-hidden bg-violet-950 shrink-0">
                      {getSafeImageSrc(c.avatarImage) ? (
                        <img
                          src={getSafeImageSrc(c.avatarImage)}
                          alt={c.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-bold text-lg text-[#FACC15]">
                          {c.name.slice(0, 1).toUpperCase()}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0">
                      <h3 className="text-base font-display font-bold text-white truncate">
                        {c.name}
                      </h3>
                      <p className="text-[11px] font-mono-tabular text-zinc-400">
                        {c.crewId} · {c.memberCount} members
                      </p>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-zinc-400 truncate">Network: {c.networkName}</p>
                <button
                  type="button"
                  onClick={() => onSelectCrew(c)}
                  className="w-full min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                >
                  Open Crew Page
                </button>
              </div>
            ))}
          </div>
        )
      )}

      {subTab === 'requests' && (
        <div className="space-y-6">
          {/* Incoming Requests to Review */}
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 space-y-3">
            <h2 className="text-base font-display font-bold text-white">
              Incoming Join Requests ({incomingRequests.length})
            </h2>
            {incomingRequests.length === 0 ? (
              <p className="text-xs text-zinc-400">
                Pending join requests for networks and crews you manage will appear here.
              </p>
            ) : (
              <div className="space-y-2.5">
                {incomingRequests.map((req) => {
                  const targetNet = networks.find((n) => n.id === req.networkId) || null;
                  const targetCrew =
                    req.targetType === 'crew'
                      ? crews.find((c) => c.id === req.targetId) || null
                      : null;
                  return (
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
                            {req.applicantName}{' '}
                            <span className="font-mono-tabular text-xs text-amber-300">
                              ({req.applicantTonightId || 'Member'})
                            </span>
                          </p>
                          <p className="text-xs text-zinc-400">
                            Requested to join <strong>{req.targetName}</strong> ({req.targetCode})
                          </p>
                          {req.message && (
                            <p className="text-xs text-zinc-300 mt-1">&ldquo;{req.message}&rdquo;</p>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={async () => {
                            setBusyId(req.id);
                            try {
                              await approveJoinRequest(me.uid, req, targetNet, targetCrew);
                              setStatusMsg(`Approved ${req.applicantName} into ${req.targetName}.`);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="min-h-[38px] px-4 rounded-xl bg-emerald-500 text-black text-xs font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyId === req.id}
                          onClick={async () => {
                            setBusyId(req.id);
                            try {
                              await declineJoinRequest(me.uid, req);
                              setStatusMsg(`Declined request from ${req.applicantName}.`);
                            } finally {
                              setBusyId(null);
                            }
                          }}
                          className="min-h-[38px] px-4 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Outgoing Sent Requests */}
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
            <h2 className="text-base font-display font-bold text-white">
              My Sent Requests ({myOutgoingRequests.length})
            </h2>
            {myOutgoingRequests.length === 0 ? (
              <p className="text-xs text-zinc-400">No join requests submitted yet.</p>
            ) : (
              <div className="space-y-2.5">
                {myOutgoingRequests.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-2xl bg-[#07050C] border border-white/10 p-4 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{req.targetName}</p>
                      <p className="text-[11px] font-mono-tabular text-zinc-400">
                        {req.targetCode} · {req.targetType.toUpperCase()} ·{' '}
                        <span
                          className={
                            req.status === 'approved'
                              ? 'text-emerald-300'
                              : req.status === 'pending'
                                ? 'text-amber-300'
                                : 'text-zinc-500'
                          }
                        >
                          {req.status.toUpperCase()}
                        </span>
                      </p>
                    </div>
                    {req.status === 'pending' && (
                      <button
                        type="button"
                        disabled={busyId === req.id}
                        onClick={async () => {
                          setBusyId(req.id);
                          try {
                            await cancelJoinRequest(req);
                          } finally {
                            setBusyId(null);
                          }
                        }}
                        className="min-h-[36px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-zinc-200 flex items-center gap-1 cursor-pointer"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {(subTab === 'crowd_hub' || subTab === 'assignments') && (
        <CrowdHubPanel
          mode={subTab}
          me={me}
          promoterRole={promoterRole}
          isAdmin={isAdmin}
          clubs={clubs}
          events={events}
          submissions={crowdSubmissions}
          bookings={crowdBookings}
        />
      )}
        </>
      )}

      {/* Create Network Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateNetwork}
            className="max-w-lg w-full max-h-[90vh] overflow-y-auto rounded-3xl bg-[#100D18] border border-violet-500/35 p-6 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-display font-bold text-white">Create Network</h3>
                <p className="text-[11px] text-zinc-400">
                  Mints a permanent NET-XXXXXX identifier on TONIGHT.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="w-8 h-8 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-300">
                    Network Avatar (Circle)
                  </span>
                  {netAvatar && (
                    <button
                      type="button"
                      onClick={() => setNetAvatar('')}
                      className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full overflow-hidden border border-violet-500/40 bg-[#140E22] shrink-0 flex items-center justify-center">
                    {netAvatar ? (
                      <img src={netAvatar} alt="Avatar preview" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-sm font-display font-bold text-violet-300">
                        {(netName || 'N').slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <input
                    ref={avatarRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      try {
                        setNetAvatar(await compressImageFile(f, 512));
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Unable to process avatar image.');
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => avatarRef.current?.click()}
                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-violet-400" />
                    <span>{netAvatar ? 'Change Avatar' : 'Upload Avatar'}</span>
                  </button>
                </div>
              </div>

              <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-zinc-300">
                    Cover Banner (Header)
                  </span>
                  {netCover && (
                    <button
                      type="button"
                      onClick={() => setNetCover('')}
                      className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-3">
                  <div className="w-20 h-12 rounded-xl overflow-hidden border border-white/15 bg-gradient-to-br from-violet-950/70 to-[#140E22] shrink-0 flex items-center justify-center">
                    {netCover ? (
                      <img src={netCover} alt="Cover preview" className="w-full h-full object-cover" />
                    ) : (
                      <span className="text-[10px] text-zinc-500">Banner</span>
                    )}
                  </div>
                  <input
                    ref={coverRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (!f) return;
                      try {
                        setNetCover(await compressImageFile(f, 960));
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Unable to process cover image.');
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => coverRef.current?.click()}
                    className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ImagePlus className="w-3.5 h-3.5 text-[#FACC15]" />
                    <span>{netCover ? 'Change Cover' : 'Upload Cover'}</span>
                  </button>
                </div>
              </div>
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Network Name *</label>
              <input
                value={netName}
                onChange={(e) => setNetName(e.target.value)}
                required
                maxLength={80}
                placeholder="e.g. Delhi Afterhours Collective"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="text-zinc-400 block mb-1">City *</label>
                <input
                  value={netCity}
                  onChange={(e) => setNetCity(e.target.value)}
                  required
                  maxLength={80}
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                />
              </div>
              <div>
                <label className="text-zinc-400 block mb-1">Visibility</label>
                <select
                  value={netVisibility}
                  onChange={(e) => setNetVisibility(e.target.value as EntityVisibility)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                >
                  <option value="public">Public Network</option>
                  <option value="private">Private Network</option>
                </select>
              </div>
            </div>

            <div>
              <label className="text-zinc-400 block mb-1">Description</label>
              <textarea
                value={netDesc}
                onChange={(e) => setNetDesc(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="Share your nightlife focus, music genres, and preferred clubs..."
                className="w-full p-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold text-sm cursor-pointer"
            >
              {creating ? 'Minting NET ID...' : 'Launch Network'}
            </button>
          </form>
        </div>
      )}

      {renderGlobalSearchModal()}
    </div>
  );
};
