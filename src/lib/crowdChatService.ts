import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  increment,
  serverTimestamp,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import type {
  Club,
  ClubEvent,
  CrowdBooking,
  TemporaryChatKind,
  TemporaryChatThread,
  TemporaryCrowdGroup,
  TemporaryCrowdMember,
  UserProfile,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';
import { toCompactThumb } from './imageUtils';
import {
  canAssignPromoterToGroup,
  canModifyCrowdMembers,
  getExpiresAtMillis,
  isTemporaryExpired,
  makeTempPairId,
  TWENTY_FOUR_HOURS_MS,
} from './crowdChatLogic';

function makeCrowdId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function sanitizeWhatsappDigits(raw: string): string {
  return (raw || '').replace(/[^0-9]/g, '').slice(0, 20);
}

export function buildVerifiedWhatsappChatUrl(digits: string, groupTitle?: string): string {
  const clean = sanitizeWhatsappDigits(digits);
  if (clean.length < 7) return '';
  const msg = groupTitle
    ? `Hi! Reaching out from TONIGHT regarding ${groupTitle}.`
    : 'Hi! Reaching out from TONIGHT.';
  return `https://wa.me/${clean}?text=${encodeURIComponent(msg)}`;
}

export async function createTemporaryCrowdGroup(
  host: UserProfile,
  params: {
    title: string;
    club?: Club | null;
    event?: ClubEvent | null;
  }
): Promise<TemporaryCrowdGroup> {
  const cleanTitle = params.title.trim().slice(0, 80);
  if (!cleanTitle) {
    throw new Error('Give your MY CROWD group a name.');
  }

  const id = makeCrowdId('grp');
  const nowMs = Date.now();
  const expiresAtTs = Timestamp.fromMillis(nowMs + TWENTY_FOUR_HOURS_MS);
  const hostThumb = await toCompactThumb(host.primaryPhotoUrl);

  const hostMember: TemporaryCrowdMember = {
    uid: host.uid,
    tonightId: host.tonightId || '',
    name: host.name,
    photoUrl: hostThumb,
    role: 'host',
    status: 'accepted',
    invitedAtMs: nowMs,
    respondedAtMs: nowMs,
  };

  const payload = {
    id,
    title: cleanTitle,
    hostUid: host.uid,
    hostTonightId: host.tonightId || '',
    hostName: host.name,
    hostPhotoUrl: hostThumb,
    clubId: params.club?.id || '',
    clubName: params.club?.name || '',
    eventId: params.event?.id || '',
    eventTitle: params.event?.title || '',
    selectedPromoterUid: '',
    selectedPromoterTonightId: '',
    selectedPromoterName: '',
    promoterChatId: '',
    groupChatId: '',
    bookingId: '',
    bookingCode: '',
    hostLocked: false,
    status: 'active' as const,
    members: [hostMember],
    participantUids: [host.uid],
    acceptedUids: [host.uid],
    pendingUids: [] as string[],
    acceptedCount: 1,
    createdAt: serverTimestamp(),
    expiresAt: expiresAtTs,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'temporaryGroups', id), payload);
    await batch.commit();
    return {
      ...payload,
      createdAt: Timestamp.fromMillis(nowMs),
      updatedAt: Timestamp.fromMillis(nowMs),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `temporaryGroups/${id}`);
  }
}

