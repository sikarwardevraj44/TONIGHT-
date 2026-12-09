import React, { useEffect, useMemo, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  orderBy,
  query,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Ban,
  Check,
  Clock,
  Flag,
  MessageSquare,
  Phone,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  Club,
  FirstMoveRequest,
  FollowRecord,
  TemporaryChatMessage,
  TemporaryChatThread,
  UserPrivate,
  UserProfile,
} from '../types';
import { db } from '../lib/firebase';
import { getSafeImageSrc } from '../lib/imageUtils';
import { resolveEntityByCode } from '../lib/networkService';
import { blockUserAccount, submitSafetyReport } from '../lib/nightlifeService';
import {
  blockOrReportFirstMoveRequest,
  ignoreFirstMoveRequest,
  replyToFirstMoveRequest,
} from '../lib/premiumService';
import {
  CoordinatorDirectoryEntry,
  fetchEligibleCoordinators,
} from '../lib/businessService';
import {
  filterActiveTemporaryChats,
  formatRemainingCountdown,
  isTemporaryExpired,
} from '../lib/crowdChatLogic';
import {
  buildVerifiedWhatsappChatUrl,
  respondToTempChatRequest,
  sendTemporaryChatMessage,
  sharePromoterWhatsappInChat,
  startOrRequestTemporaryChat,
} from '../lib/crowdChatService';

type ChatFilterTab = 'all' | 'my_crowd' | 'promoters' | 'friends' | 'requests';

interface TempChatsPanelProps {
  me: UserProfile;
  myPrivate: UserPrivate | null;
  users: UserProfile[];
  allUsersById: Record<string, UserProfile>;
  follows: FollowRecord[];
  blockedUids: Set<string>;
  clubs: Club[];
  chats: TemporaryChatThread[];
  firstMoveRequests?: FirstMoveRequest[];
  activeChatId: string | null;
  onSelectChatId: (chatId: string | null) => void;
  onExpiredTrigger?: () => void;
}

