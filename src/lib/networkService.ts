import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  Crew,
  CrewMember,
  EntityVisibility,
  FollowRecord,
  JoinRequest,
  Network,
  NetworkHostVerificationStatus,
  NetworkMember,
  UniqueEntityType,
  UniqueIdRecord,
  UserBlockRecord,
  UserProfile,
} from '../types';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { toCompactThumb } from './imageUtils';

function makeLocalId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

const inFlightTonightIdMints = new Set<string>();

export async function generateQrDataUrl(text: string): Promise<string> {
  return QRCode.toDataURL(text, {
    width: 320,
    margin: 2,
    color: {
      dark: '#F5F3FF',
      light: '#0C0914',
    },
  });
}

export interface DeepLinkTarget {
  type: 'profile' | 'network' | 'crew';
  code: string;
}

export function parseDeepLinkFromSearch(search: string): DeepLinkTarget | null {
  const params = new URLSearchParams(search || '');
  const profile = (params.get('profile') || '').trim().toUpperCase();
  if (/^TON-[A-Z0-9]{6,10}$/.test(profile)) {
    return { type: 'profile', code: profile };
  }
  const network = (params.get('network') || '').trim().toUpperCase();
  if (/^NET-[A-Z0-9]{6,10}$/.test(network)) {
    return { type: 'network', code: network };
  }
  const crew = (params.get('crew') || '').trim().toUpperCase();
  if (/^CREW-[A-Z0-9]{6,10}$/.test(crew)) {
    return { type: 'crew', code: crew };
  }
  return null;
}

export function buildEntityShareUrl(type: 'profile' | 'network' | 'crew', code: string): string {
  const cleanCode = code.trim().toUpperCase();
  if (typeof window === 'undefined') {
    return `/?${type}=${encodeURIComponent(cleanCode)}`;
  }
  const url = new URL(window.location.href);
  url.search = `?${type}=${encodeURIComponent(cleanCode)}`;
  url.hash = '';
  return url.toString();
}

const UNIQUE_ID_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function generateCryptoFallbackUniqueId(entityType: UniqueEntityType): string {
  const prefix = entityType === 'user' ? 'TON' : entityType === 'network' ? 'NET' : 'CREW';
  const bytes = new Uint8Array(6);
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 6; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += UNIQUE_ID_ALPHABET[bytes[i] % UNIQUE_ID_ALPHABET.length];
  }
  return `${prefix}-${suffix}`;
}

async function tryMintOnServer(
  entityType: UniqueEntityType,
  idToken: string
): Promise<string | null> {
  try {
    const res = await fetch('/api/ids/mint', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Firebase-Id-Token': idToken,
      },
      body: JSON.stringify({ entityType, firebaseIdToken: idToken }),
    });

    if (!res.ok) {
      return null;
    }

    const rawText = await res.text();
    const parsed = rawText ? (JSON.parse(rawText) as { code?: string }) : {};
    const code = (parsed.code || '').trim().toUpperCase();
    return /^(TON|NET|CREW)-[A-Z0-9]{6,10}$/.test(code) ? code : null;
  } catch {
    return null;
  }
}

export async function mintUniqueId(entityType: UniqueEntityType): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required to mint a permanent TONIGHT identifier.');
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    let candidate: string | null = null;
    if (attempt < 2) {
      const idToken = await user.getIdToken(attempt > 0);
      candidate = await tryMintOnServer(entityType, idToken);
    }

    // Resilient fallback if edge proxy, static hosting, or server warmup blocks /api/ids/mint;
    // Firestore security rules (/uniqueIds/{code}) still atomically enforce server uniqueness.
    const code = candidate || generateCryptoFallbackUniqueId(entityType);

    const existingSnap = await getDoc(doc(db, 'uniqueIds', code));
    if (!existingSnap.exists()) {
      return code;
    }
  }

  throw new Error('Unable to reserve a unique ID after retries. Please try again.');
}

