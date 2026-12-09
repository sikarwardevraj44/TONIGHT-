import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Crown,
  Eye,
  Globe,
  Lock,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import type {
  Crew,
  CrewMember,
  FollowRecord,
  JoinRequest,
  Network,
  NetworkHostVerificationStatus,
  NetworkMember,
  UserProfile,
} from '../types';
import { getSafeImageSrc } from '../lib/imageUtils';
import {
  adminAddOrPromoteNetworkHost,
  AdminNetworkInspectionBundle,
  adminRemoveOrDemoteNetworkMember,
  adminUpdateCrewStatus,
  adminUpdateNetworkStatus,
  adminVerifyPermanentNetwork,
  deleteCrewCompletely,
  fetchNetworkDetailsForAdmin,
  getEffectiveNetworkPromoterUids,
  isNetworkVerifiedForHosting,
} from '../lib/networkService';

interface AdminNetworkPromotersPanelProps {
  me: UserProfile;
  users: UserProfile[];
  networks: Network[];
  crews: Crew[];
  networkMembers: NetworkMember[];
  crewMembers: CrewMember[];
  follows: FollowRecord[];
  joinRequests: JoinRequest[];
  inspectedNetworkId: string | null;
  onInspectNetworkId: (networkId: string | null) => void;
  onAudit: (action: string, targetType: string, targetId: string, details: string) => void;
  onStatus: (msg: string) => void;
  onError: (msg: string) => void;
}

