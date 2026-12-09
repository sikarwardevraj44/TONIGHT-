import React, { useEffect, useRef, useState } from 'react';
import { deleteUser, reload, sendEmailVerification, signOut, User } from 'firebase/auth';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Crown,
  Disc3,
  Edit3,
  EyeOff,
  Flame,
  Globe,
  Headphones,
  ImagePlus,
  Lock,
  LogOut,
  MapPin,
  Music,
  Pencil,
  Plane,
  QrCode,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';
import {
  AppSettings,
  AppTab,
  BookingDispute,
  BookingEarning,
  Club,
  Crew,
  CrewMember,
  CrewMode,
  CrowdBooking,
  DEFAULT_APP_SETTINGS,
  DEFAULT_MEMBERSHIP_PLAN_CONFIG,
  FollowRecord,
  GenderOption,
  MUSIC_GENRE_OPTIONS,
  MembershipPlanConfig,
  NIGHTLIFE_VIBE_OPTIONS,
  Network,
  NetworkMember,
  NightlifeStatus,
  PaymentTransaction,
  PromoterRole,
  StaffFeedback,
  StaffRole,
  TableBooking,
  TableCategory,
  UserPhoto,
  UserPrivate,
  UserProfile,
  UserSubscription,
} from '../types';
import { auth } from '../lib/firebase';
import { CLUB_DEFAULT_IMAGE, compressImageFile, getSafeImageSrc } from '../lib/imageUtils';
import {
  createOrUpdateProfile,
  deleteAccountData,
  deleteUserPhoto,
  replaceUserPhoto,
  setPrimaryUserPhoto,
  unblockUserAccount,
  updatePrivacyAndNotifications,
  updateUserNightlifeStatus,
  uploadUserPhoto,
} from '../lib/nightlifeService';
import { fetchUserFollowersAndFollowing } from '../lib/networkService';
import {
  activateWeeklySpotlight,
  isSubscriptionPlusActive,
  updatePlusPrivacyOrTravel,
} from '../lib/premiumService';
import { requestCustomerTableCancellation } from '../lib/tableBookingService';
import { QrShareModal } from './QrShareModal';
import { OpsEarningsPanel } from './OpsEarningsPanel';

interface ProfileViewProps {
  authUser: User;
  me: UserProfile;
  myPrivate: UserPrivate | null;
  photos: UserPhoto[];
  clubs: Club[];
  usersById: Record<string, UserProfile>;
  networks?: Network[];
  crews?: Crew[];
  networkMembers?: NetworkMember[];
  crewMembers?: CrewMember[];
  isAdmin: boolean;
  isPromoter: boolean;
  promoterRole?: PromoterRole | null;
  staffRole?: StaffRole | null;
  myBookings?: CrowdBooking[];
  myEarnings?: BookingEarning[];
  staffFeedbacks?: StaffFeedback[];
  bookingDisputes?: BookingDispute[];
  settings: AppSettings | null;
  planConfig?: MembershipPlanConfig;
  mySubscription?: UserSubscription | null;
  myTableBookings?: TableBooking[];
  myPaymentTransactions?: PaymentTransaction[];
  tableCategories?: TableCategory[];
  onNavigate: (tab: AppTab) => void;
  onOpenNetwork?: (network: Network) => void;
  onOpenCrew?: (crew: Crew) => void;
  onOpenUser?: (user: UserProfile) => void;
  onOpenPlusModal?: () => void;
  onOpenBookTable?: (clubId?: string) => void;
}

const GENRE_THEME_ICONS = [Disc3, Headphones, Sparkles, Flame, Zap, Music];

