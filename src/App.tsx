import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import {
  Bell,
  Compass,
  Flame,
  Globe,
  Home,
  Layers,
  Shield,
  Ticket,
  User as UserIcon,
} from 'lucide-react';
import {
  AdminLog,
  AdminRole,
  AppNotification,
  AppSettings,
  AppTab,
  Club,
  ClubEvent,
  Crew,
  CrewMember,
  DEFAULT_APP_SETTINGS,
  FollowRecord,
  GuestListRequest,
  JoinRequest,
  MatchRecord,
  Network,
  NetworkMember,
  PromoterRole,
  ReferralRecord,
  SafetyReport,
  Swipe,
  UserBlockRecord,
  UserPhoto,
  UserPrivate,
  UserProfile,
} from './types';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
  testConnection,
} from './lib/firebase';
import { getSafeImageSrc, TONIGHT_LOGO_IMAGE } from './lib/imageUtils';
import {
  expireStaleMatches,
  rankDiscoveryProfiles,
  updateUserDestination,
} from './lib/nightlifeService';
import {
  buildBlockedUidSet,
  DeepLinkTarget,
  ensureUserHasTonightId,
  parseDeepLinkFromSearch,
} from './lib/networkService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { OnboardingModal } from './components/OnboardingModal';
import { HomeView } from './components/HomeView';
import { SwipeView } from './components/SwipeView';
import { ClubsView } from './components/ClubsView';
import { NetworksSubTab, NetworksView } from './components/NetworksView';
import { MatchesView } from './components/MatchesView';
import { ProfileView } from './components/ProfileView';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { AdminPortalView } from './components/AdminPortalView';
import { HiddenAdminModal } from './components/HiddenAdminModal';
import { UserProfileModal } from './components/UserProfileModal';