export async function updateCrowdGroupDestination(
  hostUid: string,
  group: TemporaryCrowdGroup,
  club: Club | null,
  event: ClubEvent | null
): Promise<void> {
  if (group.hostUid !== hostUid) {
    throw new Error('Only the group host can update the selected club or event.');
  }
  if (isTemporaryExpired(group)) {
    throw new Error('This 24-hour crowd group has already expired.');
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryGroups', group.id), {
      clubId: club?.id || '',
      clubName: club?.name || '',
      eventId: event?.id || '',
      eventTitle: event?.title || '',
      updatedAt: serverTimestamp(),
    });

    const chatIds = [group.groupChatId, group.promoterChatId].filter(Boolean);
    for (const cid of chatIds) {
      batch.update(doc(db, 'temporaryChats', cid), {
        selectedClubId: club?.id || '',
        selectedClubName: club?.name || '',
        selectedEventId: event?.id || '',
        selectedEventTitle: event?.title || '',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryGroups/${group.id}`);
  }
}

export async function inviteUserToCrowdGroup(
  host: UserProfile,
  group: TemporaryCrowdGroup,
  targetUser: UserProfile,
  blockedUids: Set<string>
): Promise<void> {
  if (!canModifyCrowdMembers(group, host.uid)) {
    throw new Error(
      group.hostLocked
        ? 'Members cannot be modified after choosing a promoter host.'
        : 'Cannot invite members to an expired or locked group.'
    );
  }
  if (targetUser.uid === host.uid) {
    throw new Error('You are already the host of this crowd.');
  }
  if (blockedUids.has(targetUser.uid)) {
    throw new Error('Cannot invite a blocked account.');
  }
  if (group.members.length >= 25) {
    throw new Error('MY CROWD groups support up to 25 members per 24-hour session.');
  }
  const existing = group.members.find((m) => m.uid === targetUser.uid);
  if (existing && existing.status === 'accepted') {
    throw new Error(`${targetUser.name} is already an accepted member of this group.`);
  }
  if (existing && existing.status === 'pending') {
    throw new Error(`${targetUser.name} already has a pending invitation.`);
  }

  const targetThumb = await toCompactThumb(targetUser.primaryPhotoUrl);
  const newMember: TemporaryCrowdMember = {
    uid: targetUser.uid,
    tonightId: targetUser.tonightId || '',
    name: targetUser.name,
    photoUrl: targetThumb,
    role: 'member',
    status: 'pending',
    invitedAtMs: Date.now(),
    respondedAtMs: 0,
  };

  const nextMembers = [...group.members.filter((m) => m.uid !== targetUser.uid), newMember];
  const nextParticipantUids = Array.from(new Set([...group.participantUids, targetUser.uid]));
  const nextPendingUids = Array.from(new Set([...group.pendingUids, targetUser.uid]));

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryGroups', group.id), {
      members: nextMembers,
      participantUids: nextParticipantUids,
      pendingUids: nextPendingUids,
      updatedAt: serverTimestamp(),
    });

    const notifId = makeCrowdId('notif');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: targetUser.uid,
      type: 'crowd_invite',
      title: `MY CROWD Invite · ${group.title}`,
      body: `${host.name} (${host.tonightId || 'Host'}) invited you to join their 24h crowd${group.clubName ? ` for ${group.clubName}` : ''}.`,
      relatedId: group.id,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryGroups/${group.id}`);
  }
}