export const TempChatsPanel: React.FC<TempChatsPanelProps> = ({
  me,
  myPrivate,
  users,
  allUsersById,
  follows,
  blockedUids,
  clubs,
  chats,
  firstMoveRequests = [],
  activeChatId,
  onSelectChatId,
  onExpiredTrigger,
}) => {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [filterTab, setFilterTab] = useState<ChatFilterTab>('all');
  const [idSearch, setIdSearch] = useState('');
  const [searchedUser, setSearchedUser] = useState<UserProfile | null>(null);
  const [searchingId, setSearchingId] = useState(false);

  const [quickConnectOpen, setQuickConnectOpen] = useState(false);
  const [coordinators, setCoordinators] = useState<CoordinatorDirectoryEntry[]>([]);

  const [messages, setMessages] = useState<TemporaryChatMessage[]>([]);
  const [draftText, setDraftText] = useState('');
  const [firstMoveReplyDraft, setFirstMoveReplyDraft] = useState('');
  const [sending, setSending] = useState(false);

  const [whatsappInput, setWhatsappInput] = useState('');
  const [sharingWhatsapp, setSharingWhatsapp] = useState(false);

  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('Unsolicited spam or harassment');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!quickConnectOpen || coordinators.length > 0) return;
    fetchEligibleCoordinators().then(setCoordinators).catch(() => {});
  }, [quickConnectOpen, coordinators.length]);

  const activeChats = useMemo(
    () => filterActiveTemporaryChats(chats, me.uid, blockedUids, nowMs),
    [chats, me.uid, blockedUids, nowMs]
  );

  const activeThread = useMemo(
    () => activeChats.find((c) => c.id === activeChatId) || null,
    [activeChats, activeChatId]
  );

  // If the currently opened thread expires while viewing, immediately clear it and trigger purge
  useEffect(() => {
    if (activeChatId && !activeThread) {
      setMessages([]);
      onSelectChatId(null);
      onExpiredTrigger?.();
    }
  }, [activeChatId, activeThread, onSelectChatId, onExpiredTrigger]);

  const canListenMessages = Boolean(
    activeThread && activeThread.status === 'accepted' && !isTemporaryExpired(activeThread, nowMs)
  );

  // Attach live subcollection message listener ONLY while thread is accepted and strictly unexpired
  useEffect(() => {
    if (!activeThread || !canListenMessages) {
      setMessages([]);
      return;
    }

    const q = query(
      collection(db, 'temporaryChats', activeThread.id, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMessages(snap.docs.map((d) => d.data() as TemporaryChatMessage));
      },
      () => {
        // Backend security rule denies reads once expired or unauthorized
        setMessages([]);
      }
    );
    return () => unsub();
  }, [activeThread?.id, canListenMessages]);

  // Exact TONIGHT ID search lookup (allows searching users outside followers/following)
  useEffect(() => {
    const clean = idSearch.trim().toUpperCase();
    if (!/^TON-[A-Z0-9]{6,10}$/.test(clean)) {
      setSearchedUser(null);
      setSearchingId(false);
      return;
    }

    const local = users.find((u) => (u.tonightId || '').toUpperCase() === clean) || null;
    if (local) {
      setSearchedUser(local);
      setSearchingId(false);
      return;
    }

    let cancelled = false;
    setSearchingId(true);
    const timer = window.setTimeout(async () => {
      const res = await resolveEntityByCode(clean);
      if (cancelled) return;
      setSearchedUser(res?.kind === 'user' && res.user ? res.user : null);
      setSearchingId(false);
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [idSearch, users]);

  const requestChats = useMemo(
    () =>
      activeChats.filter(
        (c) =>
          c.kind === 'direct_id' ||
          c.status === 'pending' ||
          c.status === 'declined'
      ),
    [activeChats]
  );

  const visibleChats = useMemo(() => {
    if (filterTab === 'my_crowd') {
      return activeChats.filter((c) => c.kind === 'my_crowd_group' && c.status === 'accepted');
    }
    if (filterTab === 'promoters') {
      return activeChats.filter((c) => c.kind === 'promoter' && c.status === 'accepted');
    }
    if (filterTab === 'friends') {
      return activeChats.filter((c) => c.kind === 'friend' && c.status === 'accepted');
    }
    if (filterTab === 'requests') {
      return requestChats;
    }
    return activeChats.filter((c) => c.status === 'accepted');
  }, [activeChats, filterTab, requestChats]);

  const friendCandidates = useMemo(() => {
    const map = new Map<string, UserProfile>();
    follows.forEach((f) => {
      if (f.targetType !== 'user') return;
      const peerUid = f.followerUid === me.uid ? f.targetId : f.targetId === me.uid ? f.followerUid : '';
      if (!peerUid || peerUid === me.uid || blockedUids.has(peerUid)) return;
      const u = allUsersById[peerUid] || users.find((x) => x.uid === peerUid);
      if (u && u.accountStatus === 'active') map.set(u.uid, u);
    });
    return Array.from(map.values());
  }, [follows, me.uid, blockedUids, allUsersById, users]);

  const promoterCandidates = useMemo(() => {
    const map = new Map<string, { user: UserProfile; club?: Club }>();
    coordinators.forEach((c) => {
      if (!c.active || c.uid === me.uid || blockedUids.has(c.uid)) return;
      const u = allUsersById[c.uid] || users.find((x) => x.uid === c.uid);
      if (u) map.set(u.uid, { user: u });
    });
    clubs
      .filter((cl) => cl.isActive && cl.promoterUid && cl.promoterUid !== me.uid)
      .forEach((cl) => {
        if (blockedUids.has(cl.promoterUid)) return;
        const u = allUsersById[cl.promoterUid] || users.find((x) => x.uid === cl.promoterUid);
        if (u) map.set(u.uid, { user: u, club: cl });
      });
    return Array.from(map.values());
  }, [coordinators, clubs, me.uid, blockedUids, allUsersById, users]);

  const pendingIncomingRequestCount = useMemo(
    () =>
      activeChats.filter((c) => c.status === 'pending' && c.recipientUid === me.uid).length,
    [activeChats, me.uid]
  );

  const getPeerUid = (thread: TemporaryChatThread): string => {
    return thread.participantUids.find((u) => u !== me.uid) || '';
  };

  const getThreadDisplayInfo = (thread: TemporaryChatThread) => {
    if (thread.kind === 'my_crowd_group') {
      return {
        name: thread.title,
        photo: '',
        tonightId: thread.crowdGroupTitle || 'MY CROWD',
      };
    }
    const peerUid = getPeerUid(thread);
    const peerProfile = peerUid ? allUsersById[peerUid] : undefined;
    return {
      name:
        thread.kind === 'promoter'
          ? thread.title
          : peerProfile?.name || thread.participantNames?.[peerUid] || thread.title,
      photo: peerProfile?.primaryPhotoUrl || thread.participantPhotos?.[peerUid] || '',
      tonightId: peerProfile?.tonightId || thread.participantTonightIds?.[peerUid] || '',
    };
  };

  const linkedClubForActive = useMemo(
    () =>
      activeThread?.selectedClubId
        ? clubs.find((c) => c.id === activeThread.selectedClubId) || null
        : null,
    [activeThread, clubs]
  );

  const verifiedWhatsappDigits =
    activeThread?.sharedWhatsapp ||
    (activeThread?.kind === 'promoter' ? linkedClubForActive?.promoterWhatsapp || '' : '');

  const whatsappUrl = verifiedWhatsappDigits
    ? buildVerifiedWhatsappChatUrl(
        verifiedWhatsappDigits,
        activeThread?.crowdGroupTitle || activeThread?.selectedClubName || activeThread?.title
      )
    : '';

  const handleSendText = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeThread || !draftText.trim()) return;
    setSending(true);
    setErrorMsg('');
    try {
      const textToSend = draftText;
      setDraftText('');
      await sendTemporaryChatMessage(me, activeThread, textToSend, blockedUids);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to send message.');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Search by Exact TONIGHT ID + Quick Friend/Promoter Connect */}
      <div className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#FACC15]">
              Direct &amp; Crowd Messaging
            </p>
            <h2 className="text-xl font-display font-bold text-white">CHATS</h2>
            <p className="text-xs text-zinc-400">
              Group chats, host conversations, friend DMs, and ID requests clear automatically when a session expires.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setQuickConnectOpen((v) => !v)}
            className="min-h-[42px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white flex items-center gap-1.5 self-start sm:self-auto whitespace-nowrap cursor-pointer"
          >
            <UserPlus className="w-4 h-4 text-[#FACC15]" />
            <span>{quickConnectOpen ? 'Hide Contacts' : 'Message Friend / Promoter'}</span>
          </button>
        </div>

        {/* Exact TONIGHT ID Message Request Search */}
        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            value={idSearch}
            onChange={(e) => setIdSearch(e.target.value)}
            placeholder="Search exact TON-XXXXXX to send a message request (works outside your followers)..."
            className="w-full min-h-[44px] pl-10 pr-10 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
          />
          {idSearch && (
            <button
              type="button"
              onClick={() => setIdSearch('')}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {idSearch.trim().length > 0 && (
          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3">
            {searchingId ? (
              <p className="text-xs text-zinc-400">Resolving TONIGHT ID...</p>
            ) : !/^TON-[A-Z0-9]{6,10}$/.test(idSearch.trim().toUpperCase()) ? (
              <p className="text-xs text-zinc-500">
                Enter a full exact TONIGHT ID format (e.g. TON-8X4K2P) to send a message request.
              </p>
            ) : !searchedUser ? (
              <p className="text-xs text-zinc-500">
                No active account matched {idSearch.trim().toUpperCase()}.
              </p>
            ) : searchedUser.uid === me.uid ? (
              <p className="text-xs text-zinc-400">That is your own TONIGHT ID.</p>
            ) : blockedUids.has(searchedUser.uid) ? (
              <p className="text-xs text-rose-300">
                Account unavailable because a safety block is active.
              </p>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                    {getSafeImageSrc(searchedUser.primaryPhotoUrl) ? (
                      <img
                        src={getSafeImageSrc(searchedUser.primaryPhotoUrl)}
                        alt={searchedUser.name}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-sm font-bold text-violet-300">
                        {searchedUser.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-white truncate">{searchedUser.name}</p>
                    <p className="text-[11px] font-mono-tabular text-amber-300">
                      {searchedUser.tonightId} · {searchedUser.city}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busyKey === `req_${searchedUser.uid}`}
                  onClick={async () => {
                    setBusyKey(`req_${searchedUser.uid}`);
                    setErrorMsg('');
                    setStatusMsg('');
                    try {
                      const thread = await startOrRequestTemporaryChat(
                        me,
                        searchedUser,
                        'direct_id',
                        activeChats,
                        blockedUids
                      );
                      setIdSearch('');
                      onSelectChatId(thread.id);
                      if (thread.status === 'pending') {
                        setFilterTab('requests');
                        setStatusMsg(
                          `Message request sent to ${searchedUser.name}. Conversation opens once accepted.`
                        );
                      } else {
                        setFilterTab('all');
                      }
                    } catch (err) {
                      setErrorMsg(
                        err instanceof Error ? err.message : 'Unable to send message request.'
                      );
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold whitespace-nowrap cursor-pointer"
                >
                  Send Message Request
                </button>
              </div>
            )}
          </div>
        )}

        {/* Quick Connect Friends & Network Promoters */}
        {quickConnectOpen && (
          <div className="grid md:grid-cols-2 gap-3 pt-1">
            <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2">
              <p className="text-[11px] font-bold text-zinc-300">
                Friends (Followers &amp; Following · {friendCandidates.length})
              </p>
              {friendCandidates.length === 0 ? (
                <p className="text-[11px] text-zinc-500">Follow friends to start DMs quickly.</p>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {friendCandidates.slice(0, 10).map((u) => (
                    <div
                      key={u.uid}
                      className="rounded-xl bg-[#100D18] px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{u.name}</p>
                        <p className="text-[10px] font-mono-tabular text-zinc-400">
                          {u.tonightId || u.city}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `fr_${u.uid}`}
                        onClick={async () => {
                          setBusyKey(`fr_${u.uid}`);
                          setErrorMsg('');
                          try {
                            const t = await startOrRequestTemporaryChat(
                              me,
                              u,
                              'friend',
                              activeChats,
                              blockedUids
                            );
                            setQuickConnectOpen(false);
                            setFilterTab('all');
                            onSelectChatId(t.id);
                          } catch (err) {
                            setErrorMsg(err instanceof Error ? err.message : 'Unable to start friend chat.');
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold cursor-pointer"
                      >
                        Chat
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 space-y-2">
              <p className="text-[11px] font-bold text-zinc-300">
                Network &amp; Club Promoters ({promoterCandidates.length})
              </p>
              {promoterCandidates.length === 0 ? (
                <p className="text-[11px] text-zinc-500">No active promoters listed yet.</p>
              ) : (
                <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                  {promoterCandidates.slice(0, 10).map(({ user, club }) => (
                    <div
                      key={user.uid}
                      className="rounded-xl bg-[#100D18] px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-white truncate">{user.name}</p>
                        <p className="text-[10px] font-mono-tabular text-amber-300 truncate">
                          {club ? club.name : user.tonightId || 'Verified Promoter'}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={busyKey === `prom_${user.uid}`}
                        onClick={async () => {
                          setBusyKey(`prom_${user.uid}`);
                          setErrorMsg('');
                          try {
                            const t = await startOrRequestTemporaryChat(
                              me,
                              user,
                              'promoter',
                              activeChats,
                              blockedUids,
                              club ? { clubId: club.id, clubName: club.name } : undefined
                            );
                            setQuickConnectOpen(false);
                            setFilterTab('all');
                            onSelectChatId(t.id);
                          } catch (err) {
                            setErrorMsg(
                              err instanceof Error ? err.message : 'Unable to message promoter.'
                            );
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="min-h-[34px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] text-black text-[11px] font-bold cursor-pointer"
                      >
                        Message Host
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {statusMsg && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{statusMsg}</span>
          <button type="button" onClick={() => setStatusMsg('')} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button type="button" onClick={() => setErrorMsg('')} className="cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter Category Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: `Active Chats (${activeChats.filter((c) => c.status === 'accepted').length})` },
            { id: 'my_crowd', label: 'MY CROWD Groups' },
            { id: 'promoters', label: 'Promoters' },
            { id: 'friends', label: 'Friends' },
            {
              id: 'requests',
              label:
                pendingIncomingRequestCount > 0
                  ? `Message Requests (${requestChats.length} · ${pendingIncomingRequestCount} new)`
                  : `Message Requests (${requestChats.length})`,
            },
          ] as { id: ChatFilterTab; label: string }[]
        ).map((tabItem) => (
          <button
            key={tabItem.id}
            type="button"
            onClick={() => setFilterTab(tabItem.id)}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
              filterTab === tabItem.id
                ? 'bg-violet-600 text-white'
                : 'bg-[#100D18] text-zinc-300 border border-white/10 hover:text-white'
            }`}
          >
            {tabItem.label}
          </button>
        ))}
      </div>

      {/* Main Split Workspace */}
      <div className="grid lg:grid-cols-12 gap-4">
        {/* Thread List */}
        <div
          className={`lg:col-span-5 rounded-3xl bg-[#100D18] border border-white/10 p-3 space-y-2 ${
            activeThread ? 'hidden lg:block' : 'block'
          }`}
        >
          {visibleChats.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-2">
              <MessageSquare className="w-8 h-8 text-violet-400 mx-auto opacity-80" />
              <p className="text-sm font-bold text-white">No conversations in this view</p>
              <p className="text-xs text-zinc-500">
                Search a TONIGHT ID above, pick a friend/promoter, or choose a host in MY CROWD.
              </p>
            </div>
          ) : (
            visibleChats.map((thread) => {
              const info = getThreadDisplayInfo(thread);
              const img = getSafeImageSrc(info.photo);
              const isSelected = activeThread?.id === thread.id;
              const isIncomingPending =
                thread.status === 'pending' && thread.recipientUid === me.uid;
              return (
                <button
                  key={thread.id}
                  type="button"
                  onClick={() => {
                    setReportOpen(false);
                    onSelectChatId(thread.id);
                  }}
                  className={`w-full text-left rounded-2xl p-3.5 border transition-colors cursor-pointer flex items-start gap-3 ${
                    isSelected
                      ? 'bg-violet-600/20 border-violet-500/45'
                      : 'bg-[#07050C] border-white/10 hover:border-white/25'
                  }`}
                >
                  <div className="w-11 h-11 rounded-full overflow-hidden bg-violet-950 shrink-0 flex items-center justify-center">
                    {img ? (
                      <img src={img} alt={info.name} className="w-full h-full object-cover" />
                    ) : thread.kind === 'my_crowd_group' ? (
                      <Users className="w-5 h-5 text-[#FACC15]" />
                    ) : (
                      <span className="text-sm font-bold text-violet-300">
                        {info.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-sm font-bold text-white truncate">{info.name}</p>
                      <span className="text-[10px] font-mono-tabular text-amber-300 shrink-0">
                        {formatRemainingCountdown(thread.expiresAt, nowMs)}
                      </span>
                    </div>
                    <p className="text-[11px] font-mono-tabular text-zinc-400 truncate">
                      {thread.kind === 'my_crowd_group'
                        ? `MY CROWD · ${thread.acceptedMemberCount} confirmed`
                        : thread.kind === 'promoter'
                          ? `PROMOTER${thread.selectedClubName ? ` · ${thread.selectedClubName}` : ''}`
                          : thread.kind === 'first_move'
                            ? `FIRST MOVE · ${thread.status === 'accepted' ? '24H UNLOCKED' : thread.status.toUpperCase()}`
                            : thread.kind === 'direct_id'
                              ? `ID REQUEST · ${thread.status.toUpperCase()}`
                              : 'FRIEND · 24H'}
                    </p>
                    {isIncomingPending ? (
                      <p className="text-[11px] text-[#FACC15] font-semibold">
                        Tap to accept or decline request
                      </p>
                    ) : thread.lastSenderName ? (
                      <p className="text-[11px] text-zinc-500 truncate">
                        Last message by {thread.lastSenderName} · {thread.messageCount} msgs
                      </p>
                    ) : null}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Active Conversation / Request Detail Pane */}
        <div
          className={`lg:col-span-7 rounded-3xl bg-[#100D18] border border-white/10 p-4 flex flex-col min-h-[460px] ${
            activeThread ? 'block' : 'hidden lg:flex'
          }`}
        >
          {!activeThread ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-2">
              <Sparkles className="w-8 h-8 text-violet-400 opacity-80" />
              <p className="text-sm font-bold text-white">Select a Conversation</p>
              <p className="text-xs text-zinc-500 max-w-sm">
                Temporary messages and group chats expire automatically, while verified bookings, attendance, and payouts stay saved separately.
              </p>
            </div>
          ) : (
            (() => {
              const info = getThreadDisplayInfo(activeThread);
              const peerUid = getPeerUid(activeThread);
              const isIncomingPending =
                activeThread.status === 'pending' && activeThread.recipientUid === me.uid;
              const isOutgoingPending =
                activeThread.status === 'pending' && activeThread.initiatedByUid === me.uid;
              const isDeclined = activeThread.status === 'declined';

              return (
                <div className="flex flex-col flex-1 h-full space-y-3">
                  {/* Conversation Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectChatId(null)}
                        className="lg:hidden w-9 h-9 rounded-xl bg-white/5 text-zinc-200 flex items-center justify-center shrink-0 cursor-pointer"
                        aria-label="Back to chats"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <div className="min-w-0">
                        <h3 className="text-base font-display font-bold text-white truncate">
                          {info.name}
                        </h3>
                        <p className="text-[11px] font-mono-tabular text-amber-300 flex items-center gap-1.5">
                          <Clock className="w-3 h-3" />
                          <span>{formatRemainingCountdown(activeThread.expiresAt, nowMs)}</span>
                          {info.tonightId && (
                            <span className="text-zinc-400">· {info.tonightId}</span>
                          )}
                        </p>
                      </div>
                    </div>

                    {peerUid && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setReportOpen((v) => !v)}
                          className="min-h-[36px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-[11px] font-semibold text-zinc-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Flag className="w-3.5 h-3.5 text-amber-300" />
                          <span>Report</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `blk_${peerUid}`}
                          onClick={async () => {
                            setBusyKey(`blk_${peerUid}`);
                            setErrorMsg('');
                            try {
                              await blockUserAccount(
                                me.uid,
                                peerUid,
                                myPrivate?.blockedUserIds || []
                              );
                              onSelectChatId(null);
                              setStatusMsg('User blocked. Future requests and messages are disabled.');
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Unable to block user.'
                              );
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="min-h-[36px] px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-[11px] font-semibold text-rose-200 flex items-center gap-1 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Block</span>
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Safety Report Inline Panel */}
                  {reportOpen && peerUid && (
                    <div className="rounded-2xl bg-[#07050C] border border-amber-500/30 p-3 space-y-2 text-xs">
                      <p className="font-bold text-amber-200 flex items-center gap-1.5">
                        <ShieldAlert className="w-4 h-4" />
                        <span>Report Conversation / Account</span>
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2">
                        <select
                          value={reportReason}
                          onChange={(e) => setReportReason(e.target.value)}
                          className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-white"
                        >
                          <option value="Unsolicited spam or harassment">Unsolicited spam or harassment</option>
                          <option value="Fake profile or impersonation">Fake profile or impersonation</option>
                          <option value="Inappropriate or unsafe conduct">Inappropriate or unsafe conduct</option>
                        </select>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await submitSafetyReport(
                                me.uid,
                                peerUid,
                                'temp_chat',
                                activeThread.id,
                                reportReason,
                                `Reported inside temporary chat (${activeThread.kind})`
                              );
                              setReportOpen(false);
                              setStatusMsg('Safety report submitted to moderation.');
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Unable to submit report.'
                              );
                            }
                          }}
                          className="min-h-[38px] px-4 rounded-xl bg-amber-500 text-black font-bold cursor-pointer"
                        >
                          Submit Report
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Linked Group & Promoter Assignment Card */}
                  {(activeThread.crowdGroupId || activeThread.kind === 'promoter') && (
                    <div className="rounded-2xl bg-[#07050C] border border-violet-500/25 p-3.5 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          {activeThread.crowdGroupTitle && (
                            <p className="font-bold text-white">
                              Group: {activeThread.crowdGroupTitle} · {activeThread.acceptedMemberCount} accepted
                            </p>
                          )}
                          <p className="text-[11px] text-zinc-400">
                            {activeThread.selectedClubName || 'Club flexible'}
                            {activeThread.selectedEventTitle ? ` · ${activeThread.selectedEventTitle}` : ''}
                            {activeThread.assignmentStatus ? ` · Status: ${activeThread.assignmentStatus}` : ''}
                            {activeThread.bookingCode ? ` · Booking ${activeThread.bookingCode}` : ''}
                          </p>
                        </div>

                        {whatsappUrl && (
                          <a
                            href={whatsappUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="min-h-[36px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-[11px] flex items-center gap-1.5 whitespace-nowrap"
                          >
                            <Phone className="w-3.5 h-3.5" />
                            <span>Verified WhatsApp</span>
                          </a>
                        )}
                      </div>

                      {activeThread.kind === 'promoter' &&
                        activeThread.promoterUid === me.uid &&
                        !activeThread.sharedWhatsapp && (
                          <div className="flex flex-col sm:flex-row gap-2 pt-1 border-t border-white/10">
                            <input
                              value={whatsappInput}
                              onChange={(e) => setWhatsappInput(e.target.value)}
                              placeholder="Optional: share your promoter WhatsApp (with country code)"
                              className="flex-1 min-h-[36px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                            />
                            <button
                              type="button"
                              disabled={sharingWhatsapp}
                              onClick={async () => {
                                setSharingWhatsapp(true);
                                setErrorMsg('');
                                try {
                                  await sharePromoterWhatsappInChat(me, activeThread, whatsappInput);
                                  setWhatsappInput('');
                                  setStatusMsg('Verified promoter WhatsApp shared inside chat.');
                                } catch (err) {
                                  setErrorMsg(
                                    err instanceof Error
                                      ? err.message
                                      : 'Unable to share WhatsApp contact.'
                                  );
                                } finally {
                                  setSharingWhatsapp(false);
                                }
                              }}
                              className="min-h-[36px] px-3.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-500/35 text-[11px] font-bold whitespace-nowrap cursor-pointer"
                            >
                              {sharingWhatsapp ? 'Sharing...' : 'Share Verified WhatsApp'}
                            </button>
                          </div>
                        )}
                    </div>
                  )}

                  {/* Request Acceptance / Pending / Declined States */}
                  {isIncomingPending && activeThread.kind === 'first_move' ? (
                    (() => {
                      const fmReq =
                        firstMoveRequests.find((r) => r.id === activeThread.firstMoveRequestId) ||
                        firstMoveRequests.find((r) => r.chatId === activeThread.id);
                      return (
                        <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-4">
                          <p className="text-xs font-bold uppercase tracking-wider text-[#FACC15]">
                            FIRST MOVE INTRO FROM {info.name}
                          </p>
                          <p className="max-w-sm rounded-2xl bg-[#07050C] border border-[#FACC15]/30 p-3.5 text-sm text-white">
                            “{fmReq?.introMessage || activeThread.firstMoveIntroText}”
                          </p>
                          <p className="text-xs text-zinc-400 max-w-sm">
                            Full 24-hour conversation unlocks only when you send a reply. Personal phone numbers stay private.
                          </p>
                          {fmReq && (
                            <div className="w-full max-w-sm space-y-2.5">
                              <input
                                value={firstMoveReplyDraft}
                                onChange={(e) => setFirstMoveReplyDraft(e.target.value)}
                                placeholder="Write a reply to unlock 24h chat..."
                                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                              />
                              <div className="flex items-center justify-center gap-2">
                                <button
                                  type="button"
                                  disabled={busyKey === `fm_rep_${fmReq.id}` || !firstMoveReplyDraft.trim()}
                                  onClick={async () => {
                                    setBusyKey(`fm_rep_${fmReq.id}`);
                                    setErrorMsg('');
                                    try {
                                      await replyToFirstMoveRequest({
                                        me,
                                        req: fmReq,
                                        replyText: firstMoveReplyDraft,
                                      });
                                      setFirstMoveReplyDraft('');
                                      setStatusMsg(`Unlocked 24h First Move chat with ${info.name}.`);
                                    } catch (err) {
                                      setErrorMsg(
                                        err instanceof Error ? err.message : 'Unable to reply.'
                                      );
                                    } finally {
                                      setBusyKey(null);
                                    }
                                  }}
                                  className="min-h-[42px] px-4 rounded-xl bg-emerald-500 text-black font-bold text-xs cursor-pointer disabled:opacity-45"
                                >
                                  Reply &amp; Unlock 24h Chat
                                </button>
                                <button
                                  type="button"
                                  disabled={busyKey === `fm_ign_${fmReq.id}`}
                                  onClick={() => ignoreFirstMoveRequest(me, fmReq)}
                                  className="min-h-[42px] px-4 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer"
                                >
                                  Ignore
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    blockOrReportFirstMoveRequest({
                                      me,
                                      req: fmReq,
                                      mode: 'block',
                                      blockedUserIds: myPrivate?.blockedUserIds || [],
                                    })
                                  }
                                  className="min-h-[42px] px-3 rounded-xl bg-rose-500/15 text-rose-200 text-xs font-semibold cursor-pointer"
                                >
                                  Block
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })()
                  ) : isIncomingPending ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-4">
                      <p className="text-sm font-bold text-white">
                        {info.name} wants to message you
                      </p>
                      <p className="text-xs text-zinc-400 max-w-sm">
                        Accepting opens a private conversation. Declining blocks repeated unsolicited requests from this sender. Personal phone numbers are never shared automatically.
                      </p>
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          disabled={busyKey === `acc_${activeThread.id}`}
                          onClick={async () => {
                            setBusyKey(`acc_${activeThread.id}`);
                            setErrorMsg('');
                            try {
                              await respondToTempChatRequest(me, activeThread, true);
                              setStatusMsg(`Accepted message request from ${info.name}.`);
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Unable to accept request.'
                              );
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="min-h-[44px] px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Check className="w-4 h-4" />
                          <span>Accept Chat</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey === `dec_${activeThread.id}`}
                          onClick={async () => {
                            setBusyKey(`dec_${activeThread.id}`);
                            setErrorMsg('');
                            try {
                              await respondToTempChatRequest(me, activeThread, false);
                              setStatusMsg('Message request declined.');
                            } catch (err) {
                              setErrorMsg(
                                err instanceof Error ? err.message : 'Unable to decline request.'
                              );
                            } finally {
                              setBusyKey(null);
                            }
                          }}
                          className="min-h-[44px] px-5 rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-semibold cursor-pointer"
                        >
                          Decline
                        </button>
                      </div>
                    </div>
                  ) : isOutgoingPending ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-2">
                      <Clock className="w-7 h-7 text-[#FACC15]" />
                      <p className="text-sm font-bold text-white">
                        {activeThread.kind === 'first_move'
                          ? 'First Move Intro Sent'
                          : 'Message Request Sent'}
                      </p>
                      <p className="text-xs text-zinc-400 max-w-sm">
                        Waiting for {info.name} to{' '}
                        {activeThread.kind === 'first_move' ? 'reply (unlocks 24h chat)' : 'accept your request'}. Follow-ups are blocked until then.
                      </p>
                    </div>
                  ) : isDeclined ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-center p-6 space-y-2">
                      <p className="text-sm font-bold text-rose-300">Message Request Declined</p>
                      <p className="text-xs text-zinc-400 max-w-sm">
                        This conversation request was declined and cannot receive messages.
                      </p>
                    </div>
                  ) : (
                    <>
                      {/* Messages Stream */}
                      <div className="flex-1 overflow-y-auto space-y-2.5 pr-1 max-h-[360px] py-2">
                        {messages.length === 0 ? (
                          <p className="text-xs text-zinc-500 text-center py-10">
                            No messages yet. Active session countdown: {formatRemainingCountdown(activeThread.expiresAt, nowMs)}.
                          </p>
                        ) : (
                          messages.map((m) => {
                            const mine = m.senderUid === me.uid;
                            return (
                              <div
                                key={m.id}
                                className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                              >
                                <span className="text-[10px] text-zinc-500 px-1 mb-0.5">
                                  {mine ? 'You' : m.senderName}
                                  {m.senderTonightId ? ` · ${m.senderTonightId}` : ''}
                                </span>
                                <div
                                  className={`max-w-[85%] rounded-2xl px-3.5 py-2 text-xs leading-relaxed ${
                                    m.messageType === 'whatsapp_share'
                                      ? 'bg-emerald-500/15 border border-emerald-500/35 text-emerald-200'
                                      : mine
                                        ? 'bg-violet-600 text-white'
                                        : 'bg-[#07050C] border border-white/10 text-zinc-100'
                                  }`}
                                >
                                  {m.text}
                                </div>
                              </div>
                            );
                          })
                        )}
                      </div>

                      {/* Message Composer */}
                      <form onSubmit={handleSendText} className="flex items-center gap-2 pt-2 border-t border-white/10">
                        <input
                          value={draftText}
                          onChange={(e) => setDraftText(e.target.value)}
                          maxLength={1000}
                          placeholder="Write a message..."
                          className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
                        />
                        <button
                          type="submit"
                          disabled={sending || !draftText.trim()}
                          className="min-h-[44px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 text-black font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          <Send className="w-4 h-4" />
                          <span>Send</span>
                        </button>
                      </form>
                    </>
                  )}
                </div>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
};
