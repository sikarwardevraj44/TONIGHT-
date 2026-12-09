import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Award,
  Ban,
  Building2,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  Flag,
  Flame,
  Globe,
  ImagePlus,
  KeyRound,
  Lock,
  Megaphone,
  Palette,
  Phone,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  ADMIN_PERMISSION_OPTIONS,
  AdminLog,
  AdminPermission,
  AdminRole,
  AppFeatureFlags,
  AppSettings,
  AssignmentHistoryRecord,
  BookingDispute,
  BookingEarning,
  BusinessAuditLog,
  CLUB_BENEFIT_OPTIONS,
  Club,
  ClubEnergyStatus,
  ClubEvent,
  ClubPaymentConfig,
  Crew,
  CrewMember,
  CrowdBooking,
  CrowdSubmission,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MEMBERSHIP_PLAN_CONFIG,
  FirstMoveCreditLedgerEntry,
  FollowRecord,
  GuestListRequest,
  GuestListStatus,
  JoinRequest,
  MUSIC_GENRE_OPTIONS,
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
  TableBooking,
  TableCategory,
  TableRefundRecord,
  UserBlockRecord,
  UserPrivate,
  UserProfile,
  UserSubscription,
} from '../types';
import { CLUB_DEFAULT_IMAGE, compressImageFile, getSafeImageSrc } from '../lib/imageUtils';
import {
  adminDeleteUserRecord,
  adminRemoveMatch,
  adminResetDiscoverySwipes,
  adminResetSingleMatch,
  adminUpdateReport,
  adminUpdateUserProfile,
  broadcastClubPromotion,
  deleteAdminRole,
  deleteClubById,
  deleteEventById,
  exportGuestListCsv,
  formatPosterDateLabel,
  getLocalDateStr,
  getPosterLifecycleStatus,
  logAdminAction,
  promoterRegisterReferralGuest,
  quickUpdateEvent,
  sortPostersForFeed,
  swapEventOrder,
  updateGlobalAppSettings,
  updateGuestListConfirmation,
  upsertAdminRole,
  upsertClub,
  upsertEvent,
  upsertPromoter,
} from '../lib/nightlifeService';
import {
  adminUpdateCrewStatus,
  adminUpdateNetworkStatus,
  deleteCrewCompletely,
  deleteNetworkCompletely,
  isNetworkVerifiedForHosting,
} from '../lib/networkService';
import { syncCoordinatorDirectoryFromPromoter } from '../lib/businessService';
import { AdminBusinessPanels, AdminBusinessSectionId } from './AdminBusinessPanels';
import { AdminNetworkPromotersPanel } from './AdminNetworkPromotersPanel';
import {
  AdminTableAndFinancePanels,
  AdminTableFinanceSectionId,
} from './AdminTableAndFinancePanels';

interface AdminPortalViewProps {
  me: UserProfile;
  myEmail: string;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  adminRole: AdminRole | null;
  adminSessionToken: string | null;
  promoterRecord: PromoterRole | null;
  users: UserProfile[];
  usersPrivateById: Record<string, UserPrivate>;
  clubs: Club[];
  events: ClubEvent[];
  matches: MatchRecord[];
  guestListRequests: GuestListRequest[];
  referrals: ReferralRecord[];
  reports: SafetyReport[];
  promoters: PromoterRole[];
  admins: AdminRole[];
  adminLogs: AdminLog[];
  networks?: Network[];
  crews?: Crew[];
  networkMembers?: NetworkMember[];
  crewMembers?: CrewMember[];
  follows?: FollowRecord[];
  joinRequests?: JoinRequest[];
  userBlocks?: UserBlockRecord[];
  staffRoles?: StaffRole[];
  crowdSubmissions?: CrowdSubmission[];
  crowdBookings?: CrowdBooking[];
  bookingEarnings?: BookingEarning[];
  bookingDisputes?: BookingDispute[];
  staffFeedbacks?: StaffFeedback[];
  assignmentHistory?: AssignmentHistoryRecord[];
  businessAuditLogs?: BusinessAuditLog[];
  membershipPlanConfig?: MembershipPlanConfig;
  userSubscriptions?: UserSubscription[];
  clubPaymentConfigs?: ClubPaymentConfig[];
  tableCategories?: TableCategory[];
  tableBookings?: TableBooking[];
  paymentTransactions?: PaymentTransaction[];
  tableRefunds?: TableRefundRecord[];
  firstMoveLedger?: FirstMoveCreditLedgerEntry[];
  settings: AppSettings | null;
  onRequestPasscodeUnlock: () => void;
  onOpenScanner?: () => void;
}

type AdminSection =
  | 'dashboard'
  | 'table_bookings'
  | 'club_tables_payment'
  | 'memberships_finance'
  | 'crowd_ops'
  | 'staff_scanner'
  | 'settlements'
  | 'disputes'
  | 'clubs'
  | 'events'
  | 'users'
  | 'networks'
  | 'network_promoters'
  | 'matches'
  | 'guestlists'
  | 'promoters'
  | 'content'
  | 'security'
  | 'audit';