function TonightAppShell() {
  const [authReady, setAuthReady] = useState(false);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [authRefreshTick, setAuthRefreshTick] = useState(0);
  const [referralInput, setReferralInput] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return (params.get('ref') || '').toUpperCase().slice(0, 32);
  });

  const [tab, setTab] = useState<AppTab>('home');
  const [notifOpen, setNotifOpen] = useState(false);
  const [inspectedProfile, setInspectedProfile] = useState<UserProfile | null>(null);
  const [viewedUserProfile, setViewedUserProfile] = useState<UserProfile | null>(null);
  const [networksSubTab, setNetworksSubTab] = useState<NetworksSubTab>('discover');
  const [selectedNetworkId, setSelectedNetworkId] = useState<string | null>(null);
  const [selectedCrewId, setSelectedCrewId] = useState<string | null>(null);
  const [pendingDeepLink, setPendingDeepLink] = useState<DeepLinkTarget | null>(() =>
    parseDeepLinkFromSearch(window.location.search)
  );

  // Hidden 10-tap Super Admin Gate State (session token stored in React memory only)
  const [hiddenAdminOpen, setHiddenAdminOpen] = useState(false);
  const [adminSessionToken, setAdminSessionToken] = useState<string | null>(null);
  const logoTapCountRef = useRef(0);
  const logoTapTimerRef = useRef<number | null>(null);

  // Core User State
  const [profileLoading, setProfileLoading] = useState(true);
  const [me, setMe] = useState<UserProfile | null>(null);
  const [myPrivate, setMyPrivate] = useState<UserPrivate | null>(null);
  const [myPhotos, setMyPhotos] = useState<UserPhoto[]>([]);
  const [myAdminDoc, setMyAdminDoc] = useState<AdminRole | null>(null);
  const [promoterRecord, setPromoterRecord] = useState<PromoterRole | null>(null);

  // Live Platform Collections
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [adminUsers, setAdminUsers] = useState<UserProfile[]>([]);
  const [adminPrivateById, setAdminPrivateById] = useState<Record<string, UserPrivate>>({});
  const [clubs, setClubs] = useState<Club[]>([]);
  const [adminClubs, setAdminClubs] = useState<Club[]>([]);
  const [publishedEvents, setPublishedEvents] = useState<ClubEvent[]>([]);
  const [adminEvents, setAdminEvents] = useState<ClubEvent[]>([]);
  const [mySwipes, setMySwipes] = useState<Swipe[]>([]);
  const [myMatches, setMyMatches] = useState<MatchRecord[]>([]);
  const [adminMatches, setAdminMatches] = useState<MatchRecord[]>([]);
  const [myGuestListRequests, setMyGuestListRequests] = useState<GuestListRequest[]>([]);
  const [adminGuestListRequests, setAdminGuestListRequests] = useState<GuestListRequest[]>([]);
  const [adminReferrals, setAdminReferrals] = useState<ReferralRecord[]>([]);
  const [adminReports, setAdminReports] = useState<SafetyReport[]>([]);
  const [adminPromoters, setAdminPromoters] = useState<PromoterRole[]>([]);
  const [adminRoles, setAdminRoles] = useState<AdminRole[]>([]);
  const [adminLogs, setAdminLogs] = useState<AdminLog[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);

  // Networks & Crowd Collections
  const [networks, setNetworks] = useState<Network[]>([]);
  const [adminNetworks, setAdminNetworks] = useState<Network[]>([]);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [adminCrews, setAdminCrews] = useState<Crew[]>([]);
  const [networkMembers, setNetworkMembers] = useState<NetworkMember[]>([]);
  const [crewMembers, setCrewMembers] = useState<CrewMember[]>([]);
  const [follows, setFollows] = useState<FollowRecord[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [adminJoinRequests, setAdminJoinRequests] = useState<JoinRequest[]>([]);
  const [userBlocks, setUserBlocks] = useState<UserBlockRecord[]>([]);
  const [adminUserBlocks, setAdminUserBlocks] = useState<UserBlockRecord[]>([]);

  // Boot connection check & timer cleanup
  useEffect(() => {
    testConnection();
    return () => {
      if (logoTapTimerRef.current) {
        window.clearTimeout(logoTapTimerRef.current);
      }
    };
  }, []);

  const handleLogoTrigger = useCallback(() => {
    logoTapCountRef.current += 1;
    if (logoTapTimerRef.current) {
      window.clearTimeout(logoTapTimerRef.current);
    }
    if (logoTapCountRef.current >= 10) {
      logoTapCountRef.current = 0;
      setHiddenAdminOpen(true);
      return;
    }
    logoTapTimerRef.current = window.setTimeout(() => {
      logoTapCountRef.current = 0;
    }, 3000);
  }, []);

  // Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setAuthUser(user);
      setAuthReady(true);
      if (!user) {
        setMe(null);
        setMyPrivate(null);
        setMyPhotos([]);
        setMyAdminDoc(null);
        setAdminSessionToken(null);
        setProfileLoading(false);
      }
    });
    return () => unsub();
  }, []);

  const isVerifiedAuth = Boolean(
    authUser && (authUser.emailVerified || Boolean(authUser.phoneNumber))
  );

  const isBootstrappedAdmin = Boolean(
    authUser &&
      authUser.email === BOOTSTRAPPED_ADMIN_EMAIL &&
      authUser.emailVerified
  );

  const isAdminDoc = Boolean(isVerifiedAuth && myAdminDoc && myAdminDoc.active);
  const isAdmin = isBootstrappedAdmin || isAdminDoc;
  const isSuperAdmin =
    isBootstrappedAdmin ||
    Boolean(isVerifiedAuth && myAdminDoc && myAdminDoc.active && myAdminDoc.role === 'super_admin');
  const isPromoter = Boolean(isVerifiedAuth && promoterRecord && promoterRecord.active);

  // Core user & discovery listeners (gated behind authenticated user)
  useEffect(() => {
    if (!authReady || !authUser) return;

    const uid = authUser.uid;
    setProfileLoading(true);

    const unsubs: (() => void)[] = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        (snap) => {
          setMe(snap.exists() ? (snap.data() as UserProfile) : null);
          setProfileLoading(false);
        },
        (err) => {
          setProfileLoading(false);
          handleFirestoreError(err, OperationType.GET, `users/${uid}`, true);
        }
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'userPrivate', uid),
        (snap) => {
          setMyPrivate(snap.exists() ? (snap.data() as UserPrivate) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `userPrivate/${uid}`, true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'userPhotos'), where('userId', '==', uid)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as UserPhoto)
            .sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : a.order - b.order));
          setMyPhotos(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'userPhotos', true)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'admins', uid),
        (snap) => setMyAdminDoc(snap.exists() ? (snap.data() as AdminRole) : null),
        () => setMyAdminDoc(null)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'promoters', uid),
        (snap) => setPromoterRecord(snap.exists() ? (snap.data() as PromoterRole) : null),
        () => setPromoterRecord(null)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'users'), where('accountStatus', '==', 'active')),
        (snap) => setUsers(snap.docs.map((d) => d.data() as UserProfile)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'users', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'clubs'), where('isActive', '==', true)),
        (snap) => setClubs(snap.docs.map((d) => d.data() as Club)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'clubs', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'events'), where('isPublished', '==', true)),
        (snap) => setPublishedEvents(snap.docs.map((d) => d.data() as ClubEvent)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'events', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'swipes'), where('fromUid', '==', uid)),
        (snap) => setMySwipes(snap.docs.map((d) => d.data() as Swipe)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'swipes', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'matches'), where('participants', 'array-contains', uid)),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as MatchRecord);
          setMyMatches(list);
          expireStaleMatches(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'matches', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'guestListRequests'), where('participants', 'array-contains', uid)),
        (snap) => setMyGuestListRequests(snap.docs.map((d) => d.data() as GuestListRequest)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'guestListRequests', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('userId', '==', uid)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as AppNotification)
            .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
          setNotifications(list);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'notifications', true)
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'appSettings', 'global'),
        (snap) => {
          if (snap.exists()) setAppSettings(snap.data() as AppSettings);
        },
        () => {
          // Optional global config not yet published by admin
        }
      )
    );

    // Networks, Crews, Follows, Members, JoinRequests, Blocks
    unsubs.push(
      onSnapshot(
        query(collection(db, 'networks'), where('status', '==', 'active')),
        (snap) => setNetworks(snap.docs.map((d) => d.data() as Network)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'networks', true)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'crews'), where('status', '==', 'active')),
        (snap) => setCrews(snap.docs.map((d) => d.data() as Crew)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'crews', true)
      )
    );

    unsubs.push(
      onSnapshot(
        collection(db, 'follows'),
        (snap) => setFollows(snap.docs.map((d) => d.data() as FollowRecord)),
        (err) => handleFirestoreError(err, OperationType.LIST, 'follows', true)
      )
    );

    const netMemBuckets: Record<'pub' | 'mine' | 'owned', NetworkMember[]> = {
      pub: [],
      mine: [],
      owned: [],
    };
    const flushNetMembers = () => {
      const merged = new Map<string, NetworkMember>();
      [...netMemBuckets.pub, ...netMemBuckets.mine, ...netMemBuckets.owned].forEach((m) =>
        merged.set(m.id, m)
      );
      setNetworkMembers(Array.from(merged.values()));
    };
    unsubs.push(
      onSnapshot(
        query(collection(db, 'networkMembers'), where('networkVisibility', '==', 'public')),
        (snap) => {
          netMemBuckets.pub = snap.docs.map((d) => d.data() as NetworkMember);
          flushNetMembers();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'networkMembers/public', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'networkMembers'), where('userUid', '==', uid)),
        (snap) => {
          netMemBuckets.mine = snap.docs.map((d) => d.data() as NetworkMember);
          flushNetMembers();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'networkMembers/mine', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'networkMembers'), where('ownerUid', '==', uid)),
        (snap) => {
          netMemBuckets.owned = snap.docs.map((d) => d.data() as NetworkMember);
          flushNetMembers();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'networkMembers/owned', true)
      )
    );

    const crewMemBuckets: Record<'pub' | 'mine' | 'owned', CrewMember[]> = {
      pub: [],
      mine: [],
      owned: [],
    };
    const flushCrewMembers = () => {
      const merged = new Map<string, CrewMember>();
      [...crewMemBuckets.pub, ...crewMemBuckets.mine, ...crewMemBuckets.owned].forEach((m) =>
        merged.set(m.id, m)
      );
      setCrewMembers(Array.from(merged.values()));
    };
    unsubs.push(
      onSnapshot(
        query(collection(db, 'crewMembers'), where('networkVisibility', '==', 'public')),
        (snap) => {
          crewMemBuckets.pub = snap.docs.map((d) => d.data() as CrewMember);
          flushCrewMembers();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'crewMembers/public', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'crewMembers'), where('userUid', '==', uid)),
        (snap) => {
          crewMemBuckets.mine = snap.docs.map((d) => d.data() as CrewMember);
          flushCrewMembers();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'crewMembers/mine', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'crewMembers'), where('ownerUid', '==', uid)),
        (snap) => {
          crewMemBuckets.owned = snap.docs.map((d) => d.data() as CrewMember);
          flushCrewMembers();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'crewMembers/owned', true)
      )
    );

    const reqBuckets: Record<'app' | 'own' | 'rev', JoinRequest[]> = {
      app: [],
      own: [],
      rev: [],
    };
    const flushRequests = () => {
      const merged = new Map<string, JoinRequest>();
      [...reqBuckets.app, ...reqBuckets.own, ...reqBuckets.rev].forEach((r) =>
        merged.set(r.id, r)
      );
      setJoinRequests(Array.from(merged.values()));
    };
    unsubs.push(
      onSnapshot(
        query(collection(db, 'joinRequests'), where('applicantUid', '==', uid)),
        (snap) => {
          reqBuckets.app = snap.docs.map((d) => d.data() as JoinRequest);
          flushRequests();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'joinRequests/applicant', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'joinRequests'), where('ownerUid', '==', uid)),
        (snap) => {
          reqBuckets.own = snap.docs.map((d) => d.data() as JoinRequest);
          flushRequests();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'joinRequests/owner', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'joinRequests'), where('reviewerUids', 'array-contains', uid)),
        (snap) => {
          reqBuckets.rev = snap.docs.map((d) => d.data() as JoinRequest);
          flushRequests();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'joinRequests/reviewer', true)
      )
    );

    const blockBuckets: Record<'blocker' | 'blocked', UserBlockRecord[]> = {
      blocker: [],
      blocked: [],
    };
    const flushBlocks = () => {
      const merged = new Map<string, UserBlockRecord>();
      [...blockBuckets.blocker, ...blockBuckets.blocked].forEach((b) => merged.set(b.id, b));
      setUserBlocks(Array.from(merged.values()));
    };
    unsubs.push(
      onSnapshot(
        query(collection(db, 'userBlocks'), where('blockerUid', '==', uid)),
        (snap) => {
          blockBuckets.blocker = snap.docs.map((d) => d.data() as UserBlockRecord);
          flushBlocks();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'userBlocks/blocker', true)
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'userBlocks'), where('blockedUid', '==', uid)),
        (snap) => {
          blockBuckets.blocked = snap.docs.map((d) => d.data() as UserBlockRecord);
          flushBlocks();
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'userBlocks/blocked', true)
      )
    );

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, authRefreshTick]);

  // Admin / Promoter scoped listeners
  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedAuth) return;
    if (!isAdmin && !isPromoter) return;

    const unsubs: (() => void)[] = [];

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          collection(db, 'users'),
          (snap) => setAdminUsers(snap.docs.map((d) => d.data() as UserProfile)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'users/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'userPrivate'),
          (snap) => {
            const map: Record<string, UserPrivate> = {};
            snap.docs.forEach((d) => {
              const data = d.data() as UserPrivate;
              map[data.uid] = data;
            });
            setAdminPrivateById(map);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'userPrivate/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'clubs'),
          (snap) => setAdminClubs(snap.docs.map((d) => d.data() as Club)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'clubs/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'matches'),
          (snap) => setAdminMatches(snap.docs.map((d) => d.data() as MatchRecord)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'matches/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'guestListRequests'),
          (snap) => setAdminGuestListRequests(snap.docs.map((d) => d.data() as GuestListRequest)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'guestListRequests/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'referrals'),
          (snap) => setAdminReferrals(snap.docs.map((d) => d.data() as ReferralRecord)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'referrals/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'reports'),
          (snap) => setAdminReports(snap.docs.map((d) => d.data() as SafetyReport)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'reports/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'events'),
          (snap) => setAdminEvents(snap.docs.map((d) => d.data() as ClubEvent)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'events/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'promoters'),
          (snap) => setAdminPromoters(snap.docs.map((d) => d.data() as PromoterRole)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'promoters/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'admins'),
          (snap) => setAdminRoles(snap.docs.map((d) => d.data() as AdminRole)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'admins/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'adminLogs'),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as AdminLog)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminLogs(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'adminLogs/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'networks'),
          (snap) => setAdminNetworks(snap.docs.map((d) => d.data() as Network)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'networks/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'crews'),
          (snap) => setAdminCrews(snap.docs.map((d) => d.data() as Crew)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'crews/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'joinRequests'),
          (snap) => setAdminJoinRequests(snap.docs.map((d) => d.data() as JoinRequest)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'joinRequests/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          collection(db, 'userBlocks'),
          (snap) => setAdminUserBlocks(snap.docs.map((d) => d.data() as UserBlockRecord)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'userBlocks/admin')
        )
      );
    } else if (isPromoter) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'guestListRequests'), where('promoterUid', '==', authUser.uid)),
          (snap) => setAdminGuestListRequests(snap.docs.map((d) => d.data() as GuestListRequest)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'guestListRequests/promoter')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'referrals'), where('promoterUid', '==', authUser.uid)),
          (snap) => setAdminReferrals(snap.docs.map((d) => d.data() as ReferralRecord)),
          (err) => handleFirestoreError(err, OperationType.LIST, 'referrals/promoter')
        )
      );
    }

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, isVerifiedAuth, isAdmin, isPromoter]);

  // Automatic backfill of permanent TONIGHT ID for existing user profiles
  useEffect(() => {
    if (me && !me.tonightId) {
      void ensureUserHasTonightId(me);
    }
  }, [me]);

  // Resolve preserved deep link (?profile=TON-..., ?network=NET-..., ?crew=CREW-...) after sign-in / registration
  useEffect(() => {
    if (!me || !pendingDeepLink) return;
    if (pendingDeepLink.type === 'profile') {
      const targetUser =
        me.tonightId === pendingDeepLink.code
          ? me
          : users.find((u) => (u.tonightId || '').toUpperCase() === pendingDeepLink.code) || null;
      if (targetUser) {
        setViewedUserProfile(targetUser);
        setPendingDeepLink(null);
        window.history.replaceState({}, '', window.location.pathname);
      }
    } else if (pendingDeepLink.type === 'network') {
      const targetNet =
        networks.find((n) => n.netId.toUpperCase() === pendingDeepLink.code) || null;
      if (targetNet) {
        setTab('networks');
        setSelectedCrewId(null);
        setSelectedNetworkId(targetNet.id);
        setPendingDeepLink(null);
        window.history.replaceState({}, '', window.location.pathname);
      }
    } else if (pendingDeepLink.type === 'crew') {
      const targetCrew =
        crews.find((c) => c.crewId.toUpperCase() === pendingDeepLink.code) || null;
      if (targetCrew) {
        setTab('networks');
        setSelectedNetworkId(null);
        setSelectedCrewId(targetCrew.id);
        setPendingDeepLink(null);
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, [me, pendingDeepLink, users, networks, crews]);

  // Periodically check 24-hour match expiry
  useEffect(() => {
    if (myMatches.length === 0) return;
    const id = window.setInterval(() => {
      expireStaleMatches(myMatches);
    }, 60000);
    return () => window.clearInterval(id);
  }, [myMatches]);

  const nowMs = Date.now();
  const activeMatches = useMemo(
    () =>
      myMatches.filter(
        (m) => m.status === 'active' && m.expiresAt && m.expiresAt.toMillis() > nowMs
      ),
    [myMatches, nowMs]
  );

  const archivedMatches = useMemo(
    () =>
      myMatches.filter(
        (m) => m.status !== 'active' || !m.expiresAt || m.expiresAt.toMillis() <= nowMs
      ),
    [myMatches, nowMs]
  );

  const recommendations = useMemo(() => {
    if (!me) return [];
    return rankDiscoveryProfiles(me, myPrivate, users, mySwipes, activeMatches);
  }, [me, myPrivate, users, mySwipes, activeMatches]);

  const usersById = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    users.forEach((u) => {
      map[u.uid] = u;
    });
    if (me) map[me.uid] = me;
    return map;
  }, [users, me]);

  const blockedUids = useMemo(
    () => buildBlockedUidSet(myPrivate?.blockedUserIds || [], userBlocks, me?.uid || ''),
    [myPrivate?.blockedUserIds, userBlocks, me?.uid]
  );

  const pendingIncomingRequestsCount = useMemo(() => {
    if (!me) return 0;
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
    ).length;
  }, [me, crews, joinRequests, blockedUids]);

  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const brandName = appSettings?.appName || DEFAULT_APP_SETTINGS.appName;
  const brandLogo = getSafeImageSrc(appSettings?.appLogoUrl, TONIGHT_LOGO_IMAGE);
  const accentColor = appSettings?.accentColor || DEFAULT_APP_SETTINGS.accentColor;

  const handleNavigate = (nextTab: AppTab) => {
    if (nextTab === 'admin' && isAdmin && !adminSessionToken) {
      setHiddenAdminOpen(true);
      return;
    }
    setTab(nextTab);
  };

  const handleNotificationNavigation = (n: AppNotification) => {
    if (
      n.type === 'match' ||
      n.type === 'destination' ||
      n.type === 'confirmation' ||
      n.type === 'expiry' ||
      n.type === 'guest_list'
    ) {
      setTab('matches');
    } else if (n.type === 'promotion') {
      setTab('clubs');
    } else if (n.type === 'follow') {
      const followerProfile = usersById[n.relatedId];
      if (followerProfile) {
        setViewedUserProfile(followerProfile);
      } else if (networks.some((net) => net.id === n.relatedId)) {
        setTab('networks');
        setSelectedCrewId(null);
        setSelectedNetworkId(n.relatedId);
      } else if (crews.some((c) => c.id === n.relatedId)) {
        setTab('networks');
        setSelectedNetworkId(null);
        setSelectedCrewId(n.relatedId);
      } else {
        setTab('networks');
      }
    } else if (n.type === 'network_request' || n.type === 'crew_request') {
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(null);
      setNetworksSubTab('requests');
    } else if (n.type === 'network_approved' || n.type === 'network_invite') {
      setTab('networks');
      setSelectedCrewId(null);
      setSelectedNetworkId(n.relatedId);
    } else if (n.type === 'crew_approved') {
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(n.relatedId);
    } else if (n.type === 'network_declined' || n.type === 'crew_declined') {
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(null);
      setNetworksSubTab('requests');
    }
  };

  const renderStage = () => {
    // 1. Loading Splash
    if (!authReady) {
      return (
        <div className="min-h-screen bg-[#06050A] flex items-center justify-center p-6">
          <div className="text-center space-y-3">
            <img
              src={brandLogo}
              alt={`${brandName} logo`}
              className="w-16 h-16 object-contain drop-shadow-[0_0_24px_rgba(168,85,247,0.85)] mx-auto"
            />
            <div className="font-display text-3xl font-extrabold tracking-[0.22em] text-white">
              {brandName}
            </div>
            <p className="text-xs text-zinc-500">Syncing nightlife network...</p>
          </div>
        </div>
      );
    }

    // 2. Unauthenticated
    if (!authUser) {
      return (
        <AuthScreen
          unverifiedUser={null}
          referralCode={referralInput}
          onReferralChange={setReferralInput}
          onVerifiedRefresh={() => setAuthRefreshTick((t) => t + 1)}
          onLogoTrigger={handleLogoTrigger}
        />
      );
    }

    // 3. Loading Profile
    if (profileLoading) {
      return (
        <div className="min-h-screen bg-[#06050A] flex items-center justify-center p-6">
          <div className="text-center space-y-3">
            <img
              src={brandLogo}
              alt={`${brandName} logo`}
              className="w-14 h-14 object-contain drop-shadow-[0_0_20px_rgba(168,85,247,0.8)] mx-auto"
            />
            <div className="font-display text-2xl font-extrabold tracking-[0.2em] text-violet-300">
              {brandName}
            </div>
            <p className="text-xs text-zinc-500">Loading your pass...</p>
          </div>
        </div>
      );
    }

    // Direct Admin Console view if an Admin signs in via the 10-tap gate before creating a personal profile
    if (!me && tab === 'admin' && isAdmin && adminSessionToken) {
      const nowTs = Timestamp.now();
      const adminFallbackMe: UserProfile = {
        uid: authUser.uid,
        name: authUser.displayName || myAdminDoc?.name || 'Super Admin',
        age: 25,
        gender: 'Other',
        city: 'HQ',
        bio: '',
        musicPreferences: [],
        nightlifeVibe: '',
        crewMode: 'Solo',
        nightlifeStatus: 'Resting',
        selectedClubId: '',
        selectedClubName: '',
        primaryPhotoId: '',
        primaryPhotoUrl: '',
        auraScore: 0,
        auraBadges: [],
        isVerified: true,
        isFeatured: false,
        accountStatus: 'active',
        showAura: false,
        discoverable: false,
        referralCode: '',
        referredByCode: '',
        createdAt: nowTs,
        updatedAt: nowTs,
      };
      return (
        <div className="min-h-screen bg-[#06050A] text-[#F5F3FF]">
          <header className="sticky top-0 z-30 h-14 px-4 sm:px-6 bg-[#06050A]/90 backdrop-blur-md border-b border-violet-500/15 flex items-center justify-between">
            <button
              type="button"
              onClick={handleLogoTrigger}
              className="flex items-center gap-2.5 font-display text-lg font-extrabold tracking-[0.18em] text-white cursor-pointer"
            >
              <img
                src={brandLogo}
                alt={`${brandName} logo`}
                className="w-8 h-8 object-contain drop-shadow-[0_0_12px_rgba(168,85,247,0.75)] shrink-0"
              />
              <span>{brandName}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('home')}
              className="min-h-[38px] px-3.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
            >
              Complete Profile
            </button>
          </header>
          <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
            <AdminPortalView
              me={adminFallbackMe}
              myEmail={authUser.email || ''}
              isAdmin={isAdmin}
              isSuperAdmin={isSuperAdmin}
              adminRole={myAdminDoc}
              adminSessionToken={adminSessionToken}
              promoterRecord={promoterRecord}
              users={adminUsers}
              usersPrivateById={adminPrivateById}
              clubs={adminClubs}
              events={adminEvents}
              matches={adminMatches}
              guestListRequests={adminGuestListRequests}
              referrals={adminReferrals}
              reports={adminReports}
              promoters={adminPromoters}
              admins={adminRoles}
              adminLogs={adminLogs}
              networks={adminNetworks}
              crews={adminCrews}
              networkMembers={networkMembers}
              crewMembers={crewMembers}
              follows={follows}
              joinRequests={adminJoinRequests}
              userBlocks={adminUserBlocks}
              settings={appSettings}
              onRequestPasscodeUnlock={() => setHiddenAdminOpen(true)}
            />
          </main>
        </div>
      );
    }

    // 4. First-Time Registration / Profile Creation
    if (!me) {
      return (
        <OnboardingModal
          authUser={authUser}
          clubs={clubs}
          photos={myPhotos}
          initialReferralCode={referralInput}
          minAge={appSettings?.minAge || 18}
          onComplete={() => setAuthRefreshTick((t) => t + 1)}
        />
      );
    }

    // 5. Suspended or Blocked Account Gate
    if (me.accountStatus === 'suspended' || me.accountStatus === 'blocked') {
      const isBlocked = me.accountStatus === 'blocked';
      return (
        <div className="min-h-screen bg-[#06050A] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-rose-500/30 p-7 text-center space-y-4">
            <img
              src={brandLogo}
              alt={`${brandName} logo`}
              className="w-11 h-11 object-contain drop-shadow-[0_0_16px_rgba(168,85,247,0.75)] mx-auto"
            />
            <h2 className="text-xl font-display font-bold text-white">
              {isBlocked ? 'Account Blocked' : 'Account Suspended'}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {isBlocked
                ? `Your ${brandName} account has been blocked by platform security.`
                : `Your ${brandName} account has been temporarily suspended by moderation due to a community guidelines review.`}
            </p>
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="w-full min-h-[44px] rounded-xl bg-white/10 text-white text-xs font-semibold cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      );
    }

    const navTabs: { id: AppTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
      { id: 'home', label: 'Home', icon: Home },
      { id: 'swipe', label: 'Swipe', icon: Layers },
      { id: 'clubs', label: 'Clubs', icon: Compass },
      { id: 'networks', label: 'Networks', icon: Globe },
      { id: 'matches', label: 'Matches', icon: Ticket },
      { id: 'profile', label: 'Profile', icon: UserIcon },
    ];

    return (
      <div className="min-h-screen bg-[#06050A] text-[#F5F3FF] flex">
        {/* Desktop Sidebar Rail */}
        <aside className="hidden lg:flex lg:w-64 xl:w-72 flex-col justify-between border-r border-violet-500/15 bg-[#090711] p-6 sticky top-0 h-screen shrink-0">
          <div className="space-y-8">
            <div>
              <button
                type="button"
                onClick={handleLogoTrigger}
                className="flex items-center gap-3 text-left cursor-pointer"
              >
                {brandLogo && (
                  <img
                    src={brandLogo}
                    alt={`${brandName} logo`}
                    className="w-9 h-9 object-contain drop-shadow-[0_0_14px_rgba(168,85,247,0.75)] shrink-0"
                  />
                )}
                <span className="font-display text-2xl font-extrabold tracking-[0.2em] text-white">
                  {brandName}
                </span>
              </button>
              <p className="text-xs text-zinc-500 mt-1">{me.city}</p>
            </div>

            <nav className="space-y-1.5">
              {navTabs.map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    style={active ? { backgroundColor: accentColor } : undefined}
                    className={`w-full min-h-[44px] px-4 rounded-2xl text-sm font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                      active
                        ? 'text-white'
                        : 'text-zinc-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </span>
                    {item.id === 'matches' && activeMatches.length > 0 && (
                      <span className="text-xs font-mono-tabular px-2 py-0.5 rounded-lg bg-black/30">
                        {activeMatches.length}
                      </span>
                    )}
                    {item.id === 'networks' && pendingIncomingRequestsCount > 0 && (
                      <span className="text-xs font-mono-tabular px-2 py-0.5 rounded-lg bg-[#FACC15] text-black font-bold">
                        {pendingIncomingRequestsCount}
                      </span>
                    )}
                  </button>
                );
              })}

              {(isAdmin || isPromoter) && (
                <button
                  type="button"
                  onClick={() => handleNavigate('admin')}
                  className={`w-full min-h-[44px] px-4 rounded-2xl text-sm font-semibold flex items-center gap-3 transition-colors cursor-pointer mt-3 ${
                    tab === 'admin'
                      ? 'bg-amber-500 text-black'
                      : 'text-amber-300 bg-amber-500/10 hover:bg-amber-500/20'
                  }`}
                >
                  <Shield className="w-4 h-4" />
                  <span>{isAdmin ? 'TONIGHT OS' : 'Promoter Desk'}</span>
                </button>
              )}
            </nav>
          </div>

          <div className="space-y-3">
            {me.selectedClubName && (
              <div className="rounded-2xl bg-[#110D1B] border border-violet-500/20 p-3.5 space-y-1">
                <p className="text-[11px] text-zinc-400 flex items-center gap-1">
                  <Flame className="w-3.5 h-3.5 text-amber-400" />
                  <span>Tonight&apos;s Destination</span>
                </p>
                <p className="text-sm font-display font-bold text-white truncate">
                  {me.selectedClubName}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setNotifOpen(true)}
              className="w-full min-h-[44px] px-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-between cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Bell className="w-4 h-4 text-violet-400" />
                <span>Notifications</span>
              </span>
              {unreadNotifCount > 0 && (
                <span className="font-mono-tabular text-violet-300">{unreadNotifCount}</span>
              )}
            </button>
          </div>
        </aside>

        {/* Main Content Area */}
        <div className="flex-1 min-w-0 flex flex-col">
          {/* Mobile Compact Sticky Header (under 56px) */}
          <header className="lg:hidden sticky top-0 z-30 h-14 px-4 bg-[#06050A]/90 backdrop-blur-md border-b border-violet-500/15 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => {
                handleLogoTrigger();
                setTab('home');
              }}
              className="flex items-center gap-2 font-display text-lg font-extrabold tracking-[0.18em] text-white whitespace-nowrap shrink-0 cursor-pointer"
            >
              {brandLogo && (
                <img
                  src={brandLogo}
                  alt={`${brandName} logo`}
                  className="w-7 h-7 object-contain drop-shadow-[0_0_10px_rgba(168,85,247,0.8)] shrink-0"
                />
              )}
              <span>{brandName}</span>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              {(isAdmin || isPromoter) && (
                <button
                  type="button"
                  onClick={() => handleNavigate('admin')}
                  className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1 cursor-pointer whitespace-nowrap ${
                    tab === 'admin'
                      ? 'bg-amber-500 text-black'
                      : 'bg-amber-500/15 text-amber-300'
                  }`}
                >
                  <Shield className="w-3.5 h-3.5" />
                  <span>{isAdmin ? 'OS' : 'Desk'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="relative w-11 h-11 rounded-xl bg-white/5 text-zinc-200 flex items-center justify-center cursor-pointer"
                aria-label="Notifications"
              >
                <Bell className="w-5 h-5" />
                {unreadNotifCount > 0 && (
                  <span
                    style={{ backgroundColor: accentColor }}
                    className="absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[10px] font-mono-tabular font-bold text-white flex items-center justify-center"
                  >
                    {unreadNotifCount}
                  </span>
                )}
              </button>
            </div>
          </header>

          <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-5 pb-24 lg:pb-8">
            {tab === 'home' && (
              <HomeView
                me={me}
                settings={appSettings}
                clubs={clubs}
                events={publishedEvents}
                users={users}
                activeMatches={activeMatches}
                recommendations={recommendations}
                onNavigate={handleNavigate}
                onSelectClub={(club) => updateUserDestination(me.uid, club)}
              />
            )}

            {tab === 'swipe' && (
              <SwipeView
                me={me}
                myPrivate={myPrivate}
                profiles={recommendations}
                activeMatchCount={activeMatches.length}
                maxActiveMatches={appSettings?.maxActiveMatches || 5}
                settings={appSettings}
                inspectedProfile={inspectedProfile}
                onClearInspected={() => setInspectedProfile(null)}
                onViewMatches={() => setTab('matches')}
              />
            )}

            {tab === 'clubs' && (
              <ClubsView
                me={me}
                clubs={clubs}
                events={publishedEvents}
                settings={appSettings}
                onSelectClub={(club) => updateUserDestination(me.uid, club)}
              />
            )}

            {tab === 'matches' && (
              <MatchesView
                me={me}
                clubs={clubs}
                usersById={usersById}
                activeMatches={activeMatches}
                archivedMatches={archivedMatches}
                guestListRequests={myGuestListRequests}
                notifications={notifications}
                settings={appSettings}
              />
            )}

            {tab === 'networks' && (
              <NetworksView
                me={me}
                users={users}
                allUsersById={usersById}
                networks={networks}
                crews={crews}
                networkMembers={networkMembers}
                crewMembers={crewMembers}
                follows={follows}
                joinRequests={joinRequests}
                blockedUids={blockedUids}
                isAdmin={isAdmin}
                subTab={networksSubTab}
                onSubTabChange={setNetworksSubTab}
                selectedNetworkId={selectedNetworkId}
                selectedCrewId={selectedCrewId}
                onSelectNetwork={(net) => {
                  setSelectedCrewId(null);
                  setSelectedNetworkId(net ? net.id : null);
                }}
                onSelectCrew={(crew) => {
                  setSelectedCrewId(crew ? crew.id : null);
                }}
                onOpenUser={(u) => setViewedUserProfile(u)}
              />
            )}

            {tab === 'profile' && (
              <ProfileView
                authUser={authUser}
                me={me}
                myPrivate={myPrivate}
                photos={myPhotos}
                clubs={clubs}
                usersById={usersById}
                networks={networks}
                crews={crews}
                networkMembers={networkMembers}
                crewMembers={crewMembers}
                isAdmin={isAdmin}
                isPromoter={isPromoter}
                settings={appSettings}
                onNavigate={handleNavigate}
                onOpenNetwork={(net) => {
                  setTab('networks');
                  setSelectedCrewId(null);
                  setSelectedNetworkId(net.id);
                }}
                onOpenCrew={(crew) => {
                  setTab('networks');
                  setSelectedNetworkId(null);
                  setSelectedCrewId(crew.id);
                }}
              />
            )}

            {tab === 'admin' && ((isAdmin && adminSessionToken) || isPromoter) && (
              <AdminPortalView
                me={me}
                myEmail={authUser.email || ''}
                isAdmin={isAdmin}
                isSuperAdmin={isSuperAdmin}
                adminRole={myAdminDoc}
                adminSessionToken={adminSessionToken}
                promoterRecord={promoterRecord}
                users={isAdmin ? adminUsers : users}
                usersPrivateById={adminPrivateById}
                clubs={isAdmin ? adminClubs : clubs}
                events={isAdmin ? adminEvents : publishedEvents}
                matches={adminMatches}
                guestListRequests={adminGuestListRequests}
                referrals={adminReferrals}
                reports={adminReports}
                promoters={adminPromoters}
                admins={adminRoles}
                adminLogs={adminLogs}
                networks={isAdmin ? adminNetworks : networks}
                crews={isAdmin ? adminCrews : crews}
                networkMembers={networkMembers}
                crewMembers={crewMembers}
                follows={follows}
                joinRequests={isAdmin ? adminJoinRequests : joinRequests}
                userBlocks={isAdmin ? adminUserBlocks : userBlocks}
                settings={appSettings}
                onRequestPasscodeUnlock={() => setHiddenAdminOpen(true)}
              />
            )}

            {tab === 'admin' && isAdmin && !adminSessionToken && !isPromoter && (
              <div className="max-w-md mx-auto my-12 rounded-3xl bg-[#110D1B] border border-violet-500/25 p-6 text-center space-y-4">
                <h2 className="text-lg font-display font-bold text-white">
                  Server Passcode Verification Required
                </h2>
                <p className="text-xs text-zinc-400">
                  Unlock the Super Admin Portal with your server-verified passcode.
                </p>
                <button
                  type="button"
                  onClick={() => setHiddenAdminOpen(true)}
                  className="w-full min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Enter Passcode
                </button>
              </div>
            )}
          </main>
        </div>

        {/* Mobile Floating Glassmorphic Bottom Dock (compact <= 10% viewport height) */}
        <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-40 px-2 pb-safe pt-1 bg-gradient-to-t from-[#06050A] via-[#06050A]/90 to-transparent pointer-events-none">
          <div className="max-w-md mx-auto h-16 rounded-3xl bg-[#120E1D]/90 backdrop-blur-xl border border-violet-500/25 grid grid-cols-6 items-center px-1 shadow-2xl pointer-events-auto">
            {navTabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`min-h-[48px] flex flex-col items-center justify-center gap-0.5 rounded-2xl transition-colors cursor-pointer ${
                    active
                      ? 'text-violet-300 bg-violet-600/20'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <div className="relative">
                    <Icon className="w-5 h-5" />
                    {item.id === 'matches' && activeMatches.length > 0 && (
                      <span
                        style={{ backgroundColor: accentColor }}
                        className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-mono-tabular font-bold text-white flex items-center justify-center"
                      >
                        {activeMatches.length}
                      </span>
                    )}
                    {item.id === 'networks' && pendingIncomingRequestsCount > 0 && (
                      <span className="absolute -top-1 -right-2 min-w-[15px] h-[15px] px-1 rounded-full bg-[#FACC15] text-black text-[9px] font-mono-tabular font-bold flex items-center justify-center">
                        {pendingIncomingRequestsCount}
                      </span>
                    )}
                  </div>
                  <span className="text-[10px] font-medium tracking-tight">{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <NotificationsDrawer
          open={notifOpen}
          notifications={notifications}
          onClose={() => setNotifOpen(false)}
          onNavigate={handleNavigate}
          onSelectNotification={handleNotificationNavigation}
        />

        <UserProfileModal
          open={Boolean(viewedUserProfile)}
          user={viewedUserProfile}
          me={me}
          myPrivate={myPrivate}
          networks={networks}
          crews={crews}
          networkMembers={networkMembers}
          crewMembers={crewMembers}
          isFollowing={Boolean(
            viewedUserProfile &&
              follows.some(
                (f) =>
                  f.followerUid === me.uid &&
                  f.targetType === 'user' &&
                  f.targetId === viewedUserProfile.uid
              )
          )}
          isBlocked={Boolean(
            viewedUserProfile && blockedUids.has(viewedUserProfile.uid)
          )}
          onClose={() => setViewedUserProfile(null)}
          onOpenNetwork={(net) => {
            setTab('networks');
            setSelectedCrewId(null);
            setSelectedNetworkId(net.id);
          }}
          onOpenCrew={(crew) => {
            setTab('networks');
            setSelectedNetworkId(null);
            setSelectedCrewId(crew.id);
          }}
          onSelectUser={(u) => setViewedUserProfile(u)}
        />
      </div>
    );
  };

  return (
    <>
      {renderStage()}
      <HiddenAdminModal
        open={hiddenAdminOpen}
        authUser={authUser}
        isAdmin={isAdmin}
        existingSessionToken={adminSessionToken}
        onClose={() => setHiddenAdminOpen(false)}
        onAuthenticated={(token) => {
          setAdminSessionToken(token);
          setHiddenAdminOpen(false);
          setTab('admin');
        }}
      />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <TonightAppShell />
    </ErrorBoundary>
  );
}