export const AdminNetworkPromotersPanel: React.FC<AdminNetworkPromotersPanelProps> = ({
  me,
  users,
  networks,
  crews,
  networkMembers,
  crewMembers,
  follows,
  joinRequests,
  inspectedNetworkId,
  onInspectNetworkId,
  onAudit,
  onStatus,
  onError,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'pending' | 'verified' | 'rejected'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Detail modal state when opening a NET-XXXXXX ID
  const [bundle, setBundle] = useState<AdminNetworkInspectionBundle | null>(null);
  const [loadingBundle, setLoadingBundle] = useState(false);
  const [qualNote, setQualNote] = useState('');
  const [memberSearch, setMemberSearch] = useState('');
  const [promoteSearch, setPromoteSearch] = useState('');

  const usersByUid = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    users.forEach((u) => {
      map[u.uid] = u;
    });
    return map;
  }, [users]);

  const inspectedNetwork = useMemo(
    () => (inspectedNetworkId ? networks.find((n) => n.id === inspectedNetworkId) || null : null),
    [networks, inspectedNetworkId]
  );

  const loadInspectionBundle = async (networkId: string) => {
    setLoadingBundle(true);
    try {
      const res = await fetchNetworkDetailsForAdmin(networkId);
      setBundle(res);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load network crowd details.');
    } finally {
      setLoadingBundle(false);
    }
  };

  useEffect(() => {
    if (!inspectedNetwork) {
      setBundle(null);
      setMemberSearch('');
      setPromoteSearch('');
      return;
    }
    setQualNote(inspectedNetwork.hostQualificationNote || '');
    void loadInspectionBundle(inspectedNetwork.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspectedNetwork?.id]);

  const counts = useMemo(() => {
    let pending = 0;
    let verified = 0;
    let rejected = 0;
    networks.forEach((n) => {
      if (isNetworkVerifiedForHosting(n)) verified += 1;
      else if (n.hostVerificationStatus === 'rejected') rejected += 1;
      else pending += 1;
    });
    return { pending, verified, rejected, all: networks.length };
  }, [networks]);

  const filteredNetworks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return networks
      .filter((n) => {
        if (filterMode === 'verified') return isNetworkVerifiedForHosting(n);
        if (filterMode === 'rejected') return !isNetworkVerifiedForHosting(n) && n.hostVerificationStatus === 'rejected';
        if (filterMode === 'pending') return !isNetworkVerifiedForHosting(n) && n.hostVerificationStatus !== 'rejected';
        return true;
      })
      .filter((n) => {
        if (!q) return true;
        return (
          n.netId.toLowerCase().includes(q) ||
          n.name.toLowerCase().includes(q) ||
          n.ownerName.toLowerCase().includes(q) ||
          (n.ownerTonightId || '').toLowerCase().includes(q) ||
          n.city.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
  }, [networks, filterMode, searchQuery]);

  const handleQualifyDecision = async (
    net: Network,
    decision: NetworkHostVerificationStatus,
    customNote?: string
  ) => {
    setBusyKey(`qual_${net.id}`);
    onError('');
    try {
      await adminVerifyPermanentNetwork(
        me.uid,
        net,
        decision,
        customNote !== undefined ? customNote : net.hostQualificationNote || ''
      );
      onAudit(
        'network_host_qualification',
        'network',
        net.id,
        `${net.netId} (${net.name}) -> ${decision}`
      );
      onStatus(
        decision === 'verified'
          ? `${net.name} (${net.netId}) is now VERIFIED and visible in Choose Your Host.`
          : decision === 'rejected'
            ? `${net.name} (${net.netId}) marked Not Qualified and removed from Choose Your Host.`
            : `${net.name} (${net.netId}) returned to Pending Qualification.`
      );
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to update qualification status.');
    } finally {
      setBusyKey(null);
    }
  };

  // Merge on-demand bundle + live prop snapshots for the inspected network
  const activeMembers = useMemo(() => {
    if (!inspectedNetwork) return [];
    const map = new Map<string, NetworkMember>();
    networkMembers
      .filter((m) => m.networkId === inspectedNetwork.id)
      .forEach((m) => map.set(m.userUid, m));
    (bundle?.members || []).forEach((m) => map.set(m.userUid, m));
    return Array.from(map.values()).sort((a, b) => {
      const rank = (r: NetworkMember['role']) => (r === 'owner' ? 0 : r === 'admin' ? 1 : 2);
      return rank(a.role) - rank(b.role) || a.userName.localeCompare(b.userName);
    });
  }, [inspectedNetwork, networkMembers, bundle]);

  const activeCrews = useMemo(() => {
    if (!inspectedNetwork) return [];
    const map = new Map<string, Crew>();
    crews
      .filter((c) => c.networkId === inspectedNetwork.id)
      .forEach((c) => map.set(c.id, c));
    (bundle?.crews || []).forEach((c) => map.set(c.id, c));
    return Array.from(map.values());
  }, [inspectedNetwork, crews, bundle]);

  const activeCrewMembers = useMemo(() => {
    if (!inspectedNetwork) return [];
    const map = new Map<string, CrewMember>();
    crewMembers
      .filter((cm) => cm.networkId === inspectedNetwork.id)
      .forEach((cm) => map.set(cm.id, cm));
    (bundle?.crewMembers || []).forEach((cm) => map.set(cm.id, cm));
    return Array.from(map.values());
  }, [inspectedNetwork, crewMembers, bundle]);

  const activeRequests = useMemo(() => {
    if (!inspectedNetwork) return [];
    const map = new Map<string, JoinRequest>();
    joinRequests
      .filter((r) => r.networkId === inspectedNetwork.id && r.status === 'pending')
      .forEach((r) => map.set(r.id, r));
    (bundle?.joinRequests || [])
      .filter((r) => r.status === 'pending')
      .forEach((r) => map.set(r.id, r));
    return Array.from(map.values());
  }, [inspectedNetwork, joinRequests, bundle]);

  const inspectedHostUids = useMemo(() => {
    if (!inspectedNetwork) return [];
    return getEffectiveNetworkPromoterUids(inspectedNetwork, activeMembers);
  }, [inspectedNetwork, activeMembers]);

  const inspectedHostSet = useMemo(() => new Set(inspectedHostUids), [inspectedHostUids]);

  const filteredModalMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return activeMembers;
    return activeMembers.filter(
      (m) =>
        m.userName.toLowerCase().includes(q) ||
        (m.userTonightId || '').toLowerCase().includes(q) ||
        m.userUid.toLowerCase().includes(q)
    );
  }, [activeMembers, memberSearch]);

  const promoteCandidates = useMemo(() => {
    const q = promoteSearch.trim().toLowerCase();
    if (!q) return [];
    return users
      .filter((u) => u.accountStatus === 'active' && !inspectedHostSet.has(u.uid))
      .filter(
        (u) =>
          u.name.toLowerCase().includes(q) ||
          (u.tonightId || '').toLowerCase().includes(q) ||
          (u.username || '').toLowerCase().includes(q)
      )
      .slice(0, 6);
  }, [users, promoteSearch, inspectedHostSet]);

  return (
    <div className="space-y-5">
      {/* Section Title + Search */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 rounded-3xl bg-[#100D18] border border-violet-500/20 p-5">
        <div className="space-y-1">
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#FACC15]">
            Separate Network Promoter Space
          </p>
          <h2 className="text-xl font-display font-bold text-white flex items-center gap-2">
            <Crown className="w-5 h-5 text-[#FACC15]" />
            <span>Network Promoters &amp; Host Verification</span>
          </h2>
          <p className="text-xs text-zinc-400">
            Open any permanent network ID (NET-XXXXXX) to inspect its crowd, crews, members, and hosts, remove any member or host, and verify whether that network appears in MY CROWD &rarr; CHOOSE YOUR HOST.
          </p>
        </div>

        <div className="relative w-full lg:w-80 shrink-0">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search NET-ID, network, host, city..."
            className="w-full min-h-[42px] pl-9 pr-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
          />
        </div>
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'all', label: `All Permanent Networks (${counts.all})` },
          { id: 'pending', label: `Pending Review (${counts.pending})` },
          { id: 'verified', label: `Verified Host Networks (${counts.verified})` },
          { id: 'rejected', label: `Not Qualified (${counts.rejected})` },
        ].map((tabItem) => (
          <button
            key={tabItem.id}
            type="button"
            onClick={() => setFilterMode(tabItem.id as typeof filterMode)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
              filterMode === tabItem.id
                ? 'bg-[#FACC15] text-black font-bold'
                : 'bg-[#100D18] border border-white/10 text-zinc-300 hover:text-white'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {/* Permanent Networks List */}
      {filteredNetworks.length === 0 ? (
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-2">
          <Globe className="w-8 h-8 text-violet-400 mx-auto" />
          <p className="text-sm font-bold text-white">No permanent networks match this filter</p>
          <p className="text-xs text-zinc-400">
            Newly created permanent networks (NET-XXXXXX) appear here for host qualification and member management.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredNetworks.map((net) => {
            const verified = isNetworkVerifiedForHosting(net);
            const rejected = !verified && net.hostVerificationStatus === 'rejected';
            const netHostUids = getEffectiveNetworkPromoterUids(
              net,
              networkMembers.filter((m) => m.networkId === net.id)
            );
            const avatarSrc = getSafeImageSrc(net.avatarImage || net.ownerPhotoUrl);
            const followerTotal = Math.max(
              net.followerCount || 0,
              follows.filter((f) => f.targetType === 'network' && f.targetId === net.id).length
            );

            return (
              <div
                key={net.id}
                className="rounded-2xl bg-[#100D18] border border-white/10 hover:border-violet-500/30 p-4 flex flex-col xl:flex-row xl:items-center justify-between gap-4 text-xs"
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => onInspectNetworkId(net.id)}
                    className="w-12 h-12 rounded-2xl overflow-hidden bg-violet-950 border border-white/10 shrink-0 flex items-center justify-center cursor-pointer"
                  >
                    {avatarSrc ? (
                      <img src={avatarSrc} alt={net.name} className="w-full h-full object-cover" />
                    ) : (
                      <span className="font-display font-bold text-base text-[#FACC15]">
                        {net.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </button>

                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => onInspectNetworkId(net.id)}
                        className="font-mono-tabular font-bold text-[#FACC15] hover:underline cursor-pointer"
                      >
                        {net.netId}
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectNetworkId(net.id)}
                        className="text-sm font-display font-bold text-white hover:text-[#FACC15] truncate cursor-pointer"
                      >
                        {net.name}
                      </button>
                      {verified ? (
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 text-[10px] font-bold uppercase flex items-center gap-1">
                          <ShieldCheck className="w-3 h-3" />
                          <span>Verified · In Choose Your Host</span>
                        </span>
                      ) : rejected ? (
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-bold uppercase">
                          Not Qualified
                        </span>
                      ) : (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 text-[10px] font-bold uppercase">
                          Pending Verification
                        </span>
                      )}
                      {net.status === 'suspended' && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 text-[10px] font-bold uppercase">
                          Suspended
                        </span>
                      )}
                    </div>

                    <p className="text-zinc-400">
                      Primary Host: <strong className="text-zinc-200">{net.ownerName}</strong> ({net.ownerTonightId || net.ownerUid.slice(0, 8)}) · {netHostUids.length} active host{netHostUids.length === 1 ? '' : 's'} · {net.city} · {net.visibility}
                    </p>
                    <p className="text-zinc-500 font-mono-tabular">
                      Crowd: <strong className="text-zinc-200">{net.memberCount}</strong> members ·{' '}
                      <strong className="text-zinc-200">{net.crewCount}</strong> crews ·{' '}
                      <strong className="text-zinc-200">{followerTotal}</strong> followers
                      {net.hostQualificationNote ? ` · Note: ${net.hostQualificationNote}` : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onInspectNetworkId(net.id)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-violet-600/25 hover:bg-violet-600/40 border border-violet-500/30 text-violet-100 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Open ID &amp; Crowd</span>
                  </button>

                  {!verified ? (
                    <button
                      type="button"
                      disabled={busyKey === `qual_${net.id}`}
                      onClick={() => void handleQualifyDecision(net, 'verified')}
                      className="min-h-[38px] px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Verify Network</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={busyKey === `qual_${net.id}`}
                      onClick={() => void handleQualifyDecision(net, 'rejected')}
                      className="min-h-[38px] px-3.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Unverify</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Detailed Network ID Inspector Modal (Crowd, Crews, Hosts & Qualification) */}
      {inspectedNetwork && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-4xl w-full max-h-[92vh] overflow-y-auto rounded-3xl bg-[#100D18] border border-violet-500/35 p-5 sm:p-6 space-y-5 text-xs">
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-14 h-14 rounded-2xl overflow-hidden bg-violet-950 border border-white/15 shrink-0 flex items-center justify-center">
                  {getSafeImageSrc(inspectedNetwork.avatarImage || inspectedNetwork.coverImage) ? (
                    <img
                      src={getSafeImageSrc(inspectedNetwork.avatarImage || inspectedNetwork.coverImage)}
                      alt={inspectedNetwork.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="font-display font-bold text-xl text-[#FACC15]">
                      {inspectedNetwork.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono-tabular font-bold text-[#FACC15]">
                      {inspectedNetwork.netId}
                    </span>
                    <span className="text-[11px] text-zinc-400 flex items-center gap-1">
                      {inspectedNetwork.visibility === 'private' ? (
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
                    </span>
                    <span
                      className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                        inspectedNetwork.status === 'active'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {inspectedNetwork.status}
                    </span>
                  </div>
                  <h3 className="text-xl font-display font-bold text-white truncate">
                    {inspectedNetwork.name}
                  </h3>
                  <p className="text-zinc-400">
                    {inspectedNetwork.city} · {activeMembers.length} Crowd Members · {activeCrews.length} Crews ·{' '}
                    {inspectedHostUids.length} Active Hosts
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onInspectNetworkId(null)}
                className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {inspectedNetwork.description && (
              <p className="text-zinc-300 bg-[#07050C] border border-white/10 rounded-2xl p-3.5">
                {inspectedNetwork.description}
              </p>
            )}

            {/* Qualification Decision Panel */}
            <div
              className={`rounded-2xl border p-4 space-y-3 ${
                isNetworkVerifiedForHosting(inspectedNetwork)
                  ? 'bg-emerald-500/10 border-emerald-500/30'
                  : 'bg-[#07050C] border-[#FACC15]/30'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                    {isNetworkVerifiedForHosting(inspectedNetwork) ? (
                      <>
                        <ShieldCheck className="w-4 h-4 text-emerald-400" />
                        <span>Qualified &amp; Verified for CHOOSE YOUR HOST</span>
                      </>
                    ) : (
                      <>
                        <ShieldAlert className="w-4 h-4 text-[#FACC15]" />
                        <span>
                          {inspectedNetwork.hostVerificationStatus === 'rejected'
                            ? 'Not Qualified (Hidden from CHOOSE YOUR HOST)'
                            : 'Pending Admin Qualification'}
                        </span>
                      </>
                    )}
                  </p>
                  <p className="text-[11px] text-zinc-400">
                    Only admin-verified active permanent networks appear in guests&apos; MY CROWD &rarr; CHOOSE YOUR HOST list.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={async () => {
                    const nextStatus =
                      inspectedNetwork.status === 'active' ? 'suspended' : 'active';
                    await adminUpdateNetworkStatus(inspectedNetwork.id, nextStatus);
                    onAudit(
                      'network_status_changed',
                      'network',
                      inspectedNetwork.id,
                      `${inspectedNetwork.netId} -> ${nextStatus}`
                    );
                    onStatus(`Network ${inspectedNetwork.netId} marked ${nextStatus}.`);
                  }}
                  className="min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 font-semibold self-start sm:self-auto cursor-pointer"
                >
                  {inspectedNetwork.status === 'active' ? 'Suspend Network' : 'Restore Network'}
                </button>
              </div>

              <input
                value={qualNote}
                onChange={(e) => setQualNote(e.target.value)}
                maxLength={300}
                placeholder="Qualification review note (optional)..."
                className="w-full min-h-[40px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
              />

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyKey === `qual_${inspectedNetwork.id}`}
                  onClick={() => void handleQualifyDecision(inspectedNetwork, 'verified', qualNote)}
                  className="min-h-[40px] px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Qualify &amp; Verify Network</span>
                </button>

                <button
                  type="button"
                  disabled={busyKey === `qual_${inspectedNetwork.id}`}
                  onClick={() => void handleQualifyDecision(inspectedNetwork, 'rejected', qualNote)}
                  className="min-h-[40px] px-4 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Do Not Qualify / Revoke</span>
                </button>
              </div>
            </div>

            {/* Hosts & Network Promoters Management (Remove ANY Host or Add Host) */}
            <div className="rounded-2xl bg-[#07050C] border border-violet-500/25 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                    <Crown className="w-4 h-4 text-[#FACC15]" />
                    <span>Network Hosts &amp; Promoters ({inspectedHostUids.length})</span>
                  </h4>
                  <p className="text-[11px] text-zinc-400">
                    Manage active hosts for this network. Removing a host immediately removes them from CHOOSE YOUR HOST.
                  </p>
                </div>
              </div>

              {inspectedHostUids.length === 0 ? (
                <p className="text-zinc-500">
                  No active hosts assigned. Add or promote a host below before verifying this network.
                </p>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {inspectedHostUids.map((hostUid) => {
                    const mem = activeMembers.find((m) => m.userUid === hostUid);
                    const profile = usersByUid[hostUid];
                    const name =
                      profile?.name ||
                      mem?.userName ||
                      (hostUid === inspectedNetwork.ownerUid ? inspectedNetwork.ownerName : 'Network Host');
                    const tid =
                      profile?.tonightId ||
                      mem?.userTonightId ||
                      (hostUid === inspectedNetwork.ownerUid ? inspectedNetwork.ownerTonightId : '');
                    const photo = getSafeImageSrc(
                      profile?.primaryPhotoUrl ||
                        mem?.userPhotoUrl ||
                        (hostUid === inspectedNetwork.ownerUid ? inspectedNetwork.ownerPhotoUrl : '')
                    );
                    const isPrimary = hostUid === inspectedNetwork.ownerUid;

                    return (
                      <div
                        key={hostUid}
                        className="rounded-xl bg-[#100D18] border border-white/10 p-3 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-10 h-10 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                            {photo ? (
                              <img src={photo} alt={name} className="w-full h-full object-cover" />
                            ) : (
                              <span className="font-bold text-violet-300">
                                {name.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="font-bold text-white truncate">{name}</p>
                              {isPrimary && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FACC15] text-black text-[9px] font-bold uppercase shrink-0">
                                  Primary Host
                                </span>
                              )}
                            </div>
                            <p className="text-[10px] font-mono-tabular text-amber-300 truncate">
                              {tid || hostUid.slice(0, 10)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyKey === `demote_${hostUid}`}
                            onClick={async () => {
                              setBusyKey(`demote_${hostUid}`);
                              onError('');
                              try {
                                await adminRemoveOrDemoteNetworkMember(
                                  inspectedNetwork,
                                  hostUid,
                                  'demote_host'
                                );
                                onAudit(
                                  'network_host_demoted',
                                  'network',
                                  inspectedNetwork.id,
                                  `Demoted host ${name} (${hostUid})`
                                );
                                onStatus(`Removed ${name} from active host list for ${inspectedNetwork.netId}.`);
                                await loadInspectionBundle(inspectedNetwork.id);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Unable to demote host.');
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="min-h-[34px] px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-200 text-[11px] font-semibold cursor-pointer"
                          >
                            Remove Host
                          </button>

                          <button
                            type="button"
                            disabled={busyKey === `rm_${hostUid}`}
                            onClick={async () => {
                              setBusyKey(`rm_${hostUid}`);
                              onError('');
                              try {
                                await adminRemoveOrDemoteNetworkMember(
                                  inspectedNetwork,
                                  hostUid,
                                  'remove_member'
                                );
                                onAudit(
                                  'network_host_removed',
                                  'network',
                                  inspectedNetwork.id,
                                  `Removed host ${name} (${hostUid}) completely from ${inspectedNetwork.netId}`
                                );
                                onStatus(`Removed ${name} from ${inspectedNetwork.netId}.`);
                                await loadInspectionBundle(inspectedNetwork.id);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Unable to remove host.');
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="w-8 h-8 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 flex items-center justify-center cursor-pointer"
                            aria-label={`Remove ${name} from network`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Add / Promote Host */}
              <div className="pt-2 border-t border-white/10 space-y-2">
                <div className="relative">
                  <UserPlus className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={promoteSearch}
                    onChange={(e) => setPromoteSearch(e.target.value)}
                    placeholder="Add host/promoter to this network (search name, TON-ID, or @username)..."
                    className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                  />
                </div>
                {promoteCandidates.length > 0 && (
                  <div className="grid sm:grid-cols-2 gap-2">
                    {promoteCandidates.map((u) => (
                      <div
                        key={u.uid}
                        className="rounded-xl bg-[#100D18] border border-white/10 p-2.5 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{u.name}</p>
                          <p className="text-[10px] font-mono-tabular text-amber-300 truncate">
                            {u.tonightId || u.city}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busyKey === `addhost_${u.uid}`}
                            onClick={async () => {
                              setBusyKey(`addhost_${u.uid}`);
                              onError('');
                              try {
                                await adminAddOrPromoteNetworkHost(inspectedNetwork, u, false);
                                onAudit(
                                  'network_host_added',
                                  'network',
                                  inspectedNetwork.id,
                                  `Added host ${u.name} (${u.tonightId || u.uid})`
                                );
                                onStatus(`${u.name} added as host on ${inspectedNetwork.netId}.`);
                                setPromoteSearch('');
                                await loadInspectionBundle(inspectedNetwork.id);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Unable to add host.');
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold cursor-pointer"
                          >
                            + Host
                          </button>
                          <button
                            type="button"
                            disabled={busyKey === `addhost_${u.uid}`}
                            onClick={async () => {
                              setBusyKey(`addhost_${u.uid}`);
                              onError('');
                              try {
                                await adminAddOrPromoteNetworkHost(inspectedNetwork, u, true);
                                onAudit(
                                  'network_primary_host_set',
                                  'network',
                                  inspectedNetwork.id,
                                  `Set primary host ${u.name} (${u.tonightId || u.uid})`
                                );
                                onStatus(`${u.name} is now Primary Host of ${inspectedNetwork.netId}.`);
                                setPromoteSearch('');
                                await loadInspectionBundle(inspectedNetwork.id);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Unable to assign primary host.');
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-[#FACC15] text-black text-[11px] font-bold cursor-pointer"
                          >
                            Set Primary
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Crews inside this Network */}
            <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-3">
              <h4 className="text-sm font-display font-bold text-white">
                Crews Inside {inspectedNetwork.netId} ({activeCrews.length})
              </h4>
              {activeCrews.length === 0 ? (
                <p className="text-zinc-500">No crews created inside this network yet.</p>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2.5">
                  {activeCrews.map((crew) => {
                    const countInCrew = Math.max(
                      crew.memberCount || 0,
                      activeCrewMembers.filter((cm) => cm.crewId === crew.id).length
                    );
                    return (
                      <div
                        key={crew.id}
                        className="rounded-xl bg-[#100D18] border border-white/10 p-3 flex items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-white truncate">{crew.name}</p>
                          <p className="text-[10px] font-mono-tabular text-zinc-400">
                            {crew.crewId} · {countInCrew} members · {crew.visibility} · {crew.status}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={async () => {
                              const next = crew.status === 'active' ? 'suspended' : 'active';
                              await adminUpdateCrewStatus(crew.id, next);
                              onAudit('crew_status_changed', 'crew', crew.id, `${crew.crewId} -> ${next}`);
                              await loadInspectionBundle(inspectedNetwork.id);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-amber-500/15 text-amber-300 font-semibold cursor-pointer"
                          >
                            {crew.status === 'active' ? 'Suspend' : 'Restore'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteCrewCompletely(crew, inspectedNetwork);
                              onAudit('crew_deleted', 'crew', crew.id, `${crew.name} (${crew.crewId})`);
                              await loadInspectionBundle(inspectedNetwork.id);
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-rose-500/15 text-rose-300 font-semibold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Crowd Members Roster (Remove ANY Member) */}
            <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-sm font-display font-bold text-white flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-violet-400" />
                  <span>
                    Network Crowd &amp; Members ({activeMembers.length})
                    {loadingBundle ? ' · Syncing...' : ''}
                  </span>
                </h4>
                <div className="relative w-full sm:w-64">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={memberSearch}
                    onChange={(e) => setMemberSearch(e.target.value)}
                    placeholder="Filter crowd members..."
                    className="w-full min-h-[36px] pl-8 pr-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                  />
                </div>
              </div>

              {filteredModalMembers.length === 0 ? (
                <p className="text-zinc-500">
                  {loadingBundle ? 'Loading crowd roster...' : 'No crowd members found.'}
                </p>
              ) : (
                <div className="grid sm:grid-cols-2 gap-2.5 max-h-80 overflow-y-auto pr-1">
                  {filteredModalMembers.map((m) => {
                    const profile = usersByUid[m.userUid];
                    const name = profile?.name || m.userName;
                    const tid = profile?.tonightId || m.userTonightId;
                    const photo = getSafeImageSrc(profile?.primaryPhotoUrl || m.userPhotoUrl);
                    const isHost = inspectedHostSet.has(m.userUid);
                    const memberCrewNames = activeCrewMembers
                      .filter((cm) => cm.userUid === m.userUid)
                      .map((cm) => activeCrews.find((c) => c.id === cm.crewId)?.name)
                      .filter(Boolean);

                    return (
                      <div
                        key={m.id}
                        className="rounded-xl bg-[#100D18] border border-white/10 p-3 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-9 h-9 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                            {photo ? (
                              <img src={photo} alt={name} className="w-full h-full object-cover" />
                            ) : (
                              <span className="font-bold text-violet-300">
                                {name.slice(0, 1).toUpperCase()}
                              </span>
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-white truncate">
                              {name}{' '}
                              {isHost && (
                                <span className="text-[10px] text-[#FACC15]">· Host</span>
                              )}
                            </p>
                            <p className="text-[10px] font-mono-tabular text-zinc-400 truncate">
                              {tid || m.userUid.slice(0, 8)}
                              {memberCrewNames.length > 0 ? ` · ${memberCrewNames.join(', ')}` : ''}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {!isHost && profile && (
                            <button
                              type="button"
                              disabled={busyKey === `addhost_${m.userUid}`}
                              onClick={async () => {
                                setBusyKey(`addhost_${m.userUid}`);
                                onError('');
                                try {
                                  await adminAddOrPromoteNetworkHost(inspectedNetwork, profile, false);
                                  onAudit(
                                    'network_host_promoted',
                                    'network',
                                    inspectedNetwork.id,
                                    `Promoted ${name} to host`
                                  );
                                  await loadInspectionBundle(inspectedNetwork.id);
                                } catch (err) {
                                  onError(err instanceof Error ? err.message : 'Unable to promote member.');
                                } finally {
                                  setBusyKey(null);
                                }
                              }}
                              className="min-h-[32px] px-2 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 text-[10px] font-semibold cursor-pointer"
                            >
                              Make Host
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busyKey === `rm_${m.userUid}`}
                            onClick={async () => {
                              setBusyKey(`rm_${m.userUid}`);
                              onError('');
                              try {
                                await adminRemoveOrDemoteNetworkMember(
                                  inspectedNetwork,
                                  m.userUid,
                                  'remove_member'
                                );
                                onAudit(
                                  'network_member_removed',
                                  'network',
                                  inspectedNetwork.id,
                                  `Removed ${name} (${tid || m.userUid}) from ${inspectedNetwork.netId}`
                                );
                                onStatus(`Removed ${name} from ${inspectedNetwork.netId}.`);
                                await loadInspectionBundle(inspectedNetwork.id);
                              } catch (err) {
                                onError(err instanceof Error ? err.message : 'Unable to remove member.');
                              } finally {
                                setBusyKey(null);
                              }
                            }}
                            className="min-h-[32px] px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <UserMinus className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {activeRequests.length > 0 && (
                <div className="pt-2 border-t border-white/10 space-y-1.5">
                  <p className="text-[11px] font-semibold text-amber-300">
                    Pending Join Requests ({activeRequests.length})
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {activeRequests.map((req) => (
                      <span
                        key={req.id}
                        className="px-2.5 py-1 rounded-lg bg-[#100D18] border border-white/10 text-[11px] text-zinc-300"
                      >
                        {req.applicantName} ({req.applicantTonightId || req.targetCode})
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
