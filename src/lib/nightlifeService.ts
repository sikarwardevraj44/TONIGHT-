import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AdminLog,
  AdminPermission,
  AdminRole,
  AppNotification,
  AppSettings,
  AuthProviderType,
  Club,
  ClubEvent,
  CrewMode,
  GenderOption,
  GuestListRequest,
  MatchRecord,
  NightlifeStatus,
  OFFICIAL_WHATSAPP_NUMBER,
  PromoterRole,
  ReferralRecord,
  SafetyReport,
  Swipe,
  UserPhoto,
  UserPrivate,
  UserProfile,
} from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

function makeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now()}_${rand}`;
}

export function generateReferralCode(name: string, uid: string): string {
  const clean = (name || 'TN').replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4) || 'TN';
  const suffix = uid.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 4);
  return `${clean}${suffix}`;
}

export interface ProfileFormInput {
  tonightId?: string;
  username?: string;
  name: string;
  age: number;
  gender: GenderOption;
  city: string;
  bio: string;
  musicPreferences: string[];
  nightlifeVibe: string;
  crewMode: CrewMode;
  nightlifeStatus: NightlifeStatus;
  selectedClubId: string;
  selectedClubName: string;
  showAura: boolean;
  discoverable: boolean;
  isPrivateProfile?: boolean;
  referredByCode?: string;
  initialPrimaryPhotoId?: string;
  initialPrimaryPhotoUrl?: string;
}

export async function createOrUpdateProfile(
  uid: string,
  authInfo: { email: string; phone: string; provider: AuthProviderType },
  input: ProfileFormInput,
  existingProfile: UserProfile | null,
  existingPrivate: UserPrivate | null,
  minAge = 18
): Promise<void> {
  if (input.age < minAge || input.age > 99) {
    throw new Error(`TONIGHT is strictly for adults aged ${minAge} and above.`);
  }

  const cleanName = input.name.trim().slice(0, 80);
  const cleanUsername = (input.username ?? existingProfile?.username ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '')
    .slice(0, 40);
  const cleanCity = input.city.trim().slice(0, 80);
  const cleanBio = input.bio.trim().slice(0, 400);
  const cleanGenres = input.musicPreferences.slice(0, 8);
  const cleanRef = (input.referredByCode || existingProfile?.referredByCode || '').trim().slice(0, 32);

  const userRef = doc(db, 'users', uid);
  const privateRef = doc(db, 'userPrivate', uid);

  try {
    const batch = writeBatch(db);

    if (!existingProfile) {
      const refCode = generateReferralCode(cleanName, uid);
      const userPayload: Record<string, unknown> = {
        uid,
        username: cleanUsername,
        name: cleanName,
        age: Number(input.age),
        gender: input.gender,
        city: cleanCity,
        bio: cleanBio,
        musicPreferences: cleanGenres,
        nightlifeVibe: input.nightlifeVibe,
        crewMode: input.crewMode,
        nightlifeStatus: input.nightlifeStatus,
        selectedClubId: input.selectedClubId || '',
        selectedClubName: input.selectedClubName || '',
        primaryPhotoId: input.initialPrimaryPhotoId || '',
        primaryPhotoUrl: input.initialPrimaryPhotoUrl || '',
        auraScore: 10,
        auraBadges: [],
        isVerified: false,
        isFeatured: false,
        accountStatus: 'active',
        showAura: input.showAura,
        discoverable: input.discoverable,
        isPrivateProfile: Boolean(input.isPrivateProfile),
        followerCount: 0,
        followingCount: 0,
        referralCode: refCode,
        referredByCode: cleanRef,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (input.tonightId && /^TON-[A-Z0-9]{6,10}$/.test(input.tonightId)) {
        userPayload.tonightId = input.tonightId;
        batch.set(doc(db, 'uniqueIds', input.tonightId), {
          code: input.tonightId,
          entityType: 'user',
          targetId: uid,
          ownerUid: uid,
          createdAt: serverTimestamp(),
        });
      }
      batch.set(userRef, userPayload);
    } else {
      batch.update(userRef, {
        username: cleanUsername,
        name: cleanName,
        age: Number(input.age),
        gender: input.gender,
        city: cleanCity,
        bio: cleanBio,
        musicPreferences: cleanGenres,
        nightlifeVibe: input.nightlifeVibe,
        crewMode: input.crewMode,
        nightlifeStatus: input.nightlifeStatus,
        selectedClubId: input.selectedClubId || '',
        selectedClubName: input.selectedClubName || '',
        showAura: input.showAura,
        discoverable: input.discoverable,
        isPrivateProfile: Boolean(input.isPrivateProfile ?? existingProfile.isPrivateProfile),
        updatedAt: serverTimestamp(),
      });
    }

    if (!existingPrivate) {
      batch.set(privateRef, {
        uid,
        email: (authInfo.email || '').slice(0, 160),
        phone: (authInfo.phone || '').slice(0, 32),
        authProvider: authInfo.provider,
        ageConfirmed18Plus: true,
        privacyShowCity: true,
        privacyShowDestination: true,
        notifyMatches: true,
        notifyDestination: true,
        notifyExpiry: true,
        notifyPromotions: true,
        notifyGuestList: true,
        blockedUserIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(privateRef, {
        email: (authInfo.email || existingPrivate.email || '').slice(0, 160),
        phone: (authInfo.phone || existingPrivate.phone || '').slice(0, 32),
        updatedAt: serverTimestamp(),
      });
    }

    if (!existingProfile && cleanRef) {
      const refId = makeId('ref');
      batch.set(doc(db, 'referrals', refId), {
        id: refId,
        promoterUid: '',
        promoterName: '',
        referralCode: cleanRef,
        referredUserUid: uid,
        referredUserName: cleanName,
        clubId: input.selectedClubId || '',
        clubName: input.selectedClubName || '',
        status: 'registered',
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

export async function uploadUserPhoto(
  uid: string,
  imageData: string,
  existingPhotos: UserPhoto[],
  makePrimary = false,
  syncUserDoc = true
): Promise<string> {
  const photoId = makeId('photo');
  const shouldBePrimary = makePrimary || existingPhotos.length === 0;
  try {
    const batch = writeBatch(db);
    if (shouldBePrimary) {
      existingPhotos
        .filter((p) => p.isPrimary)
        .forEach((p) => {
          batch.update(doc(db, 'userPhotos', p.id), { isPrimary: false });
        });
    }
    batch.set(doc(db, 'userPhotos', photoId), {
      id: photoId,
      userId: uid,
      imageData,
      isPrimary: shouldBePrimary,
      order: existingPhotos.length,
      moderatedStatus: 'approved',
      createdAt: serverTimestamp(),
    });
    if (shouldBePrimary && syncUserDoc) {
      batch.update(doc(db, 'users', uid), {
        primaryPhotoId: photoId,
        primaryPhotoUrl: imageData,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return photoId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `userPhotos/${photoId}`);
  }
}

export async function setPrimaryUserPhoto(
  uid: string,
  targetPhoto: UserPhoto,
  allPhotos: UserPhoto[]
): Promise<void> {
  try {
    const batch = writeBatch(db);
    allPhotos.forEach((p) => {
      if (p.id === targetPhoto.id && !p.isPrimary) {
        batch.update(doc(db, 'userPhotos', p.id), { isPrimary: true });
      } else if (p.id !== targetPhoto.id && p.isPrimary) {
        batch.update(doc(db, 'userPhotos', p.id), { isPrimary: false });
      }
    });
    batch.update(doc(db, 'users', uid), {
      primaryPhotoId: targetPhoto.id,
      primaryPhotoUrl: targetPhoto.imageData,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function replaceUserPhoto(
  uid: string,
  photo: UserPhoto,
  newImageData: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'userPhotos', photo.id), {
      imageData: newImageData,
    });
    if (photo.isPrimary) {
      batch.update(doc(db, 'users', uid), {
        primaryPhotoUrl: newImageData,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userPhotos/${photo.id}`);
  }
}