export async function respondToCrowdInvite(
  me: UserProfile,
  group: TemporaryCrowdGroup,
  accept: boolean
): Promise<void> {
  if (isTemporaryExpired(group)) {
    throw new Error('This 24-hour crowd invitation has expired.');
  }
  if (group.hostLocked) {
    throw new Error('The host has already chosen a promoter and finalized the group.');
  }

  const nowMs = Date.now();
  const nextStatus: TemporaryCrowdMember['status'] = accept ? 'accepted' : 'declined';
  const myThumb = await toCompactThumb(me.primaryPhotoUrl);

  const nextMembers = accept
    ? group.members.map((m) =>
        m.uid === me.uid
          ? {
              ...m,
              name: me.name,
              photoUrl: myThumb || m.photoUrl,
              tonightId: me.tonightId || m.tonightId,
              status: nextStatus,
              respondedAtMs: nowMs,
            }
          : m
      )
    : group.members.filter((m) => m.uid !== me.uid);

  const nextAcceptedUids = nextMembers
    .filter((m) => m.status === 'accepted')
    .map((m) => m.uid);
  const nextPendingUids = nextMembers
    .filter((m) => m.status === 'pending')
    .map((m) => m.uid);
  const nextParticipantUids = Array.from(
    new Set([
      group.hostUid,
      ...(group.selectedPromoterUid ? [group.selectedPromoterUid] : []),
      ...nextAcceptedUids,
      ...nextPendingUids,
    ])
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryGroups', group.id), {
      members: nextMembers,
      participantUids: nextParticipantUids,
      acceptedUids: nextAcceptedUids,
      pendingUids: nextPendingUids,
      acceptedCount: nextAcceptedUids.length,
      updatedAt: serverTimestamp(),
    });

    if (accept && group.groupChatId) {
      const chatSnap = await getDoc(doc(db, 'temporaryChats', group.groupChatId));
      if (chatSnap.exists()) {
        const chatData = chatSnap.data() as TemporaryChatThread;
        if (!isTemporaryExpired(chatData, nowMs)) {
          batch.update(chatSnap.ref, {
            participantUids: Array.from(new Set([...chatData.participantUids, me.uid])),
            participantNames: { ...chatData.participantNames, [me.uid]: me.name },
            participantPhotos: { ...chatData.participantPhotos, [me.uid]: myThumb },
            participantTonightIds: {
              ...chatData.participantTonightIds,
              [me.uid]: me.tonightId || '',
            },
            acceptedMemberCount: nextAcceptedUids.length,
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    if (accept && group.hostUid !== me.uid) {
      const notifId = makeCrowdId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: group.hostUid,
        type: 'crowd_invite_accepted',
        title: `Crowd Accepted · ${group.title}`,
        body: `${me.name} accepted your MY CROWD invitation (${nextAcceptedUids.length} confirmed).`,
        relatedId: group.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryGroups/${group.id}`);
  }
}

export async function removeCrowdGroupMember(
  host: UserProfile,
  group: TemporaryCrowdGroup,
  targetUid: string
): Promise<void> {
  if (!canModifyCrowdMembers(group, host.uid)) {
    throw new Error(
      group.hostLocked
        ? 'Members cannot be removed after choosing a promoter host.'
        : 'Cannot modify an expired group.'
    );
  }
  if (targetUid === group.hostUid) {
    throw new Error('The group host cannot be removed.');
  }

  const nextMembers = group.members.filter((m) => m.uid !== targetUid);
  const nextAcceptedUids = nextMembers.filter((m) => m.status === 'accepted').map((m) => m.uid);
  const nextPendingUids = nextMembers.filter((m) => m.status === 'pending').map((m) => m.uid);
  const nextParticipantUids = Array.from(
    new Set([group.hostUid, ...nextAcceptedUids, ...nextPendingUids])
  );

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryGroups', group.id), {
      members: nextMembers,
      participantUids: nextParticipantUids,
      acceptedUids: nextAcceptedUids,
      pendingUids: nextPendingUids,
      acceptedCount: nextAcceptedUids.length,
      updatedAt: serverTimestamp(),
    });

    if (group.groupChatId) {
      const chatSnap = await getDoc(doc(db, 'temporaryChats', group.groupChatId));
      if (chatSnap.exists()) {
        const chatData = chatSnap.data() as TemporaryChatThread;
        if (!isTemporaryExpired(chatData)) {
          const nextNames = { ...chatData.participantNames };
          const nextPhotos = { ...chatData.participantPhotos };
          const nextIds = { ...chatData.participantTonightIds };
          delete nextNames[targetUid];
          delete nextPhotos[targetUid];
          delete nextIds[targetUid];
          batch.update(chatSnap.ref, {
            participantUids: nextAcceptedUids,
            participantNames: nextNames,
            participantPhotos: nextPhotos,
            participantTonightIds: nextIds,
            acceptedMemberCount: nextAcceptedUids.length,
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryGroups/${group.id}`);
  }
}

export async function openOrCreateCrowdGroupChat(
  me: UserProfile,
  group: TemporaryCrowdGroup
): Promise<TemporaryChatThread> {
  if (isTemporaryExpired(group)) {
    throw new Error('This 24-hour MY CROWD group has expired.');
  }
  if (!group.acceptedUids.includes(me.uid)) {
    throw new Error('Only accepted members can access this crowd group chat.');
  }

  if (group.groupChatId) {
    const existingSnap = await getDoc(doc(db, 'temporaryChats', group.groupChatId));
    if (existingSnap.exists()) {
      const existing = existingSnap.data() as TemporaryChatThread;
      if (isTemporaryExpired(existing)) {
        throw new Error('This 24-hour group chat has expired.');
      }
      return existing;
    }
  }

  const chatId = makeCrowdId('tcgrp');
  const acceptedMembers = group.members.filter((m) => m.status === 'accepted');
  const participantUids = acceptedMembers.map((m) => m.uid);
  const participantNames: Record<string, string> = {};
  const participantPhotos: Record<string, string> = {};
  const participantTonightIds: Record<string, string> = {};
  acceptedMembers.forEach((m) => {
    participantNames[m.uid] = m.name;
    participantPhotos[m.uid] = m.photoUrl || '';
    participantTonightIds[m.uid] = m.tonightId || '';
  });

  const payload = {
    id: chatId,
    kind: 'my_crowd_group' as TemporaryChatKind,
    title: `${group.title} · Crowd Chat`.slice(0, 100),
    initiatedByUid: group.hostUid,
    recipientUid: '',
    participantUids,
    participantNames,
    participantPhotos,
    participantTonightIds,
    crowdGroupId: group.id,
    crowdGroupTitle: group.title,
    acceptedMemberCount: acceptedMembers.length,
    selectedClubId: group.clubId,
    selectedClubName: group.clubName,
    selectedEventId: group.eventId,
    selectedEventTitle: group.eventTitle,
    promoterUid: group.selectedPromoterUid || '',
    promoterTonightId: group.selectedPromoterTonightId || '',
    promoterName: group.selectedPromoterName || '',
    bookingId: group.bookingId || '',
    bookingCode: group.bookingCode || '',
    assignmentStatus: group.selectedPromoterUid ? 'Host Chosen' : 'Forming Group',
    sharedWhatsapp: '',
    whatsappSharedByUid: '',
    status: 'accepted' as const,
    messageCount: 0,
    lastSenderUid: '',
    lastSenderName: '',
    lastMessageAt: null,
    createdAt: serverTimestamp(),
    acceptedAt: serverTimestamp(),
    expiresAt: group.expiresAt,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'temporaryChats', chatId), payload);
    if (group.hostUid === me.uid) {
      batch.update(doc(db, 'temporaryGroups', group.id), {
        groupChatId: chatId,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return {
      ...payload,
      createdAt: Timestamp.now(),
      acceptedAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `temporaryChats/${chatId}`);
  }
}

export interface HostOption {
  optionKey?: string;
  uid: string;
  tonightId: string;
  name: string;
  photoUrl?: string;
  subtitle?: string;
  networkId?: string;
  networkNetId?: string;
  networkName?: string;
  isVerifiedNetwork?: boolean;
}

export async function chooseHostForCrowdGroup(
  host: UserProfile,
  group: TemporaryCrowdGroup,
  promoter: HostOption,
  linkedBooking?: CrowdBooking | null
): Promise<TemporaryChatThread> {
  const check = canAssignPromoterToGroup(group, host.uid);
  if (!check.allowed) {
    throw new Error(check.reason || 'Unable to choose a promoter for this crowd.');
  }
  if (!promoter.uid) {
    throw new Error('Select a valid host or promoter.');
  }

  // Re-open existing promoter chat if already linked and active
  if (group.promoterChatId && group.selectedPromoterUid === promoter.uid) {
    const snap = await getDoc(doc(db, 'temporaryChats', group.promoterChatId));
    if (snap.exists()) {
      const existing = snap.data() as TemporaryChatThread;
      if (!isTemporaryExpired(existing)) {
        return existing;
      }
    }
  }

  const chatId = makeCrowdId('tchost');
  const hostThumb = await toCompactThumb(host.primaryPhotoUrl);
  const promoterThumb = await toCompactThumb(promoter.photoUrl || '');

  const participantUids = Array.from(new Set([host.uid, promoter.uid]));
  const participantNames: Record<string, string> = {
    [host.uid]: host.name,
    [promoter.uid]: promoter.name,
  };
  const participantPhotos: Record<string, string> = {
    [host.uid]: hostThumb,
    [promoter.uid]: promoterThumb,
  };
  const participantTonightIds: Record<string, string> = {
    [host.uid]: host.tonightId || '',
    [promoter.uid]: promoter.tonightId || '',
  };

  const assignmentStatus = linkedBooking
    ? `${linkedBooking.assignmentStatus.replace(/_/g, ' ')} · ${linkedBooking.workflowStatus.replace(/_/g, ' ')}`
    : promoter.networkName
      ? `Verified Network (${promoter.networkNetId || 'NET'}) · Active 24h`
      : 'Host Selected · Active 24h';

  const displayPromoterName = promoter.networkName
    ? `${promoter.name} · ${promoter.networkName}`.slice(0, 80)
    : promoter.name.slice(0, 80);

  const displayTitle = promoter.networkName
    ? `${promoter.networkName} (${promoter.networkNetId || 'NET'}) · ${group.title}`.slice(0, 100)
    : `${promoter.name} · ${group.title}`.slice(0, 100);

  const chatPayload = {
    id: chatId,
    kind: 'promoter' as TemporaryChatKind,
    title: displayTitle,
    initiatedByUid: host.uid,
    recipientUid: promoter.uid,
    participantUids,
    participantNames,
    participantPhotos,
    participantTonightIds,
    crowdGroupId: group.id,
    crowdGroupTitle: group.title,
    acceptedMemberCount: group.acceptedCount,
    selectedClubId: group.clubId,
    selectedClubName: group.clubName,
    selectedEventId: group.eventId,
    selectedEventTitle: group.eventTitle,
    promoterUid: promoter.uid,
    promoterTonightId: promoter.tonightId || promoter.networkNetId || '',
    promoterName: displayPromoterName,
    bookingId: linkedBooking?.id || group.bookingId || '',
    bookingCode: linkedBooking?.bookingCode || group.bookingCode || '',
    assignmentStatus,
    sharedWhatsapp: '',
    whatsappSharedByUid: '',
    status: 'accepted' as const,
    messageCount: 0,
    lastSenderUid: '',
    lastSenderName: '',
    lastMessageAt: null,
    createdAt: serverTimestamp(),
    acceptedAt: serverTimestamp(),
    expiresAt: group.expiresAt,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryGroups', group.id), {
      selectedPromoterUid: promoter.uid,
      selectedPromoterTonightId: promoter.tonightId || promoter.networkNetId || '',
      selectedPromoterName: displayPromoterName,
      promoterChatId: chatId,
      bookingId: linkedBooking?.id || group.bookingId || '',
      bookingCode: linkedBooking?.bookingCode || group.bookingCode || '',
      hostLocked: true,
      status: 'host_selected',
      participantUids: Array.from(new Set([...group.participantUids, promoter.uid])),
      updatedAt: serverTimestamp(),
    });

    batch.set(doc(db, 'temporaryChats', chatId), chatPayload);

    if (promoter.uid !== host.uid) {
      const notifId = makeCrowdId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: promoter.uid,
        type: 'temp_chat_accepted',
        title: `Chosen as Host · ${group.title}`,
        body: `${host.name} selected ${promoter.networkName ? `${promoter.networkName} (${promoter.name})` : 'you'} as host for ${group.acceptedCount} confirmed guest(s)${group.clubName ? ` at ${group.clubName}` : ''}.`,
        relatedId: chatId,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return {
      ...chatPayload,
      createdAt: Timestamp.now(),
      acceptedAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryGroups/${group.id}`);
  }
}

export async function startOrRequestTemporaryChat(
  me: UserProfile,
  target: UserProfile,
  kind: 'friend' | 'direct_id' | 'promoter',
  existingActiveChats: TemporaryChatThread[],
  blockedUids: Set<string>,
  opts?: { clubId?: string; clubName?: string; eventId?: string; eventTitle?: string }
): Promise<TemporaryChatThread> {
  if (target.uid === me.uid) {
    throw new Error('You cannot start a conversation with yourself.');
  }
  if (blockedUids.has(target.uid)) {
    throw new Error('Messaging is unavailable because a safety block is active.');
  }

  const nowMs = Date.now();
  // Return existing active 1:1 thread of same kind or direct pair if still unexpired
  const existingThread = existingActiveChats.find(
    (c) =>
      c.kind !== 'my_crowd_group' &&
      !c.crowdGroupId &&
      !isTemporaryExpired(c, nowMs) &&
      c.participantUids.includes(me.uid) &&
      c.participantUids.includes(target.uid) &&
      c.status !== 'declined' &&
      (kind === 'promoter' ? c.kind === 'promoter' : c.kind !== 'promoter')
  );
  if (existingThread) {
    return existingThread;
  }

  const pairId = makeTempPairId(me.uid, target.uid);
  const expiresAtTs = Timestamp.fromMillis(nowMs + TWENTY_FOUR_HOURS_MS);
  const pairRef = doc(db, 'tempChatPairs', pairId);
  const pairSnap = await getDoc(pairRef);

  if (kind !== 'promoter' && pairSnap.exists()) {
    const pairData = pairSnap.data() as {
      status: string;
      initiatedByUid: string;
      recipientUid: string;
      activeChatId: string;
      expiresAt?: Timestamp;
    };
    if (pairData.status === 'declined' && pairData.initiatedByUid === me.uid) {
      throw new Error(
        'Your previous message request was declined. Repeated unsolicited requests are not allowed.'
      );
    }
    if (
      pairData.status === 'pending' &&
      pairData.expiresAt &&
      pairData.expiresAt.toMillis() > nowMs
    ) {
      const pendingChatSnap = await getDoc(doc(db, 'temporaryChats', pairData.activeChatId));
      if (pendingChatSnap.exists()) {
        return pendingChatSnap.data() as TemporaryChatThread;
      }
      throw new Error('A message request is already pending with this user.');
    }
  }

  const chatId = makeCrowdId(kind === 'promoter' ? 'tcprom' : kind === 'friend' ? 'tcfr' : 'tcid');
  const myThumb = await toCompactThumb(me.primaryPhotoUrl);
  const targetThumb = await toCompactThumb(target.primaryPhotoUrl);
  const initialStatus = kind === 'direct_id' ? ('pending' as const) : ('accepted' as const);

  const threadPayload = {
    id: chatId,
    kind,
    title:
      kind === 'promoter'
        ? `${target.name} · Promoter Chat`.slice(0, 100)
        : target.name.slice(0, 100),
    initiatedByUid: me.uid,
    recipientUid: target.uid,
    participantUids: [me.uid, target.uid],
    participantNames: { [me.uid]: me.name, [target.uid]: target.name },
    participantPhotos: { [me.uid]: myThumb, [target.uid]: targetThumb },
    participantTonightIds: {
      [me.uid]: me.tonightId || '',
      [target.uid]: target.tonightId || '',
    },
    crowdGroupId: '',
    crowdGroupTitle: '',
    acceptedMemberCount: 2,
    selectedClubId: opts?.clubId || '',
    selectedClubName: opts?.clubName || '',
    selectedEventId: opts?.eventId || '',
    selectedEventTitle: opts?.eventTitle || '',
    promoterUid: kind === 'promoter' ? target.uid : '',
    promoterTonightId: kind === 'promoter' ? target.tonightId || '' : '',
    promoterName: kind === 'promoter' ? target.name : '',
    bookingId: '',
    bookingCode: '',
    assignmentStatus:
      kind === 'promoter' ? 'Promoter Direct · 24h' : kind === 'direct_id' ? 'Request Pending' : 'Friend Chat',
    sharedWhatsapp: '',
    whatsappSharedByUid: '',
    status: initialStatus,
    messageCount: 0,
    lastSenderUid: '',
    lastSenderName: '',
    lastMessageAt: null,
    createdAt: serverTimestamp(),
    acceptedAt: initialStatus === 'accepted' ? serverTimestamp() : null,
    expiresAt: expiresAtTs,
    updatedAt: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'temporaryChats', chatId), threadPayload);

    if (kind !== 'promoter') {
      batch.set(pairRef, {
        id: pairId,
        participants: [me.uid, target.uid].sort(),
        initiatedByUid: me.uid,
        recipientUid: target.uid,
        activeChatId: chatId,
        status: initialStatus,
        expiresAt: expiresAtTs,
        updatedAt: serverTimestamp(),
      });
    }

    if (kind === 'direct_id') {
      const notifId = makeCrowdId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: target.uid,
        type: 'temp_chat_request',
        title: 'New Message Request',
        body: `${me.name} (${me.tonightId || 'TONIGHT'}) sent a 24h message request via TONIGHT ID.`,
        relatedId: chatId,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return {
      ...threadPayload,
      createdAt: Timestamp.fromMillis(nowMs),
      acceptedAt: initialStatus === 'accepted' ? Timestamp.fromMillis(nowMs) : null,
      updatedAt: Timestamp.fromMillis(nowMs),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `temporaryChats/${chatId}`);
  }
}

export async function respondToTempChatRequest(
  me: UserProfile,
  thread: TemporaryChatThread,
  accept: boolean
): Promise<void> {
  if (thread.recipientUid !== me.uid) {
    throw new Error('Only the recipient can respond to this message request.');
  }
  if (isTemporaryExpired(thread)) {
    throw new Error('This message request has expired.');
  }
  if (thread.status !== 'pending') {
    throw new Error('This message request has already been handled.');
  }

  const nextStatus = accept ? 'accepted' : 'declined';
  const pairId = makeTempPairId(thread.initiatedByUid, thread.recipientUid);

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryChats', thread.id), {
      status: nextStatus,
      acceptedAt: accept ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });
    const pairRef = doc(db, 'tempChatPairs', pairId);
    const pairSnap = await getDoc(pairRef);
    if (pairSnap.exists()) {
      batch.update(pairRef, {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    }
    if (accept) {
      const notifId = makeCrowdId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: thread.initiatedByUid,
        type: 'temp_chat_accepted',
        title: 'Message Request Accepted',
        body: `${me.name} accepted your message request. Your 24h chat is now open.`,
        relatedId: thread.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryChats/${thread.id}`);
  }
}

export async function sendTemporaryChatMessage(
  me: UserProfile,
  thread: TemporaryChatThread,
  rawText: string,
  blockedUids: Set<string>
): Promise<void> {
  const clean = rawText.trim().slice(0, 1000);
  if (!clean) return;
  if (isTemporaryExpired(thread)) {
    throw new Error('This 24-hour conversation has expired and can no longer receive messages.');
  }
  if (thread.status !== 'accepted') {
    throw new Error('Wait until the recipient accepts the message request before chatting.');
  }
  if (!thread.participantUids.includes(me.uid)) {
    throw new Error('You are not a participant in this conversation.');
  }
  if (
    thread.recipientUid &&
    (blockedUids.has(thread.recipientUid) || blockedUids.has(thread.initiatedByUid))
  ) {
    throw new Error('Messaging disabled because a safety block is active.');
  }

  const msgId = makeCrowdId('tmsg');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'temporaryChats', thread.id, 'messages', msgId), {
      id: msgId,
      chatId: thread.id,
      senderUid: me.uid,
      senderName: me.name,
      senderTonightId: me.tonightId || '',
      text: clean,
      messageType: 'text',
      createdAt: serverTimestamp(),
    });
    // Explicitly NEVER modifies expiresAt so ordinary messages never extend 24h TTL
    batch.update(doc(db, 'temporaryChats', thread.id), {
      messageCount: increment(1),
      lastSenderUid: me.uid,
      lastSenderName: me.name,
      lastMessageAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `temporaryChats/${thread.id}/messages/${msgId}`);
  }
}

export async function sharePromoterWhatsappInChat(
  promoter: UserProfile,
  thread: TemporaryChatThread,
  rawWhatsapp: string
): Promise<void> {
  if (thread.kind !== 'promoter' || thread.promoterUid !== promoter.uid) {
    throw new Error('Only the assigned promoter in this chat can share a verified WhatsApp contact.');
  }
  if (isTemporaryExpired(thread)) {
    throw new Error('Cannot share contact in an expired chat.');
  }
  const cleanDigits = sanitizeWhatsappDigits(rawWhatsapp);
  if (cleanDigits.length < 7) {
    throw new Error('Enter a valid WhatsApp number with country code (digits only).');
  }

  const msgId = makeCrowdId('tmsg');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'temporaryChats', thread.id), {
      sharedWhatsapp: cleanDigits,
      whatsappSharedByUid: promoter.uid,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'temporaryChats', thread.id, 'messages', msgId), {
      id: msgId,
      chatId: thread.id,
      senderUid: promoter.uid,
      senderName: promoter.name,
      senderTonightId: promoter.tonightId || '',
      text: `Shared verified host WhatsApp contact (+${cleanDigits}) for tonight's entry coordination.`,
      messageType: 'whatsapp_share',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `temporaryChats/${thread.id}`);
  }
}

