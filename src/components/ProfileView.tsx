import React, { useRef, useState } from 'react';
import { deleteUser, reload, sendEmailVerification, signOut, User } from 'firebase/auth';
import {
  Camera,
  Check,
  Edit3,
  ImagePlus,
  LogOut,
  MapPin,
  Pencil,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
} from 'lucide-react';
import {
  AppSettings,
  AppTab,
  Club,
  CrewMode,
  DEFAULT_APP_SETTINGS,
  GenderOption,
  MUSIC_GENRE_OPTIONS,
  NIGHTLIFE_VIBE_OPTIONS,
  NightlifeStatus,
  UserPhoto,
  UserPrivate,
  UserProfile,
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

interface ProfileViewProps {
  authUser: User;
  me: UserProfile;
  myPrivate: UserPrivate | null;
  photos: UserPhoto[];
  clubs: Club[];
  usersById: Record<string, UserProfile>;
  isAdmin: boolean;
  isPromoter: boolean;
  settings: AppSettings | null;
  onNavigate: (tab: AppTab) => void;
}

export const ProfileView: React.FC<ProfileViewProps> = ({
  authUser,
  me,
  myPrivate,
  photos,
  clubs,
  usersById,
  isAdmin,
  isPromoter,
  settings,
  onNavigate,
}) => {
  const minAge = settings?.minAge || DEFAULT_APP_SETTINGS.minAge;
  const auraEnabled = settings?.features?.auraScoreEnabled ?? true;
  const referralsEnabled = settings?.features?.referralsEnabled ?? true;
  const [section, setSection] = useState<'overview' | 'edit' | 'photos' | 'settings'>('overview');
  const [name, setName] = useState(me.name);
  const [age, setAge] = useState(String(me.age));
  const [gender, setGender] = useState<GenderOption>(me.gender);
  const [city, setCity] = useState(me.city);
  const [bio, setBio] = useState(me.bio);
  const [musicPreferences, setMusicPreferences] = useState<string[]>(me.musicPreferences);
  const [nightlifeVibe, setNightlifeVibe] = useState(me.nightlifeVibe);
  const [crewMode, setCrewMode] = useState<CrewMode>(me.crewMode);
  const [nightlifeStatus, setNightlifeStatus] = useState<NightlifeStatus>(me.nightlifeStatus);
  const [selectedClubId, setSelectedClubId] = useState(me.selectedClubId);
  const [saving, setSaving] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const addPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const replacePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [replacingPhoto, setReplacingPhoto] = useState<UserPhoto | null>(null);

  const activeClubs = clubs.filter((c) => c.isActive);
  const currentClub = activeClubs.find((c) => c.id === me.selectedClubId) || null;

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
    <div className="space-y-6 pb-8 max-w-4xl mx-auto">
      {/* Header & Section Tabs */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">Profile</h1>
          {(isAdmin || isPromoter) && (
            <button
              type="button"
              onClick={() => onNavigate('admin')}
              className="min-h-[36px] px-3.5 rounded-xl bg-violet-600/20 border border-violet-400/40 text-xs font-semibold text-violet-200 flex items-center gap-1.5 cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5" />
              <span>{isAdmin ? 'TONIGHT OS' : 'Promoter Desk'}</span>
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#100D18] border border-white/10 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Overview' },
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

      {/* OVERVIEW */}
      {section === 'overview' && (
        <div className="grid md:grid-cols-12 gap-5">
          <div className="md:col-span-7 rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 sm:p-8 text-center space-y-5">
            <div className="relative w-28 h-28 mx-auto rounded-full p-1 bg-gradient-to-tr from-violet-500 via-fuchsia-500 to-amber-400">
              <div className="w-full h-full rounded-full overflow-hidden bg-[#07050C]">
                {getSafeImageSrc(me.primaryPhotoUrl) ? (
                  <img
                    src={getSafeImageSrc(me.primaryPhotoUrl)}
                    alt={me.name}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center font-display font-bold text-3xl text-violet-300">
                    {me.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-center gap-2">
                <h2 className="text-2xl font-display font-bold tracking-tight uppercase">
                  {me.name}, {me.age}
                </h2>
                {me.isVerified && <ShieldCheck className="w-5 h-5 text-violet-400" />}
              </div>
              <p className="text-xs text-zinc-400">
                {me.gender} · {me.city} · {me.crewMode}
                {auraEnabled && me.showAura ? ` · Aura Score: ${me.auraScore}` : ''}
              </p>
              {me.auraBadges.length > 0 && (
                <p className="text-xs font-medium text-violet-300">
                  {me.auraBadges.join(' · ')}
                </p>
              )}
            </div>

            {me.bio && (
              <p className="text-sm text-zinc-300 max-w-md mx-auto leading-relaxed">{me.bio}</p>
            )}

            <div className="pt-3 border-t border-white/10 space-y-2">
              <p className="text-xs text-zinc-400">
                {me.musicPreferences.join(' · ') || 'No music genres set'}
              </p>
              <p className="text-xs font-medium text-violet-300">{me.nightlifeVibe}</p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSection('edit')}
                className="min-h-[42px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>Edit Profile</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('photos')}
                className="min-h-[42px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Manage Photos ({photos.length})</span>
              </button>
            </div>
          </div>

          <div className="md:col-span-5 space-y-5">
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

              <button
                type="button"
                onClick={() => onNavigate('clubs')}
                className="w-full min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white flex items-center justify-center gap-2 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>{currentClub ? 'Change Destination' : 'Select Destination'}</span>
              </button>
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
                  Your referral code: <span className="font-mono-tabular text-violet-300">{me.referralCode}</span>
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
              {/* Privacy */}
              <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4">
                <h2 className="text-lg font-display font-bold text-white">Privacy Settings</h2>
                <div className="space-y-3 text-sm">
                  {[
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
                        updatePrivacyAndNotifications(me.uid, {}, { privacyShowCity: !myPrivate.privacyShowCity }),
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

              {/* Notifications */}
              <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-6 space-y-4">
                <h2 className="text-lg font-display font-bold text-white">Notification Settings</h2>
                <div className="space-y-3 text-sm">
                  {[
                    { key: 'notifyMatches' as const, label: 'New match alerts' },
                    { key: 'notifyDestination' as const, label: 'Partner destination selection' },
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

              {/* Blocked Users */}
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

          {/* Safety & Community Guidelines */}
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-6 space-y-2">
            <h2 className="text-base font-display font-bold text-white">Trust, Safety & Emergency</h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {settings?.communityGuidelines || DEFAULT_APP_SETTINGS.communityGuidelines}{' '}
              {settings?.emergencyHelpText || DEFAULT_APP_SETTINGS.emergencyHelpText}
            </p>
          </div>

          {/* Account Actions */}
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
    </div>
  );
};
