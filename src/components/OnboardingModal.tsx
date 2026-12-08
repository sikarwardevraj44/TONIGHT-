import React, { useRef, useState } from 'react';
import { signOut, User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { Camera, Check, ImagePlus, LogOut, ShieldAlert, Star, Trash2 } from 'lucide-react';
import {
  AuthProviderType,
  Club,
  CrewMode,
  GenderOption,
  MUSIC_GENRE_OPTIONS,
  NIGHTLIFE_VIBE_OPTIONS,
  NightlifeStatus,
  UserPhoto,
} from '../types';
import { auth, db } from '../lib/firebase';
import { compressImageFile, getSafeImageSrc, TONIGHT_LOGO_IMAGE } from '../lib/imageUtils';
import { createOrUpdateProfile, deleteUserPhoto, setPrimaryUserPhoto, uploadUserPhoto } from '../lib/nightlifeService';
import { mintUniqueId } from '../lib/networkService';

interface OnboardingModalProps {
  authUser: User;
  clubs: Club[];
  photos: UserPhoto[];
  initialReferralCode: string;
  minAge?: number;
  onComplete: () => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  authUser,
  clubs,
  photos,
  initialReferralCode,
  minAge = 18,
  onComplete,
}) => {
  const [name, setName] = useState(authUser.displayName || '');
  const [username, setUsername] = useState('');
  const [age, setAge] = useState('22');
  const [gender, setGender] = useState<GenderOption>('Man');
  const [city, setCity] = useState('New Delhi');
  const [bio, setBio] = useState('');
  const [musicPreferences, setMusicPreferences] = useState<string[]>(['Techno', 'House']);
  const [nightlifeVibe, setNightlifeVibe] = useState<string>(NIGHTLIFE_VIBE_OPTIONS[0]);
  const [crewMode, setCrewMode] = useState<CrewMode>('Solo');
  const [nightlifeStatus, setNightlifeStatus] = useState<NightlifeStatus>('Going Out Tonight');
  const [selectedClubId, setSelectedClubId] = useState('');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [stagedPhotos, setStagedPhotos] = useState<{ id: string; data: string; primary: boolean }[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [mintedTonightId, setMintedTonightId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const detectProvider = (): AuthProviderType => {
    const pid = authUser.providerData[0]?.providerId || '';
    if (pid.includes('google')) return 'google';
    if (pid.includes('apple')) return 'apple';
    if (pid.includes('phone') || authUser.phoneNumber) return 'phone';
    return 'email';
  };

  const toggleGenre = (genre: string) => {
    setMusicPreferences((prev) =>
      prev.includes(genre)
        ? prev.filter((g) => g !== genre)
        : prev.length < 6
          ? [...prev, genre]
          : prev
    );
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setError('');
    setUploadingPhoto(true);
    try {
      const nextItems: { id: string; data: string; primary: boolean }[] = [];
      for (const file of files.slice(0, 6)) {
        const compressed = await compressImageFile(file);
        nextItems.push({
          id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          data: compressed,
          primary: stagedPhotos.length === 0 && nextItems.length === 0,
        });
      }
      setStagedPhotos((prev) => [...prev, ...nextItems].slice(0, 6));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process selected photo.');
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const extractReadableError = (err: unknown): string => {
    if (!(err instanceof Error)) return 'Failed to create profile. Please try again.';
    try {
      const parsed = JSON.parse(err.message) as { error?: string };
      if (parsed?.error) return parsed.error;
    } catch {
      // Plain error message
    }
    return err.message || 'Failed to create profile. Please try again.';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');

    const parsedAge = Number(age);
    if (!name.trim()) {
      setError('Enter your display name.');
      return;
    }
    if (!Number.isFinite(parsedAge) || parsedAge < minAge || parsedAge > 99) {
      setError(`TONIGHT is strictly for adults aged ${minAge} and above.`);
      return;
    }
    if (!ageConfirmed) {
      setError('Confirm you are 18+ and agree to TONIGHT community safety guidelines.');
      return;
    }
    if (!city.trim()) {
      setError('Enter your city.');
      return;
    }
    if (photos.length === 0 && stagedPhotos.length === 0) {
      setError('Upload at least one profile photo from your gallery to join TONIGHT.');
      return;
    }

    setSaving(true);
    try {
      const existingSnap = await getDoc(doc(db, 'users', authUser.uid));
      if (existingSnap.exists()) {
        onComplete();
        return;
      }

      const tonightId = mintedTonightId || (await mintUniqueId('user'));
      if (!mintedTonightId) {
        setMintedTonightId(tonightId);
      }

      // Upload staged photos to cloud storage after ID mint succeeds so profile creation includes primary photo atomically
      let currentPhotos = [...photos];
      const primaryPhoto = currentPhotos.find((p) => p.isPrimary) || currentPhotos[0] || null;
      let primaryPhotoId = primaryPhoto?.id || '';
      let primaryPhotoUrl = primaryPhoto?.imageData || '';

      const stagedSnapshot = [...stagedPhotos];
      for (const item of stagedSnapshot) {
        const photoId = await uploadUserPhoto(
          authUser.uid,
          item.data,
          currentPhotos,
          item.primary,
          false
        );
        const isPrimaryNow = item.primary || currentPhotos.length === 0;
        if (isPrimaryNow) {
          primaryPhotoId = photoId;
          primaryPhotoUrl = item.data;
        }
        currentPhotos = [
          ...currentPhotos,
          {
            id: photoId,
            userId: authUser.uid,
            imageData: item.data,
            isPrimary: isPrimaryNow,
            order: currentPhotos.length,
            moderatedStatus: 'approved',
          } as UserPhoto,
        ];
        // Remove uploaded item immediately so a retry never double-uploads it
        setStagedPhotos((prev) => prev.filter((p) => p.id !== item.id));
      }

      const chosenClub = clubs.find((c) => c.id === selectedClubId) || null;
      await createOrUpdateProfile(
        authUser.uid,
        {
          email: authUser.email || '',
          phone: authUser.phoneNumber || '',
          provider: detectProvider(),
        },
        {
          tonightId,
          username: username.trim(),
          name: name.trim(),
          age: parsedAge,
          gender,
          city: city.trim(),
          bio: bio.trim(),
          musicPreferences,
          nightlifeVibe,
          crewMode,
          nightlifeStatus,
          selectedClubId: chosenClub?.id || '',
          selectedClubName: chosenClub?.name || '',
          showAura: true,
          discoverable: true,
          isPrivateProfile: false,
          referredByCode: initialReferralCode,
          initialPrimaryPhotoId: primaryPhotoId,
          initialPrimaryPhotoUrl: primaryPhotoUrl,
        },
        null,
        null,
        minAge
      );

      onComplete();
    } catch (err) {
      setError(extractReadableError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06050A] text-[#F5F3FF] py-8 px-4 sm:px-8">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <img
              src={TONIGHT_LOGO_IMAGE}
              alt="TONIGHT logo"
              className="w-11 h-11 object-contain drop-shadow-[0_0_16px_rgba(168,85,247,0.75)] shrink-0 mt-0.5"
            />
            <div className="space-y-1">
              <p className="text-xs font-semibold tracking-[0.2em] text-violet-400 uppercase">
                TONIGHT Onboarding
              </p>
              <h1 className="text-3xl font-display font-bold tracking-tight">Build Your Nightlife Pass</h1>
              <p className="text-sm text-zinc-400">
                Real photos, music taste, and where you are heading tonight. Strictly {minAge}+.
              </p>
              {(authUser.email || authUser.phoneNumber) && (
                <p className="text-xs text-violet-300 font-medium pt-0.5">
                  Signed in as <span className="text-white">{authUser.email || authUser.phoneNumber}</span> · If your profile is on another sign-in method or email, tap Switch Account.
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => signOut(auth)}
            className="min-h-[40px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-zinc-300 flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Switch Account</span>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 sm:p-7 space-y-6">
          {/* Gallery Upload Section */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-white">Profile Photos (Phone Gallery)</label>
              <span className="text-xs text-zinc-400 font-mono-tabular">
                {stagedPhotos.length + photos.length}/6
              </span>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handlePhotoPick}
              className="hidden"
            />

            <div className="grid grid-cols-3 sm:grid-cols-4 gap-3">
              {photos.map((photo) => (
                <div key={photo.id} className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-violet-500/30 bg-black">
                  <img
                    src={getSafeImageSrc(photo.imageData)}
                    alt="Profile"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => setPrimaryUserPhoto(authUser.uid, photo, photos)}
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold cursor-pointer ${
                        photo.isPrimary ? 'bg-violet-600 text-white' : 'bg-black/75 text-zinc-200'
                      }`}
                    >
                      {photo.isPrimary ? 'Primary' : 'Make Main'}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteUserPhoto(authUser.uid, photo, photos)}
                      className="p-1.5 rounded-lg bg-black/75 text-rose-300 cursor-pointer"
                      aria-label="Delete photo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              {stagedPhotos.map((item) => (
                <div key={item.id} className="relative aspect-[3/4] rounded-2xl overflow-hidden border border-violet-500/30 bg-black">
                  <img src={item.data} alt="Selected preview" className="w-full h-full object-cover" />
                  <div className="absolute inset-x-1.5 bottom-1.5 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setStagedPhotos((prev) =>
                          prev.map((p) => ({ ...p, primary: p.id === item.id }))
                        )
                      }
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 cursor-pointer ${
                        item.primary ? 'bg-violet-600 text-white' : 'bg-black/75 text-zinc-200'
                      }`}
                    >
                      <Star className="w-3 h-3" />
                      {item.primary ? 'Primary' : 'Main'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setStagedPhotos((prev) => {
                          const filtered = prev.filter((p) => p.id !== item.id);
                          if (filtered.length > 0 && !filtered.some((p) => p.primary)) {
                            filtered[0].primary = true;
                          }
                          return filtered;
                        })
                      }
                      className="p-1.5 rounded-lg bg-black/75 text-rose-300 cursor-pointer"
                      aria-label="Remove staged photo"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}

              {stagedPhotos.length + photos.length < 6 && (
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploadingPhoto}
                  className="aspect-[3/4] rounded-2xl border border-dashed border-violet-400/40 bg-violet-500/5 hover:bg-violet-500/10 flex flex-col items-center justify-center gap-2 text-violet-300 transition-colors cursor-pointer"
                >
                  {uploadingPhoto ? (
                    <Camera className="w-5 h-5 animate-pulse" />
                  ) : (
                    <ImagePlus className="w-5 h-5" />
                  )}
                  <span className="text-xs font-medium px-2 text-center">
                    {uploadingPhoto ? 'Processing...' : 'Add Photos'}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Core Fields */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={80}
                placeholder="Your first name"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Username (optional)</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, ''))}
                maxLength={40}
                placeholder="e.g. aarav.night"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">Age (18+) *</label>
                <input
                  type="number"
                  min={18}
                  max={99}
                  value={age}
                  onChange={(e) => setAge(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white font-mono-tabular focus:outline-none focus:border-violet-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400 mb-1.5">Gender *</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as GenderOption)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
                >
                  <option value="Man">Man</option>
                  <option value="Woman">Woman</option>
                  <option value="Non-binary">Non-binary</option>
                  <option value="Other">Other</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">City *</label>
              <input
                type="text"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                maxLength={80}
                placeholder="e.g. New Delhi, Mumbai, Bengaluru"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Nightlife Status</label>
              <select
                value={nightlifeStatus}
                onChange={(e) => setNightlifeStatus(e.target.value as NightlifeStatus)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
              >
                <option value="Going Out Tonight">Going Out Tonight</option>
                <option value="Looking for Crew">Looking for Crew</option>
                <option value="Pre-Gaming">Pre-Gaming</option>
                <option value="At the Venue">At the Venue</option>
                <option value="Resting">Resting</option>
              </select>
            </div>
          </div>

          {/* Crew Mode & Vibe */}
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Going Out Mode</label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['Solo', 'Duo', 'Squad'] as CrewMode[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setCrewMode(mode)}
                    className={`min-h-[42px] rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      crewMode === mode
                        ? 'bg-violet-600 border-violet-500 text-white'
                        : 'bg-[#07050C] border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-400 mb-1.5">Nightlife Vibe</label>
              <select
                value={nightlifeVibe}
                onChange={(e) => setNightlifeVibe(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
              >
                {NIGHTLIFE_VIBE_OPTIONS.map((v) => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Preferred Club */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">
              Tonight&apos;s Preferred Club {clubs.length === 0 ? '(Admin can add clubs in TONIGHT OS)' : ''}
            </label>
            <select
              value={selectedClubId}
              onChange={(e) => setSelectedClubId(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
            >
              <option value="">Undecided / Open to suggestions</option>
              {clubs
                .filter((c) => c.isActive)
                .map((club) => (
                  <option key={club.id} value={club.id}>
                    {club.name} — {club.city}
                  </option>
                ))}
            </select>
          </div>

          {/* Music Preferences */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-2">
              Music Preferences (pick up to 6)
            </label>
            <div className="flex flex-wrap gap-2">
              {MUSIC_GENRE_OPTIONS.map((genre) => {
                const active = musicPreferences.includes(genre);
                return (
                  <button
                    key={genre}
                    type="button"
                    onClick={() => toggleGenre(genre)}
                    className={`min-h-[36px] px-3.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                      active
                        ? 'bg-violet-600/25 border-violet-400 text-violet-100'
                        : 'bg-[#07050C] border-white/10 text-zinc-400 hover:text-white'
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Bio */}
          <div>
            <label className="block text-xs font-medium text-zinc-400 mb-1.5">Nightlife Bio</label>
            <textarea
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              rows={3}
              maxLength={400}
              placeholder="What kind of night are you looking for? Music, energy, pre-game plans..."
              className="w-full p-3.5 rounded-xl bg-[#07050C] border border-white/10 text-sm text-white focus:outline-none focus:border-violet-400"
            />
          </div>

          {/* 18+ Age Verification Checkbox */}
          <label className="flex items-start gap-3 p-4 rounded-2xl bg-[#07050C] border border-violet-500/20 cursor-pointer">
            <input
              type="checkbox"
              checked={ageConfirmed}
              onChange={(e) => setAgeConfirmed(e.target.checked)}
              className="mt-0.5 w-5 h-5 accent-violet-600 rounded"
            />
            <span className="text-xs text-zinc-300 leading-relaxed">
              I confirm I am at least <strong>18 years old</strong>, and I understand TONIGHT is a social nightlife companionship & guest-list platform with zero tolerance for harassment or underage use.
            </span>
          </label>

          {error && (
            <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full min-h-[48px] rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <Check className="w-4 h-4" />
            <span>{saving ? 'Creating Your Pass...' : 'Enter TONIGHT'}</span>
          </button>
        </form>
      </div>
    </div>
  );
};