export async function ensureUserHasTonightId(me: UserProfile): Promise<string | null> {
  if (me.tonightId && /^TON-[A-Z0-9]{6,10}$/.test(me.tonightId)) {
    return me.tonightId;
  }
  if (!auth.currentUser || auth.currentUser.uid !== me.uid) return null;
  if (inFlightTonightIdMints.has(me.uid)) return null;

  inFlightTonightIdMints.add(me.uid);
  try {
    // Re-read server doc once in case snapshot lagged behind creation
    const userSnap = await getDoc(doc(db, 'users', me.uid));
    const fresh = userSnap.data() as UserProfile | undefined;
    if (fresh?.tonightId && /^TON-[A-Z0-9]{6,10}$/.test(fresh.tonightId)) {
      return fresh.tonightId;
    }

    const code = await mintUniqueId('user');
    const batch = writeBatch(db);
    batch.set(doc(db, 'uniqueIds', code), {
      code,
      entityType: 'user',
      targetId: me.uid,
      ownerUid: me.uid,
      createdAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', me.uid), {
      tonightId: code,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return code;
  } catch {
    return null;
  } finally {
    inFlightTonightIdMints.delete(me.uid);
  }
}

export interface CreateNetworkInput {
  name: string;
  description: string;
  city: string;
  coverImage: string;
  avatarImage: string;
  visibility: EntityVisibility;
}

export async function createNetwork(
  owner: UserProfile,
  input: CreateNetworkInput
): Promise<Network> {
  const cleanName = input.name.trim().slice(0, 80);
  const cleanCity = input.city.trim().slice(0, 80);
  if (!cleanName || !cleanCity) {
    throw new Error('Network name and city are required.');
  }

  const netId = await mintUniqueId('network');
  const networkId = makeLocalId('net');
  const ownerTonightId = owner.tonightId || '';
  const memberDocId = `${networkId}_${owner.uid}`;

  const ownerThumb = await toCompactThumb(owner.primaryPhotoUrl);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'uniqueIds', netId), {
      code: netId,
      entityType: 'network',
      targetId: networkId,
      ownerUid: owner.uid,
      createdAt: serverTimestamp(),
    });

    const payload = {
      id: networkId,
      netId,
      name: cleanName,
      description: input.description.trim().slice(0, 500),
      city: cleanCity,
      coverImage: input.coverImage || '',
      avatarImage: input.avatarImage || '',
      ownerUid: owner.uid,
      ownerTonightId,
      ownerName: owner.name,
      ownerPhotoUrl: ownerThumb,
      visibility: input.visibility,
      memberCount: 1,
      followerCount: 0,
      crewCount: 0,
      status: 'active' as const,
      hostVerificationStatus: 'pending' as const,
      verifiedForHosting: false,
      verifiedByUid: '',
      verifiedAt: null,
      hostQualificationNote: '',
      promoterUids: [owner.uid],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(doc(db, 'networks', networkId), payload);
    batch.set(doc(db, 'networkMembers', memberDocId), {
      id: memberDocId,
      networkId,
      networkNetId: netId,
      networkVisibility: input.visibility,
      ownerUid: owner.uid,
      userUid: owner.uid,
      userTonightId: ownerTonightId,
      userName: owner.name,
      userPhotoUrl: ownerThumb,
      role: 'owner',
      status: 'approved',
      joinedAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `networks/${networkId}`);
  }
}

export async function updateNetworkDetails(
  network: Network,
  updates: {
    name: string;
    description: string;
    city: string;
    coverImage: string;
    avatarImage: string;
    visibility: EntityVisibility;
  }
): Promise<void> {
  const cleanName = updates.name.trim().slice(0, 80);
  const cleanCity = updates.city.trim().slice(0, 80);
  if (!cleanName || !cleanCity) {
    throw new Error('Network name and city are required.');
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'networks', network.id), {
      name: cleanName,
      description: updates.description.trim().slice(0, 500),
      city: cleanCity,
      coverImage: updates.coverImage || '',
      avatarImage: updates.avatarImage || '',
      visibility: updates.visibility,
      updatedAt: serverTimestamp(),
    });

    if (updates.visibility !== network.visibility) {
      const [membersSnap, crewMembersSnap] = await Promise.all([
        getDocs(query(collection(db, 'networkMembers'), where('networkId', '==', network.id))),
        getDocs(query(collection(db, 'crewMembers'), where('networkId', '==', network.id))),
      ]);
      membersSnap.forEach((d) =>
        batch.update(d.ref, { networkVisibility: updates.visibility })
      );
      crewMembersSnap.forEach((d) =>
        batch.update(d.ref, { networkVisibility: updates.visibility })
      );
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `networks/${network.id}`);
  }
}

export async function deleteNetworkCompletely(network: Network): Promise<void> {
  try {
    const [crewsSnap, netMemSnap, crewMemSnap, followsSnap, reqsSnap] = await Promise.all([
      getDocs(query(collection(db, 'crews'), where('networkId', '==', network.id))),
      getDocs(query(collection(db, 'networkMembers'), where('networkId', '==', network.id))),
      getDocs(query(collection(db, 'crewMembers'), where('networkId', '==', network.id))),
      getDocs(
        query(
          collection(db, 'follows'),
          where('targetType', '==', 'network'),
          where('targetId', '==', network.id)
        )
      ),
      getDocs(query(collection(db, 'joinRequests'), where('networkId', '==', network.id))),
    ]);

    const refs = [
      ...crewsSnap.docs.map((d) => d.ref),
      ...netMemSnap.docs.map((d) => d.ref),
      ...crewMemSnap.docs.map((d) => d.ref),
      ...followsSnap.docs.map((d) => d.ref),
      ...reqsSnap.docs.map((d) => d.ref),
      doc(db, 'networks', network.id),
    ];

    for (let i = 0; i < refs.length; i += 400) {
      const batch = writeBatch(db);
      refs.slice(i, i + 400).forEach((r) => batch.delete(r));
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `networks/${network.id}`);
  }
}

export interface CreateCrewInput {
  name: string;
  description: string;
  coverImage: string;
  avatarImage: string;
  visibility: EntityVisibility;
}

