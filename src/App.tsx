import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, doc, getDoc, getDocFromServer, getDocs, limit, onSnapshot, query, Timestamp, where } from 'firebase/firestore';
import {
  Bell,
  Flame,
  Globe,
  Home,
  Layers,
  QrCode,
  Search,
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
  AssignmentHistoryRecord,
  BookingDispute,
  BookingEarning,
  BusinessAuditLog,
  Club,
  ClubEvent,
  ClubPaymentConfig,
  Crew,
  CrewMember,
  CrowdBooking,
  CrowdSubmission,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MEMBERSHIP_PLAN_CONFIG,
  FirstMoveCreditLedgerEntry,
  FirstMoveRequest,
  FollowRecord,
  GuestListRequest,
  JoinRequest,
  MatchRecord,
  MembershipPlanConfig,
  Network,
  NetworkMember,
  PaymentTransaction,
  PromoterRole,
  ReferralRecord,
  SafetyReport,
  StaffFeedback,
  StaffRole,
  Swipe,
  TableBooking,
  TableCategory,
  TableHold,
  TableRefundRecord,
  TemporaryChatThread,
  TemporaryCrowdGroup,
  UserBlockRecord,
  UserPhoto,
  UserPrivate,
  UserProfile,
  UserSubscription,
} from './types';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  clearQuotaExceeded,
  db,
  FIRESTORE_QUOTA_UPGRADE_URL,
  handleListenerError,
  isQuotaExceededError,
  OperationType,
  reportQuotaExceeded,
  subscribeQuotaStatus,
  testConnection,
} from './lib/firebase';
import { getSafeImageSrc, TONIGHT_LOGO_IMAGE } from './lib/imageUtils';
import {
  AdvancedDiscoveryFilters,
  expireStaleMatches,
  isDiscoveryGenderCompatible,
  rankDiscoveryProfiles,
  updateUserDestination,
} from './lib/nightlifeService';
import {
  isSubscriptionPlusActive,
  reconcileUserSubscriptionsAndPayments,
} from './lib/premiumService';
import {
  buildBlockedUidSet,
  DeepLinkTarget,
  ensureUserHasTonightId,
  parseDeepLinkFromSearch,
  resolveEntityByCode,
} from './lib/networkService';
import {
  filterActiveTemporaryChats,
  filterActiveTemporaryGroups,
  isTemporaryExpired,
} from './lib/crowdChatLogic';
import { deleteExpiredTemporaryRecords } from './lib/crowdChatService';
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
import { StaffScannerView } from './components/StaffScannerView';
import { UserProfileModal } from './components/UserProfileModal';
import { TonightPlusModal } from './components/TonightPlusModal';
import { BookTableModal } from './components/BookTableModal';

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
  const [networksSubTab, setNetworksSubTab] = useState<NetworksSubTab>('my_crowd');
  const [selectedNetworkId, setSelectedNetworkId] = useState<string | null>(null);
  const [selectedCrewId, setSelectedCrewId] = useState<string | null>(null);
  const [activeTempChatId, setActiveTempChatId] = useState<string | null>(null);
  const [networkSearchModalOpen, setNetworkSearchModalOpen] = useState(false);
  const [expiredNotice, setExpiredNotice] = useState('');
  const [quotaReached, setQuotaReached] = useState(false);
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
  const [loadedProfileUid, setLoadedProfileUid] = useState<string | null>(null);
  const [profileLoadError, setProfileLoadError] = useState('');
  const [me, setMe] = useState<UserProfile | null>(null);
  const [myPrivate, setMyPrivate] = useState<UserPrivate | null>(null);
  const [myPhotos, setMyPhotos] = useState<UserPhoto[]>([]);
  const [myAdminDoc, setMyAdminDoc] = useState<AdminRole | null>(null);
  const [promoterRecord, setPromoterRecord] = useState<PromoterRole | null>(null);
  const [myStaffRole, setMyStaffRole] = useState<StaffRole | null>(null);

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

  // Business Workflow Scoped State
  const [myCrowdSubmissions, setMyCrowdSubmissions] = useState<CrowdSubmission[]>([]);
  const [myCrowdBookings, setMyCrowdBookings] = useState<CrowdBooking[]>([]);
  const [openPoolBookings, setOpenPoolBookings] = useState<CrowdBooking[]>([]);
  const [myEarnings, setMyEarnings] = useState<BookingEarning[]>([]);
  const [myDisputes, setMyDisputes] = useState<BookingDispute[]>([]);
  const [myStaffFeedbacks, setMyStaffFeedbacks] = useState<StaffFeedback[]>([]);

  // Admin / Ops / Scanner Full Business State (mounted only when needed)
  const [adminStaffRoles, setAdminStaffRoles] = useState<StaffRole[]>([]);
  const [adminCrowdSubmissions, setAdminCrowdSubmissions] = useState<CrowdSubmission[]>([]);
  const [adminCrowdBookings, setAdminCrowdBookings] = useState<CrowdBooking[]>([]);
  const [adminBookingEarnings, setAdminBookingEarnings] = useState<BookingEarning[]>([]);
  const [adminBookingDisputes, setAdminBookingDisputes] = useState<BookingDispute[]>([]);
  const [adminStaffFeedbacks, setAdminStaffFeedbacks] = useState<StaffFeedback[]>([]);
  const [adminAssignmentHistory, setAdminAssignmentHistory] = useState<AssignmentHistoryRecord[]>([]);
  const [adminBusinessAuditLogs, setAdminBusinessAuditLogs] = useState<BusinessAuditLog[]>([]);

  // Networks & Crowd Collections
  const [networks, setNetworks] = useState<Network[]>([]);
  const [adminNetworks, setAdminNetworks] = useState<Network[]>([]);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [adminCrews, setAdminCrews] = useState<Crew[]>([]);
  const [ownNetworkMembers, setOwnNetworkMembers] = useState<NetworkMember[]>([]);
  const [detailNetworkMembers, setDetailNetworkMembers] = useState<NetworkMember[]>([]);
  const [adminNetworkMembers, setAdminNetworkMembers] = useState<NetworkMember[]>([]);
  const [ownCrewMembers, setOwnCrewMembers] = useState<CrewMember[]>([]);
  const [detailCrewMembers, setDetailCrewMembers] = useState<CrewMember[]>([]);
  const [adminCrewMembers, setAdminCrewMembers] = useState<CrewMember[]>([]);
  const [follows, setFollows] = useState<FollowRecord[]>([]);
  const [adminFollows, setAdminFollows] = useState<FollowRecord[]>([]);
  const [joinRequests, setJoinRequests] = useState<JoinRequest[]>([]);
  const [adminJoinRequests, setAdminJoinRequests] = useState<JoinRequest[]>([]);
  const [userBlocks, setUserBlocks] = useState<UserBlockRecord[]>([]);
  const [adminUserBlocks, setAdminUserBlocks] = useState<UserBlockRecord[]>([]);
  const [temporaryGroups, setTemporaryGroups] = useState<TemporaryCrowdGroup[]>([]);
  const [temporaryChats, setTemporaryChats] = useState<TemporaryChatThread[]>([]);

  // TONIGHT PLUS Membership, First Move, Direct-to-Club Payments & Table Bookings
  const [membershipPlanConfig, setMembershipPlanConfig] = useState<MembershipPlanConfig>(() => ({
    ...DEFAULT_MEMBERSHIP_PLAN_CONFIG,
    updatedAt: Timestamp.now(),
  }));
  const [mySubscription, setMySubscription] = useState<UserSubscription | null>(null);
  const [firstMoveRequests, setFirstMoveRequests] = useState<FirstMoveRequest[]>([]);
  const [incomingLikes, setIncomingLikes] = useState<Swipe[]>([]);
  const [clubPaymentConfigs, setClubPaymentConfigs] = useState<ClubPaymentConfig[]>([]);
  const [tableCategories, setTableCategories] = useState<TableCategory[]>([]);
  const [tableHolds, setTableHolds] = useState<TableHold[]>([]);
  const [myTableBookings, setMyTableBookings] = useState<TableBooking[]>([]);
  const [myPaymentTransactions, setMyPaymentTransactions] = useState<PaymentTransaction[]>([]);

  // Admin Table & Financial State (mounted ONLY when Admin OS is open)
  const [adminUserSubscriptions, setAdminUserSubscriptions] = useState<UserSubscription[]>([]);
  const [adminTableBookings, setAdminTableBookings] = useState<TableBooking[]>([]);
  const [adminPaymentTransactions, setAdminPaymentTransactions] = useState<PaymentTransaction[]>([]);
  const [adminTableRefunds, setAdminTableRefunds] = useState<TableRefundRecord[]>([]);
  const [adminFirstMoveLedger, setAdminFirstMoveLedger] = useState<FirstMoveCreditLedgerEntry[]>([]);

  // Modals & PLUS Discovery Filters
  const [plusModalOpen, setPlusModalOpen] = useState(false);
  const [bookTableModalOpen, setBookTableModalOpen] = useState(false);
  const [bookTableInitialClubId, setBookTableInitialClubId] = useState<string | null>(null);
  const [advancedFilters, setAdvancedFilters] = useState<AdvancedDiscoveryFilters>({});

  // Boot connection check, quota status listener & timer cleanup
  useEffect(() => {
    void testConnection();
    const unsubQuota = subscribeQuotaStatus(setQuotaReached);
    return () => {
      unsubQuota();
      if (logoTapTimerRef.current) {
        window.clearTimeout(logoTapTimerRef.current);
      }
    };
  }, []);

  // Subscribe to Firebase Auth state so the app transitions off the loading splash
  useEffect(() => {
    let settled = false;
    const fallbackTimer = window.setTimeout(() => {
      if (!settled) {
        setAuthUser(auth.currentUser);
        setAuthReady(true);
      }
    }, 4000);

    const unsub = onAuthStateChanged(
      auth,
      (user) => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setAuthUser(user);
        setAuthReady(true);
        if (!user) {
          setMe(null);
          setMyPrivate(null);
          setMyPhotos([]);
          setMyAdminDoc(null);
          setPromoterRecord(null);
          setMyStaffRole(null);
          setAdminSessionToken(null);
          setHiddenAdminOpen(false);
          setLoadedProfileUid(null);
          setProfileLoadError('');
          setProfileLoading(false);
          setUsers([]);
          setMyMatches([]);
          setMySwipes([]);
          setNotifications([]);
          setNetworks([]);
          setCrews([]);
          setTemporaryGroups([]);
          setTemporaryChats([]);
          setMyGuestListRequests([]);
          setMyCrowdSubmissions([]);
          setMyCrowdBookings([]);
          setOpenPoolBookings([]);
          setMyEarnings([]);
          setMyDisputes([]);
          setMyStaffFeedbacks([]);
          setMySubscription(null);
          setFirstMoveRequests([]);
          setIncomingLikes([]);
          setMyTableBookings([]);
          setMyPaymentTransactions([]);
        }
      },
      (err) => {
        settled = true;
        window.clearTimeout(fallbackTimer);
        console.error('Firebase Auth state listener error:', err);
        setAuthUser(auth.currentUser);
        setAuthReady(true);
      }
    );

    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, []);

  const currentAuthUser = auth.currentUser || authUser;

  const isVerifiedAuth = Boolean(
    currentAuthUser && (currentAuthUser.emailVerified || Boolean(currentAuthUser.phoneNumber))
  );

  const isBootstrappedAdmin = Boolean(
    currentAuthUser &&
      currentAuthUser.email &&
      currentAuthUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() &&
      currentAuthUser.emailVerified
  );

  const handleLogoTrigger = useCallback(() => {
    if (!isBootstrappedAdmin) {
      logoTapCountRef.current = 0;
      return;
    }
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
  }, [isBootstrappedAdmin]);

  // Only sikarwardevraj44@gmail.com can ever access TONIGHT OS
  const isAdmin = isBootstrappedAdmin;
  const isSuperAdmin = isBootstrappedAdmin;
  const isPromoter = Boolean(isVerifiedAuth && promoterRecord && promoterRecord.active);
  const isStaff = Boolean(isVerifiedAuth && myStaffRole && myStaffRole.active);

  useEffect(() => {
    if (!isBootstrappedAdmin) {
      if (adminSessionToken) setAdminSessionToken(null);
      if (hiddenAdminOpen) setHiddenAdminOpen(false);
    }
  }, [isBootstrappedAdmin, adminSessionToken, hiddenAdminOpen]);

  // Core user & real-time shell listeners (tightly scoped to minimize Firestore reads)
  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedAuth) return;

    const uid = authUser.uid;
    let active = true;
    setProfileLoading(true);
    setProfileLoadError('');

    const unsubs: (() => void)[] = [];

    unsubs.push(
      onSnapshot(
        doc(db, 'users', uid),
        async (snap) => {
          if (!active) return;
          if (snap.exists()) {
            setMe(snap.data() as UserProfile);
            setLoadedProfileUid(uid);
            setProfileLoadError('');
            setProfileLoading(false);
            return;
          }
          try {
            const serverSnap = await getDocFromServer(doc(db, 'users', uid));
            if (!active) return;
            setMe(serverSnap.exists() ? (serverSnap.data() as UserProfile) : null);
            setLoadedProfileUid(uid);
            setProfileLoadError('');
            setProfileLoading(false);
          } catch (serverErr) {
            if (!active) return;
            if (isQuotaExceededError(serverErr)) {
              reportQuotaExceeded();
              setProfileLoadError(
                'Firestore daily free-tier read quota was reached while loading your profile. It resets at midnight Pacific.'
              );
            } else {
              setProfileLoadError(
                'Unable to verify your saved profile on the server. Check your connection and retry.'
              );
            }
            setMe(null);
            setLoadedProfileUid(uid);
            setProfileLoading(false);
          }
        },
        async (err) => {
          if (!active) return;
          handleListenerError(err, OperationType.GET, `users/${uid}`);
          if (isQuotaExceededError(err)) {
            setProfileLoadError(
              'Firestore daily free-tier read quota was reached while loading your profile. It resets at midnight Pacific.'
            );
            setLoadedProfileUid(uid);
            setProfileLoading(false);
            return;
          }
          try {
            const fallbackSnap = await getDoc(doc(db, 'users', uid));
            if (!active) return;
            setMe(fallbackSnap.exists() ? (fallbackSnap.data() as UserProfile) : null);
            setLoadedProfileUid(uid);
            setProfileLoadError('');
            setProfileLoading(false);
          } catch (fallbackErr) {
            if (!active) return;
            if (isQuotaExceededError(fallbackErr)) {
              reportQuotaExceeded();
              setProfileLoadError(
                'Firestore daily free-tier read quota was reached while loading your profile. It resets at midnight Pacific.'
              );
            } else {
              setProfileLoadError(
                'Unable to reach your saved profile right now. Check your connection and retry.'
              );
            }
            setLoadedProfileUid(uid);
            setProfileLoading(false);
          }
        }
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'userPrivate', uid),
        (snap) => {
          setMyPrivate(snap.exists() ? (snap.data() as UserPrivate) : null);
        },
        (err) => handleListenerError(err, OperationType.GET, `userPrivate/${uid}`)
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
        doc(db, 'staff', uid),
        (snap) => setMyStaffRole(snap.exists() ? (snap.data() as StaffRole) : null),
        () => setMyStaffRole(null)
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'matches'), where('participants', 'array-contains', uid), limit(25)),
        (snap) => {
          const list = snap.docs.map((d) => d.data() as MatchRecord);
          setMyMatches(list);
          expireStaleMatches(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'matches')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('userId', '==', uid), limit(30)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as AppNotification)
            .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
          setNotifications(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'notifications')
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
        query(collection(db, 'userBlocks'), where('blockerUid', '==', uid), limit(50)),
        (snap) => {
          blockBuckets.blocker = snap.docs.map((d) => d.data() as UserBlockRecord);
          flushBlocks();
        },
        (err) => handleListenerError(err, OperationType.LIST, 'userBlocks/blocker')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'userBlocks'), where('blockedUid', '==', uid), limit(50)),
        (snap) => {
          blockBuckets.blocked = snap.docs.map((d) => d.data() as UserBlockRecord);
          flushBlocks();
        },
        (err) => handleListenerError(err, OperationType.LIST, 'userBlocks/blocked')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'temporaryGroups'), where('participantUids', 'array-contains', uid), limit(25)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as TemporaryCrowdGroup)
            .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
          setTemporaryGroups(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'temporaryGroups/mine')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'temporaryChats'), where('participantUids', 'array-contains', uid), limit(30)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as TemporaryChatThread)
            .sort(
              (a, b) =>
                (b.lastMessageAt?.toMillis() || b.createdAt?.toMillis() || 0) -
                (a.lastMessageAt?.toMillis() || a.createdAt?.toMillis() || 0)
            );
          setTemporaryChats(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'temporaryChats/mine')
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'membershipPlans', 'global'),
        (snap) => {
          if (snap.exists()) {
            setMembershipPlanConfig(snap.data() as MembershipPlanConfig);
          }
        },
        () => {}
      )
    );

    unsubs.push(
      onSnapshot(
        doc(db, 'userSubscriptions', uid),
        (snap) => {
          setMySubscription(snap.exists() ? (snap.data() as UserSubscription) : null);
        },
        () => setMySubscription(null)
      )
    );

    const fmBuckets: Record<'sent' | 'recv', FirstMoveRequest[]> = { sent: [], recv: [] };
    const flushFirstMove = () => {
      const merged = new Map<string, FirstMoveRequest>();
      [...fmBuckets.sent, ...fmBuckets.recv].forEach((r) => merged.set(r.id, r));
      setFirstMoveRequests(
        Array.from(merged.values()).sort(
          (a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0)
        )
      );
    };
    unsubs.push(
      onSnapshot(
        query(collection(db, 'firstMoveRequests'), where('senderUid', '==', uid), limit(30)),
        (snap) => {
          fmBuckets.sent = snap.docs.map((d) => d.data() as FirstMoveRequest);
          flushFirstMove();
        },
        (err) => handleListenerError(err, OperationType.LIST, 'firstMoveRequests/sent')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'firstMoveRequests'), where('recipientUid', '==', uid), limit(30)),
        (snap) => {
          fmBuckets.recv = snap.docs.map((d) => d.data() as FirstMoveRequest);
          flushFirstMove();
        },
        (err) => handleListenerError(err, OperationType.LIST, 'firstMoveRequests/recv')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'clubPaymentConfigs'), limit(60)),
        (snap) => setClubPaymentConfigs(snap.docs.map((d) => d.data() as ClubPaymentConfig)),
        (err) => handleListenerError(err, OperationType.LIST, 'clubPaymentConfigs')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tableCategories'), limit(120)),
        (snap) => setTableCategories(snap.docs.map((d) => d.data() as TableCategory)),
        (err) => handleListenerError(err, OperationType.LIST, 'tableCategories')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tableBookings'), where('customerUid', '==', uid), limit(40)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as TableBooking)
            .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
          setMyTableBookings(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'tableBookings/mine')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'paymentTransactions'), where('userUid', '==', uid), limit(50)),
        (snap) => {
          const list = snap.docs
            .map((d) => d.data() as PaymentTransaction)
            .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
          setMyPaymentTransactions(list);
        },
        (err) => handleListenerError(err, OperationType.LIST, 'paymentTransactions/mine')
      )
    );

    // One-time session fetches for semi-static discovery feeds (saves continuous live-listener read units)
    void (async () => {
      try {
        const [settingsSnap, clubsSnap, eventsSnap, usersSnap] = await Promise.all([
          getDoc(doc(db, 'appSettings', 'global')).catch(() => null),
          getDocs(query(collection(db, 'clubs'), where('isActive', '==', true), limit(40))).catch((err) => {
            handleListenerError(err, OperationType.LIST, 'clubs');
            return null;
          }),
          getDocs(query(collection(db, 'events'), where('isPublished', '==', true), limit(50))).catch((err) => {
            handleListenerError(err, OperationType.LIST, 'events');
            return null;
          }),
          getDocs(query(collection(db, 'users'), where('accountStatus', '==', 'active'), limit(60))).catch((err) => {
            handleListenerError(err, OperationType.LIST, 'users');
            return null;
          }),
        ]);
        if (!active) return;
        if (settingsSnap && settingsSnap.exists()) {
          setAppSettings(settingsSnap.data() as AppSettings);
        }
        if (clubsSnap) {
          setClubs(clubsSnap.docs.map((d) => d.data() as Club));
        }
        if (eventsSnap) {
          setPublishedEvents(eventsSnap.docs.map((d) => d.data() as ClubEvent));
        }
        if (usersSnap) {
          setUsers(usersSnap.docs.map((d) => d.data() as UserProfile));
        }
      } catch (err) {
        handleListenerError(err, OperationType.LIST, 'sessionBootstrap');
      }
    })();

    return () => {
      active = false;
      unsubs.forEach((u) => u());
    };
  }, [authReady, authUser, isVerifiedAuth, authRefreshTick]);

  // Tab-scoped live listeners (attached ONLY while the active tab requires those collections)
  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedAuth) return;
    const uid = authUser.uid;
    const unsubs: (() => void)[] = [];

    if (tab === 'profile' || !me) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'userPhotos'), where('userId', '==', uid), limit(10)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as UserPhoto)
              .sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : a.order - b.order));
            setMyPhotos(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'userPhotos')
        )
      );
    }

    if (tab === 'swipe' || tab === 'matches') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'swipes'), where('fromUid', '==', uid), limit(120)),
          (snap) => setMySwipes(snap.docs.map((d) => d.data() as Swipe)),
          (err) => handleListenerError(err, OperationType.LIST, 'swipes')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'swipes'), where('toUid', '==', uid), limit(120)),
          (snap) =>
            setIncomingLikes(
              snap.docs.map((d) => d.data() as Swipe).filter((s) => s.direction === 'like')
            ),
          (err) => handleListenerError(err, OperationType.LIST, 'swipes/incoming')
        )
      );
    }

    if (bookTableModalOpen || tab === 'home') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'tableHolds'), where('status', '==', 'active'), limit(80)),
          (snap) => setTableHolds(snap.docs.map((d) => d.data() as TableHold)),
          (err) => handleListenerError(err, OperationType.LIST, 'tableHolds/active')
        )
      );
    }

    if (tab === 'home' || tab === 'matches') {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'guestListRequests'),
            where('participants', 'array-contains', uid),
            limit(25)
          ),
          (snap) => setMyGuestListRequests(snap.docs.map((d) => d.data() as GuestListRequest)),
          (err) => handleListenerError(err, OperationType.LIST, 'guestListRequests')
        )
      );
    }

    if (tab === 'home' || tab === 'matches' || tab === 'networks' || tab === 'profile') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crowdBookings'), where('participantUids', 'array-contains', uid), limit(30)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as CrowdBooking)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setMyCrowdBookings(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crowdBookings/mine')
        )
      );
    }

    if (tab === 'networks' || tab === 'profile') {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'networks'), where('status', '==', 'active'), limit(150)),
          (snap) => setNetworks(snap.docs.map((d) => d.data() as Network)),
          (err) => handleListenerError(err, OperationType.LIST, 'networks')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crews'), where('status', '==', 'active'), limit(60)),
          (snap) => setCrews(snap.docs.map((d) => d.data() as Crew)),
          (err) => handleListenerError(err, OperationType.LIST, 'crews')
        )
      );

      const followBuckets: Record<'out' | 'in', FollowRecord[]> = { out: [], in: [] };
      const flushFollows = () => {
        const merged = new Map<string, FollowRecord>();
        [...followBuckets.out, ...followBuckets.in].forEach((f) => merged.set(f.id, f));
        setFollows(Array.from(merged.values()));
      };
      unsubs.push(
        onSnapshot(
          query(collection(db, 'follows'), where('followerUid', '==', uid), limit(60)),
          (snap) => {
            followBuckets.out = snap.docs.map((d) => d.data() as FollowRecord);
            flushFollows();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'follows/out')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'follows'), where('targetOwnerUid', '==', uid), limit(60)),
          (snap) => {
            followBuckets.in = snap.docs.map((d) => d.data() as FollowRecord);
            flushFollows();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'follows/in')
        )
      );

      const netMemBuckets: Record<'mine' | 'owned', NetworkMember[]> = { mine: [], owned: [] };
      const flushNetMembers = () => {
        const merged = new Map<string, NetworkMember>();
        [...netMemBuckets.mine, ...netMemBuckets.owned].forEach((m) => merged.set(m.id, m));
        setOwnNetworkMembers(Array.from(merged.values()));
      };
      unsubs.push(
        onSnapshot(
          query(collection(db, 'networkMembers'), where('userUid', '==', uid), limit(50)),
          (snap) => {
            netMemBuckets.mine = snap.docs.map((d) => d.data() as NetworkMember);
            flushNetMembers();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'networkMembers/mine')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'networkMembers'), where('ownerUid', '==', uid), limit(60)),
          (snap) => {
            netMemBuckets.owned = snap.docs.map((d) => d.data() as NetworkMember);
            flushNetMembers();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'networkMembers/owned')
        )
      );

      const crewMemBuckets: Record<'mine' | 'owned', CrewMember[]> = { mine: [], owned: [] };
      const flushCrewMembers = () => {
        const merged = new Map<string, CrewMember>();
        [...crewMemBuckets.mine, ...crewMemBuckets.owned].forEach((m) => merged.set(m.id, m));
        setOwnCrewMembers(Array.from(merged.values()));
      };
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crewMembers'), where('userUid', '==', uid), limit(50)),
          (snap) => {
            crewMemBuckets.mine = snap.docs.map((d) => d.data() as CrewMember);
            flushCrewMembers();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crewMembers/mine')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crewMembers'), where('ownerUid', '==', uid), limit(60)),
          (snap) => {
            crewMemBuckets.owned = snap.docs.map((d) => d.data() as CrewMember);
            flushCrewMembers();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crewMembers/owned')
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
          query(collection(db, 'joinRequests'), where('applicantUid', '==', uid), limit(30)),
          (snap) => {
            reqBuckets.app = snap.docs.map((d) => d.data() as JoinRequest);
            flushRequests();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'joinRequests/applicant')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'joinRequests'), where('ownerUid', '==', uid), limit(30)),
          (snap) => {
            reqBuckets.own = snap.docs.map((d) => d.data() as JoinRequest);
            flushRequests();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'joinRequests/owner')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'joinRequests'), where('reviewerUids', 'array-contains', uid), limit(30)),
          (snap) => {
            reqBuckets.rev = snap.docs.map((d) => d.data() as JoinRequest);
            flushRequests();
          },
          (err) => handleListenerError(err, OperationType.LIST, 'joinRequests/reviewer')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'crowdSubmissions'), where('sourcePromoterUid', '==', uid), limit(30)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as CrowdSubmission)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setMyCrowdSubmissions(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crowdSubmissions/mine')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'bookingEarnings'), where('participantUids', 'array-contains', uid), limit(30)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BookingEarning)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setMyEarnings(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'bookingEarnings/mine')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'bookingDisputes'), where('participantUids', 'array-contains', uid), limit(30)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BookingDispute)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setMyDisputes(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'bookingDisputes/mine')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'staffFeedback'), where('targetPromoterUid', '==', uid), limit(30)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as StaffFeedback)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setMyStaffFeedbacks(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'staffFeedback/mine')
        )
      );
    }

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, isVerifiedAuth, tab, Boolean(me), authRefreshTick, bookTableModalOpen]);

  // Background check for TONIGHT PLUS expiry downgrade & server payment reconciliation
  useEffect(() => {
    if (!me) return;
    void reconcileUserSubscriptionsAndPayments(me, mySubscription, membershipPlanConfig);
  }, [me?.uid, mySubscription?.status, mySubscription?.currentPeriodEndMs]);

  // Scoped detail-view member listeners: load approved members ONLY for the actively viewed Network or Crew
  const activeDetailNetworkId = useMemo(() => {
    if (tab !== 'networks') return null;
    if (selectedNetworkId) return selectedNetworkId;
    if (selectedCrewId) {
      return crews.find((c) => c.id === selectedCrewId)?.networkId || null;
    }
    return null;
  }, [tab, selectedNetworkId, selectedCrewId, crews]);

  useEffect(() => {
    if (
      !authReady ||
      !authUser ||
      !isVerifiedAuth ||
      tab !== 'networks' ||
      (!activeDetailNetworkId && !selectedCrewId)
    ) {
      setDetailNetworkMembers([]);
      setDetailCrewMembers([]);
      return;
    }

    const unsubs: (() => void)[] = [];
    if (activeDetailNetworkId) {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'networkMembers'),
            where('networkId', '==', activeDetailNetworkId),
            limit(300)
          ),
          (snap) => setDetailNetworkMembers(snap.docs.map((d) => d.data() as NetworkMember)),
          (err) => handleListenerError(err, OperationType.LIST, 'networkMembers/detail')
        )
      );
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'crewMembers'),
            where('networkId', '==', activeDetailNetworkId),
            limit(150)
          ),
          (snap) => setDetailCrewMembers(snap.docs.map((d) => d.data() as CrewMember)),
          (err) => handleListenerError(err, OperationType.LIST, 'crewMembers/detail')
        )
      );
    } else if (selectedCrewId) {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'crewMembers'),
            where('crewId', '==', selectedCrewId),
            limit(150)
          ),
          (snap) => setDetailCrewMembers(snap.docs.map((d) => d.data() as CrewMember)),
          (err) => handleListenerError(err, OperationType.LIST, 'crewMembers/detailCrew')
        )
      );
    }

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, tab, activeDetailNetworkId, selectedCrewId]);

  const networkMembers = useMemo(() => {
    if (detailNetworkMembers.length === 0) return ownNetworkMembers;
    const merged = new Map<string, NetworkMember>();
    ownNetworkMembers.forEach((m) => merged.set(m.id, m));
    detailNetworkMembers.forEach((m) => merged.set(m.id, m));
    return Array.from(merged.values());
  }, [ownNetworkMembers, detailNetworkMembers]);

  const crewMembers = useMemo(() => {
    if (detailCrewMembers.length === 0) return ownCrewMembers;
    const merged = new Map<string, CrewMember>();
    ownCrewMembers.forEach((m) => merged.set(m.id, m));
    detailCrewMembers.forEach((m) => merged.set(m.id, m));
    return Array.from(merged.values());
  }, [ownCrewMembers, detailCrewMembers]);

  // Admin / Promoter scoped listeners (attached ONLY when Admin OS tab is open, bounded with limit())
  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedAuth || tab !== 'admin') return;
    if (!isAdmin && !isPromoter) return;

    const unsubs: (() => void)[] = [];

    if (isAdmin) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'users'), limit(120)),
          (snap) => setAdminUsers(snap.docs.map((d) => d.data() as UserProfile)),
          (err) => handleListenerError(err, OperationType.LIST, 'users/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'userPrivate'), limit(120)),
          (snap) => {
            const map: Record<string, UserPrivate> = {};
            snap.docs.forEach((d) => {
              const data = d.data() as UserPrivate;
              map[data.uid] = data;
            });
            setAdminPrivateById(map);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'userPrivate/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'clubs'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as Club);
            setAdminClubs(list);
            setClubs(list.filter((c) => c.isActive));
          },
          (err) => handleListenerError(err, OperationType.LIST, 'clubs/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'matches'), limit(100)),
          (snap) => setAdminMatches(snap.docs.map((d) => d.data() as MatchRecord)),
          (err) => handleListenerError(err, OperationType.LIST, 'matches/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'guestListRequests'), limit(100)),
          (snap) => setAdminGuestListRequests(snap.docs.map((d) => d.data() as GuestListRequest)),
          (err) => handleListenerError(err, OperationType.LIST, 'guestListRequests/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'referrals'), limit(100)),
          (snap) => setAdminReferrals(snap.docs.map((d) => d.data() as ReferralRecord)),
          (err) => handleListenerError(err, OperationType.LIST, 'referrals/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'reports'), limit(100)),
          (snap) => setAdminReports(snap.docs.map((d) => d.data() as SafetyReport)),
          (err) => handleListenerError(err, OperationType.LIST, 'reports/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'events'), limit(100)),
          (snap) => {
            const list = snap.docs.map((d) => d.data() as ClubEvent);
            setAdminEvents(list);
            setPublishedEvents(list.filter((e) => e.isPublished));
          },
          (err) => handleListenerError(err, OperationType.LIST, 'events/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'promoters'), limit(100)),
          (snap) => setAdminPromoters(snap.docs.map((d) => d.data() as PromoterRole)),
          (err) => handleListenerError(err, OperationType.LIST, 'promoters/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'admins'), limit(60)),
          (snap) => setAdminRoles(snap.docs.map((d) => d.data() as AdminRole)),
          (err) => handleListenerError(err, OperationType.LIST, 'admins/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'adminLogs'), limit(80)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as AdminLog)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminLogs(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'adminLogs/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'networks'), limit(120)),
          (snap) => setAdminNetworks(snap.docs.map((d) => d.data() as Network)),
          (err) => handleListenerError(err, OperationType.LIST, 'networks/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crews'), limit(120)),
          (snap) => setAdminCrews(snap.docs.map((d) => d.data() as Crew)),
          (err) => handleListenerError(err, OperationType.LIST, 'crews/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'joinRequests'), limit(100)),
          (snap) => setAdminJoinRequests(snap.docs.map((d) => d.data() as JoinRequest)),
          (err) => handleListenerError(err, OperationType.LIST, 'joinRequests/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'userBlocks'), limit(100)),
          (snap) => setAdminUserBlocks(snap.docs.map((d) => d.data() as UserBlockRecord)),
          (err) => handleListenerError(err, OperationType.LIST, 'userBlocks/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'networkMembers'), limit(120)),
          (snap) => setAdminNetworkMembers(snap.docs.map((d) => d.data() as NetworkMember)),
          (err) => handleListenerError(err, OperationType.LIST, 'networkMembers/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crewMembers'), limit(120)),
          (snap) => setAdminCrewMembers(snap.docs.map((d) => d.data() as CrewMember)),
          (err) => handleListenerError(err, OperationType.LIST, 'crewMembers/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'follows'), limit(120)),
          (snap) => setAdminFollows(snap.docs.map((d) => d.data() as FollowRecord)),
          (err) => handleListenerError(err, OperationType.LIST, 'follows/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'staff'), limit(80)),
          (snap) => setAdminStaffRoles(snap.docs.map((d) => d.data() as StaffRole)),
          (err) => handleListenerError(err, OperationType.LIST, 'staff/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crowdSubmissions'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as CrowdSubmission)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminCrowdSubmissions(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crowdSubmissions/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crowdBookings'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as CrowdBooking)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminCrowdBookings(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crowdBookings/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'bookingEarnings'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BookingEarning)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminBookingEarnings(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'bookingEarnings/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'bookingDisputes'), limit(80)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BookingDispute)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminBookingDisputes(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'bookingDisputes/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'staffFeedback'), limit(80)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as StaffFeedback)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminStaffFeedbacks(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'staffFeedback/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'assignmentHistory'), limit(80)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as AssignmentHistoryRecord)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminAssignmentHistory(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'assignmentHistory/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'businessAuditLogs'), limit(80)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as BusinessAuditLog)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminBusinessAuditLogs(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'businessAuditLogs/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'userSubscriptions'), limit(120)),
          (snap) => setAdminUserSubscriptions(snap.docs.map((d) => d.data() as UserSubscription)),
          (err) => handleListenerError(err, OperationType.LIST, 'userSubscriptions/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'tableBookings'), limit(120)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as TableBooking)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminTableBookings(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'tableBookings/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'paymentTransactions'), limit(150)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as PaymentTransaction)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminPaymentTransactions(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'paymentTransactions/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'tableRefunds'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as TableRefundRecord)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminTableRefunds(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'tableRefunds/admin')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'firstMoveLedger'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as FirstMoveCreditLedgerEntry)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminFirstMoveLedger(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'firstMoveLedger/admin')
        )
      );
    } else if (isPromoter) {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'guestListRequests'),
            where('promoterUid', '==', authUser.uid),
            limit(80)
          ),
          (snap) => setAdminGuestListRequests(snap.docs.map((d) => d.data() as GuestListRequest)),
          (err) => handleListenerError(err, OperationType.LIST, 'guestListRequests/promoter')
        )
      );
      unsubs.push(
        onSnapshot(
          query(collection(db, 'referrals'), where('promoterUid', '==', authUser.uid), limit(80)),
          (snap) => setAdminReferrals(snap.docs.map((d) => d.data() as ReferralRecord)),
          (err) => handleListenerError(err, OperationType.LIST, 'referrals/promoter')
        )
      );
    }

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, isVerifiedAuth, isAdmin, isPromoter, tab]);

  // Scoped Open Assignment Pool for Promoters + Scanner Bookings when Staff/Admin opens Gate Scanner
  useEffect(() => {
    if (!authReady || !authUser || !isVerifiedAuth) return;
    const unsubs: (() => void)[] = [];

    if (isPromoter && (tab === 'networks' || tab === 'profile')) {
      unsubs.push(
        onSnapshot(
          query(
            collection(db, 'crowdBookings'),
            where('assignmentStatus', 'in', [
              'unassigned',
              'offered',
              'rejected_rerouting',
              'expired_rerouting',
              'unavailable_reopened',
            ]),
            limit(30)
          ),
          (snap) => setOpenPoolBookings(snap.docs.map((d) => d.data() as CrowdBooking)),
          (err) => handleListenerError(err, OperationType.LIST, 'crowdBookings/openPool')
        )
      );
    } else {
      setOpenPoolBookings([]);
    }

    if (tab === 'scanner' && (isAdmin || isStaff)) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'crowdBookings'), limit(100)),
          (snap) => {
            const list = snap.docs
              .map((d) => d.data() as CrowdBooking)
              .sort((a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0));
            setAdminCrowdBookings(list);
          },
          (err) => handleListenerError(err, OperationType.LIST, 'crowdBookings/scanner')
        )
      );
    }

    return () => unsubs.forEach((u) => u());
  }, [authReady, authUser, isVerifiedAuth, isPromoter, isAdmin, isStaff, tab]);

  // Automatic backfill of permanent TONIGHT ID for existing user profiles
  useEffect(() => {
    if (me && !me.tonightId) {
      void ensureUserHasTonightId(me);
    }
  }, [me]);

  // Resolve preserved deep link (?profile=TON-..., ?network=NET-..., ?crew=CREW-...) after sign-in / registration
  useEffect(() => {
    if (!me || !pendingDeepLink) return;
    let cancelled = false;

    const resolveLink = async () => {
      if (pendingDeepLink.type === 'profile') {
        let targetUser =
          me.tonightId === pendingDeepLink.code
            ? me
            : users.find((u) => (u.tonightId || '').toUpperCase() === pendingDeepLink.code) || null;
        if (!targetUser) {
          const resolved = await resolveEntityByCode(pendingDeepLink.code);
          if (resolved?.kind === 'user' && resolved.user) {
            targetUser = resolved.user;
            setUsers((prev) =>
              prev.some((u) => u.uid === targetUser!.uid) ? prev : [...prev, targetUser!]
            );
          }
        }
        if (!cancelled && targetUser) {
          setViewedUserProfile(targetUser);
          setPendingDeepLink(null);
          window.history.replaceState({}, '', window.location.pathname);
        }
      } else if (pendingDeepLink.type === 'network') {
        let targetNet =
          networks.find((n) => n.netId.toUpperCase() === pendingDeepLink.code) || null;
        if (!targetNet) {
          const resolved = await resolveEntityByCode(pendingDeepLink.code);
          if (resolved?.kind === 'network' && resolved.network) {
            targetNet = resolved.network;
            setNetworks((prev) =>
              prev.some((n) => n.id === targetNet!.id) ? prev : [...prev, targetNet!]
            );
          }
        }
        if (!cancelled && targetNet) {
          setTab('networks');
          setSelectedCrewId(null);
          setSelectedNetworkId(targetNet.id);
          setPendingDeepLink(null);
          window.history.replaceState({}, '', window.location.pathname);
        }
      } else if (pendingDeepLink.type === 'crew') {
        let targetCrew =
          crews.find((c) => c.crewId.toUpperCase() === pendingDeepLink.code) || null;
        if (!targetCrew) {
          const resolved = await resolveEntityByCode(pendingDeepLink.code);
          if (resolved?.kind === 'crew' && resolved.crew) {
            targetCrew = resolved.crew;
            setCrews((prev) =>
              prev.some((c) => c.id === targetCrew!.id) ? prev : [...prev, targetCrew!]
            );
          }
        }
        if (!cancelled && targetCrew) {
          setTab('networks');
          setSelectedNetworkId(null);
          setSelectedCrewId(targetCrew.id);
          setPendingDeepLink(null);
          window.history.replaceState({}, '', window.location.pathname);
        }
      }
    };

    void resolveLink();
    return () => {
      cancelled = true;
    };
  }, [me, pendingDeepLink, users, networks, crews]);

  // Periodically check 24-hour match expiry
  useEffect(() => {
    if (myMatches.length === 0) return;
    const id = window.setInterval(() => {
      expireStaleMatches(myMatches);
    }, 60000);
    return () => window.clearInterval(id);
  }, [myMatches]);

  // Periodically delete expired 24-hour MY CROWD groups & temporary chats and clear stale active chat pointers
  const triggerTemporaryExpirySweep = useCallback(() => {
    if (!authUser) return;
    void deleteExpiredTemporaryRecords(authUser.uid, temporaryGroups, temporaryChats);
  }, [authUser, temporaryGroups, temporaryChats]);

  useEffect(() => {
    if (!authUser) return;
    if (temporaryGroups.length === 0 && temporaryChats.length === 0) return;
    void deleteExpiredTemporaryRecords(authUser.uid, temporaryGroups, temporaryChats);
    const id = window.setInterval(() => {
      void deleteExpiredTemporaryRecords(authUser.uid, temporaryGroups, temporaryChats);
    }, 60000);
    return () => window.clearInterval(id);
  }, [authUser, temporaryGroups, temporaryChats]);

  useEffect(() => {
    if (!activeTempChatId) return;
    const target = temporaryChats.find((c) => c.id === activeTempChatId);
    if (target && isTemporaryExpired(target)) {
      setActiveTempChatId(null);
      setExpiredNotice('Your active conversation expired and was removed.');
    }
  }, [activeTempChatId, temporaryChats]);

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

  const isPlusUser = useMemo(
    () => isSubscriptionPlusActive(mySubscription, nowMs),
    [mySubscription, nowMs]
  );

  const usersById = useMemo(() => {
    const map: Record<string, UserProfile> = {};
    users.forEach((u) => {
      map[u.uid] = u;
    });
    if (me) map[me.uid] = me;
    return map;
  }, [users, me]);

  const compatibleIncomingLikes = useMemo(() => {
    if (!me) return [];
    return incomingLikes.filter((s) => {
      const sender = usersById[s.fromUid];
      return Boolean(sender) && isDiscoveryGenderCompatible(me.gender, sender.gender);
    });
  }, [incomingLikes, me, usersById]);

  const incomingLikeUids = useMemo(
    () => new Set(compatibleIncomingLikes.map((s) => s.fromUid)),
    [compatibleIncomingLikes]
  );

  const recommendations = useMemo(() => {
    if (!me) return [];
    return rankDiscoveryProfiles(me, myPrivate, users, mySwipes, activeMatches, {
      incomingLikeUids,
      filters: advancedFilters,
      isPlusActive: isPlusUser,
    });
  }, [me, myPrivate, users, mySwipes, activeMatches, incomingLikeUids, advancedFilters, isPlusUser]);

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
    const networkReqCount = joinRequests.filter(
      (r) =>
        r.status === 'pending' &&
        !blockedUids.has(r.applicantUid) &&
        (r.ownerUid === me.uid || (r.targetType === 'crew' && myAdminCrewIds.has(r.targetId)))
    ).length;
    const crowdInviteCount = filterActiveTemporaryGroups(temporaryGroups, blockedUids).filter((g) =>
      g.members.some((m) => m.uid === me.uid && m.status === 'pending')
    ).length;
    const tempChatReqCount = filterActiveTemporaryChats(temporaryChats, me.uid, blockedUids).filter(
      (c) => c.status === 'pending' && c.recipientUid === me.uid
    ).length;
    return networkReqCount + crowdInviteCount + tempChatReqCount;
  }, [me, crews, joinRequests, blockedUids, temporaryGroups, temporaryChats]);

  const combinedBookings = useMemo(() => {
    const map = new Map<string, CrowdBooking>();
    myCrowdBookings.forEach((b) => map.set(b.id, b));
    openPoolBookings.forEach((b) => map.set(b.id, b));
    return Array.from(map.values()).sort(
      (a, b) => (b.createdAt?.toMillis() || 0) - (a.createdAt?.toMillis() || 0)
    );
  }, [myCrowdBookings, openPoolBookings]);

  const unreadNotifCount = notifications.filter((n) => !n.read).length;
  const brandName = appSettings?.appName || DEFAULT_APP_SETTINGS.appName;
  const brandLogo = getSafeImageSrc(appSettings?.appLogoUrl, TONIGHT_LOGO_IMAGE);
  const accentColor = appSettings?.accentColor || DEFAULT_APP_SETTINGS.accentColor;

  const handleNavigate = (nextTab: AppTab) => {
    if (nextTab === 'admin') {
      if (!isAdmin && !isPromoter) return;
      if (isAdmin && !adminSessionToken) {
        setHiddenAdminOpen(true);
        return;
      }
    }
    if (nextTab !== 'networks') {
      setNetworkSearchModalOpen(false);
    }
    setTab(nextTab);
  };

  const handleNotificationNavigation = (n: AppNotification) => {
    if (
      n.type === 'match' ||
      n.type === 'destination' ||
      n.type === 'confirmation' ||
      n.type === 'expiry' ||
      n.type === 'guest_list' ||
      n.type === 'booking_qr'
    ) {
      setTab('matches');
    } else if (n.type === 'crowd_submission') {
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(null);
      setNetworksSubTab('crowd_hub');
    } else if (n.type === 'assignment') {
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(null);
      setNetworksSubTab('assignments');
    } else if (n.type === 'payout' || n.type === 'dispute' || n.type === 'feedback') {
      setTab('profile');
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
      } else if (n.relatedId) {
        void getDoc(doc(db, 'users', n.relatedId))
          .then((snap) => {
            if (snap.exists()) {
              setViewedUserProfile(snap.data() as UserProfile);
            } else {
              setTab('networks');
            }
          })
          .catch(() => setTab('networks'));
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
    } else if (n.type === 'crowd_invite' || n.type === 'crowd_invite_accepted') {
      const targetGroup = temporaryGroups.find((g) => g.id === n.relatedId);
      if (!targetGroup || isTemporaryExpired(targetGroup)) {
        setExpiredNotice('This MY CROWD group has expired and is no longer active.');
        triggerTemporaryExpirySweep();
        return;
      }
      setExpiredNotice('');
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(null);
      setNetworksSubTab('my_crowd');
    } else if (
      n.type === 'temp_chat_request' ||
      n.type === 'temp_chat_accepted' ||
      n.type === 'temp_chat_message'
    ) {
      const targetChat = temporaryChats.find((c) => c.id === n.relatedId);
      if (!targetChat || isTemporaryExpired(targetChat)) {
        setActiveTempChatId(null);
        setExpiredNotice('This conversation has expired and is no longer available.');
        triggerTemporaryExpirySweep();
        return;
      }
      setExpiredNotice('');
      setTab('networks');
      setSelectedNetworkId(null);
      setSelectedCrewId(null);
      setActiveTempChatId(targetChat.id);
      setNetworksSubTab('chats');
    } else if (n.type === 'first_move') {
      setTab('matches');
    } else if (n.type === 'table_booking' || n.type === 'refund' || n.type === 'subscription') {
      setTab('profile');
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

    // 2. Unauthenticated or unverified email user
    if (!authUser || !isVerifiedAuth) {
      return (
        <AuthScreen
          unverifiedUser={authUser && !isVerifiedAuth ? authUser : null}
          referralCode={referralInput}
          onReferralChange={setReferralInput}
          onVerifiedRefresh={() => {
            setAuthUser(auth.currentUser);
            setAuthRefreshTick((t) => t + 1);
          }}
          onLogoTrigger={handleLogoTrigger}
        />
      );
    }

    // 3. Loading Profile
    if (profileLoading || loadedProfileUid !== authUser.uid) {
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

    if (profileLoadError && !me) {
      return (
        <div className="min-h-screen bg-[#06050A] flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-amber-500/30 p-7 text-center space-y-4">
            <img
              src={brandLogo}
              alt={`${brandName} logo`}
              className="w-11 h-11 object-contain drop-shadow-[0_0_16px_rgba(168,85,247,0.75)] mx-auto"
            />
            <h2 className="text-xl font-display font-bold text-white">
              Unable to Load Profile
            </h2>
            <p className="text-xs text-zinc-300 leading-relaxed">{profileLoadError}</p>
            {quotaReached && (
              <p className="text-[11px] text-amber-300 leading-relaxed">
                Free-tier daily quota resets at midnight Pacific. You can upgrade your Firestore database plan in the{' '}
                <a
                  href={FIRESTORE_QUOTA_UPGRADE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline font-semibold text-[#FACC15]"
                >
                  Firebase Console
                </a>
                .
              </p>
            )}
            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  clearQuotaExceeded();
                  setAuthRefreshTick((t) => t + 1);
                }}
                className="flex-1 min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold cursor-pointer"
              >
                Retry Loading Profile
              </button>
              <button
                type="button"
                onClick={() => signOut(auth)}
                className="flex-1 min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 text-zinc-200 text-xs font-semibold cursor-pointer"
              >
                Switch Account
              </button>
            </div>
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
              networkMembers={adminNetworkMembers}
              crewMembers={adminCrewMembers}
              follows={adminFollows}
              joinRequests={adminJoinRequests}
              userBlocks={adminUserBlocks}
              staffRoles={adminStaffRoles}
              crowdSubmissions={adminCrowdSubmissions}
              crowdBookings={adminCrowdBookings}
              bookingEarnings={adminBookingEarnings}
              bookingDisputes={adminBookingDisputes}
              staffFeedbacks={adminStaffFeedbacks}
              assignmentHistory={adminAssignmentHistory}
              businessAuditLogs={adminBusinessAuditLogs}
              membershipPlanConfig={membershipPlanConfig}
              userSubscriptions={adminUserSubscriptions}
              clubPaymentConfigs={clubPaymentConfigs}
              tableCategories={tableCategories}
              tableBookings={adminTableBookings}
              paymentTransactions={adminPaymentTransactions}
              tableRefunds={adminTableRefunds}
              firstMoveLedger={adminFirstMoveLedger}
              settings={appSettings}
              onRequestPasscodeUnlock={() => setHiddenAdminOpen(true)}
              onOpenScanner={() => setTab('scanner')}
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
      { id: 'networks', label: 'Network', icon: Globe },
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
                const active = tab === item.id || (item.id === 'home' && tab === 'clubs');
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

              {(isStaff || isAdmin) && (
                <button
                  type="button"
                  onClick={() => handleNavigate('scanner')}
                  className={`w-full min-h-[44px] px-4 rounded-2xl text-sm font-semibold flex items-center gap-3 transition-colors cursor-pointer mt-2 ${
                    tab === 'scanner'
                      ? 'bg-emerald-600 text-white'
                      : 'text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20'
                  }`}
                >
                  <QrCode className="w-4 h-4" />
                  <span>Gate Scanner</span>
                </button>
              )}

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

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="flex-1 min-h-[44px] px-4 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-200 flex items-center justify-between cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Bell className="w-4 h-4 text-violet-400" />
                  <span>Notifications</span>
                </span>
                {unreadNotifCount > 0 && (
                  <span className="font-mono-tabular text-violet-300">{unreadNotifCount}</span>
                )}
              </button>
              {tab === 'networks' && (
                <button
                  type="button"
                  onClick={() => setNetworkSearchModalOpen(true)}
                  className="w-11 h-11 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-[#FACC15] flex items-center justify-center cursor-pointer shrink-0"
                  aria-label="Search Networks & IDs"
                  title="Search TONIGHT IDs & Networks"
                >
                  <Search className="w-4 h-4" />
                </button>
              )}
            </div>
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
              {tab === 'networks' && (
                <button
                  type="button"
                  onClick={() => setNetworkSearchModalOpen(true)}
                  className="w-11 h-11 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-[#FACC15] flex items-center justify-center cursor-pointer"
                  aria-label="Search Networks & IDs"
                >
                  <Search className="w-5 h-5" />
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
            {quotaReached && (
              <div className="mb-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-200">
                <span>
                  Firestore daily free-tier read quota was temporarily reached. Limits reset at midnight Pacific, or upgrade billing in{' '}
                  <a
                    href={FIRESTORE_QUOTA_UPGRADE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold text-[#FACC15]"
                  >
                    Firebase Console
                  </a>
                  .
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearQuotaExceeded();
                    setAuthRefreshTick((t) => t + 1);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer shrink-0 self-start sm:self-auto"
                >
                  Retry Sync
                </button>
              </div>
            )}

            {expiredNotice && (
              <div className="mb-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 px-4 py-3 flex items-center justify-between gap-3 text-xs text-amber-200">
                <span>{expiredNotice}</span>
                <button
                  type="button"
                  onClick={() => setExpiredNotice('')}
                  className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-white font-semibold cursor-pointer shrink-0"
                >
                  Dismiss
                </button>
              </div>
            )}

            {tab === 'home' && (
              <HomeView
                me={me}
                settings={appSettings}
                clubs={clubs}
                events={publishedEvents}
                users={users}
                activeMatches={activeMatches}
                recommendations={recommendations}
                myBookings={combinedBookings}
                clubPaymentConfigs={clubPaymentConfigs}
                tableCategories={tableCategories}
                isPlusUser={isPlusUser}
                plusPriceInr={membershipPlanConfig.plusPriceInr}
                onNavigate={handleNavigate}
                onSelectClub={(club) => updateUserDestination(me.uid, club)}
                onOpenBookTable={(clubId) => {
                  setBookTableInitialClubId(clubId || null);
                  setBookTableModalOpen(true);
                }}
                onOpenPlusModal={() => setPlusModalOpen(true)}
              />
            )}

            {tab === 'swipe' && (
              <SwipeView
                me={me}
                myPrivate={myPrivate}
                profiles={recommendations}
                mySwipes={mySwipes}
                activeMatches={activeMatches}
                incomingLikes={compatibleIncomingLikes}
                allUsersById={usersById}
                activeMatchCount={activeMatches.length}
                maxActiveMatches={appSettings?.maxActiveMatches || 5}
                settings={appSettings}
                planConfig={membershipPlanConfig}
                mySubscription={mySubscription}
                outgoingFirstMoves={firstMoveRequests.filter((r) => r.senderUid === me.uid)}
                advancedFilters={advancedFilters}
                onChangeAdvancedFilters={setAdvancedFilters}
                onOpenPlusModal={() => setPlusModalOpen(true)}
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
                onBack={() => setTab('home')}
                onOpenBookTable={(clubId) => {
                  setBookTableInitialClubId(clubId);
                  setBookTableModalOpen(true);
                }}
              />
            )}

            {tab === 'matches' && (
              <MatchesView
                me={me}
                clubs={clubs}
                events={publishedEvents}
                myBookings={combinedBookings}
                usersById={usersById}
                activeMatches={activeMatches}
                archivedMatches={archivedMatches}
                guestListRequests={myGuestListRequests}
                notifications={notifications}
                settings={appSettings}
                isPlusUser={isPlusUser}
                firstMoveRequests={firstMoveRequests}
                incomingLikes={compatibleIncomingLikes}
                blockedUids={blockedUids}
                onOpenPlusModal={() => setPlusModalOpen(true)}
                onOpenFirstMoveChat={(chatId) => {
                  setTab('networks');
                  setSelectedNetworkId(null);
                  setSelectedCrewId(null);
                  setActiveTempChatId(chatId);
                  setNetworksSubTab('chats');
                }}
              />
            )}

            {tab === 'networks' && (
              <NetworksView
                me={me}
                myPrivate={myPrivate}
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
                promoterRole={promoterRecord}
                clubs={clubs}
                events={publishedEvents}
                crowdSubmissions={myCrowdSubmissions}
                crowdBookings={combinedBookings}
                bookingDisputes={myDisputes}
                temporaryGroups={temporaryGroups}
                temporaryChats={temporaryChats}
                firstMoveRequests={firstMoveRequests}
                activeTempChatId={activeTempChatId}
                onSelectTempChatId={setActiveTempChatId}
                onExpiredTrigger={triggerTemporaryExpirySweep}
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
                searchModalOpen={networkSearchModalOpen}
                onOpenSearchModal={() => setNetworkSearchModalOpen(true)}
                onCloseSearchModal={() => setNetworkSearchModalOpen(false)}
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
                promoterRole={promoterRecord}
                staffRole={myStaffRole}
                myBookings={combinedBookings}
                myEarnings={myEarnings}
                staffFeedbacks={myStaffFeedbacks}
                bookingDisputes={myDisputes}
                settings={appSettings}
                planConfig={membershipPlanConfig}
                mySubscription={mySubscription}
                myTableBookings={myTableBookings}
                myPaymentTransactions={myPaymentTransactions}
                tableCategories={tableCategories}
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
                onOpenUser={(u) => setViewedUserProfile(u)}
                onOpenPlusModal={() => setPlusModalOpen(true)}
                onOpenBookTable={(clubId) => {
                  setBookTableInitialClubId(clubId || null);
                  setBookTableModalOpen(true);
                }}
              />
            )}

            {tab === 'scanner' && (isAdmin || isStaff) && (
              <StaffScannerView
                me={me}
                staffRole={myStaffRole}
                isAdmin={isAdmin}
                clubs={isAdmin ? adminClubs : clubs}
                events={isAdmin ? adminEvents : publishedEvents}
                bookings={adminCrowdBookings}
                onNavigate={handleNavigate}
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
                networkMembers={isAdmin ? adminNetworkMembers : networkMembers}
                crewMembers={isAdmin ? adminCrewMembers : crewMembers}
                follows={isAdmin ? adminFollows : follows}
                joinRequests={isAdmin ? adminJoinRequests : joinRequests}
                userBlocks={isAdmin ? adminUserBlocks : userBlocks}
                staffRoles={adminStaffRoles}
                crowdSubmissions={isAdmin ? adminCrowdSubmissions : myCrowdSubmissions}
                crowdBookings={isAdmin ? adminCrowdBookings : combinedBookings}
                bookingEarnings={isAdmin ? adminBookingEarnings : myEarnings}
                bookingDisputes={isAdmin ? adminBookingDisputes : myDisputes}
                staffFeedbacks={isAdmin ? adminStaffFeedbacks : myStaffFeedbacks}
                assignmentHistory={adminAssignmentHistory}
                businessAuditLogs={adminBusinessAuditLogs}
                membershipPlanConfig={membershipPlanConfig}
                userSubscriptions={adminUserSubscriptions}
                clubPaymentConfigs={clubPaymentConfigs}
                tableCategories={tableCategories}
                tableBookings={adminTableBookings}
                paymentTransactions={adminPaymentTransactions}
                tableRefunds={adminTableRefunds}
                firstMoveLedger={adminFirstMoveLedger}
                settings={appSettings}
                onRequestPasscodeUnlock={() => setHiddenAdminOpen(true)}
                onOpenScanner={() => setTab('scanner')}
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
          <div className="max-w-md mx-auto h-16 rounded-3xl bg-[#120E1D]/90 backdrop-blur-xl border border-violet-500/25 grid grid-cols-5 items-center px-1 shadow-2xl pointer-events-auto">
            {navTabs.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id || (item.id === 'home' && tab === 'clubs');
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
          user={viewedUserProfile ? usersById[viewedUserProfile.uid] || viewedUserProfile : null}
          me={me}
          myPrivate={myPrivate}
          allUsersById={usersById}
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

        <TonightPlusModal
          open={plusModalOpen}
          me={me}
          myPrivate={myPrivate}
          planConfig={membershipPlanConfig}
          mySubscription={mySubscription}
          myTransactions={myPaymentTransactions}
          onClose={() => setPlusModalOpen(false)}
        />

        <BookTableModal
          open={bookTableModalOpen}
          me={me}
          myPrivate={myPrivate}
          clubs={clubs}
          clubPaymentConfigs={clubPaymentConfigs}
          tableCategories={tableCategories}
          tableBookings={myTableBookings}
          tableHolds={tableHolds}
          planConfig={membershipPlanConfig}
          initialClubId={bookTableInitialClubId}
          onClose={() => {
            setBookTableModalOpen(false);
            setBookTableInitialClubId(null);
          }}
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