export async function deleteExpiredTemporaryRecords(
  myUid: string,
  groups: TemporaryCrowdGroup[],
  chats: TemporaryChatThread[]
): Promise<void> {
  const nowMs = Date.now();
  const expiredChats = chats.filter(
    (c) => c.participantUids.includes(myUid) && getExpiresAtMillis(c.expiresAt) > 0 && nowMs >= getExpiresAtMillis(c.expiresAt)
  );
  const expiredOwnedGroups = groups.filter(
    (g) => g.hostUid === myUid && getExpiresAtMillis(g.expiresAt) > 0 && nowMs >= getExpiresAtMillis(g.expiresAt)
  );
  const expiredJoinedGroups = groups.filter(
    (g) =>
      g.hostUid !== myUid &&
      g.participantUids.includes(myUid) &&
      g.status !== 'expired' &&
      getExpiresAtMillis(g.expiresAt) > 0 &&
      nowMs >= getExpiresAtMillis(g.expiresAt)
  );

  for (const chat of expiredChats) {
    try {
      await deleteDoc(doc(db, 'temporaryChats', chat.id));
    } catch {
      // Non-fatal: backend security rules already block access & messages are inaccessible
    }
  }
  for (const group of expiredOwnedGroups) {
    try {
      // Deleting the temporary group removes it cleanly from active MY CROWD while leaving
      // crowdSubmissions / crowdBookings / bookingEarnings / businessAuditLogs intact!
      await deleteDoc(doc(db, 'temporaryGroups', group.id));
    } catch {
      // Ignore concurrent deletion
    }
  }
  for (const group of expiredJoinedGroups) {
    try {
      await updateDoc(doc(db, 'temporaryGroups', group.id), {
        status: 'expired',
        updatedAt: serverTimestamp(),
      });
    } catch {
      // Ignore concurrent update
    }
  }
}
