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
  subscriptionTier?: 'free' | 'plus';
  incognitoMode?: boolean;
  travelCity?: string;
  spotlightExpiresAt?: Timestamp | null;
  spotlightLastUsedAt?: Timestamp | null;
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
  operatingDays?: string[];
  facilities?: string[];
  cancellationPolicy?: string;
  ownerStaffUids?: string[];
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
  | 'network_invite'
  | 'crowd_submission'
  | 'assignment'
  | 'booking_qr'
  | 'payout'
  | 'dispute'
  | 'feedback'
  | 'crowd_invite'
  | 'crowd_invite_accepted'
  | 'temp_chat_request'
  | 'temp_chat_accepted'
  | 'temp_chat_message'
  | 'table_booking'
  | 'subscription'
  | 'first_move'
  | 'refund';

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
  targetType: 'user' | 'match' | 'photo' | 'network' | 'crew' | 'temp_chat' | 'crowd_group';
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

export type NetworkHostVerificationStatus = 'pending' | 'verified' | 'rejected';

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
  hostVerificationStatus?: NetworkHostVerificationStatus;
  verifiedForHosting?: boolean;
  verifiedByUid?: string;
  verifiedAt?: Timestamp | null;
  hostQualificationNote?: string;
  promoterUids?: string[];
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
  tonightId?: string;
  name: string;
  email: string;
  whatsapp: string;
  referralCode: string;
  assignedClubIds: string[];
  active: boolean;
  isCoordinatorEligible?: boolean;
  coordinatorAvailable?: boolean;
  sourcingRatePerGuest?: number;
  coordinationRatePerGuest?: number;
  updatedAt?: Timestamp;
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

export type AppTab = 'home' | 'swipe' | 'clubs' | 'networks' | 'matches' | 'profile' | 'scanner' | 'admin';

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

// ============================================================================
// TONIGHT BUSINESS WORKFLOW & OPERATIONS SYSTEM TYPES
// ============================================================================

export type StaffAccessLevel = 'gate_staff' | 'lead_scanner' | 'ops_manager';