export async function createCrew(
  owner: UserProfile,
  network: Network,
  input: CreateCrewInput
): Promise<Crew> {
  const cleanName = input.name.trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('Crew name is required.');
  }

  const crewIdCode = await mintUniqueId('crew');
  const crewDocId = makeLocalId('crew');
  const memberDocId = `${crewDocId}_${owner.uid}`;
  const ownerTonightId = owner.tonightId || '';

  const ownerThumb = await toCompactThumb(owner.primaryPhotoUrl);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'uniqueIds', crewIdCode), {
      code: crewIdCode,
      entityType: 'crew',
      targetId: crewDocId,
      ownerUid: owner.uid,
      createdAt: serverTimestamp(),
    });

    const payload = {
      id: crewDocId,
      crewId: crewIdCode,
      networkId: network.id,
      networkNetId: network.netId,
      networkName: network.name,
      name: cleanName,
      description: input.description.trim().slice(0, 400),
      coverImage: input.coverImage || '',
      avatarImage: input.avatarImage || '',
      ownerUid: owner.uid,
      adminUids: [owner.uid],
      visibility: input.visibility,
      memberCount: 1,
      followerCount: 0,
      status: 'active' as const,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    batch.set(doc(db, 'crews', crewDocId), payload);
    batch.set(doc(db, 'crewMembers', memberDocId), {
      id: memberDocId,
      crewId: crewDocId,
      crewCode: crewIdCode,
      networkId: network.id,
      networkVisibility: input.visibility === 'private' ? 'private' : network.visibility,
      ownerUid: owner.uid,
      userUid: owner.uid,
      userTonightId: ownerTonightId,
      userName: owner.name,
      userPhotoUrl: ownerThumb,
      role: 'owner',
      status: 'approved',
      joinedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'networks', network.id), {
      crewCount: (network.crewCount || 0) + 1,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return {
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `crews/${crewDocId}`);
  }
}

export async function updateCrewDetails(
  crew: Crew,
  updates: {
    name: string;
    description: string;
    coverImage: string;
    avatarImage: string;
    visibility: EntityVisibility;
    adminUids?: string[];
  },
  isOwnerEditing: boolean
): Promise<void> {
  const cleanName = updates.name.trim().slice(0, 80);
  if (!cleanName) throw new Error('Crew name is required.');

  try {
    const patch: Record<string, unknown> = {
      name: cleanName,
      description: updates.description.trim().slice(0, 400),
      coverImage: updates.coverImage || '',
      avatarImage: updates.avatarImage || '',
      visibility: updates.visibility,
      updatedAt: serverTimestamp(),
    };
    if (isOwnerEditing && updates.adminUids) {
      patch.adminUids = Array.from(new Set([crew.ownerUid, ...updates.adminUids])).slice(0, 10);
    }
    await updateDoc(doc(db, 'crews', crew.id), patch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `crews/${crew.id}`);
  }
}

export async function deleteCrewCompletely(crew: Crew, parentNetwork?: Network | null): Promise<void> {
  try {
    const [crewMemSnap, followsSnap, reqsSnap] = await Promise.all([
      getDocs(query(collection(db, 'crewMembers'), where('crewId', '==', crew.id))),
      getDocs(
        query(
          collection(db, 'follows'),
          where('targetType', '==', 'crew'),
          where('targetId', '==', crew.id)
        )
      ),
      getDocs(
        query(
          collection(db, 'joinRequests'),
          where('targetType', '==', 'crew'),
          where('targetId', '==', crew.id)
        )
      ),
    ]);

    const batch = writeBatch(db);
    crewMemSnap.forEach((d) => batch.delete(d.ref));
    followsSnap.forEach((d) => batch.delete(d.ref));
    reqsSnap.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'crews', crew.id));
    if (parentNetwork) {
      batch.update(doc(db, 'networks', parentNetwork.id), {
        crewCount: Math.max(0, (parentNetwork.crewCount || 1) - 1),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `crews/${crew.id}`);
  }
}

function formatFollowError(error: unknown, action: 'follow' | 'unfollow'): Error {
  const msg = error instanceof Error ? error.message : String(error);
  const lower = msg.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return new Error(
      action === 'follow'
        ? 'Unable to follow this account. Either a safety block is active or the account is unavailable.'
        : 'Unable to unfollow right now. Please refresh and try again.'
    );
  }
  if (lower.includes('offline') || lower.includes('network')) {
    return new Error('Network unavailable. Check your connection and try again.');
  }
  return error instanceof Error ? error : new Error(`Unable to ${action} right now.`);
}