export async function deleteUserPhoto(
  uid: string,
  photo: UserPhoto,
  allPhotos: UserPhoto[]
): Promise<void> {
  try {
    const remaining = allPhotos.filter((p) => p.id !== photo.id);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'userPhotos', photo.id));
    if (photo.isPrimary) {
      const nextPrimary = remaining[0];
      if (nextPrimary) {
        batch.update(doc(db, 'userPhotos', nextPrimary.id), { isPrimary: true });
        batch.update(doc(db, 'users', uid), {
          primaryPhotoId: nextPrimary.id,
          primaryPhotoUrl: nextPrimary.imageData,
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(doc(db, 'users', uid), {
          primaryPhotoId: '',
          primaryPhotoUrl: '',
          updatedAt: serverTimestamp(),
        });
      }
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `userPhotos/${photo.id}`);
  }
}

export async function updateUserDestination(
  uid: string,
  club: Club | null
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      selectedClubId: club ? club.id : '',
      selectedClubName: club ? club.name : '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updateUserNightlifeStatus(
  uid: string,
  nightlifeStatus: NightlifeStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      nightlifeStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function updatePrivacyAndNotifications(
  uid: string,
  profileUpdates: Partial<Pick<UserProfile, 'showAura' | 'discoverable' | 'isPrivateProfile'>>,
  privateUpdates: Partial<
    Pick<
      UserPrivate,
      | 'privacyShowCity'
      | 'privacyShowDestination'
      | 'notifyMatches'
      | 'notifyDestination'
      | 'notifyExpiry'
      | 'notifyPromotions'
      | 'notifyGuestList'
    >
  >
): Promise<void> {
  try {
    const batch = writeBatch(db);
    if (Object.keys(profileUpdates).length > 0) {
      batch.update(doc(db, 'users', uid), {
        ...profileUpdates,
        updatedAt: serverTimestamp(),
      });
    }
    if (Object.keys(privateUpdates).length > 0) {
      batch.update(doc(db, 'userPrivate', uid), {
        ...privateUpdates,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userPrivate/${uid}`);
  }
}

export async function blockUserAccount(
  myUid: string,
  targetUid: string,
  currentBlocked: string[]
): Promise<void> {
  if (myUid === targetUid) return;
  const next = Array.from(new Set([...currentBlocked, targetUid])).slice(0, 100);
  const blockDocId = `${myUid}_${targetUid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'userPrivate', myUid), {
      blockedUserIds: next,
      updatedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'userBlocks', blockDocId), {
      id: blockDocId,
      blockerUid: myUid,
      blockedUid: targetUid,
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userPrivate/${myUid}`);
  }
}

export async function unblockUserAccount(
  myUid: string,
  targetUid: string,
  currentBlocked: string[]
): Promise<void> {
  const next = currentBlocked.filter((id) => id !== targetUid);
  const blockDocId = `${myUid}_${targetUid}`;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'userPrivate', myUid), {
      blockedUserIds: next,
      updatedAt: serverTimestamp(),
    });
    const blockSnap = await getDoc(doc(db, 'userBlocks', blockDocId));
    if (blockSnap.exists()) {
      batch.delete(blockSnap.ref);
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userPrivate/${myUid}`);
  }
}

export async function deleteAccountData(uid: string, photos: UserPhoto[]): Promise<void> {
  try {
    const batch = writeBatch(db);
    photos.forEach((p) => batch.delete(doc(db, 'userPhotos', p.id)));
    batch.delete(doc(db, 'userPrivate', uid));
    batch.delete(doc(db, 'users', uid));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

export interface AdvancedDiscoveryFilters {
  minAge?: number;
  maxAge?: number;
  gender?: 'ALL' | GenderOption;
  musicGenre?: string;
  nightlifeStatus?: 'ALL' | NightlifeStatus;
  cityOverride?: string;
  sameClubOnly?: boolean;
  verifiedOnly?: boolean;
}

export function isDiscoveryGenderCompatible(
  viewerGender: string | undefined,
  candidateGender: string | undefined
): boolean {
  const viewer = (viewerGender || '').trim().toLowerCase();
  const candidate = (candidateGender || '').trim().toLowerCase();
  if (viewer === 'man') return candidate === 'woman';
  if (viewer === 'woman') return candidate === 'man';
  return candidate !== 'man' && candidate !== 'woman';
}

export function rankDiscoveryProfiles(
  me: UserProfile,
  myPrivate: UserPrivate | null,
  allUsers: UserProfile[],
  mySwipes: Swipe[],
  existingMatches: MatchRecord[],
  options?: {
    incomingLikeUids?: Set<string>;
    filters?: AdvancedDiscoveryFilters;
    isPlusActive?: boolean;
  }
): UserProfile[] {
  const blocked = new Set(myPrivate?.blockedUserIds || []);
  const swipedUids = new Set(mySwipes.map((s) => s.toUid));
  const matchedUids = new Set(
    existingMatches.flatMap((m) => m.participants).filter((id) => id !== me.uid)
  );
  const incomingLikes = options?.incomingLikeUids || new Set<string>();
  const filters = options?.isPlusActive ? options?.filters : undefined;
  const nowMs = Date.now();

  const eligible = allUsers.filter((u) => {
    if (u.uid === me.uid) return false;
    if (u.accountStatus !== 'active') return false;
    if (!u.discoverable) return false;
    if (!isDiscoveryGenderCompatible(me.gender, u.gender)) return false;
    if (blocked.has(u.uid)) return false;
    if (swipedUids.has(u.uid)) return false;
    if (matchedUids.has(u.uid)) return false;
    // Incognito users only appear to profiles they already liked
    if (u.incognitoMode && !incomingLikes.has(u.uid)) return false;

    if (filters) {
      if (filters.minAge && u.age < filters.minAge) return false;
      if (filters.maxAge && u.age > filters.maxAge) return false;
      if (filters.gender && filters.gender !== 'ALL' && u.gender !== filters.gender) return false;
      if (
        filters.musicGenre &&
        filters.musicGenre !== 'ALL' &&
        !u.musicPreferences.some((g) => g.toLowerCase() === filters.musicGenre?.toLowerCase())
      ) {
        return false;
      }
      if (
        filters.nightlifeStatus &&
        filters.nightlifeStatus !== 'ALL' &&
        u.nightlifeStatus !== filters.nightlifeStatus
      ) {
        return false;
      }
      if (
        filters.cityOverride &&
        filters.cityOverride.trim() &&
        u.city.trim().toLowerCase() !== filters.cityOverride.trim().toLowerCase()
      ) {
        return false;
      }
      if (filters.sameClubOnly && me.selectedClubId && u.selectedClubId !== me.selectedClubId) {
        return false;
      }
      if (filters.verifiedOnly && !u.isVerified) return false;
    }

    return true;
  });

  const targetCity =
    options?.isPlusActive && me.travelCity?.trim()
      ? me.travelCity.trim().toLowerCase()
      : me.city.trim().toLowerCase();
  const myGenres = new Set(me.musicPreferences.map((g) => g.toLowerCase()));

  const score = (u: UserProfile): number => {
    let total = 0;
    if (u.spotlightExpiresAt && u.spotlightExpiresAt.toMillis() > nowMs) {
      total += 2500;
    }
    if (me.selectedClubId && u.selectedClubId && u.selectedClubId === me.selectedClubId) {
      total += 1000;
    }
    if (targetCity && u.city.trim().toLowerCase() === targetCity) {
      total += 300;
    }
    if (u.nightlifeVibe === me.nightlifeVibe) {
      total += 120;
    }
    const sharedMusic = u.musicPreferences.filter((g) => myGenres.has(g.toLowerCase())).length;
    total += sharedMusic * 40;
    if (u.nightlifeStatus !== 'Resting') total += 25;
    if (u.isFeatured) total += 15;
    return total;
  };

  return [...eligible].sort((a, b) => score(b) - score(a));
}

export async function recordSwipeAndCheckMatch(
  me: UserProfile,
  target: UserProfile,
  direction: 'like' | 'pass',
  activeMatchCount: number,
  maxActiveMatches: number,
  matchDurationHours = 24
): Promise<{ matched: boolean; match?: MatchRecord }> {
  const swipeId = `${me.uid}_${target.uid}`;
  const reverseSwipeId = `${target.uid}_${me.uid}`;

  try {
    let reverseLikes = false;
    if (direction === 'like') {
      const reverseSnap = await getDoc(doc(db, 'swipes', reverseSwipeId));
      if (reverseSnap.exists()) {
        const revData = reverseSnap.data() as Swipe;
        if (revData.direction === 'like') {
          reverseLikes = true;
        }
      }
    }

    if (reverseLikes && activeMatchCount >= maxActiveMatches) {
      throw new Error(
        `Active match cap reached (${maxActiveMatches}). Wait for an active match to expire before matching with someone new.`
      );
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'swipes', swipeId), {
      id: swipeId,
      fromUid: me.uid,
      toUid: target.uid,
      direction,
      createdAt: serverTimestamp(),
    });

    if (!reverseLikes) {
      await batch.commit();
      return { matched: false };
    }

    const sorted = [me.uid, target.uid].sort();
    const userAIsMe = sorted[0] === me.uid;
    const profileA = userAIsMe ? me : target;
    const profileB = userAIsMe ? target : me;
    const matchId = `${sorted[0]}_${sorted[1]}`;

    const existingMatchSnap = await getDoc(doc(db, 'matches', matchId));
    if (existingMatchSnap.exists()) {
      await batch.commit();
      return { matched: false };
    }

    const aClubId = profileA.selectedClubId || '';
    const aClubName = profileA.selectedClubName || '';
    const bClubId = profileB.selectedClubId || '';
    const bClubName = profileB.selectedClubName || '';

    let confirmationStatus: MatchRecord['confirmationStatus'] = 'pending';
    let confirmedClubId = '';
    let confirmedClubName = '';
    if (aClubId && bClubId) {
      if (aClubId === bClubId) {
        confirmationStatus = 'confirmed';
        confirmedClubId = aClubId;
        confirmedClubName = aClubName;
      } else {
        confirmationStatus = 'mismatch';
      }
    }

    const durationHours = Math.max(1, Math.min(168, Number(matchDurationHours) || 24));
    const expiresAtMs = Date.now() + durationHours * 60 * 60 * 1000;
    const expiresAtTs = Timestamp.fromMillis(expiresAtMs);

    const matchPayload = {
      id: matchId,
      userA: profileA.uid,
      userB: profileB.uid,
      participants: [profileA.uid, profileB.uid],
      userAName: profileA.name,
      userBName: profileB.name,
      userAPhoto: profileA.primaryPhotoUrl || '',
      userBPhoto: profileB.primaryPhotoUrl || '',
      userAClubId: aClubId,
      userAClubName: aClubName,
      userBClubId: bClubId,
      userBClubName: bClubName,
      confirmedClubId,
      confirmedClubName,
      confirmationStatus,
      status: 'active' as const,
      createdAt: serverTimestamp(),
      expiresAt: expiresAtTs,
      updatedAt: serverTimestamp(),
    };

    batch.set(doc(db, 'matches', matchId), matchPayload);

    const notifMeId = makeId('notif');
    batch.set(doc(db, 'notifications', notifMeId), {
      id: notifMeId,
      userId: me.uid,
      type: 'match',
      title: "IT'S A MATCH!",
      body: `You and ${target.name} matched for tonight. Finalize your club within ${durationHours} hours.`,
      relatedId: matchId,
      read: false,
      createdAt: serverTimestamp(),
    });

    const notifTargetId = makeId('notif');
    batch.set(doc(db, 'notifications', notifTargetId), {
      id: notifTargetId,
      userId: target.uid,
      type: 'match',
      title: "IT'S A MATCH!",
      body: `You and ${me.name} matched for tonight. Open Matches to pick your club.`,
      relatedId: matchId,
      read: false,
      createdAt: serverTimestamp(),
    });

    await batch.commit();

    return {
      matched: true,
      match: {
        ...matchPayload,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      },
    };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Active match cap reached')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, `swipes/${swipeId}`);
  }
}

export async function expireStaleMatches(matches: MatchRecord[]): Promise<void> {
  const nowMs = Date.now();
  const stale = matches.filter(
    (m) => m.status === 'active' && m.expiresAt && m.expiresAt.toMillis() <= nowMs
  );
  if (stale.length === 0) return;

  try {
    const batch = writeBatch(db);
    stale.forEach((m) => {
      batch.update(doc(db, 'matches', m.id), {
        status: 'archived',
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'matches/expire', true);
  }
}

export async function selectMatchClub(
  match: MatchRecord,
  myUid: string,
  myName: string,
  club: Club
): Promise<{ confirmed: boolean }> {
  const isUserA = myUid === match.userA;
  const partnerUid = isUserA ? match.userB : match.userA;

  const nextAClubId = isUserA ? club.id : match.userAClubId;
  const nextAClubName = isUserA ? club.name : match.userAClubName;
  const nextBClubId = !isUserA ? club.id : match.userBClubId;
  const nextBClubName = !isUserA ? club.name : match.userBClubName;

  let confirmationStatus: MatchRecord['confirmationStatus'] = 'pending';
  let confirmedClubId = '';
  let confirmedClubName = '';

  if (nextAClubId && nextBClubId) {
    if (nextAClubId === nextBClubId) {
      confirmationStatus = 'confirmed';
      confirmedClubId = nextAClubId;
      confirmedClubName = nextAClubName;
    } else {
      confirmationStatus = 'mismatch';
    }
  }

  try {
    const batch = writeBatch(db);
    const updateFields: Record<string, unknown> = {
      confirmedClubId,
      confirmedClubName,
      confirmationStatus,
      updatedAt: serverTimestamp(),
    };
    if (isUserA) {
      updateFields.userAClubId = club.id;
      updateFields.userAClubName = club.name;
    } else {
      updateFields.userBClubId = club.id;
      updateFields.userBClubName = club.name;
    }
    batch.update(doc(db, 'matches', match.id), updateFields);

    const notifId = makeId('notif');
    if (confirmationStatus === 'confirmed') {
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: partnerUid,
        type: 'confirmation',
        title: 'DESTINATION CONFIRMED!',
        body: `${myName} confirmed ${club.name}. GET LISTED on WhatsApp is now unlocked!`,
        relatedId: match.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    } else {
      batch.set(doc(db, 'notifications', notifId), {
        id: notifId,
        userId: partnerUid,
        type: 'destination',
        title: 'Destination Selected',
        body: `${myName} picked ${club.name}. Select the same club in Matches to unlock guest-list access.`,
        relatedId: match.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
    return { confirmed: confirmationStatus === 'confirmed' };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `matches/${match.id}`);
  }
}

export async function recordGuestListWhatsAppLaunch(
  match: MatchRecord,
  club: Club,
  existingRequest: GuestListRequest | undefined,
  eventInfo?: { eventId?: string; eventTitle?: string }
): Promise<GuestListRequest> {
  const eventId = eventInfo?.eventId || existingRequest?.eventId || '';
  const eventTitle = eventInfo?.eventTitle || existingRequest?.eventTitle || '';
  try {
    if (existingRequest) {
      await updateDoc(doc(db, 'guestListRequests', existingRequest.id), {
        clubId: club.id,
        clubName: club.name,
        eventId,
        eventTitle,
        userAConfirmed: true,
        userBConfirmed: true,
        whatsappOpened: true,
        updatedAt: serverTimestamp(),
      });
      return {
        ...existingRequest,
        clubId: club.id,
        clubName: club.name,
        eventId,
        eventTitle,
        whatsappOpened: true,
      };
    }

    const reqId = makeId('gl');
    const payload = {
      id: reqId,
      matchId: match.id,
      clubId: club.id,
      clubName: club.name,
      eventId,
      eventTitle,
      userA: match.userA,
      userB: match.userB,
      participants: match.participants,
      userAName: match.userAName,
      userBName: match.userBName,
      userAConfirmed: true,
      userBConfirmed: true,
      promoterCode: club.promoterCode || '',
      promoterUid: club.promoterUid || '',
      whatsappOpened: true,
      clubConfirmationStatus: 'pending_promoter' as const,
      attendanceConfirmed: false,
      notes: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(doc(db, 'guestListRequests', reqId), payload);
    return {
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `guestListRequests/${match.id}`);
  }
}

export function formatWhatsAppMessage(
  clubName: string,
  template = '{clubName} + TONIGHT!'
): string {
  const tpl = template?.trim() || '{clubName} + TONIGHT!';
  if (tpl.includes('{clubName}')) {
    return tpl.replaceAll('{clubName}', clubName);
  }
  return `${clubName} + ${tpl}`;
}

export function buildWhatsAppGuestListUrl(
  clubName: string,
  whatsappNumber = OFFICIAL_WHATSAPP_NUMBER,
  template = '{clubName} + TONIGHT!'
): string {
  const digitsOnly = (whatsappNumber || OFFICIAL_WHATSAPP_NUMBER).replace(/[^0-9]/g, '') || OFFICIAL_WHATSAPP_NUMBER;
  const message = formatWhatsAppMessage(clubName, template);
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(message)}`;
}

export async function submitSafetyReport(
  reporterUid: string,
  targetUid: string,
  targetType: SafetyReport['targetType'],
  targetId: string,
  reason: string,
  details: string
): Promise<void> {
  const id = makeId('rep');
  try {
    await setDoc(doc(db, 'reports', id), {
      id,
      reporterUid,
      targetUid,
      targetType,
      targetId,
      reason: reason.trim().slice(0, 120),
      details: details.trim().slice(0, 500),
      status: 'open',
      adminNote: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `reports/${id}`);
  }
}

export async function markNotificationRead(notifId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notifId), { read: true });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notifId}`);
  }
}

export async function markAllNotificationsRead(notifications: AppNotification[]): Promise<void> {
  const unread = notifications.filter((n) => !n.read);
  if (unread.length === 0) return;
  try {
    const batch = writeBatch(db);
    unread.forEach((n) => batch.update(doc(db, 'notifications', n.id), { read: true }));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'notifications/markAll');
  }
}

export async function ensureExpiryWarningNotification(
  uid: string,
  match: MatchRecord,
  existingNotifications: AppNotification[]
): Promise<void> {
  const alreadySent = existingNotifications.some(
    (n) => n.type === 'expiry' && n.relatedId === match.id
  );
  if (alreadySent) return;

  const partnerName = match.userA === uid ? match.userBName : match.userAName;
  const id = makeId('notif');
  try {
    await setDoc(doc(db, 'notifications', id), {
      id,
      userId: uid,
      type: 'expiry',
      title: 'Match Expiring Soon',
      body: `Your connection with ${partnerName} has under 2 hours left. Finalize your club plan!`,
      relatedId: match.id,
      read: false,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal background warning
  }
}

// ---------------------------------------------------------------------------
// Super Admin & Promoter OS Services
// ---------------------------------------------------------------------------

export async function logAdminAction(
  actorUid: string,
  actorEmail: string,
  action: string,
  targetType: string,
  targetId: string,
  details: string,
  status: AdminLog['status'] = 'success'
): Promise<void> {
  const id = makeId('alog');
  try {
    await setDoc(doc(db, 'adminLogs', id), {
      id,
      actorUid,
      actorEmail: (actorEmail || '').slice(0, 160),
      action: action.slice(0, 120),
      targetType: targetType.slice(0, 60),
      targetId: targetId.slice(0, 260),
      details: details.slice(0, 400),
      status,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal audit log write
  }
}

export async function upsertClub(
  clubInput: Omit<Club, 'id' | 'createdAt' | 'updatedAt'>,
  existingClubId?: string,
  customNewId?: string
): Promise<string> {
  const cleanCustomId = (customNewId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const id = existingClubId || cleanCustomId || makeId('club');
  try {
    const normalizedPayload = {
      name: clubInput.name.trim().slice(0, 100),
      description: (clubInput.description || '').trim().slice(0, 500),
      city: clubInput.city.trim().slice(0, 80),
      address: clubInput.address.trim().slice(0, 200),
      openingHours: (clubInput.openingHours || '').trim().slice(0, 120),
      contactInfo: (clubInput.contactInfo || '').trim().slice(0, 120),
      logoUrl: clubInput.logoUrl || '',
      coverImage: clubInput.coverImage || '',
      galleryImages: (clubInput.galleryImages || []).slice(0, 6),
      musicGenres: (clubInput.musicGenres || []).slice(0, 8),
      vibe: clubInput.vibe.trim().slice(0, 100),
      entryInfo: clubInput.entryInfo.trim().slice(0, 160),
      dressCode: (clubInput.dressCode || '').trim().slice(0, 120),
      energyLevel: Math.max(1, Math.min(10, Number(clubInput.energyLevel) || 7)),
      energyStatus: clubInput.energyStatus,
      isHotTonight: Boolean(clubInput.isHotTonight),
      isPeaking: Boolean(clubInput.isPeaking),
      isFeatured: Boolean(clubInput.isFeatured),
      isTrending: Boolean(clubInput.isTrending),
      isActive: Boolean(clubInput.isActive),
      promoterWhatsapp: (clubInput.promoterWhatsapp || '').trim().slice(0, 32),
      promoterUid: (clubInput.promoterUid || '').trim().slice(0, 128),
      promoterCode: (clubInput.promoterCode || '').trim().toUpperCase().slice(0, 32),
      benefits: (clubInput.benefits || []).slice(0, 8),
      activePromotion: (clubInput.activePromotion || '').trim().slice(0, 200),
    };

    if (existingClubId) {
      await updateDoc(doc(db, 'clubs', existingClubId), {
        ...normalizedPayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'clubs', id), {
        id,
        ...normalizedPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `clubs/${id}`);
  }
}

export async function deleteClubById(clubId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'clubs', clubId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `clubs/${clubId}`);
  }
}

export function getLocalDateStr(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatPosterDateLabel(dateStr: string): string {
  const clean = (dateStr || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!match) return clean;
  const localDate = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return localDate.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

export type PosterLifecycleStatus = 'tonight' | 'upcoming' | 'scheduled' | 'expired' | 'unpublished';

export function getPosterLifecycleStatus(
  evt: ClubEvent,
  todayStr = getLocalDateStr()
): PosterLifecycleStatus {
  if (!evt.isPublished) return 'unpublished';
  const visibleFrom = (evt.visibleFrom || '').trim();
  const visibleUntil = (evt.visibleUntil || '').trim();
  const effectiveEnd = visibleUntil || evt.eventDate;

  if (effectiveEnd && todayStr > effectiveEnd) return 'expired';
  if (visibleFrom && todayStr < visibleFrom) return 'scheduled';

  if (evt.eventDate === todayStr) return 'tonight';
  if (evt.eventDate < todayStr && (!visibleUntil || todayStr <= visibleUntil)) {
    return 'tonight';
  }
  return 'upcoming';
}

export function isPosterActiveForFeed(evt: ClubEvent, todayStr = getLocalDateStr()): boolean {
  const status = getPosterLifecycleStatus(evt, todayStr);
  return status === 'tonight' || status === 'upcoming';
}

export function sortPostersForFeed(list: ClubEvent[]): ClubEvent[] {
  return [...list].sort((a, b) => {
    const pinDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
    if (pinDiff !== 0) return pinDiff;

    const featDiff = Number(Boolean(b.isFeatured)) - Number(Boolean(a.isFeatured));
    if (featDiff !== 0) return featDiff;

    const orderA = typeof a.displayOrder === 'number' ? a.displayOrder : 100;
    const orderB = typeof b.displayOrder === 'number' ? b.displayOrder : 100;
    if (orderA !== orderB) return orderA - orderB;

    const dateCmp = (a.eventDate || '').localeCompare(b.eventDate || '');
    if (dateCmp !== 0) return dateCmp;

    return (b.createdAt?.toMillis?.() || 0) - (a.createdAt?.toMillis?.() || 0);
  });
}

export async function upsertEvent(
  eventInput: Omit<ClubEvent, 'id' | 'createdAt' | 'updatedAt'>,
  existingEventId?: string
): Promise<string> {
  const id = existingEventId || makeId('evt');
  const normalizedOrder = Math.max(
    0,
    Math.min(9999, Math.round(Number(eventInput.displayOrder ?? 100)))
  );
  const payload = {
    title: eventInput.title.trim().slice(0, 120),
    description: (eventInput.description || '').trim().slice(0, 500),
    clubId: eventInput.clubId.trim().slice(0, 128),
    clubName: eventInput.clubName.trim().slice(0, 100),
    location: (eventInput.location || '').trim().slice(0, 160),
    eventDate: eventInput.eventDate.trim().slice(0, 40),
    startTime: (eventInput.startTime || '').trim().slice(0, 40),
    visibleFrom: (eventInput.visibleFrom || '').trim().slice(0, 20),
    visibleUntil: (eventInput.visibleUntil || '').trim().slice(0, 20),
    posterUrl: eventInput.posterUrl || '',
    thumbnailUrl: eventInput.thumbnailUrl || '',
    entryFee: (eventInput.entryFee || '').trim().slice(0, 120),
    offerText: (eventInput.offerText || '').trim().slice(0, 200),
    isPublished: Boolean(eventInput.isPublished),
    isFeatured: Boolean(eventInput.isFeatured),
    isPinned: Boolean(eventInput.isPinned),
    displayOrder: Number.isFinite(normalizedOrder) ? normalizedOrder : 100,
  };
  try {
    if (existingEventId) {
      await updateDoc(doc(db, 'events', existingEventId), {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'events', id), {
        id,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `events/${id}`);
  }
}

export async function quickUpdateEvent(
  eventId: string,
  patch: Partial<
    Pick<
      ClubEvent,
      'isPublished' | 'isPinned' | 'isFeatured' | 'displayOrder' | 'posterUrl' | 'thumbnailUrl'
    >
  >
): Promise<void> {
  try {
    const cleanPatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.isPublished !== undefined) cleanPatch.isPublished = Boolean(patch.isPublished);
    if (patch.isPinned !== undefined) cleanPatch.isPinned = Boolean(patch.isPinned);
    if (patch.isFeatured !== undefined) cleanPatch.isFeatured = Boolean(patch.isFeatured);
    if (patch.displayOrder !== undefined) {
      cleanPatch.displayOrder = Math.max(0, Math.min(9999, Math.round(Number(patch.displayOrder))));
    }
    if (patch.posterUrl !== undefined) cleanPatch.posterUrl = patch.posterUrl;
    if (patch.thumbnailUrl !== undefined) cleanPatch.thumbnailUrl = patch.thumbnailUrl;

    await updateDoc(doc(db, 'events', eventId), cleanPatch);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `events/${eventId}`);
  }
}

export async function swapEventOrder(
  evtA: ClubEvent,
  orderA: number,
  evtB: ClubEvent,
  orderB: number
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'events', evtA.id), {
      displayOrder: Math.max(0, Math.min(9999, Math.round(orderA))),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'events', evtB.id), {
      displayOrder: Math.max(0, Math.min(9999, Math.round(orderB))),
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `events/${evtA.id}`);
  }
}

export async function deleteEventById(eventId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'events', eventId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `events/${eventId}`);
  }
}

export async function updateGlobalAppSettings(
  settings: Omit<AppSettings, 'updatedAt'>
): Promise<void> {
  try {
    await setDoc(doc(db, 'appSettings', 'global'), {
      appName: (settings.appName || 'TONIGHT').trim().slice(0, 40),
      appLogoUrl: settings.appLogoUrl || '',
      accentColor: (settings.accentColor || '#7C3AED').trim().slice(0, 20),
      maxActiveMatches: Math.max(1, Math.min(50, Number(settings.maxActiveMatches) || 5)),
      matchDurationHours: Math.max(1, Math.min(168, Number(settings.matchDurationHours) || 24)),
      minAge: Math.max(18, Math.min(30, Number(settings.minAge) || 18)),
      ageGateText: (settings.ageGateText || '').trim().slice(0, 240),
      communityGuidelines: (settings.communityGuidelines || '').trim().slice(0, 800),
      emergencyHelpText: (settings.emergencyHelpText || '').trim().slice(0, 300),
      whatsappNumber: (settings.whatsappNumber || OFFICIAL_WHATSAPP_NUMBER).trim().slice(0, 32),
      whatsappMessageTemplate: (settings.whatsappMessageTemplate || '{clubName} + TONIGHT!')
        .trim()
        .slice(0, 200),
      heroHeadline: (settings.heroHeadline || 'OWN THE NIGHT.').trim().slice(0, 100),
      heroSubheadline: (
        settings.heroSubheadline || 'Find where the energy is tonight.'
      )
        .trim()
        .slice(0, 200),
      heroBannerUrl: settings.heroBannerUrl || '',
      clubsSectionTitle: (settings.clubsSectionTitle || 'Featured & Peaking Venues')
        .trim()
        .slice(0, 80),
      eventsSectionTitle: (settings.eventsSectionTitle || "What's On Tonight")
        .trim()
        .slice(0, 80),
      announcements: (settings.announcements || []).slice(0, 5),
      features: settings.features,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'appSettings/global');
  }
}

export async function adminUpdateUserProfile(
  uid: string,
  updates: Partial<
    Pick<
      UserProfile,
      | 'name'
      | 'city'
      | 'nightlifeVibe'
      | 'isVerified'
      | 'isFeatured'
      | 'accountStatus'
      | 'auraScore'
      | 'auraBadges'
      | 'discoverable'
    >
  >
): Promise<void> {
  try {
    await updateDoc(doc(db, 'users', uid), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

export async function adminDeleteUserRecord(uid: string): Promise<void> {
  try {
    const photosSnap = await getDocs(
      query(collection(db, 'userPhotos'), where('userId', '==', uid))
    );
    const batch = writeBatch(db);
    photosSnap.forEach((d) => batch.delete(d.ref));
    batch.delete(doc(db, 'userPrivate', uid));
    batch.delete(doc(db, 'users', uid));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `users/${uid}`);
  }
}

export async function adminRemoveMatch(matchId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'matches', matchId), {
      status: 'removed',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `matches/${matchId}`);
  }
}

export async function adminResetDiscoverySwipes(options?: {
  includeActiveMatches?: boolean;
  ensureDiscoverable?: boolean;
}): Promise<{
  resetCount: number;
  preservedCount: number;
  clearedMatchesCount: number;
  madeDiscoverableCount: number;
}> {
  const includeActiveMatches = Boolean(options?.includeActiveMatches);
  const ensureDiscoverable = Boolean(options?.ensureDiscoverable);
  try {
    const [matchesSnap, swipesSnap, usersSnap] = await Promise.all([
      getDocs(collection(db, 'matches')),
      getDocs(collection(db, 'swipes')),
      ensureDiscoverable
        ? getDocs(query(collection(db, 'users'), where('accountStatus', '==', 'active')))
        : Promise.resolve(null),
    ]);

    const nowMs = Date.now();
    const activeMatchedPairKeys = new Set<string>();
    const matchesToDelete: typeof matchesSnap.docs = [];

    matchesSnap.forEach((docSnap) => {
      const m = docSnap.data() as MatchRecord;
      const isLiveActive =
        m.status === 'active' && (!m.expiresAt || m.expiresAt.toMillis() > nowMs);

      if (!includeActiveMatches && isLiveActive) {
        if (m.userA && m.userB) {
          activeMatchedPairKeys.add(`${m.userA}_${m.userB}`);
          activeMatchedPairKeys.add(`${m.userB}_${m.userA}`);
        }
      } else {
        matchesToDelete.push(docSnap);
      }
    });

    const swipesToDelete = swipesSnap.docs.filter((docSnap) => {
      if (includeActiveMatches) return true;
      const s = docSnap.data() as Swipe;
      const pairKey = `${s.fromUid}_${s.toUid}`;
      return !activeMatchedPairKeys.has(docSnap.id) && !activeMatchedPairKeys.has(pairKey);
    });

    const hiddenUsers = usersSnap
      ? usersSnap.docs.filter((d) => (d.data() as UserProfile).discoverable === false)
      : [];

    type BatchOp =
      | { kind: 'delete'; ref: (typeof swipesSnap.docs)[number]['ref'] }
      | { kind: 'discoverable'; ref: (typeof swipesSnap.docs)[number]['ref'] };

    const ops: BatchOp[] = [
      ...swipesToDelete.map((d) => ({ kind: 'delete' as const, ref: d.ref })),
      ...matchesToDelete.map((d) => ({ kind: 'delete' as const, ref: d.ref })),
      ...hiddenUsers.map((d) => ({ kind: 'discoverable' as const, ref: d.ref })),
    ];

    for (let i = 0; i < ops.length; i += 450) {
      const chunk = ops.slice(i, i + 450);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        if (op.kind === 'delete') {
          batch.delete(op.ref);
        } else {
          batch.update(op.ref, { discoverable: true, updatedAt: serverTimestamp() });
        }
      });
      await batch.commit();
    }

    return {
      resetCount: swipesToDelete.length,
      preservedCount: swipesSnap.size - swipesToDelete.length,
      clearedMatchesCount: matchesToDelete.length,
      madeDiscoverableCount: hiddenUsers.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, 'swipes');
  }
}

export async function adminResetSingleMatch(match: MatchRecord): Promise<void> {
  try {
    const swipeIdA = `${match.userA}_${match.userB}`;
    const swipeIdB = `${match.userB}_${match.userA}`;
    const [snapA, snapB] = await Promise.all([
      getDoc(doc(db, 'swipes', swipeIdA)),
      getDoc(doc(db, 'swipes', swipeIdB)),
    ]);

    const batch = writeBatch(db);
    batch.delete(doc(db, 'matches', match.id));
    if (snapA.exists()) batch.delete(snapA.ref);
    if (snapB.exists()) batch.delete(snapB.ref);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `matches/${match.id}`);
  }
}

export async function adminUpdateReport(
  reportId: string,
  status: SafetyReport['status'],
  adminNote: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'reports', reportId), {
      status,
      adminNote: adminNote.slice(0, 300),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `reports/${reportId}`);
  }
}

export async function moderateUserPhoto(
  photo: UserPhoto,
  moderatedStatus: UserPhoto['moderatedStatus']
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'userPhotos', photo.id), { moderatedStatus });
    if (moderatedStatus === 'removed' && photo.isPrimary) {
      batch.update(doc(db, 'users', photo.userId), {
        primaryPhotoUrl: '',
        primaryPhotoId: '',
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `userPhotos/${photo.id}`);
  }
}

export async function upsertPromoter(
  promoter: Omit<PromoterRole, 'createdAt'>
): Promise<void> {
  try {
    await setDoc(doc(db, 'promoters', promoter.uid), {
      ...promoter,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `promoters/${promoter.uid}`);
  }
}

export async function upsertAdminRole(
  admin: {
    uid: string;
    email: string;
    name: string;
    role: 'super_admin' | 'admin';
    permissions: AdminPermission[];
    active: boolean;
  },
  isUpdate: boolean
): Promise<void> {
  try {
    const ref = doc(db, 'admins', admin.uid);
    if (isUpdate) {
      await updateDoc(ref, {
        email: admin.email.trim().slice(0, 160),
        name: admin.name.trim().slice(0, 80),
        role: admin.role,
        permissions: admin.permissions.slice(0, 12),
        active: admin.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: admin.uid,
        email: admin.email.trim().slice(0, 160),
        name: admin.name.trim().slice(0, 80),
        role: admin.role,
        permissions: admin.permissions.slice(0, 12),
        active: admin.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `admins/${admin.uid}`);
  }
}

export async function deleteAdminRole(uid: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'admins', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `admins/${uid}`);
  }
}

export async function updateGuestListConfirmation(
  request: GuestListRequest,
  clubConfirmationStatus: GuestListRequest['clubConfirmationStatus'],
  attendanceConfirmed: boolean,
  notes: string,
  promoterUid?: string
): Promise<void> {
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'guestListRequests', request.id), {
      clubConfirmationStatus,
      attendanceConfirmed,
      notes: notes.slice(0, 300),
      promoterUid: promoterUid || request.promoterUid,
      updatedAt: serverTimestamp(),
    });

    if (
      clubConfirmationStatus === 'listed' ||
      clubConfirmationStatus === 'declined' ||
      clubConfirmationStatus === 'cancelled'
    ) {
      const title =
        clubConfirmationStatus === 'listed'
          ? `Guest-List Confirmed: ${request.clubName}`
          : `Guest-List Update: ${request.clubName}`;
      const body =
        clubConfirmationStatus === 'listed'
          ? `Your duo is officially confirmed on the ${request.clubName} guest list.`
          : `Guest-list status for ${request.clubName}: ${clubConfirmationStatus}. ${notes || ''}`;

      request.participants.forEach((uid) => {
        const nid = makeId('notif');
        batch.set(doc(db, 'notifications', nid), {
          id: nid,
          userId: uid,
          type: 'guest_list',
          title,
          body: body.slice(0, 300),
          relatedId: request.matchId,
          read: false,
          createdAt: serverTimestamp(),
        });
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `guestListRequests/${request.id}`);
  }
}

export async function promoterRegisterReferralGuest(
  promoter: PromoterRole,
  guestUid: string,
  guestName: string,
  club: Club | null,
  status: ReferralRecord['status']
): Promise<void> {
  const id = makeId('ref');
  try {
    await setDoc(doc(db, 'referrals', id), {
      id,
      promoterUid: promoter.uid,
      promoterName: promoter.name,
      referralCode: promoter.referralCode,
      referredUserUid: guestUid,
      referredUserName: guestName,
      clubId: club ? club.id : '',
      clubName: club ? club.name : '',
      status,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `referrals/${id}`);
  }
}

export async function broadcastClubPromotion(
  users: UserProfile[],
  club: Club,
  message: string
): Promise<number> {
  const activeUsers = users.filter((u) => u.accountStatus === 'active');
  if (activeUsers.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    activeUsers.slice(0, 400).forEach((u) => {
      const nid = makeId('notif');
      batch.set(doc(db, 'notifications', nid), {
        id: nid,
        userId: u.uid,
        type: 'promotion',
        title: `${club.name} Tonight`,
        body: message.slice(0, 300),
        relatedId: club.id,
        read: false,
        createdAt: serverTimestamp(),
      });
    });
    await batch.commit();
    return activeUsers.length;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'notifications/broadcast');
  }
}

export function exportGuestListCsv(
  requests: GuestListRequest[],
  filename = `tonight_guestlist_${new Date().toISOString().slice(0, 10)}.csv`
): void {
  const escape = (val: unknown) => {
    const str = String(val ?? '').replace(/"/g, '""');
    return `"${str}"`;
  };
  const headers = [
    'Request ID',
    'Club',
    'Event',
    'Guest 1',
    'Guest 2',
    'Status',
    'Attendance Confirmed',
    'WhatsApp Launched',
    'Promoter Code',
    'Notes',
    'Created At',
  ];
  const rows = requests.map((r) => [
    r.id,
    r.clubName,
    r.eventTitle || '',
    r.userAName,
    r.userBName,
    r.clubConfirmationStatus,
    r.attendanceConfirmed ? 'Yes' : 'No',
    r.whatsappOpened ? 'Yes' : 'No',
    r.promoterCode || '',
    r.notes || '',
    r.createdAt ? r.createdAt.toDate().toISOString() : '',
  ]);
  const csvContent =
    '\uFEFF' + [headers, ...rows].map((row) => row.map(escape).join(',')).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