export interface StaffRole {
  uid: string;
  tonightId: string;
  name: string;
  email: string;
  assignedClubIds: string[];
  assignedEventIds: string[];
  accessLevel: StaffAccessLevel;
  active: boolean;
  createdByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type CrowdSupplyMode = 'i_have_crowd' | 'plus_crowd';
export type JoinFlowType = 'direct_join' | 'request_to_join';
export type CrowdSubmissionStatus =
  | 'pending_review'
  | 'pending_ops'
  | 'approved'
  | 'rejected'
  | 'cancelled';

export interface BookingGuestInput {
  guestKey: string;
  fullName: string;
  guestType: 'couple_primary' | 'couple_partner' | 'stag' | 'female' | 'vip';
  gender: GenderOption;
  userUid?: string;
  tonightId?: string;
}

export interface BookingGuestEntry extends BookingGuestInput {
  attendanceStatus: 'pending' | 'checked_in' | 'no_show' | 'club_rejected' | 'cancelled' | 'exited';
  checkedInAt?: Timestamp | null;
  checkedInByUid?: string;
  exitedAt?: Timestamp | null;
  exitedByUid?: string;
  exitReason?: string;
  rejectionReason?: string;
}

export interface EventGuestLock {
  id: string; // `${eventId}_${guestKey}`
  eventId: string;
  clubId: string;
  guestKey: string;
  guestName: string;
  submissionId: string;
  bookingId: string;
  sourcePromoterUid: string;
  status: 'active' | 'released';
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface CrowdSubmission {
  id: string;
  supplyMode: CrowdSupplyMode;
  joinType: JoinFlowType;
  sourcePromoterUid: string;
  sourceTonightId: string;
  sourceName: string;
  networkId: string;
  crewId: string;
  clubId: string;
  clubName: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  guestCount: number;
  coupleCount: number;
  guests: BookingGuestInput[];
  fundingSource: string;
  lockedSourcingRatePerGuest: number;
  lockedCoordinationRatePerGuest: number;
  lockedClubBillingRatePerGuest: number;
  notes: string;
  status: CrowdSubmissionStatus;
  reviewReason: string;
  reviewedByUid: string;
  bookingId: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type AssignmentStatus =
  | 'unassigned'
  | 'reserved_direct'
  | 'offered'
  | 'confirmed'
  | 'rejected_rerouting'
  | 'expired_rerouting'
  | 'ops_escalated'
  | 'handover_pending'
  | 'unavailable_reopened'
  | 'cancelled';

export type BookingWorkflowStatus =
  | 'pending_review'
  | 'pending_ops'
  | 'approved_awaiting_assignment'
  | 'assigned'
  | 'confirmed'
  | 'checked_in_partial'
  | 'checked_in_complete'
  | 'completed'
  | 'cancelled'
  | 'no_show'
  | 'club_rejected'
  | 'disputed'
  | 'event_cancelled';

export interface CrowdBooking {
  id: string;
  bookingCode: string; // e.g. BK-XXXXXX
  submissionId: string;
  supplyMode: CrowdSupplyMode;
  joinType: JoinFlowType;
  clubId: string;
  clubName: string;
  eventId: string;
  eventTitle: string;
  eventDate: string;
  // Permanent original crowd attribution (never overwritten by coordination handover)
  sourcePromoterUid: string;
  sourceTonightId: string;
  sourceName: string;
  // Current coordinator (if TONIGHT-assigned crowd or self-managed)
  coordinatorUid: string;
  coordinatorTonightId: string;
  coordinatorName: string;
  handoverTargetUid: string;
  handoverTargetName: string;
  assignmentStatus: AssignmentStatus;
  workflowStatus: BookingWorkflowStatus;
  // Loophole prevention: separate deliberate rejections from non-response expirations
  rejectedCoordinatorUids: string[];
  nonResponseCoordinatorUids: string[];
  eligibleCandidateUids: string[];
  operationsEscalated: boolean;
  assignmentExpiresAt: Timestamp | null;
  // Attendance & couple tracking
  totalGuests: number;
  expectedCouples: number;
  checkedInCount: number;
  completedCouplesCount: number;
  coupleCompleted: boolean;
  noShowCount: number;
  clubRejectedCount: number;
  exitedCount: number;
  guests: BookingGuestEntry[];
  // Locked financial snapshots
  fundingSource: string;
  lockedSourcingRatePerGuest: number;
  lockedCoordinationRatePerGuest: number;
  lockedClubBillingRatePerGuest: number;
  // Secure server-signed event-specific QR token
  qrToken: string;
  qrIssuedAt: number;
  qrLastVerifiedAt: Timestamp | null;
  qrLastVerifiedByUid: string;
  // Visibility & feedback linkage
  participantUids: string[];
  feedbackSubmitted: boolean;
  disputeOpenCount: number;
  notes: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface BookingClaimLock {
  bookingId: string;
  claimedByUid: string;
  claimMode: 'direct_join' | 'coordinator_accept' | 'ops_assign' | 'handover';
  claimStatus: 'active' | 'released';
  claimedAt: Timestamp;
  updatedAt: Timestamp;
}

export interface AssignmentHistoryRecord {
  id: string;
  bookingId: string;
  bookingCode: string;
  eventId: string;
  clubId: string;
  action:
    | 'offered'
    | 'reserved_direct'
    | 'claimed'
    | 'confirmed'
    | 'rejected'
    | 'expired_non_response'
    | 'rerouted'
    | 'ops_escalated'
    | 'handover_requested'
    | 'handover_completed'
    | 'coordinator_unavailable'
    | 'guest_cancelled'
    | 'ops_assigned';
  fromUid: string;
  toUid: string;
  actorUid: string;
  reason: string;
  previousStatus: string;
  newStatus: string;
  createdAt: Timestamp;
}

export type EarningLifecycleStatus =
  | 'Pending'
  | 'Approved'
  | 'Payable'
  | 'Processing'
  | 'Paid'
  | 'On Hold'
  | 'Disputed'
  | 'Reversed';

export interface BookingEarning {
  id: string;
  bookingId: string;
  bookingCode: string;
  submissionId: string;
  eventId: string;
  eventTitle: string;
  clubId: string;
  clubName: string;
  // Separate attribution & beneficiaries — zero double pay
  sourcePromoterUid: string;
  sourceTonightId: string;
  sourceName: string;
  coordinatorUid: string;
  coordinatorTonightId: string;
  coordinatorName: string;
  supplyMode: CrowdSupplyMode;
  fundingSource: string;
  // Snapshot rates (locked at booking creation)
  lockedSourcingRatePerGuest: number;
  lockedCoordinationRatePerGuest: number;
  lockedClubBillingRatePerGuest: number;
  // Verified eligible counts
  eligibleGuestCount: number;
  verifiedCheckedInCount: number;
  coupleCompleted: boolean;
  // Monetary breakdown (INR / currency units)
  sourcingPayoutAmount: number;
  coordinationFeeAmount: number;
  tonightGrossSpread: number;
  adjustmentAmount: number;
  adjustmentReason: string;
  netTotalPayable: number;
  status: EarningLifecycleStatus;
  settlementReference: string;
  settlementConfirmedByUid: string;
  settlementConfirmedAt: Timestamp | null;
  participantUids: string[];
  disputeId: string;
  notes: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type DisputeCategory =
  | 'guest_no_show_or_cancel'
  | 'club_rejection_at_entry'
  | 'partial_attendance'
  | 'invalid_or_duplicate_qr'
  | 'coordinator_failure_or_unavailable'
  | 'event_or_club_cancelled'
  | 'duplicate_crowd_claim'
  | 'payment_dispute_or_delay'
  | 'feedback_dispute';

export type DisputeStatus =
  | 'open'
  | 'investigating'
  | 'awaiting_party'
  | 'resolved_upheld'
  | 'resolved_adjusted'
  | 'dismissed';

export interface DisputeResolutionEntry {
  actorUid: string;
  actorRole: string;
  action: string;
  note: string;
  status: DisputeStatus;
  atIso: string;
}

export interface BookingDispute {
  id: string;
  bookingId: string;
  bookingCode: string;
  earningId: string;
  feedbackId: string;
  eventId: string;
  clubId: string;
  clubName: string;
  category: DisputeCategory;
  raisedByUid: string;
  raisedByRole: string;
  responsibleUid: string;
  responsiblePartyLabel: string;
  reason: string;
  status: DisputeStatus;
  resolutionSummary: string;
  resolvedByUid: string;
  history: DisputeResolutionEntry[];
  participantUids: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface StaffFeedback {
  id: string; // deterministic `fb_${bookingId}` prevents duplicates
  bookingId: string;
  bookingCode: string;
  eventId: string;
  clubId: string;
  clubName: string;
  staffUid: string;
  staffName: string;
  targetPromoterUid: string;
  targetTonightId: string;
  targetName: string;
  rating: number; // 1-5
  reason: string; // mandatory when rating <= 3
  disputed: boolean;
  disputeReason: string;
  adminReviewStatus: 'none' | 'under_review' | 'upheld' | 'overturned';
  adminReviewNote: string;
  reviewedByUid: string;
  countsTowardGrade: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface PerformanceSummary {
  uid: string;
  verifiedOpsCount: number;
  verifiedGuestsCheckedIn: number;
  completedCouplesCount: number;
  noShowCount: number;
  rejectedAssignmentsCount: number;
  expiredAssignmentsCount: number;
  averageStaffRating: number;
  ratedOpsCount: number;
  gradeLabel: string; // e.g. 'S', 'A', 'B', 'C', 'Provisional'
  isProvisional: boolean;
  minSampleRequired: number;
}

export interface BusinessAuditLog {
  id: string;
  action: string;
  entityType: 'submission' | 'booking' | 'assignment' | 'qr_checkin' | 'earning' | 'dispute' | 'feedback' | 'staff' | 'rate';
  entityId: string;
  bookingId: string;
  actorUid: string;
  actorRole: string;
  reason: string;
  previousStatus: string;
  newStatus: string;
  metadataSummary: string;
  createdAt: Timestamp;
}

// ---------------------------------------------------------------------------
// 24-Hour MY CROWD Groups & Temporary Chats (Strict Backend Expiry)
// ---------------------------------------------------------------------------

export interface TemporaryCrowdMember {
  uid: string;
  tonightId: string;
  name: string;
  photoUrl: string;
  role: 'host' | 'member';
  status: 'pending' | 'accepted' | 'declined';
  invitedAtMs: number;
  respondedAtMs: number;
}

export interface TemporaryCrowdGroup {
  id: string;
  title: string;
  hostUid: string;
  hostTonightId: string;
  hostName: string;
  hostPhotoUrl: string;
  clubId: string;
  clubName: string;
  eventId: string;
  eventTitle: string;
  selectedPromoterUid: string;
  selectedPromoterTonightId: string;
  selectedPromoterName: string;
  promoterChatId: string;
  groupChatId: string;
  bookingId: string;
  bookingCode: string;
  hostLocked: boolean;
  status: 'active' | 'host_selected' | 'expired';
  members: TemporaryCrowdMember[];
  participantUids: string[];
  acceptedUids: string[];
  pendingUids: string[];
  acceptedCount: number;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  updatedAt: Timestamp;
}

export type TemporaryChatKind = 'my_crowd_group' | 'promoter' | 'friend' | 'direct_id' | 'first_move';
export type TemporaryChatStatus = 'pending' | 'accepted' | 'declined' | 'expired';

export interface TemporaryChatThread {
  id: string;
  kind: TemporaryChatKind;
  title: string;
  initiatedByUid: string;
  recipientUid: string;
  participantUids: string[];
  participantNames: Record<string, string>;
  participantPhotos: Record<string, string>;
  participantTonightIds: Record<string, string>;
  crowdGroupId: string;
  crowdGroupTitle: string;
  acceptedMemberCount: number;
  selectedClubId: string;
  selectedClubName: string;
  selectedEventId: string;
  selectedEventTitle: string;
  promoterUid: string;
  promoterTonightId: string;
  promoterName: string;
  bookingId: string;
  bookingCode: string;
  assignmentStatus: string;
  sharedWhatsapp: string;
  whatsappSharedByUid: string;
  firstMoveRequestId?: string;
  firstMoveIntroText?: string;
  status: TemporaryChatStatus;
  messageCount: number;
  lastSenderUid: string;
  lastSenderName: string;
  lastMessageAt: Timestamp | null;
  createdAt: Timestamp;
  acceptedAt: Timestamp | null;
  expiresAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TemporaryChatMessage {
  id: string;
  chatId: string;
  senderUid: string;
  senderName: string;
  senderTonightId: string;
  text: string;
  messageType: 'text' | 'system' | 'whatsapp_share';
  createdAt: Timestamp;
}

// ============================================================================
// TONIGHT PLUS MEMBERSHIP, FIRST MOVE, DIRECT-TO-CLUB PAYMENTS & TABLE BOOKINGS
// ============================================================================

export type MembershipTierId = 'free' | 'plus';
export type SubscriptionStatus = 'active' | 'cancelled' | 'expired' | 'pending' | 'revoked';

export interface MembershipPlanConfig {
  id: string; // 'global'
  plusName: string;
  freeName: string;
  plusPriceInr: number;
  billingCycleDays: number;
  freeDailyLikeLimit: number;
  plusDailyLikeLimit: number; // 0 or high number for unlimited
  plusFirstMoveCredits: number;
  spotlightCooldownDays: number;
  spotlightDurationHours: number;
  checkoutHoldMinutes: number;
  plusEnabled: boolean;
  firstMoveEnabled: boolean;
  seeLikesEnabled: boolean;
  advancedFiltersEnabled: boolean;
  rewindEnabled: boolean;
  incognitoEnabled: boolean;
  travelModeEnabled: boolean;
  spotlightEnabled: boolean;
  tonightSubscriptionUpi: string; // Default: 7456891265@pthdfc
  tonightMerchantName: string;
  tonightMerchantAccountId: string;
  tonightMerchantVerified: boolean;
  tonightKycStatus: 'pending_kyc' | 'verified' | 'sandbox_only';
  updatedByUid: string;
  updatedAt: Timestamp;
}

export const TONIGHT_SUBSCRIPTION_UPI_DEFAULT = '7456891265@pthdfc';

export const DEFAULT_MEMBERSHIP_PLAN_CONFIG: Omit<MembershipPlanConfig, 'updatedAt'> = {
  id: 'global',
  plusName: 'TONIGHT PLUS',
  freeName: 'TONIGHT FREE',
  plusPriceInr: 199,
  billingCycleDays: 30,
  freeDailyLikeLimit: 15,
  plusDailyLikeLimit: 999999,
  plusFirstMoveCredits: 4,
  spotlightCooldownDays: 7,
  spotlightDurationHours: 24,
  checkoutHoldMinutes: 10,
  plusEnabled: true,
  firstMoveEnabled: true,
  seeLikesEnabled: true,
  advancedFiltersEnabled: true,
  rewindEnabled: true,
  incognitoEnabled: true,
  travelModeEnabled: true,
  spotlightEnabled: true,
  tonightSubscriptionUpi: TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
  tonightMerchantName: 'TONIGHT Technologies',
  tonightMerchantAccountId: '',
  tonightMerchantVerified: false,
  tonightKycStatus: 'pending_kyc',
  updatedByUid: 'system',
};

export interface UserSubscription {
  uid: string;
  userTonightId: string;
  userName: string;
  planId: MembershipTierId;
  status: SubscriptionStatus;
  amountInr: number;
  autoRenew: boolean;
  currentPeriodStartMs: number;
  currentPeriodEndMs: number;
  firstMoveCreditsRemaining: number;
  firstMoveCreditsGranted: number;
  lastPaymentTxId: string;
  gatewayReference: string;
  paymentDestinationUpi: string;
  serverEntToken: string;
  manualGrantReason: string;
  grantedByUid: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type FirstMoveStatus = 'pending' | 'replied' | 'ignored' | 'blocked' | 'reported' | 'expired';

export interface FirstMoveRequest {
  id: string;
  senderUid: string;
  senderTonightId: string;
  senderName: string;
  senderPhotoUrl: string;
  recipientUid: string;
  recipientTonightId: string;
  recipientName: string;
  recipientPhotoUrl: string;
  introMessage: string;
  chatId: string;
  creditCost: number;
  status: FirstMoveStatus;
  replyMessage: string;
  repliedAtMs: number;
  chatExpiresAtMs: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface FirstMoveCreditLedgerEntry {
  id: string;
  uid: string;
  action: 'grant_cycle' | 'spend_intro' | 'admin_adjust' | 'cycle_reset';
  delta: number;
  balanceAfter: number;
  relatedId: string;
  reason: string;
  actorUid: string;
  createdAt: Timestamp;
}

export interface ClubPaymentConfig {
  clubId: string;
  clubName: string;
  merchantDisplayName: string;
  upiId: string;
  gatewayProvider: 'razorpay_route' | 'razorpay_direct' | 'manual_disabled';
  gatewayAccountId: string; // e.g. Razorpay Route acc_...
  settlementBankLabel: string;
  settlementStatus: 'unverified' | 'pending_kyc' | 'verified' | 'suspended';
  verificationStatus: 'unverified' | 'pending_kyc' | 'verified' | 'suspended';
  isActive: boolean;
  verifiedByUid: string;
  verifiedNote: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type TableCategoryType = 'vip' | 'booth' | 'dancefloor' | 'rooftop' | 'private_lounge' | 'cabana';
export type TablePricingModel = 'fixed_price' | 'minimum_spend' | 'cover_charge' | 'refundable_deposit';

export interface TableCategory {
  id: string;
  clubId: string;
  clubName: string;
  name: string;
  categoryType: TableCategoryType;
  description: string;
  images: string[];
  minGuests: number;
  maxGuests: number;
  pricingModel: TablePricingModel;
  fixedPriceInr: number;
  minimumSpendInr: number;
  coverChargeInr: number;
  depositInr: number;
  convenienceFeeInr: number;
  taxPercent: number;
  fbInclusions: string[];
  facilities: string[];
  bookingDurationHours: number;
  availableDays: string[]; // ['Fri', 'Sat', 'Sun', ...]
  timeSlots: string[]; // ['21:00', '22:30', '00:00']
  totalUnitsPerSlot: number;
  blockedDates: string[]; // ['2026-12-31']
  blockedSlots: string[]; // ['2026-12-31|22:30']
  cancellationPolicy: string;
  refundPolicy: string;
  isActive: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type TableHoldStatus = 'active' | 'converted' | 'expired' | 'released';

export interface TableHold {
  id: string;
  clubId: string;
  tableCategoryId: string;
  bookingDate: string; // YYYY-MM-DD
  timeSlot: string;
  userUid: string;
  status: TableHoldStatus;
  serverHoldToken: string;
  expiresAtMs: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type TableBookingStatus =
  | 'pending_payment'
  | 'payment_processing'
  | 'payment_successful'
  | 'confirmed'
  | 'failed'
  | 'cancelled'
  | 'refund_pending'
  | 'refunded'
  | 'completed';

export interface TableBookingStatusEntry {
  status: TableBookingStatus;
  actorUid: string;
  actorRole: string;
  note: string;
  atIso: string;
}

export interface TableBookingPriceBreakdown {
  pricingModel: TablePricingModel;
  payableNowInr: number;
  baseTableAmountInr: number;
  minimumSpendInr: number;
  coverChargeInr: number;
  depositInr: number;
  convenienceFeeInr: number;
  taxInr: number;
  balanceAtVenueInr: number;
}

export interface TableBooking {
  id: string;
  bookingCode: string; // TBL-XXXXXX
  clubId: string;
  clubName: string;
  clubCity: string;
  tableCategoryId: string;
  tableName: string;
  categoryType: TableCategoryType;
  bookingDate: string; // YYYY-MM-DD
  timeSlot: string;
  guestCount: number;
  customerUid: string;
  customerTonightId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  specialRequests: string;
  holdId: string;
  status: TableBookingStatus;
  paymentStatus: 'pending' | 'processing' | 'paid' | 'failed' | 'refund_pending' | 'refunded';
  paymentTxId: string;
  gatewayOrderId: string;
  gatewayPaymentId: string;
  paymentDestinationLabel: string;
  paymentDestinationUpi: string;
  paymentDestinationAccountId: string;
  priceBreakdown: TableBookingPriceBreakdown;
  amountPaidInr: number;
  inventoryException: boolean;
  inventoryExceptionReason: string;
  isNewAdminHighlight: boolean;
  cancellationReason: string;
  cancelledByUid: string;
  refundStatus: 'none' | 'requested' | 'processing' | 'refunded' | 'rejected';
  refundAmountInr: number;
  serverBookingProof: string;
  statusHistory: TableBookingStatusEntry[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type PaymentPurpose = 'tonight_plus_subscription' | 'club_table_booking';
export type PaymentTxStatus = 'created' | 'processing' | 'paid' | 'failed' | 'refund_pending' | 'refunded';

export interface PaymentTransaction {
  id: string;
  purpose: PaymentPurpose;
  userUid: string;
  userName: string;
  userTonightId: string;
  clubId: string; // empty for TONIGHT PLUS
  clubName: string;
  relatedEntityId: string; // uid for subscription OR bookingId for table
  relatedCode: string; // TBL-XXXXXX or PLUS
  amountInr: number;
  currency: 'INR';
  destinationScope: 'tonight_platform' | 'club_merchant';
  destinationLabel: string;
  destinationUpi: string;
  destinationAccountId: string;
  gatewayMode: 'razorpay_live' | 'razorpay_test' | 'dev_sandbox';
  gatewayOrderId: string;
  gatewayPaymentId: string;
  gatewaySignature: string;
  webhookEventId: string;
  status: PaymentTxStatus;
  failureReason: string;
  serverVerificationProof: string;
  participantUids: string[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface TableRefundRecord {
  id: string;
  bookingId: string;
  bookingCode: string;
  clubId: string;
  clubName: string;
  customerUid: string;
  customerName: string;
  paymentTxId: string;
  gatewayPaymentId: string;
  amountInr: number;
  reason: string;
  triggerType: 'user_cancellation' | 'admin_cancellation' | 'late_payment_collision' | 'dispute';
  status: 'pending' | 'processing' | 'refunded' | 'rejected';
  gatewayRefundId: string;
  processedByUid: string;
  adminNote: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

