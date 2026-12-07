import type { Timestamp } from 'firebase/firestore';

export type GenderOption = 'Man' | 'Woman' | 'Non-binary' | 'Other';
export type CrewMode = 'Solo' | 'Duo' | 'Squad';
export type NightlifeStatus =
  | 'Going Out Tonight'
  | 'Looking for Crew'
  | 'Pre-Gaming'
  | 'At the Venue'
  | 'Resting';

export type ClubEnergyStatus = 'QUIET' | 'WARMING' | 'GOOD' | 'HOT' | 'PEAKING';
export type AuthProviderType = 'google' | 'email' | 'phone' | 'apple';

export interface UserProfile {
  uid: string;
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
  primaryPhotoId: string;
  primaryPhotoUrl: string;
  auraScore: number;
  auraBadges: string[];
  isVerified: boolean;
  isFeatured: boolean;
  accountStatus: 'active' | 'suspended' | 'blocked';
  showAura: boolean;
  discoverable: boolean;
  isPrivateProfile?: boolean;
  followerCount?: number;
  followingCount?: number;
  referralCode: string;
  referredByCode: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserPrivate {
  uid: string;
  email: string;
  phone: string;
  authProvider: AuthProviderType;
  ageConfirmed18Plus: boolean;
  privacyShowCity: boolean;
  privacyShowDestination: boolean;
  notifyMatches: boolean;
  notifyDestination: boolean;
  notifyExpiry: boolean;
  notifyPromotions: boolean;
  notifyGuestList: boolean;
  blockedUserIds: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserPhoto {
  id: string;
  userId: string;
  imageData: string;
  isPrimary: boolean;
  order: number;
  moderatedStatus: 'approved' | 'flagged' | 'removed';
  createdAt: Timestamp;
}

export interface Club {
  id: string;
  name: string;
  description: string;
  city: string;
  address: string;
  openingHours: string;
  contactInfo: string;
  logoUrl: string;
  coverImage: string;
  galleryImages: string[];
  musicGenres: string[];
  vibe: string;
  entryInfo: string;
  dressCode: string;
  energyLevel: number;
  energyStatus: ClubEnergyStatus;
  isHotTonight: boolean;
  isPeaking: boolean;
  isFeatured: boolean;
  isTrending: boolean;
  isActive: boolean;
  promoterWhatsapp: string;
  promoterUid: string;
  promoterCode: string;
  benefits: string[];
  activePromotion: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ClubEvent {
  id: string;
  title: string;
  description: string;
  clubId: string;
  clubName: string;
  location?: string;
  eventDate: string;
  startTime: string;
  visibleFrom?: string;
  visibleUntil?: string;
  posterUrl: string;
  thumbnailUrl: string;
  entryFee: string;
  offerText: string;
  isPublished: boolean;
  isFeatured: boolean;
  isPinned?: boolean;
  displayOrder?: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Swipe {
  id: string;
  fromUid: string;
  toUid: string;
  direction: 'like' | 'pass';
  createdAt: Timestamp;
}

export interface MatchRecord {
  id: string;
  userA: string;
  userB: string;
  participants: string[];
  userAName: string;
  userBName: string;
  userAPhoto: string;
  userBPhoto: string;
  userAClubId: string;
  userAClubName: string;
  userBClubId: string;
  userBClubName: string;
  confirmedClubId: string;
  confirmedClubName: string;
  confirmationStatus: 'pending' | 'mismatch' | 'confirmed';
  status: 'active' | 'expired' | 'archived' | 'removed';
  createdAt: Timestamp;
  expiresAt: Timestamp;
  updatedAt: Timestamp;
}

export type GuestListStatus =
  | 'pending_promoter'
  | 'listed'
  | 'checked_in'
  | 'cancelled'
  | 'no_show'
  | 'declined';

export interface GuestListRequest {
  id: string;
  matchId: string;
  clubId: string;
  clubName: string;
  eventId: string;
  eventTitle: string;
  userA: string;
  userB: string;
  participants: string[];
  userAName: string;
  userBName: string;
  userAConfirmed: boolean;
  userBConfirmed: boolean;
  promoterCode: string;
  promoterUid: string;
  whatsappOpened: boolean;
  clubConfirmationStatus: GuestListStatus;
  attendanceConfirmed: boolean;
  notes: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ReferralRecord {
  id: string;
  promoterUid: string;
  promoterName: string;
  referralCode: string;
  referredUserUid: string;
  referredUserName: string;
  clubId: string;
  clubName: string;
  status: 'registered' | 'guest_listed' | 'checked_in';
  createdAt: Timestamp;
}

export type NotificationType =
  | 'match'
  | 'destination'
  | 'confirmation'
  | 'expiry'
  | 'promotion'
  | 'guest_list'
  | 'account'
  | 'follow'
  | 'network_request'
  | 'network_approved'
  | 'network_declined'
  | 'crew_request'
  | 'crew_approved'
  | 'crew_declined'
  | 'network_invite';

export interface AppNotification {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  relatedId: string;
  read: boolean;
  createdAt: Timestamp;
}

export interface SafetyReport {
  id: string;
  reporterUid: string;
  targetUid: string;
  targetType: 'user' | 'match' | 'photo' | 'network' | 'crew';
  targetId: string;
  reason: string;
  details: string;
  status: 'open' | 'reviewed' | 'resolved' | 'dismissed';
  adminNote: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type UniqueEntityType = 'user' | 'network' | 'crew';

export interface UniqueIdRecord {
  code: string;
  entityType: UniqueEntityType;
  targetId: string;
  ownerUid: string;
  createdAt: Timestamp;
}

export type EntityVisibility = 'public' | 'private';

export interface Network {
  id: string;
  netId: string;
  name: string;
  description: string;
  city: string;
  coverImage: string;
  avatarImage: string;
  ownerUid: string;
  ownerTonightId: string;
  ownerName: string;
  ownerPhotoUrl: string;
  visibility: EntityVisibility;
  memberCount: number;
  followerCount: number;
  crewCount: number;
  status: 'active' | 'suspended';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Crew {
  id: string;
  crewId: string;
  networkId: string;
  networkNetId: string;
  networkName: string;
  name: string;
  description: string;
  coverImage: string;
  avatarImage: string;
  ownerUid: string;
  adminUids: string[];
  visibility: EntityVisibility;
  memberCount: number;
  followerCount: number;
  status: 'active' | 'suspended';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface NetworkMember {
  id: string;
  networkId: string;
  networkNetId: string;
  networkVisibility?: EntityVisibility;
  ownerUid?: string;
  userUid: string;
  userTonightId: string;
  userName: string;
  userPhotoUrl: string;
  role: 'owner' | 'admin' | 'member';
  status: 'approved';
  joinedAt: Timestamp;
}

export interface CrewMember {
  id: string;
  crewId: string;
  crewCode: string;
  networkId: string;
  networkVisibility?: EntityVisibility;
  ownerUid?: string;
  userUid: string;
  userTonightId: string;
  userName: string;
  userPhotoUrl: string;
  role: 'owner' | 'admin' | 'member';
  status: 'approved';
  joinedAt: Timestamp;
}

export interface FollowRecord {
  id: string;
  followerUid: string;
  followerTonightId: string;
  followerName: string;
  followerPhotoUrl: string;
  targetType: 'user' | 'network' | 'crew';
  targetId: string;
  targetCode: string;
  targetName: string;
  targetOwnerUid: string;
  createdAt: Timestamp;
}

export interface JoinRequest {
  id: string;
  targetType: 'network' | 'crew';
  targetId: string;
  targetCode: string;
  targetName: string;
  networkId: string;
  ownerUid: string;
  applicantUid: string;
  applicantTonightId: string;
  applicantName: string;
  applicantPhotoUrl: string;
  message: string;
  status: 'pending' | 'approved' | 'declined' | 'cancelled';
  reviewedByUid: string;
  reviewerUids?: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface UserBlockRecord {
  id: string;
  blockerUid: string;
  blockedUid: string;
  createdAt: Timestamp;
}

export type AdminPermission =
  | 'clubs'
  | 'users'
  | 'matches'
  | 'events'
  | 'guestlists'
  | 'promoters'
  | 'content'
  | 'security';

export const ADMIN_PERMISSION_OPTIONS: { id: AdminPermission; label: string }[] = [
  { id: 'clubs', label: 'Manage Clubs' },
  { id: 'users', label: 'Manage Users & Reports' },
  { id: 'matches', label: 'Manage Matches' },
  { id: 'events', label: 'Manage Events' },
  { id: 'guestlists', label: 'Manage Guest-Lists' },
  { id: 'promoters', label: 'Manage Promoters' },
  { id: 'content', label: 'App Content & Settings' },
  { id: 'security', label: 'Security & Audit Logs' },
];

export interface AdminRole {
  uid: string;
  email: string;
  name: string;
  role: 'super_admin' | 'admin';
  permissions: AdminPermission[];
  active: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AdminLog {
  id: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  status: 'success' | 'failed';
  createdAt: Timestamp;
}

export interface PromoterRole {
  uid: string;
  name: string;
  email: string;
  whatsapp: string;
  referralCode: string;
  assignedClubIds: string[];
  active: boolean;
  createdAt: Timestamp;
}

export interface AppFeatureFlags {
  discoveryEnabled: boolean;
  guestListEnabled: boolean;
  eventsEnabled: boolean;
  promotionsEnabled: boolean;
  referralsEnabled: boolean;
  auraScoreEnabled: boolean;
}

export interface AppSettings {
  appName: string;
  appLogoUrl: string;
  accentColor: string;
  maxActiveMatches: number;
  matchDurationHours: number;
  minAge: number;
  ageGateText: string;
  communityGuidelines: string;
  emergencyHelpText: string;
  whatsappNumber: string;
  whatsappMessageTemplate: string;
  heroHeadline: string;
  heroSubheadline: string;
  heroBannerUrl: string;
  clubsSectionTitle: string;
  eventsSectionTitle: string;
  announcements: string[];
  features: AppFeatureFlags;
  updatedAt: Timestamp;
}

export type AppTab = 'home' | 'swipe' | 'clubs' | 'networks' | 'matches' | 'profile' | 'admin';

export const MUSIC_GENRE_OPTIONS = [
  'Techno',
  'House',
  'Afro House',
  'Hip-Hop',
  'R&B',
  'Bollywood',
  'Electronic',
  'Melodic Techno',
  'Indie',
  'Commercial',
  'Amapiano',
  'Live Percussion',
];

export const NIGHTLIFE_VIBE_OPTIONS = [
  'Techno & Underground',
  'VIP Table Hopping',
  'Rooftop & Cocktails',
  'Hip-Hop & High Energy',
  'Live Electronic',
  'Afterhours & Warehouse',
];

export const CLUB_BENEFIT_OPTIONS = [
  'Couple guest-list entry',
  'Free entry before 11:30 PM',
  'Free welcome drink coupon',
  'VIP access / skip-the-line',
  'Special event invitation',
];

export const OFFICIAL_WHATSAPP_NUMBER = '917456891265';

export const DEFAULT_APP_SETTINGS: Omit<AppSettings, 'updatedAt'> = {
  appName: 'TONIGHT',
  appLogoUrl: '/assets/tonight_t_logo.png',
  accentColor: '#7C3AED',
  maxActiveMatches: 5,
  matchDurationHours: 24,
  minAge: 18,
  ageGateText: 'Strictly 18+ only. Community guidelines & zero-harassment policy apply.',
  communityGuidelines:
    'TONIGHT is strictly 18+. Never share personal financial info or phone numbers before meeting in public venues. Always meet at verified partner clubs, stay with friends when needed, and use the Report or Block button anytime.',
  emergencyHelpText: 'Emergency helpline: dial local emergency services (112 in India / 911 in US).',
  whatsappNumber: OFFICIAL_WHATSAPP_NUMBER,
  whatsappMessageTemplate: '{clubName} + TONIGHT!',
  heroHeadline: 'OWN THE NIGHT.',
  heroSubheadline: 'Find where the energy is tonight.',
  heroBannerUrl: '',
  clubsSectionTitle: 'Featured & Peaking Venues',
  eventsSectionTitle: "What's On Tonight",
  announcements: [],
  features: {
    discoveryEnabled: true,
    guestListEnabled: true,
    eventsEnabled: true,
    promotionsEnabled: true,
    referralsEnabled: true,
    auraScoreEnabled: true,
  },
};