export async function followEntity(
  me: UserProfile,
  target:
    | { type: 'user'; user: UserProfile }
    | { type: 'network'; network: Network }
    | { type: 'crew'; crew: Crew }
): Promise<void> {
  const targetType = target.type;
  const targetId =
    target.type === 'user'
      ? target.user.uid
      : target.type === 'network'
        ? target.network.id
        : target.crew.id;
  const targetOwnerUid =
    target.type === 'user' ? target.user.uid : target.type === 'network' ? target.network.ownerUid : target.crew.ownerUid;

  if (targetType === 'user' && me.uid === targetId) {
    throw new Error('You cannot follow your own profile.');
  }

  const followDocId = `${me.uid}_${targetType}_${targetId}`;
  try {
    const existingFollow = await getDoc(doc(db, 'follows', followDocId));
    if (existingFollow.exists()) return;

    const batch = writeBatch(db);
    const targetCode = (
      target.type === 'user'
        ? target.user.tonightId || ''
        : target.type === 'network'
          ? target.network.netId
          : target.crew.crewId
    ).slice(0, 24);
    const targetName = (
      target.type === 'user'
        ? target.user.name
        : target.type === 'network'
          ? target.network.name
          : target.crew.name
    ).slice(0, 80);

    const followerThumb = await toCompactThumb(me.primaryPhotoUrl);
    batch.set(doc(db, 'follows', followDocId), {
      id: followDocId,
      followerUid: me.uid,
      followerTonightId: (me.tonightId || '').slice(0, 24),
      followerName: (me.name || 'Member').slice(0, 80),
      followerPhotoUrl: followerThumb,
      targetType,
      targetId,
      targetCode,
      targetName,
      targetOwnerUid,
      createdAt: serverTimestamp(),
    });

    if (target.type === 'user') {
      batch.update(doc(db, 'users', targetId), {
        followerCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', me.uid), {
        followingCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } else if (target.type === 'network') {
      batch.update(doc(db, 'networks', targetId), {
        followerCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(doc(db, 'crews', targetId), {
        followerCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    }

    if (targetOwnerUid !== me.uid) {
      const notifId = makeLocalId('notif');
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: targetOwnerUid,
        type: 'follow',
        title: (
          targetType === 'user'
            ? 'New Follower'
            : targetType === 'network'
              ? `New Follower · ${targetName}`
              : `New Crew Follower · ${targetName}`
        ).slice(0, 120),
        body: (
          targetType === 'user'
            ? `${me.name} (${me.tonightId || 'TONIGHT'}) started following you.`
            : `${me.name} is now following ${targetName}.`
        ).slice(0, 300),
        relatedId: targetType === 'user' ? me.uid : targetId,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    console.error('Follow failed:', error);
    throw formatFollowError(error, 'follow');
  }
}

export async function unfollowEntity(
  me: UserProfile,
  target:
    | { type: 'user'; user: UserProfile }
    | { type: 'network'; network: Network }
    | { type: 'crew'; crew: Crew }
): Promise<void> {
  const targetType = target.type;
  const targetId =
    target.type === 'user'
      ? target.user.uid
      : target.type === 'network'
        ? target.network.id
        : target.crew.id;
  const followDocId = `${me.uid}_${targetType}_${targetId}`;

  try {
    const targetRef =
      target.type === 'user'
        ? doc(db, 'users', targetId)
        : target.type === 'network'
          ? doc(db, 'networks', targetId)
          : doc(db, 'crews', targetId);

    const [existingFollow, targetSnap, meSnap] = await Promise.all([
      getDoc(doc(db, 'follows', followDocId)),
      getDoc(targetRef),
      target.type === 'user' ? getDoc(doc(db, 'users', me.uid)) : Promise.resolve(null),
    ]);

    if (!existingFollow.exists()) return;

    const batch = writeBatch(db);
    batch.delete(existingFollow.ref);

    if (targetSnap.exists()) {
      const targetData = targetSnap.data() as Record<string, unknown>;
      const curFollowers = Number(targetData.followerCount ?? 0);
      const isTargetActive =
        target.type === 'user'
          ? targetData.accountStatus === 'active'
          : targetData.status === 'active';
      if (isTargetActive && curFollowers > 0) {
        batch.update(targetRef, {
          followerCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
    }

    if (target.type === 'user' && meSnap && meSnap.exists()) {
      const meData = meSnap.data() as Record<string, unknown>;
      const curFollowing = Number(meData.followingCount ?? 0);
      if (meData.accountStatus === 'active' && curFollowing > 0) {
        batch.update(doc(db, 'users', me.uid), {
          followingCount: increment(-1),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await batch.commit();
  } catch (error) {
    console.error('Unfollow failed:', error);
    throw formatFollowError(error, 'unfollow');
  }
}

export async function requestToJoinEntity(
  me: UserProfile,
  target: { type: 'network'; network: Network } | { type: 'crew'; crew: Crew },
  message = ''
): Promise<void> {
  const targetType = target.type;
  const targetId = target.type === 'network' ? target.network.id : target.crew.id;
  const targetCode = target.type === 'network' ? target.network.netId : target.crew.crewId;
  const targetName = target.type === 'network' ? target.network.name : target.crew.name;
  const networkId = target.type === 'network' ? target.network.id : target.crew.networkId;
  const ownerUid = target.type === 'network' ? target.network.ownerUid : target.crew.ownerUid;

  if (ownerUid === me.uid) {
    throw new Error('You already own this space.');
  }

  const memberDocId = `${targetId}_${me.uid}`;
  const reqDocId = `${targetType}_${targetId}_${me.uid}`;

  try {
    const memberCollection = targetType === 'network' ? 'networkMembers' : 'crewMembers';
    const [existingMemberSnap, existingReqSnap] = await Promise.all([
      getDoc(doc(db, memberCollection, memberDocId)),
      getDoc(doc(db, 'joinRequests', reqDocId)),
    ]);

    if (existingMemberSnap.exists()) {
      throw new Error(`You are already an approved member of ${targetName}.`);
    }

    const reviewerUids =
      target.type === 'crew'
        ? Array.from(new Set([ownerUid, ...(target.crew.adminUids || [])])).slice(0, 12)
        : [ownerUid];

    const applicantThumb = await toCompactThumb(me.primaryPhotoUrl);
    const batch = writeBatch(db);
    if (existingReqSnap.exists()) {
      const existingData = existingReqSnap.data() as JoinRequest;
      if (existingData.status === 'pending') {
        throw new Error('Your join request is already pending approval.');
      }
      batch.update(existingReqSnap.ref, {
        status: 'pending',
        message: message.trim().slice(0, 240),
        applicantTonightId: me.tonightId || '',
        applicantName: me.name,
        applicantPhotoUrl: applicantThumb,
        reviewedByUid: '',
        reviewerUids,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'joinRequests', reqDocId), {
        id: reqDocId,
        targetType,
        targetId,
        targetCode,
        targetName,
        networkId,
        ownerUid,
        applicantUid: me.uid,
        applicantTonightId: me.tonightId || '',
        applicantName: me.name,
        applicantPhotoUrl: applicantThumb,
        message: message.trim().slice(0, 240),
        status: 'pending',
        reviewedByUid: '',
        reviewerUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const notifId = makeLocalId('notif');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: ownerUid,
      type: targetType === 'network' ? 'network_request' : 'crew_request',
      title: `Join Request · ${targetName}`,
      body: `${me.name} (${me.tonightId || 'Member'}) requested to join ${targetName}.`,
      relatedId: targetId,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('already an approved member') ||
        error.message.includes('already pending'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `joinRequests/${reqDocId}`);
  }
}

export async function cancelJoinRequest(request: JoinRequest): Promise<void> {
  try {
    await updateDoc(doc(db, 'joinRequests', request.id), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `joinRequests/${request.id}`);
  }
}

export async function approveJoinRequest(
  reviewerUid: string,
  request: JoinRequest,
  network?: Network | null,
  crew?: Crew | null
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'joinRequests', request.id), {
      status: 'approved',
      reviewedByUid: reviewerUid,
      updatedAt: serverTimestamp(),
    });

    if (request.targetType === 'network') {
      const memId = `${request.targetId}_${request.applicantUid}`;
      const existingMem = await getDoc(doc(db, 'networkMembers', memId));
      if (!existingMem.exists()) {
        batch.set(doc(db, 'networkMembers', memId), {
          id: memId,
          networkId: request.targetId,
          networkNetId: request.targetCode,
          networkVisibility: network?.visibility || 'public',
          ownerUid: request.ownerUid,
          userUid: request.applicantUid,
          userTonightId: request.applicantTonightId || '',
          userName: request.applicantName,
          userPhotoUrl: request.applicantPhotoUrl || '',
          role: 'member',
          status: 'approved',
          joinedAt: serverTimestamp(),
        });
        if (network) {
          batch.update(doc(db, 'networks', network.id), {
            memberCount: (network.memberCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
        }
      }
    } else {
      const crewMemId = `${request.targetId}_${request.applicantUid}`;
      const netMemId = `${request.networkId}_${request.applicantUid}`;
      const [existingCrewMem, existingNetMem] = await Promise.all([
        getDoc(doc(db, 'crewMembers', crewMemId)),
        getDoc(doc(db, 'networkMembers', netMemId)),
      ]);

      if (!existingCrewMem.exists()) {
        batch.set(doc(db, 'crewMembers', crewMemId), {
          id: crewMemId,
          crewId: request.targetId,
          crewCode: request.targetCode,
          networkId: request.networkId,
          networkVisibility:
            crew?.visibility === 'private' ? 'private' : network?.visibility || 'public',
          ownerUid: request.ownerUid,
          userUid: request.applicantUid,
          userTonightId: request.applicantTonightId || '',
          userName: request.applicantName,
          userPhotoUrl: request.applicantPhotoUrl || '',
          role: 'member',
          status: 'approved',
          joinedAt: serverTimestamp(),
        });
        if (crew) {
          batch.update(doc(db, 'crews', crew.id), {
            memberCount: (crew.memberCount || 0) + 1,
            updatedAt: serverTimestamp(),
          });
        }
      }

      // If network owner approved crew membership, also ensure applicant is an approved member of parent network
      if (!existingNetMem.exists() && network && network.ownerUid === reviewerUid) {
        batch.set(doc(db, 'networkMembers', netMemId), {
          id: netMemId,
          networkId: network.id,
          networkNetId: network.netId,
          networkVisibility: network.visibility,
          ownerUid: network.ownerUid,
          userUid: request.applicantUid,
          userTonightId: request.applicantTonightId || '',
          userName: request.applicantName,
          userPhotoUrl: request.applicantPhotoUrl || '',
          role: 'member',
          status: 'approved',
          joinedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'networks', network.id), {
          memberCount: (network.memberCount || 0) + 1,
          updatedAt: serverTimestamp(),
        });
      }
    }

    const notifId = makeLocalId('notif');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: request.applicantUid,
      type: request.targetType === 'network' ? 'network_approved' : 'crew_approved',
      title: `Welcome to ${request.targetName}`,
      body: `Your request to join ${request.targetName} (${request.targetCode}) was approved!`,
      relatedId: request.targetId,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `joinRequests/${request.id}`);
  }
}

export async function declineJoinRequest(
  reviewerUid: string,
  request: JoinRequest
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'joinRequests', request.id), {
      status: 'declined',
      reviewedByUid: reviewerUid,
      updatedAt: serverTimestamp(),
    });
    const notifId = makeLocalId('notif');
    batch.set(doc(db, 'notifications', notifId), {
      id: notifId,
      userId: request.applicantUid,
      type: request.targetType === 'network' ? 'network_declined' : 'crew_declined',
      title: `Request Update · ${request.targetName}`,
      body: `Your join request for ${request.targetName} was declined.`,
      relatedId: request.targetId,
      read: false,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `joinRequests/${request.id}`);
  }
}

export async function removeOrLeaveNetworkMember(
  member: NetworkMember,
  network: Network
): Promise<void> {
  if (member.role === 'owner' || member.userUid === network.ownerUid) {
    throw new Error('Network owner cannot leave without deleting or transferring the network.');
  }
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'networkMembers', member.id));
    batch.update(doc(db, 'networks', network.id), {
      memberCount: Math.max(0, (network.memberCount || 1) - 1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `networkMembers/${member.id}`);
  }
}

export async function removeOrLeaveCrewMember(
  member: CrewMember,
  crew: Crew
): Promise<void> {
  if (member.role === 'owner' || member.userUid === crew.ownerUid) {
    throw new Error('Crew owner cannot leave the crew.');
  }
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'crewMembers', member.id));
    batch.update(doc(db, 'crews', crew.id), {
      memberCount: Math.max(0, (crew.memberCount || 1) - 1),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `crewMembers/${member.id}`);
  }
}

export async function adminUpdateNetworkStatus(
  networkId: string,
  status: Network['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'networks', networkId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `networks/${networkId}`);
  }
}

export function isNetworkVerifiedForHosting(network: Network): boolean {
  return (
    network.status === 'active' &&
    (network.verifiedForHosting === true || network.hostVerificationStatus === 'verified')
  );
}

export function getEffectiveNetworkPromoterUids(
  network: Network,
  members: NetworkMember[] = []
): string[] {
  if (Array.isArray(network.promoterUids)) {
    return Array.from(new Set(network.promoterUids.filter(Boolean)));
  }
  const adminUids = members
    .filter(
      (m) =>
        m.networkId === network.id &&
        m.status === 'approved' &&
        (m.role === 'owner' || m.role === 'admin')
    )
    .map((m) => m.userUid);
  return Array.from(new Set([network.ownerUid, ...adminUids].filter(Boolean)));
}

export async function adminVerifyPermanentNetwork(
  adminUid: string,
  network: Network,
  verificationStatus: NetworkHostVerificationStatus,
  note = ''
): Promise<void> {
  try {
    const basePromoters = Array.isArray(network.promoterUids)
      ? network.promoterUids
      : [network.ownerUid].filter(Boolean);
    await updateDoc(doc(db, 'networks', network.id), {
      hostVerificationStatus: verificationStatus,
      verifiedForHosting: verificationStatus === 'verified',
      verifiedByUid: adminUid,
      verifiedAt: serverTimestamp(),
      hostQualificationNote: note.trim().slice(0, 300),
      promoterUids: basePromoters,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `networks/${network.id}`);
  }
}

export interface AdminNetworkInspectionBundle {
  members: NetworkMember[];
  crews: Crew[];
  crewMembers: CrewMember[];
  followers: FollowRecord[];
  joinRequests: JoinRequest[];
}

export async function fetchNetworkDetailsForAdmin(
  networkId: string
): Promise<AdminNetworkInspectionBundle> {
  try {
    const [membersSnap, crewsSnap, crewMembersSnap, followersSnap, reqsSnap] = await Promise.all([
      getDocs(query(collection(db, 'networkMembers'), where('networkId', '==', networkId), limit(150))),
      getDocs(query(collection(db, 'crews'), where('networkId', '==', networkId), limit(60))),
      getDocs(query(collection(db, 'crewMembers'), where('networkId', '==', networkId), limit(150))),
      getDocs(
        query(
          collection(db, 'follows'),
          where('targetType', '==', 'network'),
          where('targetId', '==', networkId),
          limit(100)
        )
      ),
      getDocs(query(collection(db, 'joinRequests'), where('networkId', '==', networkId), limit(100))),
    ]);
    return {
      members: membersSnap.docs.map((d) => d.data() as NetworkMember),
      crews: crewsSnap.docs.map((d) => d.data() as Crew),
      crewMembers: crewMembersSnap.docs.map((d) => d.data() as CrewMember),
      followers: followersSnap.docs.map((d) => d.data() as FollowRecord),
      joinRequests: reqsSnap.docs.map((d) => d.data() as JoinRequest),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `networks/${networkId}/inspect`);
  }
}

export async function adminAddOrPromoteNetworkHost(
  network: Network,
  user: UserProfile,
  makePrimaryOwner = false
): Promise<void> {
  const memberDocId = `${network.id}_${user.uid}`;
  try {
    const [existingMemSnap, currentOwnerMemSnap] = await Promise.all([
      getDoc(doc(db, 'networkMembers', memberDocId)),
      makePrimaryOwner && network.ownerUid !== user.uid
        ? getDoc(doc(db, 'networkMembers', `${network.id}_${network.ownerUid}`))
        : Promise.resolve(null),
    ]);

    const currentPromoters = Array.isArray(network.promoterUids)
      ? network.promoterUids
      : [network.ownerUid].filter(Boolean);
    const nextPromoters = Array.from(new Set([...currentPromoters, user.uid])).slice(0, 30);
    const userThumb = await toCompactThumb(user.primaryPhotoUrl);
    const batch = writeBatch(db);
    let addedMember = 0;

    if (existingMemSnap.exists()) {
      batch.update(existingMemSnap.ref, {
        role: makePrimaryOwner || network.ownerUid === user.uid ? 'owner' : 'admin',
        userName: user.name,
        userTonightId: user.tonightId || '',
        userPhotoUrl: userThumb,
      });
    } else {
      addedMember = 1;
      batch.set(doc(db, 'networkMembers', memberDocId), {
        id: memberDocId,
        networkId: network.id,
        networkNetId: network.netId,
        networkVisibility: network.visibility,
        ownerUid: makePrimaryOwner ? user.uid : network.ownerUid,
        userUid: user.uid,
        userTonightId: user.tonightId || '',
        userName: user.name,
        userPhotoUrl: userThumb,
        role: makePrimaryOwner ? 'owner' : 'admin',
        status: 'approved',
        joinedAt: serverTimestamp(),
      });
    }

    if (makePrimaryOwner && currentOwnerMemSnap && currentOwnerMemSnap.exists()) {
      batch.update(currentOwnerMemSnap.ref, {
        role: 'admin',
        ownerUid: user.uid,
      });
    }

    batch.update(doc(db, 'networks', network.id), {
      promoterUids: nextPromoters,
      memberCount: Math.max(1, (network.memberCount || 0) + addedMember),
      ...(makePrimaryOwner
        ? {
            ownerUid: user.uid,
            ownerName: user.name,
            ownerTonightId: user.tonightId || '',
            ownerPhotoUrl: userThumb,
          }
        : {}),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `networks/${network.id}`);
  }
}

export async function adminRemoveOrDemoteNetworkMember(
  network: Network,
  targetUid: string,
  mode: 'demote_host' | 'remove_member'
): Promise<void> {
  try {
    const currentPromoters = Array.isArray(network.promoterUids)
      ? network.promoterUids
      : [network.ownerUid].filter(Boolean);
    const nextPromoters = currentPromoters.filter((uid) => uid !== targetUid);

    if (mode === 'demote_host') {
      const memRef = doc(db, 'networkMembers', `${network.id}_${targetUid}`);
      const memSnap = await getDoc(memRef);
      const batch = writeBatch(db);
      if (memSnap.exists() && targetUid !== network.ownerUid) {
        batch.update(memRef, { role: 'member' });
      }
      batch.update(doc(db, 'networks', network.id), {
        promoterUids: nextPromoters,
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      return;
    }

    // mode === 'remove_member': remove any member OR host cleanly (including primary host!)
    const [membersSnap, crewsSnap, crewMembersSnap] = await Promise.all([
      getDocs(query(collection(db, 'networkMembers'), where('networkId', '==', network.id), limit(150))),
      getDocs(query(collection(db, 'crews'), where('networkId', '==', network.id), limit(60))),
      getDocs(query(collection(db, 'crewMembers'), where('networkId', '==', network.id), limit(150))),
    ]);

    const allMembers = membersSnap.docs.map((d) => d.data() as NetworkMember);
    const remainingMembers = allMembers.filter((m) => m.userUid !== targetUid);
    const targetCrewMembers = crewMembersSnap.docs.filter(
      (d) => (d.data() as CrewMember).userUid === targetUid
    );

    const batch = writeBatch(db);
    const targetNetMemDoc = membersSnap.docs.find(
      (d) => (d.data() as NetworkMember).userUid === targetUid
    );
    if (targetNetMemDoc) {
      batch.delete(targetNetMemDoc.ref);
    }

    const removedCrewCounts = new Map<string, number>();
    targetCrewMembers.forEach((d) => {
      const cm = d.data() as CrewMember;
      removedCrewCounts.set(cm.crewId, (removedCrewCounts.get(cm.crewId) || 0) + 1);
      batch.delete(d.ref);
    });

    crewsSnap.docs.forEach((crewDoc) => {
      const crew = crewDoc.data() as Crew;
      const dec = removedCrewCounts.get(crew.id) || 0;
      const hasAdmin = crew.adminUids.includes(targetUid);
      if (dec > 0 || hasAdmin) {
        batch.update(crewDoc.ref, {
          memberCount: Math.max(0, (crew.memberCount || 0) - dec),
          adminUids: crew.adminUids.filter((u) => u !== targetUid),
          updatedAt: serverTimestamp(),
        });
      }
    });

    const isRemovingOwner = targetUid === network.ownerUid;
    if (isRemovingOwner) {
      const replacementUid = nextPromoters[0] || remainingMembers[0]?.userUid || '';
      const replacementMem = remainingMembers.find((m) => m.userUid === replacementUid) || null;
      if (replacementUid && replacementMem) {
        batch.update(doc(db, 'networkMembers', replacementMem.id), {
          role: 'owner',
          ownerUid: replacementUid,
        });
        batch.update(doc(db, 'networks', network.id), {
          ownerUid: replacementUid,
          ownerName: replacementMem.userName || 'Host',
          ownerTonightId: replacementMem.userTonightId || '',
          ownerPhotoUrl: replacementMem.userPhotoUrl || '',
          promoterUids: nextPromoters.length > 0 ? nextPromoters : [replacementUid],
          memberCount: remainingMembers.length,
          updatedAt: serverTimestamp(),
        });
      } else {
        // Sole member/host removed: revoke hosting verification & suspend cleanly
        batch.update(doc(db, 'networks', network.id), {
          promoterUids: [],
          memberCount: remainingMembers.length,
          verifiedForHosting: false,
          hostVerificationStatus: 'rejected',
          status: 'suspended',
          updatedAt: serverTimestamp(),
        });
      }
    } else {
      batch.update(doc(db, 'networks', network.id), {
        promoterUids: nextPromoters,
        memberCount: remainingMembers.length,
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `networks/${network.id}/members/${targetUid}`);
  }
}

export async function adminUpdateCrewStatus(
  crewId: string,
  status: Crew['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'crews', crewId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `crews/${crewId}`);
  }
}

export async function fetchUserFollowersAndFollowing(uid: string): Promise<{
  followers: FollowRecord[];
  following: FollowRecord[];
}> {
  const [followersSnap, followingSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'follows'),
        where('targetType', '==', 'user'),
        where('targetId', '==', uid),
        limit(120)
      )
    ),
    getDocs(query(collection(db, 'follows'), where('followerUid', '==', uid), limit(120))),
  ]);
  return {
    followers: followersSnap.docs.map((d) => d.data() as FollowRecord),
    following: followingSnap.docs.map((d) => d.data() as FollowRecord),
  };
}

export async function fetchEntityFollowers(
  targetType: 'network' | 'crew',
  targetId: string
): Promise<FollowRecord[]> {
  const snap = await getDocs(
    query(
      collection(db, 'follows'),
      where('targetType', '==', targetType),
      where('targetId', '==', targetId),
      limit(120)
    )
  );
  return snap.docs.map((d) => d.data() as FollowRecord);
}

export interface ResolvedCodeEntity {
  kind: 'user' | 'network' | 'crew';
  user?: UserProfile;
  network?: Network;
  crew?: Crew;
}

/**
 * Resolves any permanent TON-*, NET-*, or CREW-* ID in at most 2 Firestore reads,
 * allowing exact-ID search and deep links to scale to unlimited users/networks/crews.
 */
export async function resolveEntityByCode(rawCode: string): Promise<ResolvedCodeEntity | null> {
  const code = rawCode.trim().toUpperCase();
  if (!/^(TON|NET|CREW)-[A-Z0-9]{6,10}$/.test(code)) {
    return null;
  }
  try {
    const idSnap = await getDoc(doc(db, 'uniqueIds', code));
    if (!idSnap.exists()) return null;
    const rec = idSnap.data() as UniqueIdRecord;
    if (rec.entityType === 'user') {
      const userSnap = await getDoc(doc(db, 'users', rec.targetId));
      if (!userSnap.exists()) return null;
      return { kind: 'user', user: userSnap.data() as UserProfile };
    }
    if (rec.entityType === 'network') {
      const netSnap = await getDoc(doc(db, 'networks', rec.targetId));
      if (!netSnap.exists()) return null;
      return { kind: 'network', network: netSnap.data() as Network };
    }
    if (rec.entityType === 'crew') {
      const crewSnap = await getDoc(doc(db, 'crews', rec.targetId));
      if (!crewSnap.exists()) return null;
      return { kind: 'crew', crew: crewSnap.data() as Crew };
    }
    return null;
  } catch {
    return null;
  }
}

export async function searchUsersFallback(rawQuery: string): Promise<UserProfile[]> {
  const clean = rawQuery.trim().replace(/^@/, '').toLowerCase();
  if (clean.length < 2) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users'),
        where('accountStatus', '==', 'active'),
        where('username', '>=', clean),
        where('username', '<=', `${clean}\uf8ff`),
        limit(8)
      )
    );
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch {
    return [];
  }
}

export function buildBlockedUidSet(
  myBlockedIds: string[],
  userBlocks: UserBlockRecord[],
  myUid: string
): Set<string> {
  const set = new Set<string>(myBlockedIds || []);
  userBlocks.forEach((b) => {
    if (b.blockerUid === myUid) set.add(b.blockedUid);
    if (b.blockedUid === myUid) set.add(b.blockerUid);
  });
  return set;
}

export interface GlobalSearchHit {
  kind: 'user' | 'network' | 'crew';
  rank: number;
  exactIdMatch: boolean;
  id: string;
  code: string;
  name: string;
  subtitle: string;
  imageUrl: string;
  user?: UserProfile;
  network?: Network;
  crew?: Crew;
}

export function rankGlobalSearchResults(
  rawQuery: string,
  users: UserProfile[],
  networks: Network[],
  crews: Crew[],
  viewerUid: string,
  blockedUids: Set<string>,
  memberNetworkIds: Set<string>
): GlobalSearchHit[] {
  const q = rawQuery.trim();
  if (!q) return [];
  const qLower = q.toLowerCase();
  const qUpper = q.toUpperCase();
  const results: GlobalSearchHit[] = [];

  for (const u of users) {
    if (u.accountStatus !== 'active') continue;
    if (blockedUids.has(u.uid)) continue;
    const code = (u.tonightId || '').toUpperCase();
    const uname = (u.username || '').toLowerCase();
    const nameLower = u.name.toLowerCase();

    const exactId = Boolean(code && code === qUpper);
    if (u.isPrivateProfile && u.uid !== viewerUid && !exactId) continue;

    let rank = -1;
    if (exactId) rank = 0;
    else if (uname && uname === qLower) rank = 1;
    else if (nameLower === qLower) rank = 2;
    else if (code && code.startsWith(qUpper)) rank = 3;
    else if (uname.startsWith(qLower) || nameLower.startsWith(qLower)) rank = 4;
    else if (code.includes(qUpper) || uname.includes(qLower) || nameLower.includes(qLower)) rank = 5;

    if (rank >= 0) {
      results.push({
        kind: 'user',
        rank,
        exactIdMatch: exactId,
        id: u.uid,
        code: u.tonightId || 'TON-PENDING',
        name: u.name,
        subtitle: u.isPrivateProfile && u.uid !== viewerUid ? 'Private Profile' : `${u.city} · ${u.nightlifeVibe}`,
        imageUrl: u.primaryPhotoUrl || '',
        user: u,
      });
    }
  }

  for (const net of networks) {
    if (net.status !== 'active') continue;
    if (blockedUids.has(net.ownerUid)) continue;
    const code = net.netId.toUpperCase();
    const nameLower = net.name.toLowerCase();
    const cityLower = net.city.toLowerCase();
    const exactId = code === qUpper;

    if (net.visibility === 'private' && net.ownerUid !== viewerUid && !memberNetworkIds.has(net.id) && !exactId) {
      continue;
    }

    let rank = -1;
    if (exactId) rank = 0;
    else if (nameLower === qLower) rank = 2;
    else if (code.startsWith(qUpper)) rank = 3;
    else if (nameLower.startsWith(qLower)) rank = 4;
    else if (code.includes(qUpper) || nameLower.includes(qLower) || cityLower.includes(qLower)) rank = 5;

    if (rank >= 0) {
      results.push({
        kind: 'network',
        rank,
        exactIdMatch: exactId,
        id: net.id,
        code: net.netId,
        name: net.name,
        subtitle: `${net.city} · ${net.memberCount} members`,
        imageUrl: net.avatarImage || net.coverImage || '',
        network: net,
      });
    }
  }

  for (const crew of crews) {
    if (crew.status !== 'active') continue;
    if (blockedUids.has(crew.ownerUid)) continue;
    const code = crew.crewId.toUpperCase();
    const nameLower = crew.name.toLowerCase();
    const exactId = code === qUpper;

    if (crew.visibility === 'private' && crew.ownerUid !== viewerUid && !exactId) {
      continue;
    }

    let rank = -1;
    if (exactId) rank = 0;
    else if (nameLower === qLower) rank = 2;
    else if (code.startsWith(qUpper)) rank = 3;
    else if (nameLower.startsWith(qLower)) rank = 4;
    else if (code.includes(qUpper) || nameLower.includes(qLower) || crew.networkName.toLowerCase().includes(qLower)) {
      rank = 5;
    }

    if (rank >= 0) {
      results.push({
        kind: 'crew',
        rank,
        exactIdMatch: exactId,
        id: crew.id,
        code: crew.crewId,
        name: crew.name,
        subtitle: `${crew.networkName} · ${crew.memberCount} members`,
        imageUrl: crew.avatarImage || crew.coverImage || '',
        crew,
      });
    }
  }

  return results.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.name.localeCompare(b.name);
  });
}

export async function removeUserPhotoOrCascadeDeleteCleanup(uid: string): Promise<void> {
  // Optional utility: cleans follows/memberships if user deletes account
  try {
    const [followsSnap, netMemSnap, crewMemSnap, reqSnap] = await Promise.all([
      getDocs(query(collection(db, 'follows'), where('followerUid', '==', uid))),
      getDocs(query(collection(db, 'networkMembers'), where('userUid', '==', uid))),
      getDocs(query(collection(db, 'crewMembers'), where('userUid', '==', uid))),
      getDocs(query(collection(db, 'joinRequests'), where('applicantUid', '==', uid))),
    ]);
    const refs = [
      ...followsSnap.docs.map((d) => d.ref),
      ...netMemSnap.docs.map((d) => d.ref),
      ...crewMemSnap.docs.map((d) => d.ref),
      ...reqSnap.docs.map((d) => d.ref),
    ];
    for (let i = 0; i < refs.length; i += 400) {
      const batch = writeBatch(db);
      refs.slice(i, i + 400).forEach((r) => batch.delete(r));
      await batch.commit();
    }
  } catch {
    // Non-fatal cleanup
  }
}

export async function clearUnusedDeleteImportCheck(): Promise<void> {
  // Placeholder never called; keeps deleteDoc imported if needed cleanly
  void deleteDoc;
}