export const ProfileView: React.FC<ProfileViewProps> = ({
  authUser,
  me,
  myPrivate,
  photos,
  clubs,
  usersById,
  networks = [],
  crews = [],
  networkMembers = [],
  crewMembers = [],
  isAdmin,
  isPromoter,
  promoterRole = null,
  staffRole = null,
  myBookings = [],
  myEarnings = [],
  staffFeedbacks = [],
  bookingDisputes = [],
  settings,
  planConfig = DEFAULT_MEMBERSHIP_PLAN_CONFIG as MembershipPlanConfig,
  mySubscription = null,
  myTableBookings = [],
  myPaymentTransactions = [],
  tableCategories = [],
  onNavigate,
  onOpenNetwork,
  onOpenCrew,
  onOpenUser,
  onOpenPlusModal,
  onOpenBookTable,
}) => {
  const minAge = settings?.minAge || DEFAULT_APP_SETTINGS.minAge;
  const auraEnabled = settings?.features?.auraScoreEnabled ?? true;
  const referralsEnabled = settings?.features?.referralsEnabled ?? true;
  const isPlus = isSubscriptionPlusActive(mySubscription);

  const [section, setSection] = useState<'overview' | 'tables' | 'photos' | 'earnings' | 'edit' | 'settings'>('overview');
  const [travelDraft, setTravelDraft] = useState(me.travelCity || '');
  const [expandedBookingId, setExpandedBookingId] = useState<string | null>(null);
  const [cancelReasonDraft, setCancelReasonDraft] = useState('');
  const [tableBusyId, setTableBusyId] = useState<string | null>(null);
  const [heroPhotoIdx, setHeroPhotoIdx] = useState(0);
  const [copiedId, setCopiedId] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const [followModal, setFollowModal] = useState<'followers' | 'following' | null>(null);
  const [followersList, setFollowersList] = useState<FollowRecord[]>([]);
  const [followingList, setFollowingList] = useState<FollowRecord[]>([]);
  const [loadingFollows, setLoadingFollows] = useState(false);

  const [name, setName] = useState(me.name);
  const [username, setUsername] = useState(me.username || '');
  const [age, setAge] = useState(String(me.age));
  const [gender, setGender] = useState<GenderOption>(me.gender);
  const [city, setCity] = useState(me.city);
  const [bio, setBio] = useState(me.bio);
  const [musicPreferences, setMusicPreferences] = useState<string[]>(me.musicPreferences);
  const [nightlifeVibe, setNightlifeVibe] = useState(me.nightlifeVibe);
  const [crewMode, setCrewMode] = useState<CrewMode>(me.crewMode);
  const [nightlifeStatus, setNightlifeStatus] = useState<NightlifeStatus>(me.nightlifeStatus);
  const [selectedClubId, setSelectedClubId] = useState(me.selectedClubId);
  const [isPrivateProfile, setIsPrivateProfile] = useState(Boolean(me.isPrivateProfile));

  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const addPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const replacePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [replacingPhoto, setReplacingPhoto] = useState<UserPhoto | null>(null);

  useEffect(() => {
    setHeroPhotoIdx(0);
  }, [photos.length, me.primaryPhotoUrl]);

  const activeClubs = clubs.filter((c) => c.isActive);
  const currentClub = activeClubs.find((c) => c.id === me.selectedClubId) || null;

  const galleryUrls =
    photos.length > 0
      ? photos.map((p) => getSafeImageSrc(p.imageData)).filter(Boolean)
      : [getSafeImageSrc(me.primaryPhotoUrl)].filter(Boolean);
  const activeHeroUrl =
    galleryUrls[Math.min(heroPhotoIdx, Math.max(0, galleryUrls.length - 1))] || '';

  const myJoinedNetworks = networks.filter(
    (n) =>
      n.status === 'active' &&
      (n.ownerUid === me.uid ||
        networkMembers.some((m) => m.networkId === n.id && m.userUid === me.uid))
  );
  const myJoinedCrews = crews.filter(
    (c) =>
      c.status === 'active' &&
      (c.ownerUid === me.uid ||
        crewMembers.some((m) => m.crewId === c.id && m.userUid === me.uid))
  );

  const handleOpenFollowModal = async (mode: 'followers' | 'following') => {
    setFollowModal(mode);
    setLoadingFollows(true);
    try {
      const res = await fetchUserFollowersAndFollowing(me.uid);
      setFollowersList(res.followers);
      setFollowingList(res.following);
    } catch {
      setFollowersList([]);
      setFollowingList([]);
    } finally {
      setLoadingFollows(false);
    }
  };

  const handleCopyTonightId = async () => {
    if (!me.tonightId) return;
    try {
      await navigator.clipboard.writeText(me.tonightId);
      setCopiedId(true);
      window.setTimeout(() => setCopiedId(false), 1800);
    } catch {
      // Clipboard blocked
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setFeedback('');
    const parsedAge = Number(age);
    if (!Number.isFinite(parsedAge) || parsedAge < minAge || parsedAge > 99) {
      setErrorMsg(`Age must be ${minAge} or older.`);
      return;
    }
    setSaving(true);
    try {
      const club = activeClubs.find((c) => c.id === selectedClubId) || null;
      await createOrUpdateProfile(
        me.uid,
        {
          email: myPrivate?.email || authUser.email || '',
          phone: myPrivate?.phone || authUser.phoneNumber || '',
          provider: myPrivate?.authProvider || 'google',
        },
        {
          username,
          name,
          age: parsedAge,
          gender,
          city,
          bio,
          musicPreferences,
          nightlifeVibe,
          crewMode,
          nightlifeStatus,
          selectedClubId: club?.id || '',
          selectedClubName: club?.name || '',
          showAura: me.showAura,
          discoverable: me.discoverable,
          isPrivateProfile,
        },
        me,
        myPrivate,
        minAge
      );
      setFeedback('Profile updated and synced.');
      setSection('overview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save profile.');
    } finally {
      setSaving(false);
    }
  };

  const handleAddPhotos = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setErrorMsg('');
    setPhotoBusy(true);
    try {
      let currentList = [...photos];
      for (const file of files.slice(0, Math.max(0, 6 - currentList.length))) {
        const compressed = await compressImageFile(file);
        const newId = await uploadUserPhoto(me.uid, compressed, currentList, false);
        currentList = [
          ...currentList,
          {
            id: newId,
            userId: me.uid,
            imageData: compressed,
            isPrimary: currentList.length === 0,
            order: currentList.length,
            moderatedStatus: 'approved',
          } as UserPhoto,
        ];
      }
      setFeedback('Photos uploaded to cloud gallery.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Photo upload failed.');
    } finally {
      setPhotoBusy(false);
      if (addPhotoInputRef.current) addPhotoInputRef.current.value = '';
    }
  };

  const handleReplacePhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !replacingPhoto) return;
    setPhotoBusy(true);
    setErrorMsg('');
    try {
      const compressed = await compressImageFile(file);
      await replaceUserPhoto(me.uid, replacingPhoto, compressed);
      setFeedback('Photo updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to replace photo.');
    } finally {
      setPhotoBusy(false);
      setReplacingPhoto(null);
      if (replacePhotoInputRef.current) replacePhotoInputRef.current.value = '';
    }
  };

  const handleLogout = async () => {
    setErrorMsg('');
    setLoggingOut(true);
    try {
      await signOut(auth);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to log out right now.');
      setLoggingOut(false);
    }
  };

  const handleDeleteAccount = async () => {
    setErrorMsg('');
    setSaving(true);
    try {
      await deleteAccountData(me.uid, photos);
      await deleteUser(authUser);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Please sign out and sign in again recently before deleting your account.'
      );
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 pb-8 max-w-5xl mx-auto">
      {/* Header & Section Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3 flex-wrap">
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">Profile</h1>
          {me.tonightId && (
            <button
              type="button"
              onClick={handleCopyTonightId}
              className="min-h-[34px] px-3 rounded-xl bg-[#100D18] border border-amber-400/35 text-xs font-mono-tabular font-semibold text-amber-300 flex items-center gap-1.5 cursor-pointer"
            >
              <span>{me.tonightId}</span>
              {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          )}
          {(isAdmin || isPromoter) && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="min-h-[34px] px-3.5 rounded-xl bg-violet-600/20 border border-violet-400/40 text-xs font-semibold text-violet-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{isAdmin ? 'TONIGHT OS' : 'Promoter Desk'}</span>
            </button>
          )}
          {(isAdmin || staffRole?.active) && (
            <button
              type="button"
              onClick={() => onNavigate('scanner')}
              className="min-h-[34px] px-3.5 rounded-xl bg-emerald-600/20 border border-emerald-400/40 text-xs font-semibold text-emerald-200 flex items-center gap-1.5 cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>Gate Scanner</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#100D18] border border-white/10 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview' },
              { id: 'tables', label: `Tables (${myTableBookings.length})` },
              { id: 'earnings', label: 'Ops & Earnings' },
              { id: 'photos', label: 'Photos' },
              { id: 'edit', label: 'Edit Profile' },
              { id: 'settings', label: 'Settings' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSection(t.id)}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                section === t.id ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {feedback && (
        <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-3.5 text-xs text-emerald-300">
          {feedback}
        </div>
      )}
      {errorMsg && (
        <div className="rounded-2xl bg-rose-500/10 border border-rose-500/25 p-3.5 text-xs text-rose-300">
          {errorMsg}
        </div>
      )}

      {/* CREATIVE BUMBLE-INSPIRED EDITORIAL OVERVIEW */}
      {section === 'overview' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Full-Bleed Stepped Portrait Showcase (Zero cluttered text over face) */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-[32px] bg-[#100D18] border border-violet-500/25 overflow-hidden shadow-2xl">
              {/* Full-Size Portrait Carousel */}
              <div className="relative aspect-[3/4] sm:aspect-[4/5] w-full bg-[#07050C] overflow-hidden">
                {activeHeroUrl ? (
                  <img
                    src={activeHeroUrl}
                    alt={`${me.name} portrait`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-3 bg-gradient-to-br from-violet-950/60 via-[#090710] to-amber-950/30">
                    <div className="w-24 h-24 rounded-full bg-white/5 border border-white/10 flex items-center justify-center font-display font-bold text-4xl text-violet-300">
                      {me.name.slice(0, 1).toUpperCase()}
                    </div>
                    <button
                      type="button"
                      onClick={() => setSection('photos')}
                      className="min-h-[40px] px-4 rounded-xl bg-violet-600 text-xs font-semibold text-white cursor-pointer"
                    >
                      Add Profile Photo
                    </button>
                  </div>
                )}

                {/* Top Bumble-Style Story Segment Bars */}
                {galleryUrls.length > 0 && (
                  <div className="absolute top-3.5 inset-x-4 flex items-center gap-1.5 z-10">
                    {galleryUrls.map((_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => setHeroPhotoIdx(idx)}
                        aria-label={`View photo ${idx + 1}`}
                        className={`h-1.5 flex-1 rounded-full cursor-pointer transition-all ${
                          idx === heroPhotoIdx ? 'bg-[#FACC15] shadow-[0_0_8px_rgba(250,204,21,0.8)]' : 'bg-white/30 hover:bg-white/50'
                        }`}
                      />
                    ))}
                  </div>
                )}

                {/* Subtle Top Corner QR Share + Photo Count Controls */}
                <div className="absolute top-7 right-4 flex items-center gap-2 z-10">
                  {me.tonightId && (
                    <button
                      type="button"
                      onClick={() => setShareOpen(true)}
                      className="w-10 h-10 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center cursor-pointer hover:bg-black/85"
                      aria-label="Share TONIGHT Profile & QR"
                    >
                      <QrCode className="w-4 h-4 text-[#FACC15]" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSection('photos')}
                    className="h-10 px-3 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer hover:bg-black/85"
                  >
                    <Camera className="w-3.5 h-3.5 text-violet-300" />
                    <span className="font-mono-tabular">{photos.length}</span>
                  </button>
                </div>

                {/* Left/Right Tap Navigation Arrows */}
                {galleryUrls.length > 1 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        setHeroPhotoIdx((i) => (i - 1 + galleryUrls.length) % galleryUrls.length)
                      }
                      className="absolute left-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 backdrop-blur-sm border border-white/15 text-white flex items-center justify-center cursor-pointer hover:bg-black/75"
                      aria-label="Previous image"
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setHeroPhotoIdx((i) => (i + 1) % galleryUrls.length)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 w-10 h-10 rounded-full bg-black/50 backdrop-blur-sm border border-white/15 text-white flex items-center justify-center cursor-pointer hover:bg-black/75"
                      aria-label="Next image"
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </>
                )}
              </div>

              {/* Clean Stepped Editorial Identity Panel Anchored Below the Portrait */}
              <div className="relative bg-gradient-to-b from-[#151023] via-[#100D18] to-[#0B0812] p-5 sm:p-6 border-t border-violet-500/20 space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-white">
                        {me.name}, <span className="font-mono-tabular">{me.age}</span>
                      </h2>
                      {me.isVerified && (
                        <ShieldCheck className="w-5 h-5 text-[#FACC15] shrink-0" />
                      )}
                      {me.isPrivateProfile && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-zinc-300 bg-white/5 border border-white/10 px-2 py-0.5 rounded-lg">
                          <Lock className="w-3 h-3" />
                          <span>Private</span>
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-zinc-400">
                      {me.username ? `@${me.username} · ` : ''}
                      {me.gender} · {me.city} · {me.crewMode}
                    </p>
                  </div>

                  {/* Primary Action CTA Band */}
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setSection('edit')}
                      className="min-h-[42px] px-4 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit Card</span>
                    </button>
                    {me.tonightId && (
                      <button
                        type="button"
                        onClick={() => setShareOpen(true)}
                        className="min-h-[42px] px-3.5 rounded-2xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <QrCode className="w-3.5 h-3.5 text-violet-300" />
                        <span>Share</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Social & Network Pulse Strip */}
                <div className="grid grid-cols-4 gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenFollowModal('followers')}
                    className="rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-400/40 p-3 text-center cursor-pointer"
                  >
                    <p className="text-base sm:text-lg font-display font-bold text-white font-mono-tabular">
                      {me.followerCount ?? 0}
                    </p>
                    <p className="text-[11px] text-zinc-400">Followers</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenFollowModal('following')}
                    className="rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-400/40 p-3 text-center cursor-pointer"
                  >
                    <p className="text-base sm:text-lg font-display font-bold text-white font-mono-tabular">
                      {me.followingCount ?? 0}
                    </p>
                    <p className="text-[11px] text-zinc-400">Following</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('networks')}
                    className="rounded-2xl bg-[#07050C] border border-white/10 hover:border-violet-400/40 p-3 text-center cursor-pointer"
                  >
                    <p className="text-base sm:text-lg font-display font-bold text-violet-300 font-mono-tabular">
                      {myJoinedNetworks.length}
                    </p>
                    <p className="text-[11px] text-zinc-400">Networks</p>
                  </button>
                  <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3 text-center">
                    <p className="text-base sm:text-lg font-display font-bold text-[#FACC15] font-mono-tabular">
                      {auraEnabled && me.showAura ? me.auraScore : '—'}
                    </p>
                    <p className="text-[11px] text-zinc-400">Aura</p>
                  </div>
                </div>

                {/* Editorial Bio */}
                {me.bio && (
                  <div className="rounded-2xl bg-[#07050C]/80 border border-white/10 p-4 space-y-1">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-zinc-500">
                      TONIGHT PROMPT
                    </p>
                    <p className="text-sm text-zinc-200 leading-relaxed">{me.bio}</p>
                  </div>
                )}

                {/* Creative Circular Sound & Vibe Matrix */}
                <div className="space-y-3 pt-1">
                  <div className="flex items-center justify-between">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-zinc-400">
                      SOUND &amp; VIBE THEMES
                    </p>
                    <span className="text-xs font-medium text-violet-300">{me.nightlifeVibe}</span>
                  </div>

                  {me.musicPreferences.length > 0 ? (
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
                      {me.musicPreferences.slice(0, 6).map((genre, idx) => {
                        const Icon = GENRE_THEME_ICONS[idx % GENRE_THEME_ICONS.length];
                        const isOdd = idx % 2 === 1;
                        return (
                          <div
                            key={genre}
                            className="flex flex-col items-center gap-1.5 text-center"
                          >
                            <div
                              className={`w-12 h-12 rounded-full flex items-center justify-center border ${
                                isOdd
                                  ? 'bg-gradient-to-br from-[#FACC15]/20 to-amber-500/10 border-[#FACC15]/35 text-[#FACC15]'
                                  : 'bg-gradient-to-br from-violet-600/30 to-fuchsia-600/15 border-violet-400/35 text-violet-200'
                              }`}
                            >
                              <Icon className="w-5 h-5" />
                            </div>
                            <span className="text-[11px] font-medium text-zinc-300 leading-tight line-clamp-1">
                              {genre}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-500">
                      Add your favourite music genres in Edit Profile to light up your soundboard.
                    </p>
                  )}

                  {me.auraBadges.length > 0 && (
                    <p className="text-xs text-amber-300/90 pt-1">
                      Badges: {me.auraBadges.join(' · ')}
                    </p>
                  )}
                </div>

                {/* Strip Thumbnails for Remaining Photos */}
                {galleryUrls.length > 1 && (
                  <div className="pt-2 border-t border-white/10">
                    <div className="flex items-center gap-2 overflow-x-auto pb-1">
                      {galleryUrls.map((url, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setHeroPhotoIdx(idx)}
                          className={`w-14 h-16 rounded-xl overflow-hidden shrink-0 border-2 cursor-pointer transition-all ${
                            idx === heroPhotoIdx
                              ? 'border-[#FACC15] scale-[1.03]'
                              : 'border-white/10 opacity-70 hover:opacity-100'
                          }`}
                        >
                          <img src={url} alt="" className="w-full h-full object-cover" />
                        </button>
                      ))}
                      {photos.length < 6 && (
                        <button
                          type="button"
                          onClick={() => setSection('photos')}
                          className="w-14 h-16 rounded-xl border border-dashed border-violet-400/40 bg-violet-500/10 text-violet-300 flex flex-col items-center justify-center shrink-0 cursor-pointer"
                        >
                          <ImagePlus className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Membership, Destination, Networks & Crews, Status, Session & Verification */}
          <div className="lg:col-span-5 space-y-5">
            {/* TONIGHT MEMBERSHIP & PLUS PERKS */}
            {onOpenPlusModal && (
              <div className="rounded-3xl bg-gradient-to-br from-[#19112A] via-[#100D18] to-[#1A1308] border border-[#FACC15]/35 p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-[#FACC15] flex items-center gap-1.5">
                      <Crown className="w-3.5 h-3.5" />
                      <span>{isPlus ? 'TONIGHT PLUS ACTIVE' : 'TONIGHT FREE'}</span>
                    </p>
                    <h3 className="text-lg font-display font-bold text-white mt-0.5">
                      {isPlus
                        ? `${mySubscription?.firstMoveCreditsRemaining ?? 0} First Move Credits Left`
                        : `Upgrade to PLUS · ₹${planConfig.plusPriceInr}/mo`}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenPlusModal}
                    className="min-h-[38px] px-3.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold text-xs shrink-0 cursor-pointer"
                  >
                    {isPlus ? 'Manage Plan' : 'Upgrade'}
                  </button>
                </div>

                {/* Incognito, Travel City & Weekly Spotlight Controls */}
                <div className="space-y-2.5 pt-2 border-t border-white/10 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-zinc-200">
                      <EyeOff className="w-3.5 h-3.5 text-violet-300" />
                      <span>Incognito Mode (Only likes see you)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        isPlus
                          ? updatePlusPrivacyOrTravel(me, { incognitoMode: !me.incognitoMode })
                          : onOpenPlusModal()
                      }
                      className={`min-h-[30px] px-3 rounded-lg font-bold text-[11px] cursor-pointer ${
                        isPlus && me.incognitoMode
                          ? 'bg-violet-600 text-white'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {!isPlus ? 'PLUS' : me.incognitoMode ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-zinc-200">
                      <Sparkles className="w-3.5 h-3.5 text-[#FACC15]" />
                      <span>Weekly Spotlight</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!isPlus) {
                          onOpenPlusModal();
                          return;
                        }
                        setErrorMsg('');
                        setFeedback('');
                        try {
                          await activateWeeklySpotlight(me, planConfig);
                          setFeedback('Weekly Spotlight activated for 24 hours!');
                        } catch (err) {
                          setErrorMsg(err instanceof Error ? err.message : 'Unable to activate Spotlight.');
                        }
                      }}
                      className="min-h-[30px] px-3 rounded-lg bg-violet-600/25 border border-violet-400/40 text-violet-200 font-bold text-[11px] cursor-pointer"
                    >
                      {!isPlus
                        ? 'PLUS'
                        : me.spotlightExpiresAt && me.spotlightExpiresAt.toMillis() > Date.now()
                          ? 'Boosted'
                          : 'Boost Now'}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <Plane className="w-3.5 h-3.5 text-violet-300 shrink-0" />
                    <input
                      value={travelDraft}
                      onChange={(e) => setTravelDraft(e.target.value)}
                      placeholder={isPlus ? 'Travel City (e.g. Mumbai)' : 'Travel Mode requires PLUS'}
                      disabled={!isPlus}
                      className="flex-1 min-h-[34px] px-2.5 rounded-lg bg-[#07050C] border border-white/10 text-xs text-white disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!isPlus) {
                          onOpenPlusModal();
                          return;
                        }
                        await updatePlusPrivacyOrTravel(me, { travelCity: travelDraft.trim() });
                        setFeedback(
                          travelDraft.trim()
                            ? `Travel Mode city set to ${travelDraft.trim()}.`
                            : 'Travel Mode cleared.'
                        );
                      }}
                      className="min-h-[34px] px-3 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                    >
                      {isPlus ? 'Set' : 'Unlock'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* MY TONIGHT DESTINATION */}
            <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 space-y-4">
              <p className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
                MY TONIGHT DESTINATION
              </p>
              {currentClub ? (
                <div className="flex items-center gap-3.5">
                  <img
                    src={getSafeImageSrc(currentClub.coverImage, CLUB_DEFAULT_IMAGE)}
                    alt={currentClub.name}
                    referrerPolicy="no-referrer"
                    className="w-16 h-16 rounded-2xl object-cover shrink-0"
                  />
                  <div className="min-w-0">
                    <h3 className="text-base font-display font-bold text-white truncate">
                      {currentClub.name}
                    </h3>
                    <p className="text-xs text-zinc-400 flex items-center gap-1 truncate mt-0.5">
                      <MapPin className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                      <span>{currentClub.address}</span>
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-zinc-400">
                  No destination selected yet. Pick a venue to sync across your profile, swipe deck, and matches.
                </p>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onNavigate('clubs')}
                  className="flex-1 min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{currentClub ? 'Change Club' : 'Select Club'}</span>
                </button>
                {onOpenBookTable && (
                  <button
                    type="button"
                    onClick={() => onOpenBookTable(currentClub?.id)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold cursor-pointer"
                  >
                    Book Table
                  </button>
                )}
              </div>
            </div>

            {/* MY NETWORKS & CREWS SUMMARY */}
            <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 space-y-3.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold tracking-wider text-zinc-400 uppercase flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-violet-400" />
                  <span>MY NETWORKS &amp; CREWS</span>
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('networks')}
                  className="text-xs font-semibold text-violet-300 hover:text-violet-200 cursor-pointer"
                >
                  Open Hub
                </button>
              </div>

              {myJoinedNetworks.length === 0 && myJoinedCrews.length === 0 ? (
                <p className="text-xs text-zinc-400">
                  Discover or build your own nightlife Network and Crews to organize your crowd.
                </p>
              ) : (
                <div className="space-y-2">
                  {myJoinedNetworks.slice(0, 3).map((net) => (
                    <button
                      key={net.id}
                      type="button"
                      onClick={() => {
                        if (onOpenNetwork) onOpenNetwork(net);
                        else onNavigate('networks');
                      }}
                      className="w-full rounded-2xl bg-[#07050C] hover:bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-full overflow-hidden bg-violet-950 shrink-0">
                          {getSafeImageSrc(net.avatarImage) ? (
                            <img
                              src={getSafeImageSrc(net.avatarImage)}
                              alt={net.name}
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-xs font-bold text-violet-300">
                              {net.name.slice(0, 1)}
                            </div>
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-white truncate">{net.name}</p>
                          <p className="text-[11px] font-mono-tabular text-zinc-400">
                            {net.netId} · {net.memberCount} members
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-semibold text-violet-300">Open</span>
                    </button>
                  ))}

                  {myJoinedCrews.slice(0, 2).map((crew) => (
                    <button
                      key={crew.id}
                      type="button"
                      onClick={() => {
                        if (onOpenCrew) onOpenCrew(crew);
                        else onNavigate('networks');
                      }}
                      className="w-full rounded-2xl bg-[#07050C] hover:bg-white/5 border border-white/10 p-2.5 flex items-center justify-between gap-3 text-left cursor-pointer"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <Users className="w-4 h-4 text-[#FACC15] shrink-0" />
                        <span className="text-xs font-medium text-zinc-200 truncate">
                          {crew.name}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono-tabular text-[#FACC15] shrink-0">
                        {crew.crewId}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Live Nightlife Status */}
            <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 space-y-3">
              <p className="text-xs font-semibold tracking-wider text-zinc-400 uppercase">
                Current Nightlife Status
              </p>
              <select
                value={me.nightlifeStatus}
                onChange={(e) =>
                  updateUserNightlifeStatus(me.uid, e.target.value as NightlifeStatus)
                }
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                <option value="Going Out Tonight">Going Out Tonight</option>
                <option value="Looking for Crew">Looking for Crew</option>
                <option value="Pre-Gaming">Pre-Gaming</option>
                <option value="At the Venue">At the Venue</option>
                <option value="Resting">Resting</option>
              </select>
              {referralsEnabled && (
                <p className="text-[11px] text-zinc-500">
                  Referral code: <span className="font-mono-tabular text-violet-300">{me.referralCode}</span>
                </p>
              )}
            </div>

            {/* Quick Session Logout Card */}
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-zinc-200 truncate">
                  {myPrivate?.email || authUser.email || myPrivate?.phone || authUser.phoneNumber || 'Signed in'}
                </p>
                <p className="text-[11px] text-zinc-500">Session active on this device</p>
              </div>
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="min-h-[42px] px-4 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 text-xs font-semibold flex items-center gap-2 shrink-0 cursor-pointer disabled:opacity-60"
              >
                <LogOut className="w-4 h-4" />
                <span>{loggingOut ? 'Logging out...' : 'Log Out'}</span>
              </button>
            </div>

            {authUser.email && !authUser.emailVerified && (
              <div className="rounded-3xl bg-amber-500/10 border border-amber-500/25 p-5 space-y-3">
                <div>
                  <p className="text-xs font-semibold text-amber-200">Email Verification Pending</p>
                  <p className="text-[11px] text-amber-100/80 mt-0.5">
                    Verify {authUser.email} via the link in your inbox to secure your account.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      setErrorMsg('');
                      setFeedback('');
                      try {
                        await sendEmailVerification(authUser);
                        setFeedback('Verification link sent to your email.');
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Unable to send verification link.');
                      }
                    }}
                    className="min-h-[36px] px-3.5 rounded-xl bg-amber-500 text-black text-xs font-semibold cursor-pointer"
                  >
                    Send Verification Link
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      setErrorMsg('');
                      setFeedback('');
                      try {
                        await reload(authUser);
                        await authUser.getIdToken(true);
                        if (authUser.emailVerified) {
                          setFeedback('Email verified!');
                        } else {
                          setErrorMsg('Email not verified yet. Check your inbox and try again.');
                        }
                      } catch (err) {
                        setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh status.');
                      }
                    }}
                    className="min-h-[36px] px-3.5 rounded-xl bg-white/10 text-white text-xs font-semibold cursor-pointer"
                  >
                    Refresh Status
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* PHOTOS MANAGER */}
      {section === 'photos' && (
        <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-display font-bold text-white">Profile Photographs</h2>
              <p className="text-xs text-zinc-400">
                Upload from your phone gallery, select your primary image, replace or delete anytime.
              </p>
            </div>
            <button
              type="button"
              disabled={photoBusy || photos.length >= 6}
              onClick={() => addPhotoInputRef.current?.click()}
              className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <ImagePlus className="w-4 h-4" />
              <span>{photoBusy ? 'Uploading...' : 'Add from Gallery'}</span>
            </button>
          </div>

          <input
            ref={addPhotoInputRef}
            type="file"
            accept="image/*"
            multiple
            onChange={handleAddPhotos}
            className="hidden"
          />
          <input
            ref={replacePhotoInputRef}
            type="file"
            accept="image/*"
            onChange={handleReplacePhoto}
            className="hidden"
          />

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4">
            {photos.map((photo) => (
              <div
                key={photo.id}
                className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-violet-500/25 bg-[#07050C]"
              >
                <img
                  src={getSafeImageSrc(photo.imageData)}
                  alt="User gallery"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPrimaryUserPhoto(me.uid, photo, photos)}
                    className={`min-h-[34px] px-2.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                      photo.isPrimary
                        ? 'bg-violet-600 text-white'
                        : 'bg-black/80 text-zinc-200 hover:bg-black'
                    }`}
                  >
                    <Star className="w-3 h-3" />
                    <span>{photo.isPrimary ? 'Primary' : 'Set Main'}</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        setReplacingPhoto(photo);
                        replacePhotoInputRef.current?.click();
                      }}
                      className="w-8 h-8 rounded-lg bg-black/80 text-zinc-200 flex items-center justify-center cursor-pointer"
                      aria-label="Replace photo"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteUserPhoto(me.uid, photo, photos)}
                      className="w-8 h-8 rounded-lg bg-black/80 text-rose-300 flex items-center justify-center cursor-pointer"
                      aria-label="Delete photo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* EDIT PROFILE */}
      {section === 'edit' && (
        <form
          onSubmit={handleSaveProfile}
          className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-5"
        >
          <h2 className="text-lg font-display font-bold text-white">Edit Profile & Preferences</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Display Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Username (searchable)</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                maxLength={40}
                placeholder="e.g. aarav.nights"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Age (18+)</label>
                <input
                  type="number"
                  min={18}
                  max={99}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular"
                />
              </div>
              <div>
                <label className="block text-xs text-zinc-400 mb-1.5">Gender</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as GenderOption)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
                >
                  <option value="Man">Man</option>
                  <option value="Woman">Woman</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">City</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={80}
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Preferred Club</label>
              <select
                value={selectedClubId}
                onChange={(e) => setSelectedClubId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                <option value="">Undecided</option>
                {activeClubs.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.city}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Nightlife Vibe</label>
              <select
                value={nightlifeVibe}
                onChange={(e) => setNightlifeVibe(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                {NIGHTLIFE_VIBE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1.5">Going Out Mode</label>
              <select
                value={crewMode}
                onChange={(e) => setCrewMode(e.target.value as CrewMode)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
              >
                <option value="Solo">Solo</option>
                <option value="Duo">Duo</option>
                <option value="Squad">Squad</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-2">Music Preferences</label>
            <div className="flex flex-wrap gap-2">
              {MUSIC_GENRE_OPTIONS.map((genre) => {
                const active = musicPreferences.includes(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() =>
                      setMusicPreferences((prev) =>
                        prev.includes(genre)
                          ? prev.filter((g) => g !== genre)
                          : prev.length < 6
                            ? [...prev, genre]
                            : prev
                      )
                    }
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-medium border cursor-pointer ${
                      active
                        ? 'bg-violet-600/25 border-violet-400 text-violet-100'
                        : 'bg-[#07050C] border-white/10 text-zinc-400'
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1.5">Bio</label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              rows={3}
              maxLength={400}
              className="w-full p-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white"
            />
          </div>

          <label className="flex items-center justify-between gap-4 rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 text-xs cursor-pointer">
            <span className="text-zinc-200">
              Private Profile (hide bio, destination &amp; network list from non-followers; still reachable via exact TONIGHT ID)
            </span>
            <input
              type="checkbox"
              checked={isPrivateProfile}
              onChange={(e) => setIsPrivateProfile(e.target.checked)}
              className="w-5 h-5 accent-violet-600"
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="min-h-[46px] px-6 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm flex items-center gap-2 cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Saving...' : 'Save Changes'}</span>
          </button>
        </form>
      )}

      {/* SETTINGS: PRIVACY, NOTIFICATIONS, BLOCKED, SAFETY, LOGOUT & DELETE */}
      {section === 'settings' && (
        <div className="space-y-5">
          {myPrivate && (
            <>
              <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4">
                <h2 className="text-lg font-display font-bold text-white">Privacy Settings</h2>
                <div className="space-y-3 text-sm">
                  {[
                    {
                      label: 'Private Profile (followers only for details & networks)',
                      checked: Boolean(me.isPrivateProfile),
                      onToggle: () =>
                        updatePrivacyAndNotifications(
                          me.uid,
                          { isPrivateProfile: !me.isPrivateProfile },
                          {}
                        ),
                    },
                    {
                      label: 'Show profile in Swipe Discovery',
                      checked: me.discoverable,
                      onToggle: () =>
                        updatePrivacyAndNotifications(me.uid, { discoverable: !me.discoverable }, {}),
                    },
                    {
                      label: 'Show Aura Score on profile card',
                      checked: me.showAura,
                      onToggle: () =>
                        updatePrivacyAndNotifications(me.uid, { showAura: !me.showAura }, {}),
                    },
                    {
                      label: 'Show City on profile',
                      checked: myPrivate.privacyShowCity,
                      onToggle: () =>
                        updatePrivacyAndNotifications(
                          me.uid,
                          {},
                          { privacyShowCity: !myPrivate.privacyShowCity }
                        ),
                    },
                    {
                      label: 'Show selected destination to discovery',
                      checked: myPrivate.privacyShowDestination,
                      onToggle: () =>
                        updatePrivacyAndNotifications(
                          me.uid,
                          {},
                          { privacyShowDestination: !myPrivate.privacyShowDestination }
                        ),
                    },
                  ].map((item) => (
                    <label key={item.label} className="flex items-center justify-between gap-4 py-1 cursor-pointer">
                      <span className="text-zinc-200">{item.label}</span>
                      <input
                        type="checkbox"
                        checked={item.checked}
                        onChange={item.onToggle}
                        className="w-5 h-5 accent-violet-600"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4">
                <h2 className="text-lg font-display font-bold text-white">Notification Settings</h2>
                <div className="space-y-3 text-sm">
                  {[
                    { key: 'notifyMatches' as const, label: 'New match & social follow alerts' },
                    { key: 'notifyDestination' as const, label: 'Partner destination & network activity' },
                    { key: 'notifyExpiry' as const, label: '24-hour match expiry reminders' },
                    { key: 'notifyGuestList' as const, label: 'Guest-list confirmation updates' },
                    { key: 'notifyPromotions' as const, label: 'Club promotions & special nights' },
                  ].map((item) => (
                    <label key={item.key} className="flex items-center justify-between gap-4 py-1 cursor-pointer">
                      <span className="text-zinc-200">{item.label}</span>
                      <input
                        type="checkbox"
                        checked={myPrivate[item.key]}
                        onChange={() =>
                          updatePrivacyAndNotifications(me.uid, {}, { [item.key]: !myPrivate[item.key] })
                        }
                        className="w-5 h-5 accent-violet-600"
                      />
                    </label>
                  ))}
                </div>
              </div>

              <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-3">
                <h2 className="text-lg font-display font-bold text-white">Blocked Users</h2>
                {myPrivate.blockedUserIds.length === 0 ? (
                  <p className="text-xs text-zinc-400">You have not blocked anyone.</p>
                ) : (
                  <div className="space-y-2">
                    {myPrivate.blockedUserIds.map((blockedUid) => (
                      <div
                        key={blockedUid}
                        className="flex items-center justify-between rounded-xl bg-[#07050C] border border-white/10 px-4 py-2.5 text-xs"
                      >
                        <span className="text-zinc-200">
                          {usersById[blockedUid]?.name || blockedUid}
                        </span>
                        <button
                          type="button"
                          onClick={() => unblockUserAccount(me.uid, blockedUid, myPrivate.blockedUserIds)}
                          className="text-violet-300 hover:text-violet-200 font-semibold cursor-pointer"
                        >
                          Unblock
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-6 space-y-2">
            <h2 className="text-base font-display font-bold text-white">Trust, Safety &amp; Emergency</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {settings?.communityGuidelines || DEFAULT_APP_SETTINGS.communityGuidelines}{' '}
              {settings?.emergencyHelpText || DEFAULT_APP_SETTINGS.emergencyHelpText}
            </p>
          </div>

          <div className="rounded-3xl bg-[#100D18] border border-rose-500/20 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                className="min-h-[44px] px-5 rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer disabled:opacity-60"
              >
                <LogOut className="w-4 h-4" />
                <span>{loggingOut ? 'Logging out...' : 'Log Out'}</span>
              </button>

              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="min-h-[44px] px-5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs font-semibold flex items-center gap-2 cursor-pointer"
                >
                  <ShieldAlert className="w-4 h-4" />
                  <span>Delete Account</span>
                </button>
              ) : (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleDeleteAccount}
                    className="min-h-[42px] px-4 rounded-xl bg-rose-600 text-white text-xs font-semibold cursor-pointer"
                  >
                    Confirm Permanent Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[42px] px-3 rounded-xl bg-white/5 text-xs text-zinc-300 cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {section === 'tables' && (
        <div className="space-y-5">
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-display font-bold text-white">
                My Table Bookings &amp; Payments
              </h2>
              <p className="text-xs text-zinc-400">
                Direct-to-club reservations, price breakdown, live status timeline, and club policy refunds.
              </p>
            </div>
            {onOpenBookTable && (
              <button
                type="button"
                onClick={() => onOpenBookTable(me.selectedClubId || undefined)}
                className="min-h-[42px] px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold cursor-pointer"
              >
                Book New Table
              </button>
            )}
          </div>

          {myTableBookings.length === 0 ? (
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-8 text-center text-xs text-zinc-400">
              You have not reserved any club tables yet.
            </div>
          ) : (
            <div className="space-y-3">
              {myTableBookings.map((bk) => {
                const expanded = expandedBookingId === bk.id;
                const linkedTable = tableCategories.find((t) => t.id === bk.tableCategoryId);
                return (
                  <div
                    key={bk.id}
                    className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <p className="font-mono-tabular font-bold text-[#FACC15]">
                          {bk.bookingCode} · {bk.status.replace(/_/g, ' ').toUpperCase()}
                        </p>
                        <h3 className="text-base font-display font-bold text-white mt-0.5">
                          {bk.clubName} — {bk.tableName}
                        </h3>
                        <p className="text-zinc-400">
                          {bk.bookingDate} · {bk.timeSlot} · {bk.guestCount} guests
                        </p>
                      </div>
                      <div className="text-right space-y-1">
                        <p className="text-base font-mono-tabular font-bold text-white">
                          ₹{bk.amountPaidInr}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedBookingId(expanded ? null : bk.id)
                          }
                          className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs font-semibold text-white cursor-pointer"
                        >
                          {expanded ? 'Hide Details' : 'View Breakdown & Policy'}
                        </button>
                      </div>
                    </div>

                    {expanded && (
                      <div className="pt-3 border-t border-white/10 space-y-3">
                        <div className="grid sm:grid-cols-2 gap-3">
                          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-1">
                            <p className="text-zinc-400 uppercase text-[10px] font-bold">
                              Payment Settlement
                            </p>
                            <p className="text-emerald-300 font-semibold">
                              Direct to {bk.paymentDestinationLabel} ({bk.paymentDestinationUpi})
                            </p>
                            <p className="text-zinc-400 font-mono-tabular">
                              Payment Ref: {bk.gatewayPaymentId || bk.paymentTxId}
                            </p>
                            <p className="text-zinc-300">
                              Base ₹{bk.priceBreakdown?.baseTableAmountInr ?? bk.amountPaidInr} + Fee ₹
                              {bk.priceBreakdown?.convenienceFeeInr ?? 0} + Tax ₹
                              {bk.priceBreakdown?.taxInr ?? 0}
                            </p>
                          </div>

                          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-1">
                            <p className="text-zinc-400 uppercase text-[10px] font-bold">
                              Status Timeline
                            </p>
                            {(bk.statusHistory || []).map((st, idx) => (
                              <p key={idx} className="text-zinc-300">
                                <strong className="text-white">{st.status}:</strong> {st.note}
                              </p>
                            ))}
                          </div>
                        </div>

                        {['confirmed', 'payment_successful'].includes(bk.status) && (
                          <div className="rounded-2xl bg-[#07050C] border border-rose-500/25 p-3.5 flex flex-col sm:flex-row sm:items-center gap-2">
                            <input
                              value={cancelReasonDraft}
                              onChange={(e) => setCancelReasonDraft(e.target.value)}
                              placeholder="Optional cancellation reason..."
                              className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#100D18] border border-white/10 text-xs text-white"
                            />
                            <button
                              type="button"
                              disabled={tableBusyId === bk.id}
                              onClick={async () => {
                                setTableBusyId(bk.id);
                                setErrorMsg('');
                                setFeedback('');
                                try {
                                  const res = await requestCustomerTableCancellation({
                                    me,
                                    booking: bk,
                                    table: linkedTable,
                                    reason: cancelReasonDraft,
                                  });
                                  setFeedback(
                                    `Booking ${bk.bookingCode} cancelled. ${res.summary} (₹${res.refundAmountInr})`
                                  );
                                  setCancelReasonDraft('');
                                } catch (err) {
                                  setErrorMsg(
                                    err instanceof Error ? err.message : 'Cancellation failed.'
                                  );
                                } finally {
                                  setTableBusyId(null);
                                }
                              }}
                              className="min-h-[38px] px-4 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-bold text-xs cursor-pointer"
                            >
                              {tableBusyId === bk.id
                                ? 'Cancelling...'
                                : 'Cancel Booking / Request Refund'}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Complete User Payment Ledger */}
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-5 space-y-3">
            <p className="text-xs font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-violet-400" />
              <span>Payment Transactions ({myPaymentTransactions.length})</span>
            </p>
            {myPaymentTransactions.length === 0 ? (
              <p className="text-xs text-zinc-500">No verified payments recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {myPaymentTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="rounded-2xl bg-[#07050C] border border-white/10 px-4 py-3 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-white truncate">
                        {tx.purpose === 'tonight_plus_subscription'
                          ? 'TONIGHT PLUS Subscription'
                          : `Club Table · ${tx.clubName || tx.relatedCode}`}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-zinc-400 truncate">
                        To {tx.destinationLabel} ({tx.destinationUpi}) ·{' '}
                        {tx.gatewayPaymentId || tx.gatewayOrderId}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-tabular font-bold text-[#FACC15]">
                        ₹{tx.amountInr}
                      </p>
                      <p className="text-[10px] uppercase text-emerald-300">{tx.status}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'earnings' && (
        <OpsEarningsPanel
          me={me}
          promoterRole={promoterRole}
          staffRole={staffRole}
          isAdmin={isAdmin}
          bookings={myBookings}
          earnings={myEarnings}
          feedbacks={staffFeedbacks}
          disputes={bookingDisputes}
          onNavigate={onNavigate}
        />
      )}

      {/* Followers / Following Modal */}
      {followModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-violet-500/30 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-display font-bold text-white uppercase tracking-wide">
                {followModal === 'followers' ? 'Your Followers' : 'Following'}
              </h3>
              <button
                type="button"
                onClick={() => setFollowModal(null)}
                className="text-xs text-zinc-400 hover:text-white cursor-pointer"
              >
                Close
              </button>
            </div>
            {loadingFollows ? (
              <p className="text-xs text-zinc-400 py-6 text-center">Loading...</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {(followModal === 'followers' ? followersList : followingList).length === 0 ? (
                  <p className="text-xs text-zinc-500 py-6 text-center">No entries yet.</p>
                ) : (
                  (followModal === 'followers' ? followersList : followingList).map((row) => {
                    const label = followModal === 'followers' ? row.followerName : row.targetName;
                    const code = followModal === 'followers' ? row.followerTonightId : row.targetCode;
                    const personUid =
                      followModal === 'followers'
                        ? row.followerUid
                        : row.targetType === 'user'
                          ? row.targetId
                          : null;
                    const handleRowTap = () => {
                      if (personUid && onOpenUser) {
                        const existing = usersById[personUid];
                        setFollowModal(null);
                        onOpenUser(
                          existing || {
                            uid: personUid,
                            tonightId: code || '',
                            username: '',
                            name: label || 'Member',
                            age: 21,
                            gender: 'Other',
                            city: me.city,
                            bio: '',
                            musicPreferences: [],
                            nightlifeVibe: 'Nightlife',
                            crewMode: 'Solo',
                            nightlifeStatus: 'Going Out Tonight',
                            selectedClubId: '',
                            selectedClubName: '',
                            primaryPhotoId: '',
                            primaryPhotoUrl: followModal === 'followers' ? row.followerPhotoUrl || '' : '',
                            auraScore: 0,
                            auraBadges: [],
                            isVerified: false,
                            isFeatured: false,
                            accountStatus: 'active',
                            showAura: false,
                            discoverable: true,
                            isPrivateProfile: false,
                            followerCount: 0,
                            followingCount: 0,
                            referralCode: '',
                            referredByCode: '',
                            createdAt: me.createdAt,
                            updatedAt: me.updatedAt,
                          }
                        );
                      } else if (followModal === 'following' && row.targetType === 'network' && onOpenNetwork) {
                        const net = networks.find((n) => n.id === row.targetId);
                        if (net) {
                          setFollowModal(null);
                          onOpenNetwork(net);
                        }
                      } else if (followModal === 'following' && row.targetType === 'crew' && onOpenCrew) {
                        const crew = crews.find((c) => c.id === row.targetId);
                        if (crew) {
                          setFollowModal(null);
                          onOpenCrew(crew);
                        }
                      }
                    };
                    return (
                      <button
                        key={row.id}
                        type="button"
                        onClick={handleRowTap}
                        className="w-full text-left rounded-2xl bg-[#07050C] hover:bg-white/5 border border-white/10 p-3 flex items-center justify-between gap-2 text-xs cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-white truncate">{label}</p>
                          <p className="text-[11px] font-mono-tabular text-zinc-400">{code}</p>
                        </div>
                        <span className="text-[10px] uppercase text-violet-300 shrink-0">
                          {followModal === 'followers' ? 'View' : row.targetType}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {me.tonightId && (
        <QrShareModal
          open={shareOpen}
          entityType="profile"
          code={me.tonightId}
          title={me.name}
          subtitle={me.city}
          onClose={() => setShareOpen(false)}
        />
      )}
    </div>
  );
};