export const AdminPortalView: React.FC<AdminPortalViewProps> = ({
  me,
  myEmail,
  isAdmin,
  isSuperAdmin,
  adminRole,
  adminSessionToken,
  promoterRecord,
  users,
  usersPrivateById,
  clubs,
  events,
  matches,
  guestListRequests,
  referrals,
  reports,
  promoters,
  admins,
  adminLogs,
  networks = [],
  crews = [],
  networkMembers = [],
  crewMembers = [],
  follows = [],
  joinRequests = [],
  userBlocks = [],
  staffRoles = [],
  crowdSubmissions = [],
  crowdBookings = [],
  bookingEarnings = [],
  bookingDisputes = [],
  staffFeedbacks = [],
  assignmentHistory = [],
  businessAuditLogs = [],
  membershipPlanConfig,
  userSubscriptions = [],
  clubPaymentConfigs = [],
  tableCategories = [],
  tableBookings = [],
  paymentTransactions = [],
  tableRefunds = [],
  firstMoveLedger = [],
  settings,
  onRequestPasscodeUnlock,
  onOpenScanner,
}) => {
  const isPromoter = Boolean(promoterRecord && promoterRecord.active);

  const hasPerm = (perm: AdminPermission): boolean => {
    if (isSuperAdmin) return true;
    if (!isAdmin) return false;
    return (adminRole?.permissions || []).includes(perm);
  };

  const [section, setSection] = useState<AdminSection>(isAdmin ? 'dashboard' : 'guestlists');
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  // Club Editor State
  const [editingClubId, setEditingClubId] = useState<string | null>(null);
  const [showClubForm, setShowClubForm] = useState(false);
  const [previewClub, setPreviewClub] = useState<Club | null>(null);
  const [clubCustomId, setClubCustomId] = useState('');
  const [clubName, setClubName] = useState('');
  const [clubDesc, setClubDesc] = useState('');
  const [clubCity, setClubCity] = useState('New Delhi');
  const [clubAddress, setClubAddress] = useState('');
  const [clubHours, setClubHours] = useState('9:00 PM - 3:30 AM');
  const [clubContact, setClubContact] = useState('');
  const [clubLogo, setClubLogo] = useState('');
  const [clubCover, setClubCover] = useState('');
  const [clubGallery, setClubGallery] = useState<string[]>([]);
  const [clubGenres, setClubGenres] = useState<string[]>(['Techno', 'House']);
  const [clubVibe, setClubVibe] = useState('High-Energy Electronic');
  const [clubEntry, setClubEntry] = useState('Couples & Girls free via Guest-List before 11:30 PM');
  const [clubDress, setClubDress] = useState('Smart Casual / Club Chic');
  const [clubEnergyLevel, setClubEnergyLevel] = useState(8);
  const [clubEnergyStatus, setClubEnergyStatus] = useState<ClubEnergyStatus>('HOT');
  const [clubHot, setClubHot] = useState(true);
  const [clubPeaking, setClubPeaking] = useState(false);
  const [clubFeatured, setClubFeatured] = useState(true);
  const [clubTrending, setClubTrending] = useState(true);
  const [clubActive, setClubActive] = useState(true);
  const [clubWhatsapp, setClubWhatsapp] = useState('+917456891265');
  const [clubPromoterUid, setClubPromoterUid] = useState('');
  const [clubPromoterCode, setClubPromoterCode] = useState('');
  const [clubBenefits, setClubBenefits] = useState<string[]>(['Couple guest-list entry']);
  const [clubPromoText, setClubPromoText] = useState('');
  const clubLogoInputRef = useRef<HTMLInputElement | null>(null);
  const clubCoverInputRef = useRef<HTMLInputElement | null>(null);
  const clubGalleryInputRef = useRef<HTMLInputElement | null>(null);

  // Event / Daily Poster Editor State
  const [showEventForm, setShowEventForm] = useState(false);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);
  const [evtTitle, setEvtTitle] = useState('');
  const [evtDesc, setEvtDesc] = useState('');
  const [evtClubId, setEvtClubId] = useState('');
  const [evtLocation, setEvtLocation] = useState('');
  const [evtDate, setEvtDate] = useState(() => getLocalDateStr());
  const [evtStartTime, setEvtStartTime] = useState('10:00 PM');
  const [evtVisibleFrom, setEvtVisibleFrom] = useState('');
  const [evtVisibleUntil, setEvtVisibleUntil] = useState(() => getLocalDateStr());
  const [evtPoster, setEvtPoster] = useState('');
  const [evtThumb, setEvtThumb] = useState('');
  const [evtEntryFee, setEvtEntryFee] = useState('Free on guest-list before 11:30 PM');
  const [evtOfferText, setEvtOfferText] = useState('');
  const [evtPublished, setEvtPublished] = useState(true);
  const [evtFeatured, setEvtFeatured] = useState(true);
  const [evtPinned, setEvtPinned] = useState(false);
  const [evtOrder, setEvtOrder] = useState(1);
  const [evtFilter, setEvtFilter] = useState<'all' | 'tonight' | 'upcoming' | 'draft' | 'expired'>('all');
  const evtPosterInputRef = useRef<HTMLInputElement | null>(null);

  // User Filter & Detail/Aura Editor State
  const [userSearch, setUserSearch] = useState('');
  const [userGenderFilter, setUserGenderFilter] = useState('ALL');
  const [userStatusFilter, setUserStatusFilter] = useState('ALL');
  const [inspectUser, setInspectUser] = useState<UserProfile | null>(null);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [editAura, setEditAura] = useState(10);
  const [editBadges, setEditBadges] = useState('');
  const [editCity, setEditCity] = useState('');

  // Guest-List & Networks Admin State
  const [glFilter, setGlFilter] = useState<'ALL' | GuestListStatus>('ALL');
  const [netAdminSearch, setNetAdminSearch] = useState('');
  const [netAdminTab, setNetAdminTab] = useState<'networks' | 'crews' | 'requests' | 'follows' | 'blocks'>('networks');
  const [inspectedNetworkId, setInspectedNetworkId] = useState<string | null>(null);

  // Content & Settings State synced when live settings change
  const [appName, setAppName] = useState(settings?.appName || DEFAULT_APP_SETTINGS.appName);
  const [appLogoUrl, setAppLogoUrl] = useState(settings?.appLogoUrl || '');
  const [accentColor, setAccentColor] = useState(
    settings?.accentColor || DEFAULT_APP_SETTINGS.accentColor
  );
  const [maxActiveMatches, setMaxActiveMatches] = useState(
    settings?.maxActiveMatches || DEFAULT_APP_SETTINGS.maxActiveMatches
  );
  const [matchDurationHours, setMatchDurationHours] = useState(
    settings?.matchDurationHours || DEFAULT_APP_SETTINGS.matchDurationHours
  );
  const [minAge, setMinAge] = useState(settings?.minAge || DEFAULT_APP_SETTINGS.minAge);
  const [ageGateText, setAgeGateText] = useState(
    settings?.ageGateText || DEFAULT_APP_SETTINGS.ageGateText
  );
  const [communityGuidelines, setCommunityGuidelines] = useState(
    settings?.communityGuidelines || DEFAULT_APP_SETTINGS.communityGuidelines
  );
  const [emergencyHelpText, setEmergencyHelpText] = useState(
    settings?.emergencyHelpText || DEFAULT_APP_SETTINGS.emergencyHelpText
  );
  const [whatsappNumber, setWhatsappNumber] = useState(
    settings?.whatsappNumber || DEFAULT_APP_SETTINGS.whatsappNumber
  );
  const [whatsappMessageTemplate, setWhatsappMessageTemplate] = useState(
    settings?.whatsappMessageTemplate || DEFAULT_APP_SETTINGS.whatsappMessageTemplate
  );
  const [heroHeadline, setHeroHeadline] = useState(
    settings?.heroHeadline || DEFAULT_APP_SETTINGS.heroHeadline
  );
  const [heroSubheadline, setHeroSubheadline] = useState(
    settings?.heroSubheadline || DEFAULT_APP_SETTINGS.heroSubheadline
  );
  const [heroBannerUrl, setHeroBannerUrl] = useState(settings?.heroBannerUrl || '');
  const [clubsSectionTitle, setClubsSectionTitle] = useState(
    settings?.clubsSectionTitle || DEFAULT_APP_SETTINGS.clubsSectionTitle
  );
  const [eventsSectionTitle, setEventsSectionTitle] = useState(
    settings?.eventsSectionTitle || DEFAULT_APP_SETTINGS.eventsSectionTitle
  );
  const [announcementsText, setAnnouncementsText] = useState(
    (settings?.announcements || []).join('\n')
  );
  const [features, setFeatures] = useState<AppFeatureFlags>(
    settings?.features || DEFAULT_APP_SETTINGS.features
  );
  const heroBannerInputRef = useRef<HTMLInputElement | null>(null);
  const appLogoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!settings) return;
    setAppName(settings.appName || DEFAULT_APP_SETTINGS.appName);
    setAppLogoUrl(settings.appLogoUrl || '');
    setAccentColor(settings.accentColor || DEFAULT_APP_SETTINGS.accentColor);
    setMaxActiveMatches(settings.maxActiveMatches || DEFAULT_APP_SETTINGS.maxActiveMatches);
    setMatchDurationHours(settings.matchDurationHours || DEFAULT_APP_SETTINGS.matchDurationHours);
    setMinAge(settings.minAge || DEFAULT_APP_SETTINGS.minAge);
    setAgeGateText(settings.ageGateText || DEFAULT_APP_SETTINGS.ageGateText);
    setCommunityGuidelines(settings.communityGuidelines || DEFAULT_APP_SETTINGS.communityGuidelines);
    setEmergencyHelpText(settings.emergencyHelpText || DEFAULT_APP_SETTINGS.emergencyHelpText);
    setWhatsappNumber(settings.whatsappNumber || DEFAULT_APP_SETTINGS.whatsappNumber);
    setWhatsappMessageTemplate(
      settings.whatsappMessageTemplate || DEFAULT_APP_SETTINGS.whatsappMessageTemplate
    );
    setHeroHeadline(settings.heroHeadline || DEFAULT_APP_SETTINGS.heroHeadline);
    setHeroSubheadline(settings.heroSubheadline || DEFAULT_APP_SETTINGS.heroSubheadline);
    setHeroBannerUrl(settings.heroBannerUrl || '');
    setClubsSectionTitle(settings.clubsSectionTitle || DEFAULT_APP_SETTINGS.clubsSectionTitle);
    setEventsSectionTitle(settings.eventsSectionTitle || DEFAULT_APP_SETTINGS.eventsSectionTitle);
    setAnnouncementsText((settings.announcements || []).join('\n'));
    setFeatures(settings.features || DEFAULT_APP_SETTINGS.features);
  }, [settings]);

  // Promoter Form State
  const [promUid, setPromUid] = useState('');
  const [promName, setPromName] = useState('');
  const [promEmail, setPromEmail] = useState('');
  const [promWhatsapp, setPromWhatsapp] = useState('+917456891265');
  const [promCode, setPromCode] = useState('');
  const [promClubs, setPromClubs] = useState<string[]>([]);
  const [regGuestName, setRegGuestName] = useState('');
  const [regGuestUid, setRegGuestUid] = useState('');
  const [regClubId, setRegClubId] = useState('');

  // Admin Account & Security State
  const [newAdminUid, setNewAdminUid] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminRole, setNewAdminRole] = useState<'super_admin' | 'admin'>('admin');
  const [newAdminPerms, setNewAdminPerms] = useState<AdminPermission[]>(['clubs', 'events', 'guestlists']);
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmNewPasscode, setConfirmNewPasscode] = useState('');

  const audit = (action: string, targetType: string, targetId: string, details: string) => {
    logAdminAction(me.uid, myEmail, action, targetType, targetId, details, 'success');
  };

  // Analytics computed strictly from live Firestore collections
  const analytics = useMemo(() => {
    const now = Date.now();
    const dayAgo = now - 24 * 60 * 60 * 1000;
    const maleCount = users.filter((u) => u.gender === 'Man').length;
    const femaleCount = users.filter((u) => u.gender === 'Woman').length;
    const activeProfiles = users.filter(
      (u) => u.accountStatus === 'active' && u.nightlifeStatus !== 'Resting'
    ).length;
    const new24h = users.filter((u) => u.createdAt && u.createdAt.toMillis() >= dayAgo).length;
    const activeMatches = matches.filter(
      (m) => m.status === 'active' && m.expiresAt && m.expiresAt.toMillis() > now
    ).length;
    const confirmedEntries = guestListRequests.filter(
      (g) => g.attendanceConfirmed || g.clubConfirmationStatus === 'checked_in'
    ).length;
    const listedCount = guestListRequests.filter(
      (g) => g.clubConfirmationStatus === 'listed'
    ).length;

    return {
      totalUsers: users.length,
      activeProfiles,
      maleCount,
      femaleCount,
      new24h,
      totalMatches: matches.length,
      activeMatches,
      totalClubs: clubs.length,
      activeClubs: clubs.filter((c) => c.isActive).length,
      upcomingEvents: events.filter((e) => e.isPublished).length,
      guestListCount: guestListRequests.length,
      listedCount,
      confirmedEntries,
      referralCount: referrals.length,
    };
  }, [users, matches, clubs, events, guestListRequests, referrals]);

  const resetClubForm = () => {
    setEditingClubId(null);
    setClubCustomId('');
    setClubName('');
    setClubDesc('');
    setClubCity('New Delhi');
    setClubAddress('');
    setClubHours('9:00 PM - 3:30 AM');
    setClubContact('');
    setClubLogo('');
    setClubCover('');
    setClubGallery([]);
    setClubGenres(['Techno', 'House']);
    setClubVibe('High-Energy Electronic');
    setClubEntry('Couples & Girls free via Guest-List before 11:30 PM');
    setClubDress('Smart Casual / Club Chic');
    setClubEnergyLevel(8);
    setClubEnergyStatus('HOT');
    setClubHot(true);
    setClubPeaking(false);
    setClubFeatured(true);
    setClubTrending(true);
    setClubActive(true);
    setClubWhatsapp('+917456891265');
    setClubPromoterUid('');
    setClubPromoterCode('');
    setClubBenefits(['Couple guest-list entry']);
    setClubPromoText('');
  };

  const openEditClub = (c: Club) => {
    setEditingClubId(c.id);
    setClubCustomId(c.id);
    setClubName(c.name);
    setClubDesc(c.description || '');
    setClubCity(c.city);
    setClubAddress(c.address);
    setClubHours(c.openingHours || '');
    setClubContact(c.contactInfo || '');
    setClubLogo(c.logoUrl || '');
    setClubCover(c.coverImage || '');
    setClubGallery(c.galleryImages || []);
    setClubGenres(c.musicGenres || []);
    setClubVibe(c.vibe);
    setClubEntry(c.entryInfo);
    setClubDress(c.dressCode || '');
    setClubEnergyLevel(c.energyLevel);
    setClubEnergyStatus(c.energyStatus);
    setClubHot(c.isHotTonight);
    setClubPeaking(c.isPeaking);
    setClubFeatured(c.isFeatured);
    setClubTrending(c.isTrending);
    setClubActive(c.isActive);
    setClubWhatsapp(c.promoterWhatsapp || '+917456891265');
    setClubPromoterUid(c.promoterUid || '');
    setClubPromoterCode(c.promoterCode || '');
    setClubBenefits(c.benefits || []);
    setClubPromoText(c.activePromotion || '');
    setShowClubForm(true);
  };

  const handleSaveClub = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (!clubName.trim() || !clubCity.trim() || !clubAddress.trim()) {
      setErrorMsg('Club name, city, and address are required.');
      return;
    }
    try {
      const savedId = await upsertClub(
        {
          name: clubName.trim(),
          description: clubDesc.trim(),
          city: clubCity.trim(),
          address: clubAddress.trim(),
          openingHours: clubHours.trim(),
          contactInfo: clubContact.trim(),
          logoUrl: clubLogo,
          coverImage: clubCover,
          galleryImages: clubGallery,
          musicGenres: clubGenres,
          vibe: clubVibe.trim(),
          entryInfo: clubEntry.trim(),
          dressCode: clubDress.trim(),
          energyLevel: Number(clubEnergyLevel),
          energyStatus: clubEnergyStatus,
          isHotTonight: clubHot,
          isPeaking: clubPeaking,
          isFeatured: clubFeatured,
          isTrending: clubTrending,
          isActive: clubActive,
          promoterWhatsapp: clubWhatsapp.trim(),
          promoterUid: clubPromoterUid.trim(),
          promoterCode: clubPromoterCode.trim().toUpperCase(),
          benefits: clubBenefits,
          activePromotion: clubPromoText.trim(),
        },
        editingClubId || undefined,
        clubCustomId || undefined
      );
      audit(editingClubId ? 'club_updated' : 'club_created', 'club', savedId, clubName.trim());
      setStatusMsg(editingClubId ? 'Club updated in live database.' : 'Club created and published.');
      setShowClubForm(false);
      resetClubForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save club.');
    }
  };

  const resetEventForm = () => {
    const defaultClub = clubs[0] || null;
    const today = getLocalDateStr();
    const nextOrder =
      events.reduce((max, item) => Math.max(max, item.displayOrder ?? 0), 0) + 1;
    setEditingEventId(null);
    setEvtTitle('');
    setEvtDesc('');
    setEvtClubId(defaultClub?.id || '');
    setEvtLocation(defaultClub ? `${defaultClub.city} · ${defaultClub.address}` : '');
    setEvtDate(today);
    setEvtStartTime('10:00 PM');
    setEvtVisibleFrom(today);
    setEvtVisibleUntil(today);
    setEvtPoster('');
    setEvtThumb('');
    setEvtEntryFee('Free on guest-list before 11:30 PM');
    setEvtOfferText('');
    setEvtPublished(true);
    setEvtFeatured(true);
    setEvtPinned(false);
    setEvtOrder(nextOrder);
  };

  const handleSaveEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    const club = clubs.find((c) => c.id === evtClubId);
    if (!evtTitle.trim() || !club || !evtDate.trim()) {
      setErrorMsg('Event name, linked club, and event date are required.');
      return;
    }
    const resolvedLocation =
      evtLocation.trim() || `${club.city} · ${club.address}`;
    try {
      const savedId = await upsertEvent(
        {
          title: evtTitle.trim(),
          description: evtDesc.trim(),
          clubId: club.id,
          clubName: club.name,
          location: resolvedLocation,
          eventDate: evtDate.trim(),
          startTime: evtStartTime.trim(),
          visibleFrom: evtVisibleFrom.trim(),
          visibleUntil: evtVisibleUntil.trim() || evtDate.trim(),
          posterUrl: evtPoster,
          thumbnailUrl: evtThumb || evtPoster,
          entryFee: evtEntryFee.trim(),
          offerText: evtOfferText.trim(),
          isPublished: evtPublished,
          isFeatured: evtFeatured,
          isPinned: evtPinned,
          displayOrder: Math.max(0, Math.min(9999, Number(evtOrder) || 1)),
        },
        editingEventId || undefined
      );
      audit(editingEventId ? 'event_updated' : 'event_created', 'event', savedId, evtTitle.trim());
      setStatusMsg(
        editingEventId
          ? 'Club poster updated in What’s On Tonight.'
          : 'Club poster published to What’s On Tonight.'
      );
      setShowEventForm(false);
      resetEventForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save poster.');
    }
  };

  const filteredUsers = users.filter((u) => {
    const pvt = usersPrivateById[u.uid];
    const q = userSearch.trim().toLowerCase();
    const matchesQ =
      !q ||
      u.name.toLowerCase().includes(q) ||
      u.uid.toLowerCase().includes(q) ||
      (u.tonightId || '').toLowerCase().includes(q) ||
      (u.username || '').toLowerCase().includes(q) ||
      u.city.toLowerCase().includes(q) ||
      u.selectedClubName.toLowerCase().includes(q) ||
      (pvt?.email || '').toLowerCase().includes(q) ||
      (pvt?.phone || '').toLowerCase().includes(q);
    const matchesGender = userGenderFilter === 'ALL' || u.gender === userGenderFilter;
    const matchesStatus = userStatusFilter === 'ALL' || u.accountStatus === userStatusFilter;
    return matchesQ && matchesGender && matchesStatus;
  });

  const visibleGuestLists = (
    isAdmin
      ? guestListRequests
      : guestListRequests.filter(
          (g) =>
            g.promoterUid === me.uid ||
            (promoterRecord?.assignedClubIds || []).includes(g.clubId)
        )
  ).filter((g) => glFilter === 'ALL' || g.clubConfirmationStatus === glFilter);

  const visibleReferrals = isAdmin
    ? referrals
    : referrals.filter(
        (r) => r.promoterUid === me.uid || r.referralCode === promoterRecord?.referralCode
      );

  const newTableBookingsCount = tableBookings.filter((b) => b.isNewAdminHighlight).length;
  const resolvedMembershipPlan = membershipPlanConfig || ({
    ...DEFAULT_MEMBERSHIP_PLAN_CONFIG,
    updatedAt: me.updatedAt,
  } as MembershipPlanConfig);

  const navItems: { id: AdminSection; label: string; allowed: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', allowed: isAdmin },
    {
      id: 'table_bookings',
      label: newTableBookingsCount > 0 ? `Table Bookings (${newTableBookingsCount})` : 'Table Bookings',
      allowed: isAdmin,
    },
    { id: 'club_tables_payment', label: 'Club Tables & UPI', allowed: isAdmin },
    { id: 'memberships_finance', label: 'PLUS & Finance', allowed: isAdmin },
    { id: 'crowd_ops', label: 'Crowd Ops', allowed: isAdmin },
    { id: 'staff_scanner', label: 'Gate & Staff', allowed: isAdmin },
    { id: 'settlements', label: 'Settlements', allowed: isAdmin },
    { id: 'disputes', label: 'Disputes', allowed: isAdmin },
    { id: 'clubs', label: 'Clubs', allowed: hasPerm('clubs') },
    { id: 'events', label: 'Posters & Events', allowed: hasPerm('events') },
    { id: 'users', label: 'Users', allowed: hasPerm('users') },
    { id: 'networks', label: 'Networks & IDs', allowed: hasPerm('users') },
    {
      id: 'network_promoters',
      label: 'Network Promoters',
      allowed: isAdmin && (hasPerm('promoters') || hasPerm('users')),
    },
    { id: 'matches', label: 'Matches', allowed: hasPerm('matches') },
    { id: 'guestlists', label: 'Guest-Lists', allowed: isPromoter || hasPerm('guestlists') },
    { id: 'promoters', label: 'Promoters', allowed: isPromoter || hasPerm('promoters') },
    { id: 'content', label: 'App & Content', allowed: hasPerm('content') },
    { id: 'security', label: 'Security', allowed: hasPerm('security') || isSuperAdmin },
    { id: 'audit', label: 'Audit Trail', allowed: isAdmin },
  ];

  const handleChangePasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    if (!adminSessionToken) {
      onRequestPasscodeUnlock();
      return;
    }
    if (newPasscode.trim().length < 6) {
      setErrorMsg('New passcode must be at least 6 characters.');
      return;
    }
    if (newPasscode.trim() !== confirmNewPasscode.trim()) {
      setErrorMsg('New passcodes do not match.');
      return;
    }
    try {
      const res = await fetch('/api/admin/change-passcode', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminSessionToken}`,
        },
        body: JSON.stringify({
          currentPasscode: currentPasscode.trim(),
          newPasscode: newPasscode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to change passcode.');
      audit('admin_passcode_changed', 'security', 'admin_passcode', 'Rotated Super Admin passcode');
      setCurrentPasscode('');
      setNewPasscode('');
      setConfirmNewPasscode('');
      setStatusMsg(data.note || 'Passcode updated cleanly.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update passcode.');
    }
  };

  const [resettingDiscovery, setResettingDiscovery] = useState(false);

  const handleResetDiscoverySwipes = async (includeActiveMatches = true) => {
    if (resettingDiscovery) return;
    setResettingDiscovery(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const { resetCount, preservedCount, clearedMatchesCount, madeDiscoverableCount } =
        await adminResetDiscoverySwipes({
          includeActiveMatches,
          ensureDiscoverable: includeActiveMatches && hasPerm('users'),
        });
      audit(
        includeActiveMatches ? 'discovery_full_reset' : 'discovery_swipes_reset',
        'swipes',
        includeActiveMatches ? 'all_profiles' : 'all_unmatched',
        `Cleared ${resetCount} swipes and ${clearedMatchesCount} match docs; unhid ${madeDiscoverableCount} users; preserved ${preservedCount} swipes`
      );
      setStatusMsg(
        includeActiveMatches
          ? `Reset complete: cleared ${resetCount} swipe${resetCount === 1 ? '' : 's'} and ${clearedMatchesCount} match record${clearedMatchesCount === 1 ? '' : 's'}${madeDiscoverableCount > 0 ? `, and made ${madeDiscoverableCount} hidden profile${madeDiscoverableCount === 1 ? '' : 's'} visible` : ''}. Every active profile now appears in each other's discovery deck.`
          : resetCount > 0 || clearedMatchesCount > 0
            ? `Discovery reset complete: cleared ${resetCount} skipped/unmatched swipe${resetCount === 1 ? '' : 's'} and ${clearedMatchesCount} expired/removed match${clearedMatchesCount === 1 ? '' : 'es'} (${preservedCount} live match swipe${preservedCount === 1 ? '' : 's'} preserved).`
            : `No skipped, unmatched, or expired entries needed resetting (${preservedCount} live match swipe${preservedCount === 1 ? '' : 's'} preserved).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reset discovery swipes.');
    } finally {
      setResettingDiscovery(false);
    }
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold tracking-[0.2em] text-violet-400 uppercase">
            {isSuperAdmin
              ? 'TONIGHT OS · Super Admin Portal'
              : isAdmin
                ? 'TONIGHT OS · Admin Workspace'
                : 'Promoter Operations Desk'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight mt-0.5">
            {isAdmin ? 'Live Platform Control' : `Promoter: ${promoterRecord?.name || me.name}`}
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#100D18] border border-white/10 overflow-x-auto">
          {navItems
            .filter((item) => item.allowed)
            .map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                className={`min-h-[38px] px-3 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  section === item.id ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
        </div>
      </div>

      {statusMsg && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-3.5 text-xs text-emerald-300">
          {statusMsg}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-3.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* 1. DASHBOARD */}
      {section === 'dashboard' && isAdmin && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            {[
              {
                label: 'Total Users',
                value: analytics.totalUsers,
                sub: `${analytics.maleCount}M · ${analytics.femaleCount}F · ${analytics.activeProfiles} active`,
                icon: Users,
              },
              {
                label: 'New Registrations',
                value: analytics.new24h,
                sub: 'Joined in last 24h',
                icon: UserCheck,
              },
              {
                label: 'Matches',
                value: analytics.activeMatches,
                sub: `${analytics.totalMatches} total matches`,
                icon: Activity,
              },
              {
                label: 'Clubs & Events',
                value: analytics.totalClubs,
                sub: `${analytics.activeClubs} active · ${analytics.upcomingEvents} events`,
                icon: Building2,
              },
              {
                label: 'Guest-Lists',
                value: analytics.guestListCount,
                sub: `${analytics.listedCount} listed · ${analytics.confirmedEntries} entered`,
                icon: Ticket,
              },
              {
                label: 'Promoters & Refs',
                value: analytics.referralCount,
                sub: `${promoters.length} promoters active`,
                icon: Sparkles,
              },
              {
                label: 'Open Reports',
                value: reports.filter((r) => r.status === 'open').length,
                sub: `${reports.length} total filed`,
                icon: Flag,
              },
              {
                label: 'Match Window',
                value: `${settings?.matchDurationHours || 24}h`,
                sub: `Cap ${settings?.maxActiveMatches || 5} per user`,
                icon: Award,
              },
            ].map((kpi) => {
              const Icon = kpi.icon;
              return (
                <div
                  key={kpi.label}
                  className="rounded-2xl bg-[#100D18] border border-white/10 p-4 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs text-zinc-400">
                    <span>{kpi.label}</span>
                    <Icon className="w-4 h-4 text-violet-400" />
                  </div>
                  <p className="text-2xl font-display font-bold font-mono-tabular text-white">
                    {kpi.value}
                  </p>
                  <p className="text-[11px] text-zinc-500">{kpi.sub}</p>
                </div>
              );
            })}
          </div>

          {(hasPerm('matches') || hasPerm('users')) && (
            <div className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <h3 className="text-base font-display font-bold text-white">
                  Show Every Profile Again
                </h3>
                <p className="text-xs text-zinc-400">
                  Resets all swipes and matches so every active profile appears in each other&apos;s Swipe deck immediately, or reset only skipped and unmatched profiles.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {hasPerm('matches') && (
                  <button
                    type="button"
                    disabled={resettingDiscovery}
                    onClick={() => handleResetDiscoverySwipes(true)}
                    className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className={`w-4 h-4 ${resettingDiscovery ? 'animate-spin' : ''}`} />
                    <span>
                      {resettingDiscovery ? 'Resetting...' : 'Show Every Profile Again'}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={resettingDiscovery}
                  onClick={() => handleResetDiscoverySwipes(false)}
                  className="min-h-[42px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-60 text-zinc-200 text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
                >
                  <span>Reset Skipped &amp; Unmatched Only</span>
                </button>
              </div>
            </div>
          )}

          <div className="grid lg:grid-cols-2 gap-4">
            {/* Promoter Performance */}
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
              <h3 className="text-base font-display font-bold text-white">Promoter Performance</h3>
              {promoters.length === 0 ? (
                <p className="text-xs text-zinc-400">No promoter accounts added yet.</p>
              ) : (
                <div className="space-y-2">
                  {promoters.map((p) => {
                    const pRefs = referrals.filter((r) => r.referralCode === p.referralCode);
                    const pGls = guestListRequests.filter((g) => g.promoterCode === p.referralCode);
                    const checkedIn = pGls.filter((g) => g.attendanceConfirmed).length;
                    return (
                      <div
                        key={p.uid}
                        className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex items-center justify-between text-xs"
                      >
                        <div>
                          <p className="font-semibold text-white">{p.name}</p>
                          <p className="text-zinc-500 font-mono-tabular">{p.referralCode}</p>
                        </div>
                        <div className="text-right font-mono-tabular">
                          <p className="text-violet-300">{pRefs.length} referrals</p>
                          <p className="text-emerald-300">
                            {pGls.length} GL · {checkedIn} checked-in
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Recent Admin Activity */}
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
              <h3 className="text-base font-display font-bold text-white">Recent Admin Activity</h3>
              {adminLogs.length === 0 ? (
                <p className="text-xs text-zinc-400">No recent audit logs yet.</p>
              ) : (
                <div className="space-y-2">
                  {adminLogs.slice(0, 6).map((log) => (
                    <div
                      key={log.id}
                      className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-white font-medium truncate">
                          {log.action.replace(/_/g, ' ')} — {log.details}
                        </p>
                        <p className="text-zinc-500 truncate">{log.actorEmail || log.actorUid}</p>
                      </div>
                      <span
                        className={`text-[11px] font-semibold uppercase shrink-0 ${
                          log.status === 'success' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {log.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. CLUB MANAGEMENT */}
      {section === 'clubs' && hasPerm('clubs') && (
        <div className="space-y-5">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-display font-bold text-white">
              Partner Clubs ({clubs.length})
            </h2>
            <button
              type="button"
              onClick={() => {
                resetClubForm();
                setShowClubForm(true);
              }}
              className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Add Club</span>
            </button>
          </div>

          {showClubForm && (
            <form
              onSubmit={handleSaveClub}
              className="rounded-3xl bg-[#100D18] border border-violet-500/30 p-6 space-y-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-lg font-display font-bold text-white">
                  {editingClubId ? `Edit Club (${editingClubId})` : 'Add Partner Club'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowClubForm(false)}
                  className="w-9 h-9 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Cover, Logo & Gallery Uploads */}
              <div className="grid md:grid-cols-3 gap-4">
                <div className="space-y-2">
                  <label className="text-xs text-zinc-400 block">Club Logo</label>
                  <input
                    ref={clubLogoInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) setClubLogo(await compressImageFile(file, 512));
                    }}
                  />
                  <div className="flex items-center gap-3">
                    {getSafeImageSrc(clubLogo) ? (
                      <img
                        src={getSafeImageSrc(clubLogo)}
                        alt="Club logo"
                        className="w-14 h-14 rounded-xl object-cover border border-white/10"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-xl bg-[#07050C] border border-white/10 flex items-center justify-center text-xs text-zinc-500">
                        Logo
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => clubLogoInputRef.current?.click()}
                      className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-4 h-4" />
                      <span>Upload Logo</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs text-zinc-400 block">Cover Thumbnail</label>
                  <input
                    ref={clubCoverInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (file) setClubCover(await compressImageFile(file));
                    }}
                  />
                  <div className="flex items-center gap-3">
                    <img
                      src={getSafeImageSrc(clubCover, CLUB_DEFAULT_IMAGE)}
                      alt="Cover preview"
                      className="w-20 h-14 rounded-xl object-cover border border-white/10"
                    />
                    <button
                      type="button"
                      onClick={() => clubCoverInputRef.current?.click()}
                      className="min-h-[40px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    >
                      <ImagePlus className="w-4 h-4" />
                      <span>Cover Photo</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2">
                  <label className="text-xs text-zinc-400 block">
                    Gallery Photos ({clubGallery.length}/6)
                  </label>
                  <input
                    ref={clubGalleryInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      const next: string[] = [];
                      for (const f of files.slice(0, 6 - clubGallery.length)) {
                        next.push(await compressImageFile(f));
                      }
                      setClubGallery((prev) => [...prev, ...next].slice(0, 6));
                    }}
                  />
                  <div className="flex items-center gap-2 flex-wrap">
                    {clubGallery.map((img, idx) => (
                      <div key={idx} className="relative w-12 h-12 rounded-lg overflow-hidden">
                        <img src={img} alt="" className="w-full h-full object-cover" />
                        <button
                          type="button"
                          onClick={() =>
                            setClubGallery((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="absolute inset-0 bg-black/50 opacity-0 hover:opacity-100 text-white flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                    {clubGallery.length < 6 && (
                      <button
                        type="button"
                        onClick={() => clubGalleryInputRef.current?.click()}
                        className="min-h-[40px] px-3 rounded-xl bg-white/5 border border-white/10 text-xs text-zinc-300 cursor-pointer"
                      >
                        + Gallery
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Club Name *</label>
                  <input
                    value={clubName}
                    onChange={(e) => setClubName(e.target.value)}
                    placeholder="e.g. Skyline Club"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                {!editingClubId && (
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Unique Club ID (optional)
                    </label>
                    <input
                      value={clubCustomId}
                      onChange={(e) => setClubCustomId(e.target.value)}
                      placeholder="Auto-generated if blank"
                      className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                    />
                  </div>
                )}
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">City *</label>
                  <input
                    value={clubCity}
                    onChange={(e) => setClubCity(e.target.value)}
                    placeholder="New Delhi"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Address *</label>
                  <input
                    value={clubAddress}
                    onChange={(e) => setClubAddress(e.target.value)}
                    placeholder="Shangri-La Eros, Ashoka Road"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="text-xs text-zinc-400 block mb-1">Venue Description</label>
                  <textarea
                    value={clubDesc}
                    onChange={(e) => setClubDesc(e.target.value)}
                    rows={2}
                    maxLength={500}
                    placeholder="Atmosphere, sound system, rooftop view, signature nights..."
                    className="w-full p-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Opening Hours</label>
                  <input
                    value={clubHours}
                    onChange={(e) => setClubHours(e.target.value)}
                    placeholder="9:00 PM - 3:30 AM"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Club Contact Details</label>
                  <input
                    value={clubContact}
                    onChange={(e) => setClubContact(e.target.value)}
                    placeholder="Reservation desk or email"
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Entry Pricing & Info *</label>
                  <input
                    value={clubEntry}
                    onChange={(e) => setClubEntry(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Dress Code</label>
                  <input
                    value={clubDress}
                    onChange={(e) => setClubDress(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Vibe *</label>
                  <input
                    value={clubVibe}
                    onChange={(e) => setClubVibe(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">Energy (1-10)</label>
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={clubEnergyLevel}
                      onChange={(e) => setClubEnergyLevel(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">Status Label</label>
                    <select
                      value={clubEnergyStatus}
                      onChange={(e) => setClubEnergyStatus(e.target.value as ClubEnergyStatus)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    >
                      <option value="QUIET">QUIET</option>
                      <option value="WARMING">WARMING</option>
                      <option value="GOOD">GOOD</option>
                      <option value="HOT">HOT</option>
                      <option value="PEAKING">PEAKING</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Promoter WhatsApp</label>
                  <input
                    value={clubWhatsapp}
                    onChange={(e) => setClubWhatsapp(e.target.value)}
                    className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="text-xs text-zinc-400 block mb-1">Assigned Promoter</label>
                  <select
                    value={clubPromoterUid}
                    onChange={(e) => {
                      const p = promoters.find((x) => x.uid === e.target.value);
                      setClubPromoterUid(e.target.value);
                      setClubPromoterCode(p?.referralCode || '');
                    }}
                    className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  >
                    <option value="">None</option>
                    {promoters.map((p) => (
                      <option key={p.uid} value={p.uid}>
                        {p.name} ({p.referralCode})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs text-zinc-400 block">Music Genres</label>
                <div className="flex flex-wrap gap-1.5">
                  {MUSIC_GENRE_OPTIONS.map((g) => (
                    <button
                      key={g}
                      type="button"
                      onClick={() =>
                        setClubGenres((prev) =>
                          prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g].slice(0, 8)
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                        clubGenres.includes(g)
                          ? 'bg-violet-600/25 border-violet-400 text-white'
                          : 'bg-[#07050C] border-white/10 text-zinc-400'
                      }`}
                    >
                      {g}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="text-xs text-zinc-400 block">Guest-List & VIP Benefits</label>
                <div className="flex flex-wrap gap-1.5">
                  {CLUB_BENEFIT_OPTIONS.map((b) => (
                    <button
                      key={b}
                      type="button"
                      onClick={() =>
                        setClubBenefits((prev) =>
                          prev.includes(b) ? prev.filter((x) => x !== b) : [...prev, b].slice(0, 8)
                        )
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                        clubBenefits.includes(b)
                          ? 'bg-emerald-600/20 border-emerald-400 text-emerald-100'
                          : 'bg-[#07050C] border-white/10 text-zinc-400'
                      }`}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs text-zinc-400 block mb-1">Active Promotion Banner</label>
                <input
                  value={clubPromoText}
                  onChange={(e) => setClubPromoText(e.target.value)}
                  placeholder="e.g. Free welcome drink for confirmed TONIGHT pairs before 11:30 PM"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                />
              </div>

              <div className="flex flex-wrap gap-4 text-xs">
                {[
                  { label: 'HOT TONIGHT', checked: clubHot, set: setClubHot },
                  { label: 'PEAKING', checked: clubPeaking, set: setClubPeaking },
                  { label: 'Featured', checked: clubFeatured, set: setClubFeatured },
                  { label: 'Trending', checked: clubTrending, set: setClubTrending },
                  { label: 'Active Listing', checked: clubActive, set: setClubActive },
                ].map((t) => (
                  <label key={t.label} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={t.checked}
                      onChange={(e) => t.set(e.target.checked)}
                      className="w-4 h-4 accent-violet-600"
                    />
                    <span className="text-zinc-200">{t.label}</span>
                  </label>
                ))}
              </div>

              <button
                type="submit"
                className="min-h-[46px] px-6 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm cursor-pointer"
              >
                {editingClubId ? 'Save Club Changes' : 'Publish Club'}
              </button>
            </form>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            {clubs.map((c) => (
              <div
                key={c.id}
                className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col justify-between gap-4"
              >
                <div className="flex items-start gap-3.5">
                  <img
                    src={getSafeImageSrc(c.coverImage, CLUB_DEFAULT_IMAGE)}
                    alt={c.name}
                    className="w-20 h-20 rounded-xl object-cover shrink-0"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display font-bold text-base text-white truncate">
                        {c.name}
                      </h3>
                      <span className="text-[11px] font-mono-tabular text-amber-300 shrink-0">
                        {c.energyStatus} · {c.energyLevel}/10
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 truncate">
                      {c.city} · {c.address}
                    </p>
                    <p className="text-[11px] text-zinc-500 font-mono-tabular truncate">
                      ID: {c.id} · {c.isActive ? 'Active' : 'Inactive'}
                      {c.isPeaking ? ' · PEAKING' : ''}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                  <button
                    type="button"
                    onClick={() => openEditClub(c)}
                    className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-white flex items-center gap-1 cursor-pointer"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewClub(c)}
                    className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-zinc-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const { id, createdAt: _c, updatedAt: _u, ...rest } = c;
                      await upsertClub(
                        {
                          ...rest,
                          description: rest.description || '',
                          openingHours: rest.openingHours || '',
                          contactInfo: rest.contactInfo || '',
                          logoUrl: rest.logoUrl || '',
                          promoterUid: rest.promoterUid || '',
                          promoterCode: rest.promoterCode || '',
                          isPeaking: !c.isPeaking,
                          energyStatus: !c.isPeaking ? 'PEAKING' : 'HOT',
                        },
                        id
                      );
                      audit('club_peaking_toggled', 'club', c.id, `${c.name} -> ${!c.isPeaking}`);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-amber-500/15 text-amber-300 text-xs font-medium flex items-center gap-1 cursor-pointer"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>{c.isPeaking ? 'Unpeak' : 'Peaking'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const { id, createdAt: _c, updatedAt: _u, ...rest } = c;
                      await upsertClub(
                        {
                          ...rest,
                          description: rest.description || '',
                          openingHours: rest.openingHours || '',
                          contactInfo: rest.contactInfo || '',
                          logoUrl: rest.logoUrl || '',
                          promoterUid: rest.promoterUid || '',
                          promoterCode: rest.promoterCode || '',
                          isActive: !c.isActive,
                        },
                        id
                      );
                      audit('club_status_toggled', 'club', c.id, `${c.name} active=${!c.isActive}`);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-white/5 text-xs text-zinc-300 cursor-pointer"
                  >
                    {c.isActive ? 'Deactivate' : 'Activate'}
                  </button>
                  {c.activePromotion && (
                    <button
                      type="button"
                      onClick={async () => {
                        const count = await broadcastClubPromotion(users, c, c.activePromotion);
                        audit('club_promo_blast', 'club', c.id, `Notified ${count} users`);
                        setStatusMsg(`Sent club promotion alert to ${count} active users.`);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-violet-600/20 text-violet-200 text-xs font-medium flex items-center gap-1 cursor-pointer"
                    >
                      <Megaphone className="w-3.5 h-3.5" />
                      <span>Blast Promo</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await deleteClubById(c.id);
                      audit('club_deleted', 'club', c.id, c.name);
                      setStatusMsg(`Deleted club ${c.name}.`);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-rose-500/15 text-rose-300 text-xs font-medium flex items-center gap-1 ml-auto cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Delete</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Live User-App Club Preview Modal */}
          {previewClub && (
            <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-violet-500/35 overflow-hidden shadow-2xl">
                <div className="relative aspect-[16/10] bg-[#161124]">
                  <img
                    src={getSafeImageSrc(previewClub.coverImage, CLUB_DEFAULT_IMAGE)}
                    alt={previewClub.name}
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/30 to-transparent" />
                  <button
                    type="button"
                    onClick={() => setPreviewClub(null)}
                    className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/75 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <div className="absolute bottom-3 left-4 right-4 flex items-end gap-2.5">
                    {getSafeImageSrc(previewClub.logoUrl) && (
                      <img
                        src={getSafeImageSrc(previewClub.logoUrl)}
                        alt=""
                        className="w-10 h-10 rounded-xl object-cover border border-white/20"
                      />
                    )}
                    <div>
                      <p className="text-xs text-violet-300 uppercase tracking-wider font-semibold">
                        User App Preview
                      </p>
                      <h3 className="text-xl font-display font-bold text-white">
                        {previewClub.name}
                      </h3>
                    </div>
                  </div>
                </div>
                <div className="p-5 space-y-3 text-xs">
                  <p className="text-zinc-300">
                    {previewClub.city} · {previewClub.address}
                  </p>
                  {previewClub.description && (
                    <p className="text-zinc-400">{previewClub.description}</p>
                  )}
                  <p className="text-zinc-300">
                    <strong>Entry:</strong> {previewClub.entryInfo}
                  </p>
                  {previewClub.openingHours && (
                    <p className="text-zinc-400">
                      <strong>Hours:</strong> {previewClub.openingHours}
                    </p>
                  )}
                  {previewClub.benefits.length > 0 && (
                    <p className="text-emerald-300">
                      Perks: {previewClub.benefits.join(' · ')}
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. DAILY CLUB POSTERS & EVENTS (WHAT'S ON TONIGHT) */}
      {section === 'events' && hasPerm('events') && (() => {
        const todayStr = getLocalDateStr();
        const orderedEvents = sortPostersForFeed(events);
        const filteredEvents = orderedEvents.filter((evt) => {
          const st = getPosterLifecycleStatus(evt, todayStr);
          if (evtFilter === 'all') return true;
          if (evtFilter === 'tonight') return st === 'tonight';
          if (evtFilter === 'upcoming') return st === 'upcoming';
          if (evtFilter === 'draft') return st === 'unpublished' || st === 'scheduled';
          if (evtFilter === 'expired') return st === 'expired';
          return true;
        });

        return (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-display font-bold text-white">
                  What&apos;s On Tonight — Daily Club Posters ({events.length})
                </h2>
                <p className="text-xs text-zinc-400">
                  Upload club night posters, link each poster to a real venue, pin featured nights, and set auto-expiry dates. Deleting a poster keeps the linked club intact.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  resetEventForm();
                  setShowEventForm(true);
                }}
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer shrink-0 self-start sm:self-auto"
              >
                <Plus className="w-4 h-4" />
                <span>Add Night Poster</span>
              </button>
            </div>

            {showEventForm && (
              <form
                onSubmit={handleSaveEvent}
                className="rounded-3xl bg-[#100D18] border border-violet-500/30 p-5 sm:p-6 space-y-5 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-base font-display font-bold text-white">
                      {editingEventId ? 'Edit / Replace Club Poster' : 'Publish New Night Poster'}
                    </h3>
                    <p className="text-[11px] text-zinc-400">
                      Posters expire automatically from the homepage feed once past their Visibility End Date.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowEventForm(false)}
                    className="w-8 h-8 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid lg:grid-cols-[200px_1fr] gap-5 items-start">
                  {/* Vertical Poster Artwork Upload / Replace */}
                  <div className="space-y-2.5">
                    <input
                      ref={evtPosterInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          const data = await compressImageFile(file, 1080);
                          setEvtPoster(data);
                          setEvtThumb(data);
                        }
                        e.target.value = '';
                      }}
                    />
                    <div className="relative aspect-[3/4] w-full max-w-[200px] rounded-2xl overflow-hidden bg-[#07050C] border border-white/15 flex items-center justify-center">
                      {getSafeImageSrc(evtPoster) ? (
                        <img
                          src={getSafeImageSrc(evtPoster)}
                          alt="Club poster preview"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="p-4 text-center space-y-1.5 text-zinc-500">
                          <ImagePlus className="w-6 h-6 mx-auto text-violet-400" />
                          <p className="text-[11px] text-zinc-400">3:4 Night Poster</p>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => evtPosterInputRef.current?.click()}
                        className="flex-1 min-h-[38px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-white/10 text-white font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <ImagePlus className="w-3.5 h-3.5" />
                        <span>{evtPoster ? 'Replace Image' : 'Upload Poster'}</span>
                      </button>
                      {evtPoster && (
                        <button
                          type="button"
                          onClick={() => {
                            setEvtPoster('');
                            setEvtThumb('');
                          }}
                          className="min-h-[38px] px-3 rounded-xl bg-rose-500/15 text-rose-300 font-semibold cursor-pointer"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Poster Fields */}
                  <div className="space-y-4">
                    <div className="grid sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="text-zinc-400 block mb-1">Event Name *</label>
                        <input
                          value={evtTitle}
                          onChange={(e) => setEvtTitle(e.target.value)}
                          placeholder="e.g. Midnight Melodic Takeover"
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">Linked Club *</label>
                        <select
                          value={evtClubId}
                          onChange={(e) => {
                            const nextId = e.target.value;
                            const prevClub = clubs.find((c) => c.id === evtClubId);
                            const nextClub = clubs.find((c) => c.id === nextId);
                            setEvtClubId(nextId);
                            const prevAutoLoc = prevClub
                              ? `${prevClub.city} · ${prevClub.address}`
                              : '';
                            if (nextClub && (!evtLocation.trim() || evtLocation === prevAutoLoc)) {
                              setEvtLocation(`${nextClub.city} · ${nextClub.address}`);
                            }
                          }}
                          className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                        >
                          <option value="">Select Partner Club...</option>
                          {clubs.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name} ({c.city})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="text-zinc-400 block mb-1">
                          Venue Location (auto-filled from club, editable)
                        </label>
                        <input
                          value={evtLocation}
                          onChange={(e) => setEvtLocation(e.target.value)}
                          placeholder="e.g. New Delhi · Qutab Institutional Area"
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">Event Date *</label>
                        <input
                          type="date"
                          value={evtDate}
                          onChange={(e) => {
                            const nextDate = e.target.value;
                            setEvtDate(nextDate);
                            if (!evtVisibleUntil || evtVisibleUntil === evtDate) {
                              setEvtVisibleUntil(nextDate);
                            }
                          }}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">Start Time</label>
                        <input
                          value={evtStartTime}
                          onChange={(e) => setEvtStartTime(e.target.value)}
                          placeholder="10:00 PM"
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">
                          Visible From (optional)
                        </label>
                        <input
                          type="date"
                          value={evtVisibleFrom}
                          onChange={(e) => setEvtVisibleFrom(e.target.value)}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">
                          Auto-Expire After Date (Visible Until)
                        </label>
                        <input
                          type="date"
                          value={evtVisibleUntil}
                          onChange={(e) => setEvtVisibleUntil(e.target.value)}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">Entry Fee</label>
                        <input
                          value={evtEntryFee}
                          onChange={(e) => setEvtEntryFee(e.target.value)}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                        />
                      </div>
                      <div>
                        <label className="text-zinc-400 block mb-1">Display Order (1 = First)</label>
                        <input
                          type="number"
                          min={0}
                          max={9999}
                          value={evtOrder}
                          onChange={(e) => setEvtOrder(Number(e.target.value))}
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="text-zinc-400 block mb-1">Offer / Guest-List Note</label>
                        <input
                          value={evtOfferText}
                          onChange={(e) => setEvtOfferText(e.target.value)}
                          placeholder="Free drink coupon or guest-list access for TONIGHT duos"
                          className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-zinc-400 block mb-1">Short Description</label>
                      <textarea
                        value={evtDesc}
                        onChange={(e) => setEvtDesc(e.target.value)}
                        rows={2}
                        placeholder="DJ lineup, genre vibe, dress notes, or door highlights..."
                        className="w-full p-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-5 pt-1">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={evtPublished}
                          onChange={(e) => setEvtPublished(e.target.checked)}
                          className="w-4 h-4 accent-violet-600"
                        />
                        <span className="text-zinc-200 font-medium">Published Live</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={evtPinned}
                          onChange={(e) => setEvtPinned(e.target.checked)}
                          className="w-4 h-4 accent-amber-500"
                        />
                        <span className="text-amber-300 font-medium">Pin to Top</span>
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={evtFeatured}
                          onChange={(e) => setEvtFeatured(e.target.checked)}
                          className="w-4 h-4 accent-violet-600"
                        />
                        <span className="text-zinc-200">Featured</span>
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      <button
                        type="submit"
                        className="min-h-[44px] px-6 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm cursor-pointer"
                      >
                        {editingEventId ? 'Save Poster Changes' : 'Publish Poster'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowEventForm(false);
                          resetEventForm();
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-white/5 text-zinc-300 font-semibold text-xs cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                </div>
              </form>
            )}

            {/* Status Filter Pills */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              {(
                [
                  { id: 'all', label: `All Posters (${events.length})` },
                  {
                    id: 'tonight',
                    label: `Tonight (${events.filter((x) => getPosterLifecycleStatus(x, todayStr) === 'tonight').length})`,
                  },
                  {
                    id: 'upcoming',
                    label: `Upcoming (${events.filter((x) => getPosterLifecycleStatus(x, todayStr) === 'upcoming').length})`,
                  },
                  {
                    id: 'draft',
                    label: `Draft / Scheduled (${events.filter((x) => {
                      const s = getPosterLifecycleStatus(x, todayStr);
                      return s === 'unpublished' || s === 'scheduled';
                    }).length})`,
                  },
                  {
                    id: 'expired',
                    label: `Expired (${events.filter((x) => getPosterLifecycleStatus(x, todayStr) === 'expired').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setEvtFilter(tab.id)}
                  className={`min-h-[36px] px-3.5 rounded-xl font-semibold cursor-pointer border ${
                    evtFilter === tab.id
                      ? 'bg-violet-600 text-white border-violet-500'
                      : 'bg-[#100D18] text-zinc-400 border-white/10 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {filteredEvents.length === 0 ? (
              <div className="rounded-2xl bg-[#100D18] border border-white/10 p-8 text-center text-xs text-zinc-400">
                No posters match this filter. Click &quot;Add Night Poster&quot; to publish a club poster to What&apos;s On Tonight.
              </div>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {filteredEvents.map((evt, idx) => {
                  const lifecycle = getPosterLifecycleStatus(evt, todayStr);
                  const statusLabel =
                    lifecycle === 'tonight'
                      ? 'LIVE · TONIGHT'
                      : lifecycle === 'upcoming'
                        ? 'LIVE · UPCOMING'
                        : lifecycle === 'scheduled'
                          ? 'SCHEDULED'
                          : lifecycle === 'expired'
                            ? 'EXPIRED · HIDDEN'
                            : 'UNPUBLISHED';
                  const statusColor =
                    lifecycle === 'tonight'
                      ? 'text-violet-300'
                      : lifecycle === 'upcoming'
                        ? 'text-emerald-300'
                        : lifecycle === 'expired'
                          ? 'text-rose-300'
                          : 'text-zinc-400';
                  const prevEvt = idx > 0 ? filteredEvents[idx - 1] : null;
                  const nextEvt =
                    idx < filteredEvents.length - 1 ? filteredEvents[idx + 1] : null;

                  return (
                    <div
                      key={evt.id}
                      className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col justify-between gap-3 text-xs"
                    >
                      <div className="flex items-start gap-3.5">
                        <img
                          src={getSafeImageSrc(
                            evt.posterUrl || evt.thumbnailUrl,
                            CLUB_DEFAULT_IMAGE
                          )}
                          alt={evt.title}
                          className="w-20 aspect-[3/4] rounded-xl object-cover shrink-0 border border-white/10"
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-[11px] font-bold tracking-wider uppercase ${statusColor}`}>
                              {statusLabel}
                            </span>
                            <span className="text-[11px] font-mono-tabular text-zinc-500">
                              Order #{evt.displayOrder ?? 100}
                              {evt.isPinned ? ' · PINNED' : ''}
                            </span>
                          </div>
                          <h3 className="font-display font-bold text-base text-white truncate">
                            {evt.title}
                          </h3>
                          <p className="text-zinc-300 font-medium truncate">
                            {evt.clubName}
                            {evt.location ? ` · ${evt.location}` : ''}
                          </p>
                          <p className="text-zinc-400 font-mono-tabular">
                            Event: {formatPosterDateLabel(evt.eventDate)}
                            {evt.startTime ? ` · ${evt.startTime}` : ''}
                          </p>
                          <p className="text-[11px] text-zinc-500 font-mono-tabular">
                            Visible: {evt.visibleFrom || 'Now'} → {evt.visibleUntil || evt.eventDate}
                          </p>
                          {evt.offerText && (
                            <p className="text-violet-300 truncate">{evt.offerText}</p>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-white/10">
                        <button
                          type="button"
                          disabled={!prevEvt}
                          onClick={async () => {
                            if (!prevEvt) return;
                            const myOrd = evt.displayOrder ?? idx + 1;
                            const prevOrd = prevEvt.displayOrder ?? idx;
                            const newMyOrd = prevOrd < myOrd ? prevOrd : Math.max(0, myOrd - 1);
                            const newPrevOrd = myOrd > prevOrd ? myOrd : prevOrd + 1;
                            await swapEventOrder(evt, newMyOrd, prevEvt, newPrevOrd);
                            audit('event_reordered', 'event', evt.id, `Moved up: ${evt.title}`);
                          }}
                          title="Move earlier"
                          className="min-h-[34px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-35 text-zinc-200 cursor-pointer"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={!nextEvt}
                          onClick={async () => {
                            if (!nextEvt) return;
                            const myOrd = evt.displayOrder ?? idx + 1;
                            const nextOrd = nextEvt.displayOrder ?? idx + 2;
                            const newMyOrd = nextOrd > myOrd ? nextOrd : myOrd + 1;
                            const newNextOrd = myOrd < nextOrd ? myOrd : Math.max(0, nextOrd - 1);
                            await swapEventOrder(evt, newMyOrd, nextEvt, newNextOrd);
                            audit('event_reordered', 'event', evt.id, `Moved down: ${evt.title}`);
                          }}
                          title="Move later"
                          className="min-h-[34px] px-2.5 rounded-lg bg-white/5 hover:bg-white/10 disabled:opacity-35 text-zinc-200 cursor-pointer"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            const nextPinned = !evt.isPinned;
                            await quickUpdateEvent(evt.id, { isPinned: nextPinned });
                            audit('event_pin_toggled', 'event', evt.id, `isPinned=${nextPinned}`);
                          }}
                          className={`min-h-[34px] px-2.5 rounded-lg font-medium flex items-center gap-1 cursor-pointer ${
                            evt.isPinned
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                          }`}
                        >
                          <Pin className="w-3 h-3" />
                          <span>{evt.isPinned ? 'Unpin' : 'Pin'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            const nextPub = !evt.isPublished;
                            await quickUpdateEvent(evt.id, { isPublished: nextPub });
                            audit(
                              'event_publish_toggled',
                              'event',
                              evt.id,
                              `isPublished=${nextPub}`
                            );
                          }}
                          className={`min-h-[34px] px-2.5 rounded-lg font-medium cursor-pointer ${
                            evt.isPublished
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-white/5 text-zinc-300'
                          }`}
                        >
                          {evt.isPublished ? 'Unpublish' : 'Publish'}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingEventId(evt.id);
                            setEvtTitle(evt.title);
                            setEvtDesc(evt.description);
                            setEvtClubId(evt.clubId);
                            setEvtLocation(evt.location || '');
                            setEvtDate(evt.eventDate);
                            setEvtStartTime(evt.startTime);
                            setEvtVisibleFrom(evt.visibleFrom || '');
                            setEvtVisibleUntil(evt.visibleUntil || evt.eventDate);
                            setEvtPoster(evt.posterUrl);
                            setEvtThumb(evt.thumbnailUrl);
                            setEvtEntryFee(evt.entryFee);
                            setEvtOfferText(evt.offerText);
                            setEvtPublished(evt.isPublished);
                            setEvtFeatured(evt.isFeatured);
                            setEvtPinned(Boolean(evt.isPinned));
                            setEvtOrder(evt.displayOrder ?? idx + 1);
                            setShowEventForm(true);
                          }}
                          className="min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-white font-medium cursor-pointer"
                        >
                          Edit / Replace
                        </button>

                        <button
                          type="button"
                          onClick={async () => {
                            await deleteEventById(evt.id);
                            audit('event_deleted', 'event', evt.id, evt.title);
                            setStatusMsg(
                              `Poster "${evt.title}" deleted. Linked club "${evt.clubName}" remains intact.`
                            );
                          }}
                          className="min-h-[34px] px-2.5 rounded-lg bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 ml-auto flex items-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })()}

      {/* 4. USER MANAGEMENT */}
      {section === 'users' && hasPerm('users') && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search by name, UID, email, phone, city, or club..."
                className="w-full min-h-[42px] pl-10 pr-4 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
              />
            </div>
            <select
              value={userGenderFilter}
              onChange={(e) => setUserGenderFilter(e.target.value)}
              className="min-h-[42px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
            >
              <option value="ALL">All Genders</option>
              <option value="Man">Man</option>
              <option value="Woman">Woman</option>
              <option value="Non-binary">Non-binary</option>
            </select>
            <select
              value={userStatusFilter}
              onChange={(e) => setUserStatusFilter(e.target.value)}
              className="min-h-[42px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="blocked">Blocked</option>
            </select>
            {hasPerm('matches') && (
              <button
                type="button"
                disabled={resettingDiscovery}
                onClick={() => handleResetDiscoverySwipes(true)}
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className={`w-4 h-4 ${resettingDiscovery ? 'animate-spin' : ''}`} />
                <span>{resettingDiscovery ? 'Resetting...' : 'Show Every Profile Again'}</span>
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {filteredUsers.map((u) => {
              const pvt = usersPrivateById[u.uid];
              return (
                <div
                  key={u.uid}
                  className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-14 h-14 rounded-xl overflow-hidden bg-[#161124] shrink-0">
                      {getSafeImageSrc(u.primaryPhotoUrl) ? (
                        <img
                          src={getSafeImageSrc(u.primaryPhotoUrl)}
                          alt={u.name}
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center font-display font-bold text-lg text-violet-300">
                          {u.name.slice(0, 1)}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <p className="font-display font-bold text-sm text-white truncate">
                          {u.name}, {u.age}
                        </p>
                        {u.tonightId && (
                          <span className="text-[10px] font-mono-tabular text-amber-300 bg-amber-500/10 px-1.5 py-0.5 rounded">
                            {u.tonightId}
                          </span>
                        )}
                        {u.isVerified && <ShieldCheck className="w-4 h-4 text-violet-400 shrink-0" />}
                        {u.isFeatured && <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />}
                      </div>
                      <p className="text-xs text-zinc-400 truncate">
                        {u.username ? `@${u.username} · ` : ''}
                        {u.gender} · {u.city} · Dest: {u.selectedClubName || 'None'} · Aura:{' '}
                        <span className="font-mono-tabular text-violet-300">{u.auraScore}</span>
                      </p>
                      <p className="text-[11px] text-zinc-500 font-mono-tabular truncate">
                        UID: {u.uid.slice(0, 12)} · {pvt?.email || pvt?.phone || 'No contact'} ·{' '}
                        {u.accountStatus} · {u.followerCount ?? 0} followers ·{' '}
                        {u.isPrivateProfile ? 'private' : 'public'}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setInspectUser(u)}
                      className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-white cursor-pointer"
                    >
                      Activity & Info
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await adminUpdateUserProfile(u.uid, { discoverable: !u.discoverable });
                        audit(
                          'user_discoverable_toggled',
                          'user',
                          u.uid,
                          `discoverable=${!u.discoverable}`
                        );
                      }}
                      className={`min-h-[36px] px-3 rounded-lg text-xs cursor-pointer ${
                        u.discoverable
                          ? 'bg-emerald-500/10 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {u.discoverable ? 'Visible' : 'Show in Swipe'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await adminUpdateUserProfile(u.uid, { isVerified: !u.isVerified });
                        audit('user_verify_toggled', 'user', u.uid, `isVerified=${!u.isVerified}`);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 text-xs text-zinc-200 cursor-pointer"
                    >
                      {u.isVerified ? 'Unverify' : 'Verify'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingUser(u);
                        setEditAura(u.auraScore);
                        setEditBadges(u.auraBadges.join(', '));
                        setEditCity(u.city);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-violet-600/20 text-violet-200 text-xs cursor-pointer"
                    >
                      Aura / Edit
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const nextStatus = u.accountStatus === 'active' ? 'suspended' : 'active';
                        await adminUpdateUserProfile(u.uid, { accountStatus: nextStatus });
                        audit('user_status_changed', 'user', u.uid, `status=${nextStatus}`);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-amber-500/15 text-amber-300 text-xs cursor-pointer"
                    >
                      {u.accountStatus === 'active' ? 'Suspend' : 'Reactivate'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const nextStatus = u.accountStatus === 'blocked' ? 'active' : 'blocked';
                        await adminUpdateUserProfile(u.uid, { accountStatus: nextStatus });
                        audit('user_block_toggled', 'user', u.uid, `status=${nextStatus}`);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-500/15 text-rose-300 text-xs cursor-pointer"
                    >
                      {u.accountStatus === 'blocked' ? 'Unblock' : 'Block'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await adminDeleteUserRecord(u.uid);
                        audit('user_deleted', 'user', u.uid, u.name);
                      }}
                      className="min-h-[36px] px-3 rounded-lg bg-rose-600/20 text-rose-200 text-xs cursor-pointer"
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Safety Reports List */}
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3 mt-4">
            <h3 className="text-base font-display font-bold text-white">
              Safety Reports ({reports.length})
            </h3>
            {reports.length === 0 ? (
              <p className="text-xs text-zinc-400">No safety reports filed.</p>
            ) : (
              <div className="space-y-2.5 max-h-[360px] overflow-y-auto pr-1">
                {reports.map((rep) => (
                  <div
                    key={rep.id}
                    className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-amber-300 uppercase">
                        {rep.targetType} · {rep.status}
                      </span>
                      <span className="text-zinc-500 font-mono-tabular">
                        Target UID: {rep.targetUid}
                      </span>
                    </div>
                    <p className="text-white font-medium">{rep.reason}</p>
                    {rep.details && <p className="text-zinc-400">{rep.details}</p>}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => adminUpdateReport(rep.id, 'resolved', 'Resolved by admin')}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 font-semibold cursor-pointer"
                      >
                        Resolve
                      </button>
                      <button
                        type="button"
                        onClick={() => adminUpdateReport(rep.id, 'dismissed', 'Dismissed')}
                        className="px-3 py-1.5 rounded-lg bg-white/5 text-zinc-300 font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (rep.targetType === 'network') {
                            await adminUpdateNetworkStatus(rep.targetId, 'suspended');
                            await adminUpdateReport(rep.id, 'resolved', 'Network suspended');
                            audit('report_network_suspended', 'network', rep.targetId, rep.reason);
                          } else if (rep.targetType === 'crew') {
                            await adminUpdateCrewStatus(rep.targetId, 'suspended');
                            await adminUpdateReport(rep.id, 'resolved', 'Crew suspended');
                            audit('report_crew_suspended', 'crew', rep.targetId, rep.reason);
                          } else {
                            await adminUpdateUserProfile(rep.targetUid, { accountStatus: 'blocked' });
                            await adminUpdateReport(rep.id, 'resolved', 'User blocked');
                            audit('report_user_blocked', 'user', rep.targetUid, rep.reason);
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 font-semibold cursor-pointer"
                      >
                        {rep.targetType === 'network'
                          ? 'Suspend Network'
                          : rep.targetType === 'crew'
                            ? 'Suspend Crew'
                            : 'Block User'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Inspect User & Live Activity Modal */}
          {inspectUser && (() => {
            const pvt = usersPrivateById[inspectUser.uid];
            const userMatches = matches.filter((m) => m.participants.includes(inspectUser.uid));
            const userGls = guestListRequests.filter((g) => g.participants.includes(inspectUser.uid));
            const userReports = reports.filter(
              (r) => r.targetUid === inspectUser.uid || r.reporterUid === inspectUser.uid
            );
            return (
              <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
                <div className="max-w-lg w-full rounded-3xl bg-[#100D18] border border-violet-500/30 p-6 space-y-4 text-xs">
                  <div className="flex items-center justify-between">
                    <h3 className="text-lg font-display font-bold text-white">
                      {inspectUser.name}, {inspectUser.age}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setInspectUser(null)}
                      className="w-8 h-8 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-1.5">
                    <p className="text-amber-300 font-mono-tabular font-bold">
                      TONIGHT ID: {inspectUser.tonightId || 'Pending'}
                    </p>
                    <p className="text-zinc-400 font-mono-tabular">UID: {inspectUser.uid}</p>
                    <p className="text-zinc-300">Email: {pvt?.email || 'N/A'}</p>
                    <p className="text-zinc-300">Phone: {pvt?.phone || 'N/A'}</p>
                    <p className="text-zinc-300">
                      Status: {inspectUser.accountStatus} · {inspectUser.nightlifeStatus} ·{' '}
                      {inspectUser.isPrivateProfile ? 'Private Profile' : 'Public Profile'}
                    </p>
                    <p className="text-zinc-300">
                      Social: {inspectUser.followerCount ?? 0} followers · {inspectUser.followingCount ?? 0} following ·{' '}
                      {networkMembers.filter((m) => m.userUid === inspectUser.uid).length} networks
                    </p>
                    <p className="text-zinc-300">
                      Referral Code: <span className="font-mono-tabular">{inspectUser.referralCode}</span>
                    </p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-[#07050C] border border-white/10 p-3">
                      <p className="text-lg font-display font-bold text-white font-mono-tabular">
                        {userMatches.length}
                      </p>
                      <p className="text-zinc-500">Matches</p>
                    </div>
                    <div className="rounded-xl bg-[#07050C] border border-white/10 p-3">
                      <p className="text-lg font-display font-bold text-white font-mono-tabular">
                        {userGls.length}
                      </p>
                      <p className="text-zinc-500">Guest-Lists</p>
                    </div>
                    <div className="rounded-xl bg-[#07050C] border border-white/10 p-3">
                      <p className="text-lg font-display font-bold text-white font-mono-tabular">
                        {userReports.length}
                      </p>
                      <p className="text-zinc-500">Reports</p>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {editingUser && (
            <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-violet-500/30 p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-display font-bold text-white">
                    Adjust {editingUser.name}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setEditingUser(null)}
                    className="w-8 h-8 rounded-full bg-white/5 text-zinc-300 flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="space-y-3">
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">Aura Score (0 - 10000)</label>
                    <input
                      type="number"
                      min={0}
                      max={10000}
                      value={editAura}
                      onChange={(e) => setEditAura(Number(e.target.value))}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">
                      Aura Badges (comma separated, max 6)
                    </label>
                    <input
                      value={editBadges}
                      onChange={(e) => setEditBadges(e.target.value)}
                      placeholder="VIP Regular, Afterhours Host"
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-zinc-400 block mb-1">City</label>
                    <input
                      value={editCity}
                      onChange={(e) => setEditCity(e.target.value)}
                      className="w-full min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const badges = editBadges
                        .split(',')
                        .map((s) => s.trim())
                        .filter(Boolean)
                        .slice(0, 6);
                      await adminUpdateUserProfile(editingUser.uid, {
                        auraScore: Math.max(0, Math.min(10000, editAura)),
                        auraBadges: badges,
                        city: editCity.trim() || editingUser.city,
                      });
                      audit('user_profile_adjusted', 'user', editingUser.uid, editingUser.name);
                      setEditingUser(null);
                      setStatusMsg('User Aura & profile updated.');
                    }}
                    className="w-full min-h-[44px] rounded-xl bg-violet-600 text-white font-semibold text-xs cursor-pointer"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4B. NETWORKS, CREWS & PERMANENT UNIQUE IDS */}
      {section === 'networks' && hasPerm('users') && (() => {
        const q = netAdminSearch.trim().toLowerCase();
        const filteredNetworks = networks.filter(
          (n) =>
            !q ||
            n.name.toLowerCase().includes(q) ||
            n.netId.toLowerCase().includes(q) ||
            n.city.toLowerCase().includes(q) ||
            n.ownerTonightId.toLowerCase().includes(q) ||
            n.ownerName.toLowerCase().includes(q)
        );
        const filteredCrews = crews.filter(
          (c) =>
            !q ||
            c.name.toLowerCase().includes(q) ||
            c.crewId.toLowerCase().includes(q) ||
            c.networkName.toLowerCase().includes(q) ||
            c.networkNetId.toLowerCase().includes(q)
        );
        const filteredRequests = joinRequests.filter(
          (r) =>
            !q ||
            r.targetName.toLowerCase().includes(q) ||
            r.targetCode.toLowerCase().includes(q) ||
            r.applicantName.toLowerCase().includes(q) ||
            r.applicantTonightId.toLowerCase().includes(q)
        );
        const filteredFollows = follows.filter(
          (f) =>
            !q ||
            f.followerName.toLowerCase().includes(q) ||
            f.followerTonightId.toLowerCase().includes(q) ||
            f.targetName.toLowerCase().includes(q) ||
            f.targetCode.toLowerCase().includes(q)
        );

        return (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-display font-bold text-white flex items-center gap-2">
                  <Globe className="w-5 h-5 text-violet-400" />
                  <span>Networks, Crews &amp; Unique IDs</span>
                </h2>
                <p className="text-xs text-zinc-400">
                  Audit NET-XXXXXX &amp; CREW-XXXXXX spaces, member/follower counts, join requests, follows, and blocks.
                </p>
              </div>
              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={netAdminSearch}
                  onChange={(e) => setNetAdminSearch(e.target.value)}
                  placeholder="Search NET-ID, CREW-ID, TON-ID, or name..."
                  className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {[
                { id: 'networks', label: `Networks (${filteredNetworks.length})` },
                { id: 'crews', label: `Crews (${filteredCrews.length})` },
                { id: 'requests', label: `Join Requests (${filteredRequests.length})` },
                { id: 'follows', label: `Follows (${filteredFollows.length})` },
                { id: 'blocks', label: `Blocks (${userBlocks.length})` },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setNetAdminTab(t.id as typeof netAdminTab)}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                    netAdminTab === t.id
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#100D18] border border-white/10 text-zinc-300'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            {netAdminTab === 'networks' && (
              <div className="space-y-2.5">
                {filteredNetworks.length === 0 ? (
                  <p className="text-xs text-zinc-400">No networks found.</p>
                ) : (
                  filteredNetworks.map((net) => {
                    const isVerifiedHostNet = isNetworkVerifiedForHosting(net);
                    return (
                      <div
                        key={net.id}
                        className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedNetworkId(net.id);
                                setSection('network_promoters');
                              }}
                              className="font-mono-tabular font-bold text-[#FACC15] hover:underline cursor-pointer"
                            >
                              {net.netId}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setInspectedNetworkId(net.id);
                                setSection('network_promoters');
                              }}
                              className="text-sm font-display font-bold text-white hover:text-[#FACC15] truncate cursor-pointer"
                            >
                              {net.name}
                            </button>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                                net.status === 'active'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {net.status}
                            </span>
                            <span
                              className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                                isVerifiedHostNet
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : net.hostVerificationStatus === 'rejected'
                                    ? 'bg-rose-500/15 text-rose-300'
                                    : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {isVerifiedHostNet
                                ? 'Verified Host'
                                : net.hostVerificationStatus === 'rejected'
                                  ? 'Not Qualified'
                                  : 'Pending Host Check'}
                            </span>
                          </div>
                          <p className="text-zinc-400">
                            Owner: {net.ownerName} ({net.ownerTonightId || net.ownerUid.slice(0, 8)}) · {net.city} ·{' '}
                            {net.visibility} · {net.memberCount} members · {net.followerCount} followers ·{' '}
                            {crewMembers.filter((cm) => cm.networkId === net.id).length} crew memberships
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setInspectedNetworkId(net.id);
                              setSection('network_promoters');
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-violet-600/25 hover:bg-violet-600/40 text-violet-100 font-semibold flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Open ID</span>
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              const nextStatus = net.status === 'active' ? 'suspended' : 'active';
                              await adminUpdateNetworkStatus(net.id, nextStatus);
                              audit('network_status_changed', 'network', net.id, `${net.netId} -> ${nextStatus}`);
                              setStatusMsg(`Network ${net.netId} marked ${nextStatus}.`);
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-amber-500/15 text-amber-300 font-semibold cursor-pointer"
                          >
                            {net.status === 'active' ? 'Suspend' : 'Restore'}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteNetworkCompletely(net);
                              audit('network_deleted', 'network', net.id, `${net.name} (${net.netId})`);
                              setStatusMsg(`Deleted network ${net.name}.`);
                            }}
                            className="min-h-[36px] px-3 rounded-lg bg-rose-500/15 text-rose-300 font-semibold cursor-pointer"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {netAdminTab === 'crews' && (
              <div className="space-y-2.5">
                {filteredCrews.length === 0 ? (
                  <p className="text-xs text-zinc-400">No crews found.</p>
                ) : (
                  filteredCrews.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono-tabular font-bold text-violet-300">
                            {c.crewId}
                          </span>
                          <span className="text-sm font-display font-bold text-white truncate">
                            {c.name}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded ${
                              c.status === 'active'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {c.status}
                          </span>
                        </div>
                        <p className="text-zinc-400">
                          Network: {c.networkName} ({c.networkNetId}) · {c.visibility} · {c.memberCount} members ·{' '}
                          {c.followerCount} followers · {c.adminUids.length} admins
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={async () => {
                            const nextStatus = c.status === 'active' ? 'suspended' : 'active';
                            await adminUpdateCrewStatus(c.id, nextStatus);
                            audit('crew_status_changed', 'crew', c.id, `${c.crewId} -> ${nextStatus}`);
                            setStatusMsg(`Crew ${c.crewId} marked ${nextStatus}.`);
                          }}
                          className="min-h-[36px] px-3 rounded-lg bg-amber-500/15 text-amber-300 font-semibold cursor-pointer"
                        >
                          {c.status === 'active' ? 'Suspend' : 'Restore'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const parentNet = networks.find((n) => n.id === c.networkId) || null;
                            await deleteCrewCompletely(c, parentNet);
                            audit('crew_deleted', 'crew', c.id, `${c.name} (${c.crewId})`);
                            setStatusMsg(`Deleted crew ${c.name}.`);
                          }}
                          className="min-h-[36px] px-3 rounded-lg bg-rose-500/15 text-rose-300 font-semibold cursor-pointer"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {netAdminTab === 'requests' && (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {filteredRequests.map((req) => (
                  <div
                    key={req.id}
                    className="rounded-xl bg-[#100D18] border border-white/10 px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-white">
                        {req.applicantName} ({req.applicantTonightId || req.applicantUid.slice(0, 8)}) →{' '}
                        {req.targetName} ({req.targetCode})
                      </p>
                      <p className="text-zinc-400">
                        {req.targetType.toUpperCase()} · Status: {req.status.toUpperCase()}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {netAdminTab === 'follows' && (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {filteredFollows.map((f) => (
                  <div
                    key={f.id}
                    className="rounded-xl bg-[#100D18] border border-white/10 px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <p className="text-white">
                      {f.followerName} ({f.followerTonightId || 'User'}) follows{' '}
                      <strong>{f.targetName}</strong> ({f.targetCode || f.targetType})
                    </p>
                    <span className="uppercase text-zinc-400 font-mono-tabular">{f.targetType}</span>
                  </div>
                ))}
              </div>
            )}

            {netAdminTab === 'blocks' && (
              <div className="space-y-2 max-h-96 overflow-y-auto pr-1">
                {userBlocks.length === 0 ? (
                  <p className="text-xs text-zinc-400">No active user block records.</p>
                ) : (
                  userBlocks.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl bg-[#100D18] border border-white/10 px-4 py-3 text-xs text-zinc-300 font-mono-tabular"
                    >
                      Blocker: {b.blockerUid} → Blocked: {b.blockedUid}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        );
      })()}

      {/* 4B. NETWORK PROMOTERS & HOST VERIFICATION */}
      {section === 'network_promoters' && isAdmin && (hasPerm('promoters') || hasPerm('users')) && (
        <AdminNetworkPromotersPanel
          me={me}
          users={users}
          networks={networks}
          crews={crews}
          networkMembers={networkMembers}
          crewMembers={crewMembers}
          follows={follows}
          joinRequests={joinRequests}
          inspectedNetworkId={inspectedNetworkId}
          onInspectNetworkId={setInspectedNetworkId}
          onAudit={audit}
          onStatus={setStatusMsg}
          onError={setErrorMsg}
        />
      )}

      {/* 5. MATCH MANAGEMENT */}
      {section === 'matches' && hasPerm('matches') && (
        <div className="space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-display font-bold text-white">
                All Matches ({matches.length})
              </h2>
              <p className="text-xs text-zinc-400">
                Click Show Every Profile Again to clear all swipes and matches so everyone appears in each other&apos;s Swipe deck again.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={resettingDiscovery}
                onClick={() => handleResetDiscoverySwipes(true)}
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className={`w-4 h-4 ${resettingDiscovery ? 'animate-spin' : ''}`} />
                <span>
                  {resettingDiscovery ? 'Resetting...' : 'Show Every Profile Again'}
                </span>
              </button>
              <button
                type="button"
                disabled={resettingDiscovery}
                onClick={() => handleResetDiscoverySwipes(false)}
                className="min-h-[42px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 disabled:opacity-60 text-zinc-200 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Reset Skipped &amp; Unmatched Only
              </button>
            </div>
          </div>
          {matches.map((m) => {
            const isExpired =
              m.status !== 'active' || (m.expiresAt && m.expiresAt.toMillis() <= Date.now());
            return (
              <div
                key={m.id}
                className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <p className="font-display font-bold text-sm text-white">
                    {m.userAName} + {m.userBName}
                  </p>
                  <p className="text-zinc-400 font-mono-tabular">
                    ID: {m.id} · {isExpired ? 'EXPIRED / ARCHIVED' : 'ACTIVE 24H'} · Status: {m.status}
                  </p>
                  <p className="text-zinc-400">
                    Club:{' '}
                    {m.confirmedClubName || `${m.userAClubName || 'None'} / ${m.userBClubName || 'None'}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                  <button
                    type="button"
                    onClick={async () => {
                      await adminResetSingleMatch(m);
                      audit(
                        'match_reopened_discovery',
                        'match',
                        m.id,
                        `${m.userAName} + ${m.userBName}`
                      );
                      setStatusMsg(
                        `${m.userAName} and ${m.userBName} have been reset and can now appear on each other's discovery deck.`
                      );
                    }}
                    className="min-h-[36px] px-3.5 rounded-lg bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Re-open in Discovery</span>
                  </button>
                  {m.status !== 'removed' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await adminRemoveMatch(m.id);
                        audit('match_removed', 'match', m.id, `${m.userAName} + ${m.userBName}`);
                      }}
                      className="min-h-[36px] px-3.5 rounded-lg bg-rose-500/15 text-rose-300 font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" />
                      <span>Remove Match</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 6. GUEST-LIST MANAGEMENT (ADMIN & PROMOTERS) */}
      {section === 'guestlists' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h2 className="text-lg font-display font-bold text-white">
              Guest-List Requests ({visibleGuestLists.length})
            </h2>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={glFilter}
                onChange={(e) => setGlFilter(e.target.value as 'ALL' | GuestListStatus)}
                className="min-h-[38px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
              >
                <option value="ALL">All Statuses</option>
                <option value="pending_promoter">Pending Promoter</option>
                <option value="listed">Listed</option>
                <option value="checked_in">Checked In</option>
                <option value="cancelled">Cancelled</option>
                <option value="no_show">No Show</option>
                <option value="declined">Declined</option>
              </select>
              <button
                type="button"
                onClick={() => exportGuestListCsv(visibleGuestLists)}
                className="min-h-[38px] px-4 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV / Excel</span>
              </button>
            </div>
          </div>

          {visibleGuestLists.length === 0 ? (
            <div className="rounded-2xl bg-[#100D18] border border-white/10 p-8 text-center text-xs text-zinc-400">
              No guest-list requests matching the selected filter.
            </div>
          ) : (
            <div className="space-y-3">
              {visibleGuestLists.map((req) => (
                <div
                  key={req.id}
                  className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 text-xs"
                >
                  <div className="space-y-1">
                    <p className="font-display font-bold text-base text-white">
                      {req.clubName} — {req.userAName} & {req.userBName}
                    </p>
                    <p className="text-zinc-400">
                      WhatsApp Opened: {req.whatsappOpened ? 'Yes' : 'No'}
                      {req.promoterCode ? ` · Promoter Code: ${req.promoterCode}` : ''}
                      {req.eventTitle ? ` · Event: ${req.eventTitle}` : ''}
                    </p>
                    <p className="text-zinc-300">
                      Status:{' '}
                      <strong className="capitalize">
                        {req.clubConfirmationStatus.replace('_', ' ')}
                      </strong>{' '}
                      · Attendance: {req.attendanceConfirmed ? 'Confirmed' : 'Pending'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateGuestListConfirmation(req, 'listed', false, req.notes, me.uid)
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-emerald-500/15 text-emerald-300 font-semibold cursor-pointer"
                    >
                      Approve & List
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateGuestListConfirmation(req, 'checked_in', true, req.notes, me.uid)
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-violet-600 text-white font-semibold flex items-center gap-1 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Checked In</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateGuestListConfirmation(req, 'cancelled', false, 'Cancelled', me.uid)
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-white/5 text-zinc-300 font-semibold cursor-pointer"
                    >
                      Cancelled
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateGuestListConfirmation(req, 'no_show', false, 'Marked no-show', me.uid)
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-amber-500/15 text-amber-300 font-semibold cursor-pointer"
                    >
                      No-Show
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateGuestListConfirmation(req, 'declined', false, 'Capacity full', me.uid)
                      }
                      className="min-h-[36px] px-3 rounded-lg bg-rose-500/15 text-rose-300 font-semibold cursor-pointer"
                    >
                      Decline
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 7. PROMOTERS & REFERRALS */}
      {section === 'promoters' && (
        <div className="space-y-6">
          {hasPerm('promoters') && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!promUid.trim() || !promName.trim() || !promCode.trim()) {
                  setErrorMsg('Promoter User UID, Name, and Referral Code are required.');
                  return;
                }
                const targetUser = users.find((x) => x.uid === promUid.trim());
                await upsertPromoter({
                  uid: promUid.trim(),
                  tonightId: targetUser?.tonightId || '',
                  name: promName.trim(),
                  email: promEmail.trim(),
                  whatsapp: promWhatsapp.trim(),
                  referralCode: promCode.trim().toUpperCase(),
                  assignedClubIds: promClubs,
                  active: true,
                  isCoordinatorEligible: true,
                  coordinatorAvailable: true,
                });
                await syncCoordinatorDirectoryFromPromoter({
                  uid: promUid.trim(),
                  tonightId: targetUser?.tonightId || '',
                  name: promName.trim(),
                  assignedClubIds: promClubs,
                  isCoordinatorEligible: true,
                  coordinatorAvailable: true,
                  active: true,
                });
                audit('promoter_saved', 'promoter', promUid.trim(), promCode.trim().toUpperCase());
                setPromUid('');
                setPromName('');
                setPromEmail('');
                setPromCode('');
                setPromClubs([]);
                setStatusMsg('Authorized promoter saved.');
              }}
              className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-5 space-y-4"
            >
              <h2 className="text-base font-display font-bold text-white">Authorize Promoter</h2>
              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <select
                  value={promUid}
                  onChange={(e) => {
                    const u = users.find((x) => x.uid === e.target.value);
                    setPromUid(e.target.value);
                    if (u) {
                      setPromName(u.name);
                      setPromEmail(usersPrivateById[u.uid]?.email || '');
                      setPromCode(u.referralCode);
                    }
                  }}
                  className="min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                >
                  <option value="">Select Registered User...</option>
                  {users.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.name} ({u.city})
                    </option>
                  ))}
                </select>
                <input
                  value={promCode}
                  onChange={(e) => setPromCode(e.target.value.toUpperCase())}
                  placeholder="Referral Code (e.g. DEVRAJ10)"
                  className="min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
                />
                <input
                  value={promName}
                  onChange={(e) => setPromName(e.target.value)}
                  placeholder="Promoter Name"
                  className="min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                />
                <input
                  value={promWhatsapp}
                  onChange={(e) => setPromWhatsapp(e.target.value)}
                  placeholder="Promoter WhatsApp"
                  className="min-h-[42px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
                />
              </div>
              <div className="flex flex-wrap gap-2">
                {clubs.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() =>
                      setPromClubs((prev) =>
                        prev.includes(c.id) ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                      )
                    }
                    className={`px-3 py-1.5 rounded-lg text-xs border cursor-pointer ${
                      promClubs.includes(c.id)
                        ? 'bg-violet-600/25 border-violet-400 text-white'
                        : 'bg-[#07050C] border-white/10 text-zinc-400'
                    }`}
                  >
                    {c.name}
                  </button>
                ))}
              </div>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl bg-violet-600 text-white text-xs font-semibold cursor-pointer"
              >
                Save Promoter
              </button>
            </form>
          )}

          {/* Shareable Referral Links */}
          <div className="grid sm:grid-cols-2 gap-3">
            {promoters.map((p) => {
              const refUrl = `${window.location.origin}/?ref=${encodeURIComponent(p.referralCode)}`;
              const pRefs = referrals.filter((r) => r.referralCode === p.referralCode).length;
              return (
                <div
                  key={p.uid}
                  className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-display font-bold text-white truncate">{p.name}</p>
                    <p className="text-violet-300 font-mono-tabular">
                      {p.referralCode} · {pRefs} registrations
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(refUrl);
                      setStatusMsg(`Copied referral link: ${refUrl}`);
                    }}
                    className="min-h-[36px] px-3 rounded-lg bg-white/5 hover:bg-white/10 text-zinc-200 flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Link</span>
                  </button>
                </div>
              );
            })}
          </div>

          {promoterRecord && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!regGuestName.trim() || !regGuestUid.trim()) return;
                const c = clubs.find((x) => x.id === regClubId) || null;
                await promoterRegisterReferralGuest(
                  promoterRecord,
                  regGuestUid.trim(),
                  regGuestName.trim(),
                  c,
                  'guest_listed'
                );
                setRegGuestName('');
                setRegGuestUid('');
                setStatusMsg('Guest referral logged.');
              }}
              className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3 text-xs"
            >
              <h3 className="text-sm font-display font-bold text-white">
                Register Guest via Your Code ({promoterRecord.referralCode})
              </h3>
              <div className="grid sm:grid-cols-3 gap-2.5">
                <input
                  value={regGuestName}
                  onChange={(e) => setRegGuestName(e.target.value)}
                  placeholder="Guest Name"
                  className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                />
                <input
                  value={regGuestUid}
                  onChange={(e) => setRegGuestUid(e.target.value)}
                  placeholder="Guest User ID"
                  className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                />
                <select
                  value={regClubId}
                  onChange={(e) => setRegClubId(e.target.value)}
                  className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                >
                  <option value="">Select Club</option>
                  {clubs.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-xl bg-violet-600 text-white font-semibold cursor-pointer"
              >
                Register Referral
              </button>
            </form>
          )}

          <div className="space-y-3">
            <h3 className="text-base font-display font-bold text-white">
              Referral Activity ({visibleReferrals.length})
            </h3>
            {visibleReferrals.length === 0 ? (
              <p className="text-xs text-zinc-400">No referral activity recorded yet.</p>
            ) : (
              visibleReferrals.map((r) => (
                <div
                  key={r.id}
                  className="rounded-2xl bg-[#100D18] border border-white/10 p-4 flex items-center justify-between text-xs"
                >
                  <div>
                    <p className="font-semibold text-white">{r.referredUserName || r.referredUserUid}</p>
                    <p className="text-zinc-400">
                      Code: <span className="font-mono-tabular text-violet-300">{r.referralCode}</span>
                      {r.clubName ? ` · ${r.clubName}` : ''}
                    </p>
                  </div>
                  <span className="capitalize text-emerald-300 font-semibold">
                    {r.status.replace('_', ' ')}
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* 8. COMPLETE APP CONTENT, BRANDING, WHATSAPP, DISCOVERY & FEATURE CONTROLS */}
      {section === 'content' && hasPerm('content') && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await updateGlobalAppSettings({
              appName,
              appLogoUrl,
              accentColor,
              maxActiveMatches,
              matchDurationHours,
              minAge,
              ageGateText,
              communityGuidelines,
              emergencyHelpText,
              whatsappNumber,
              whatsappMessageTemplate,
              heroHeadline,
              heroSubheadline,
              heroBannerUrl,
              clubsSectionTitle,
              eventsSectionTitle,
              announcements: announcementsText
                .split('\n')
                .map((s) => s.trim())
                .filter(Boolean)
                .slice(0, 5),
              features,
            });
            audit('global_settings_updated', 'appSettings', 'global', `Updated ${appName} live settings`);
            setStatusMsg('All app content, theme, WhatsApp config, and feature toggles saved live.');
          }}
          className="space-y-6 text-xs"
        >
          <div className="grid lg:grid-cols-2 gap-6">
            {/* Brand, Theme & Banners */}
            <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Palette className="w-4 h-4 text-violet-400" />
                <h2 className="text-lg font-display font-bold text-white">
                  Branding, Theme & Homepage
                </h2>
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-zinc-400 block mb-1">App Name</label>
                  <input
                    value={appName}
                    onChange={(e) => setAppName(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">Theme Accent Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={accentColor}
                      onChange={(e) => setAccentColor(e.target.value)}
                      className="w-11 h-10 rounded-xl bg-transparent border border-white/10 cursor-pointer"
                    />
                    <input
                      value={accentColor}
                      onChange={(e) => setAccentColor(e.target.value)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={appLogoInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) setAppLogoUrl(await compressImageFile(file, 400));
                  }}
                />
                {getSafeImageSrc(appLogoUrl) && (
                  <img
                    src={getSafeImageSrc(appLogoUrl)}
                    alt="App logo"
                    className="w-10 h-10 rounded-xl object-cover border border-white/10"
                  />
                )}
                <button
                  type="button"
                  onClick={() => appLogoInputRef.current?.click()}
                  className="min-h-[38px] px-3.5 rounded-xl bg-white/5 border border-white/10 text-white font-semibold cursor-pointer"
                >
                  Upload Custom App Logo
                </button>
                {appLogoUrl && (
                  <button
                    type="button"
                    onClick={() => setAppLogoUrl('')}
                    className="text-rose-300 cursor-pointer"
                  >
                    Reset Logo
                  </button>
                )}
              </div>

              <div>
                <label className="text-zinc-400 block mb-1">Hero Headline</label>
                <input
                  value={heroHeadline}
                  onChange={(e) => setHeroHeadline(e.target.value)}
                  className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                />
              </div>
              <div>
                <label className="text-zinc-400 block mb-1">Hero Subheadline</label>
                <input
                  value={heroSubheadline}
                  onChange={(e) => setHeroSubheadline(e.target.value)}
                  className="w-full min-h-[40px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-zinc-400 block mb-1">Clubs Section Heading</label>
                  <input
                    value={clubsSectionTitle}
                    onChange={(e) => setClubsSectionTitle(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">Events Section Heading</label>
                  <input
                    value={eventsSectionTitle}
                    onChange={(e) => setEventsSectionTitle(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
              </div>
              <div>
                <input
                  ref={heroBannerInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (file) setHeroBannerUrl(await compressImageFile(file, 1280));
                  }}
                />
                <button
                  type="button"
                  onClick={() => heroBannerInputRef.current?.click()}
                  className="min-h-[38px] px-4 rounded-xl bg-white/5 border border-white/10 text-white font-semibold cursor-pointer"
                >
                  Upload Custom Hero Banner
                </button>
              </div>
              <div>
                <label className="text-zinc-400 block mb-1">
                  Live Nightlife Announcements (1 per line, max 5)
                </label>
                <textarea
                  value={announcementsText}
                  onChange={(e) => setAnnouncementsText(e.target.value)}
                  rows={3}
                  className="w-full p-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                />
              </div>
            </div>

            {/* WhatsApp, Discovery, Age Policies & Feature Toggles */}
            <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-violet-400" />
                <h2 className="text-lg font-display font-bold text-white">
                  WhatsApp, Discovery & Feature Flags
                </h2>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-zinc-400 block mb-1">
                    <Phone className="w-3 h-3 inline mr-1" />
                    Official WhatsApp Number
                  </label>
                  <input
                    value={whatsappNumber}
                    onChange={(e) => setWhatsappNumber(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">
                    WhatsApp Template ({'{clubName}'})
                  </label>
                  <input
                    value={whatsappMessageTemplate}
                    onChange={(e) => setWhatsappMessageTemplate(e.target.value)}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="text-zinc-400 block mb-1">Match Expiry (hrs)</label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={matchDurationHours}
                    onChange={(e) => setMatchDurationHours(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">Max Active Matches</label>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={maxActiveMatches}
                    onChange={(e) => setMaxActiveMatches(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
                <div>
                  <label className="text-zinc-400 block mb-1">Min Age (18+)</label>
                  <input
                    type="number"
                    min={18}
                    max={30}
                    value={minAge}
                    onChange={(e) => setMinAge(Number(e.target.value))}
                    className="w-full min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                  />
                </div>
              </div>

              <div>
                <label className="text-zinc-400 block mb-1">Community Safety Guidelines</label>
                <textarea
                  value={communityGuidelines}
                  onChange={(e) => setCommunityGuidelines(e.target.value)}
                  rows={2}
                  className="w-full p-3 rounded-xl bg-[#07050C] border border-white/10 text-xs text-white"
                />
              </div>

              <div className="space-y-2 pt-2 border-t border-white/10">
                <p className="font-semibold text-zinc-300">Enable / Disable App Features</p>
                <div className="grid grid-cols-2 gap-2.5">
                  {(
                    [
                      { key: 'discoveryEnabled', label: 'Swipe Discovery' },
                      { key: 'guestListEnabled', label: 'WhatsApp Guest-List' },
                      { key: 'eventsEnabled', label: 'Club Events' },
                      { key: 'promotionsEnabled', label: 'Club Promotions' },
                      { key: 'referralsEnabled', label: 'Promoter Referrals' },
                      { key: 'auraScoreEnabled', label: 'Aura Score' },
                    ] as { key: keyof AppFeatureFlags; label: string }[]
                  ).map((f) => (
                    <label key={f.key} className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={features[f.key]}
                        onChange={(e) =>
                          setFeatures((prev) => ({ ...prev, [f.key]: e.target.checked }))
                        }
                        className="w-4 h-4 accent-violet-600"
                      />
                      <span className="text-zinc-200">{f.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </div>

          <button
            type="submit"
            className="min-h-[48px] px-7 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm cursor-pointer"
          >
            Publish All App Content & Settings
          </button>
        </form>
      )}

      {/* 9. SECURITY, ADMIN PERMISSIONS, PASSCODE & AUDIT LOGS */}
      {section === 'security' && (hasPerm('security') || isSuperAdmin) && (
        <div className="space-y-6 text-xs">
          <div className="grid lg:grid-cols-2 gap-6">
            {/* Change Admin Passcode */}
            <form
              onSubmit={handleChangePasscode}
              className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-violet-400" />
                  <h2 className="text-base font-display font-bold text-white">
                    Hidden 10-Tap Passcode
                  </h2>
                </div>
                {!adminSessionToken && (
                  <button
                    type="button"
                    onClick={onRequestPasscodeUnlock}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/15 text-amber-300 font-semibold cursor-pointer"
                  >
                    Unlock Server Session
                  </button>
                )}
              </div>
              <p className="text-zinc-400 leading-relaxed">
                Passcode checks run strictly on the Express server with timing-safe comparison and automatic 5-attempt lockout protection.
              </p>
              <div className="space-y-3">
                <input
                  type="password"
                  value={currentPasscode}
                  onChange={(e) => setCurrentPasscode(e.target.value)}
                  placeholder="Current Passcode"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-white"
                />
                <input
                  type="password"
                  value={newPasscode}
                  onChange={(e) => setNewPasscode(e.target.value)}
                  placeholder="New Passcode (min 6 chars)"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-white"
                />
                <input
                  type="password"
                  value={confirmNewPasscode}
                  onChange={(e) => setConfirmNewPasscode(e.target.value)}
                  placeholder="Confirm New Passcode"
                  className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-white"
                />
              </div>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
              >
                Update Server Passcode
              </button>
            </form>

            {/* Manage Super Admin & Delegated Admins */}
            {isSuperAdmin && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newAdminUid.trim() || !newAdminEmail.trim()) {
                    setErrorMsg('User UID and Email are required to grant admin access.');
                    return;
                  }
                  const exists = admins.some((a) => a.uid === newAdminUid.trim());
                  await upsertAdminRole(
                    {
                      uid: newAdminUid.trim(),
                      email: newAdminEmail.trim(),
                      name: newAdminName.trim() || newAdminEmail.trim(),
                      role: newAdminRole,
                      permissions:
                        newAdminRole === 'super_admin'
                          ? ADMIN_PERMISSION_OPTIONS.map((p) => p.id)
                          : newAdminPerms,
                      active: true,
                    },
                    exists
                  );
                  audit(
                    'admin_role_assigned',
                    'admin',
                    newAdminUid.trim(),
                    `${newAdminRole}: ${newAdminEmail.trim()}`
                  );
                  setNewAdminUid('');
                  setNewAdminEmail('');
                  setNewAdminName('');
                  setStatusMsg('Admin account permissions updated.');
                }}
                className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4"
              >
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-violet-400" />
                  <h2 className="text-base font-display font-bold text-white">
                    Create Admin & Permissions
                  </h2>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <select
                    value={newAdminUid}
                    onChange={(e) => {
                      const u = users.find((x) => x.uid === e.target.value);
                      setNewAdminUid(e.target.value);
                      if (u) {
                        setNewAdminName(u.name);
                        setNewAdminEmail(usersPrivateById[u.uid]?.email || '');
                      }
                    }}
                    className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  >
                    <option value="">Select Registered User...</option>
                    {users.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.name} ({usersPrivateById[u.uid]?.email || u.uid.slice(0, 8)})
                      </option>
                    ))}
                  </select>
                  <select
                    value={newAdminRole}
                    onChange={(e) =>
                      setNewAdminRole(e.target.value as 'super_admin' | 'admin')
                    }
                    className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  >
                    <option value="admin">Delegated Admin</option>
                    <option value="super_admin">Super Admin</option>
                  </select>
                  <input
                    value={newAdminUid}
                    onChange={(e) => setNewAdminUid(e.target.value)}
                    placeholder="Admin Firebase UID"
                    className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white font-mono-tabular"
                  />
                  <input
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="Admin Email"
                    className="min-h-[40px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-white"
                  />
                </div>

                {newAdminRole === 'admin' && (
                  <div className="grid grid-cols-2 gap-2">
                    {ADMIN_PERMISSION_OPTIONS.map((opt) => (
                      <label key={opt.id} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={newAdminPerms.includes(opt.id)}
                          onChange={(e) =>
                            setNewAdminPerms((prev) =>
                              e.target.checked
                                ? [...prev, opt.id]
                                : prev.filter((p) => p !== opt.id)
                            )
                          }
                          className="w-4 h-4 accent-violet-600"
                        />
                        <span className="text-zinc-200">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                )}

                <button
                  type="submit"
                  className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
                >
                  Grant / Update Admin Role
                </button>
              </form>
            )}
          </div>

          {/* Active Admin Accounts */}
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
            <h3 className="text-base font-display font-bold text-white">
              Admin Accounts ({admins.length + 1})
            </h3>
            <div className="space-y-2">
              <div className="rounded-2xl bg-[#07050C] border border-amber-500/25 px-4 py-3 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-white">Primary Owner (Super Admin)</p>
                  <p className="text-zinc-400">sikarwardevraj44@gmail.com · Full Root Access</p>
                </div>
                <span className="text-amber-300 font-semibold uppercase">Super Admin</span>
              </div>
              {admins.map((a) => (
                <div
                  key={a.uid}
                  className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                >
                  <div>
                    <p className="font-semibold text-white">
                      {a.name || a.email} ({a.role})
                    </p>
                    <p className="text-zinc-400">
                      {a.email} · Perms: {a.permissions.join(', ') || 'None'}
                    </p>
                  </div>
                  {isSuperAdmin && (
                    <button
                      type="button"
                      onClick={async () => {
                        await deleteAdminRole(a.uid);
                        audit('admin_role_removed', 'admin', a.uid, a.email);
                      }}
                      className="px-3 py-1.5 rounded-lg bg-rose-500/15 text-rose-300 font-semibold cursor-pointer self-start sm:self-auto"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Login History & Audit Logs */}
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-violet-400" />
              <h3 className="text-base font-display font-bold text-white">
                Admin Login History & Audit Log ({adminLogs.length})
              </h3>
            </div>
            {adminLogs.length === 0 ? (
              <p className="text-zinc-400">No admin activity logged yet.</p>
            ) : (
              <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                {adminLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-white font-medium truncate">
                        {log.action} · {log.targetType}/{log.targetId}
                      </p>
                      <p className="text-zinc-400 truncate">
                        {log.actorEmail || log.actorUid} — {log.details}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`font-semibold uppercase ${
                          log.status === 'success' ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {log.status}
                      </p>
                      <p className="text-zinc-500 font-mono-tabular">
                        {log.createdAt ? log.createdAt.toDate().toLocaleString() : 'Now'}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
      {(section === 'crowd_ops' ||
        section === 'staff_scanner' ||
        section === 'settlements' ||
        section === 'disputes' ||
        section === 'audit') &&
        isAdmin && (
          <AdminBusinessPanels
            section={section as AdminBusinessSectionId}
            me={me}
            users={users}
            usersPrivateById={usersPrivateById}
            clubs={clubs}
            events={events}
            promoters={promoters}
            staffRoles={staffRoles}
            crowdSubmissions={crowdSubmissions}
            crowdBookings={crowdBookings}
            bookingEarnings={bookingEarnings}
            bookingDisputes={bookingDisputes}
            staffFeedbacks={staffFeedbacks}
            assignmentHistory={assignmentHistory}
            businessAuditLogs={businessAuditLogs}
            onOpenScanner={onOpenScanner}
            onStatus={(m) => {
              setErrorMsg('');
              setStatusMsg(m);
            }}
            onError={(m) => {
              if (m) setStatusMsg('');
              setErrorMsg(m);
            }}
          />
        )}
      {(section === 'table_bookings' ||
        section === 'club_tables_payment' ||
        section === 'memberships_finance') &&
        isAdmin && (
          <AdminTableAndFinancePanels
            section={section as AdminTableFinanceSectionId}
            me={me}
            users={users}
            clubs={clubs}
            membershipPlanConfig={resolvedMembershipPlan}
            userSubscriptions={userSubscriptions}
            clubPaymentConfigs={clubPaymentConfigs}
            tableCategories={tableCategories}
            tableBookings={tableBookings}
            paymentTransactions={paymentTransactions}
            tableRefunds={tableRefunds}
            firstMoveLedger={firstMoveLedger}
            onStatus={(m) => {
              setErrorMsg('');
              setStatusMsg(m);
            }}
            onError={(m) => {
              if (m) setStatusMsg('');
              setErrorMsg(m);
            }}
          />
        )}
    </div>
  );
};
