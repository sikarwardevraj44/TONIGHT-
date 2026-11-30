import React from 'react';
import {
  ArrowRight,
  Calendar,
  Compass,
  Flame,
  MapPin,
  Music,
  ShieldCheck,
  Sparkles,
  Ticket,
  Users,
} from 'lucide-react';
import { AppSettings, AppTab, Club, ClubEvent, DEFAULT_APP_SETTINGS, MatchRecord, UserProfile } from '../types';
import { CLUB_DEFAULT_IMAGE, getSafeImageSrc, HERO_FALLBACK_IMAGE } from '../lib/imageUtils';

interface HomeViewProps {
  me: UserProfile;
  settings: AppSettings | null;
  clubs: Club[];
  events: ClubEvent[];
  users: UserProfile[];
  activeMatches: MatchRecord[];
  recommendations: UserProfile[];
  onNavigate: (tab: AppTab) => void;
  onSelectClub: (club: Club) => Promise<void>;
  onInspectProfile: (profile: UserProfile) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  me,
  settings,
  clubs,
  events,
  users,
  activeMatches,
  recommendations,
  onNavigate,
  onSelectClub,
  onInspectProfile,
}) => {
  const activeClubs = clubs.filter((c) => c.isActive);
  const peakingClubs = activeClubs.filter((c) => c.isPeaking || c.isHotTonight);
  const featuredClubs = activeClubs.filter((c) => c.isFeatured || c.isTrending);
  const showcaseClubs =
    peakingClubs.length > 0
      ? peakingClubs
      : featuredClubs.length > 0
        ? featuredClubs
        : activeClubs;

  const publishedEvents = events.filter((e) => e.isPublished);
  const peopleGoingOut = users.filter(
    (u) =>
      u.uid !== me.uid &&
      u.accountStatus === 'active' &&
      u.discoverable &&
      (u.nightlifeStatus !== 'Resting' || Boolean(u.selectedClubId))
  );

  const myClub = activeClubs.find((c) => c.id === me.selectedClubId) || null;
  const spotlightMatch = activeMatches[0] || null;
  const heroBg = getSafeImageSrc(settings?.heroBannerUrl, HERO_FALLBACK_IMAGE);
  const appName = settings?.appName || DEFAULT_APP_SETTINGS.appName;
  const accentColor = settings?.accentColor || DEFAULT_APP_SETTINGS.accentColor;
  const features = settings?.features || DEFAULT_APP_SETTINGS.features;
  const durationHours = settings?.matchDurationHours || DEFAULT_APP_SETTINGS.matchDurationHours;
  const rawHeadline = (settings?.heroHeadline || DEFAULT_APP_SETTINGS.heroHeadline).trim();
  const rawSubheadline = (settings?.heroSubheadline || '').trim();
  const displaySubheadline =
    !rawSubheadline || rawSubheadline === 'Find your people. Choose your night. Make it happen.'
      ? DEFAULT_APP_SETTINGS.heroSubheadline
      : rawSubheadline;
  const peakingLabel =
    peakingClubs.length > 0
      ? `${peakingClubs[0].name} is peaking`
      : `${me.city || 'Downtown'} is peaking`;

  return (
    <div className="space-y-8 pb-6">
      {/* Hero Banner — Custom Clubby Showcase */}
      <section className="relative -mx-4 -mt-5 sm:mx-0 sm:mt-0 overflow-hidden sm:rounded-3xl sm:border sm:border-violet-500/20 bg-[#06050A] min-h-[380px] sm:min-h-[430px] flex items-end">
        <img
          src={heroBg}
          alt={`${appName} club dancefloor atmosphere`}
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-center scale-[1.02]"
        />
        {/* Measured scrims fading seamlessly into deep obsidian canvas */}
        <div className="absolute inset-0 bg-gradient-to-t from-[#06050A] via-[#06050A]/55 to-[#06050A]/25" />
        <div className="absolute inset-0 bg-gradient-to-r from-[#06050A]/90 via-[#06050A]/45 to-transparent" />

        <div className="relative w-full px-5 pt-28 pb-7 sm:px-9 sm:pt-32 sm:pb-9 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="space-y-4 max-w-xl">
            {/* LIVE NOW + Peaking Indicator */}
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-rose-950/75 border border-rose-500/45 text-rose-400 text-[11px] font-bold tracking-[0.14em] uppercase">
                <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" aria-hidden="true" />
                <span>LIVE NOW</span>
              </span>
              <span className="text-sm font-medium text-zinc-100 drop-shadow-sm">
                {peakingLabel}
              </span>
            </div>

            {/* Stacked Bold Headline */}
            <h1 className="text-[42px] sm:text-6xl font-display font-extrabold tracking-tight leading-[0.98] text-white drop-shadow-md max-w-[10ch] sm:max-w-[11ch]">
              {rawHeadline}
            </h1>

            <p className="text-sm sm:text-base text-zinc-300 max-w-md leading-relaxed">
              {displaySubheadline}
            </p>

            {/* Active Tonight Button */}
            <div className="pt-1">
              <button
                type="button"
                onClick={() => onNavigate(features.discoveryEnabled ? 'swipe' : 'clubs')}
                className="inline-flex items-center gap-2.5 min-h-[42px] px-4 rounded-full bg-black/60 hover:bg-black/80 backdrop-blur-md border border-white/15 hover:border-violet-400/50 text-xs sm:text-sm font-semibold text-white transition-colors cursor-pointer"
              >
                <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
                <span className="font-mono-tabular">{peopleGoingOut.length} Active Now</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {features.discoveryEnabled && (
              <button
                type="button"
                onClick={() => onNavigate('swipe')}
                style={{ backgroundColor: accentColor }}
                className="min-h-[46px] px-5 rounded-2xl hover:opacity-90 text-white font-semibold text-sm flex items-center gap-2 transition-opacity cursor-pointer whitespace-nowrap shadow-lg shadow-violet-950/50"
              >
                <span>Discover People</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('clubs')}
              className="min-h-[46px] px-5 rounded-2xl bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/15 text-white font-semibold text-sm flex items-center gap-2 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Compass className="w-4 h-4 text-violet-300" />
              <span>Browse Clubs</span>
            </button>
          </div>
        </div>
      </section>

      {/* Live Nightlife Announcements (Admin-Controlled) */}
      {settings?.announcements && settings.announcements.length > 0 && (
        <section className="rounded-2xl bg-[#110D1D] border border-violet-500/20 px-4 py-3.5 flex flex-wrap items-center gap-x-4 gap-y-2">
          <span className="text-xs font-semibold tracking-wider text-violet-300 uppercase shrink-0">
            Tonight Updates
          </span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm text-zinc-200">
            {settings.announcements.map((item, idx) => (
              <React.Fragment key={`${item}-${idx}`}>
                {idx > 0 && (
                  <span aria-hidden="true" className="text-zinc-600">
                    ·
                  </span>
                )}
                <span>{item}</span>
              </React.Fragment>
            ))}
          </div>
        </section>
      )}

      {/* SECTION 1: TONIGHT'S ENERGY */}
      <section className="space-y-4">
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-xs font-medium tracking-[0.16em] text-violet-400 uppercase">
              TONIGHT&apos;S ENERGY
            </p>
            <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight mt-0.5">
              {settings?.clubsSectionTitle || DEFAULT_APP_SETTINGS.clubsSectionTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('clubs')}
            className="text-xs font-semibold text-violet-300 hover:text-violet-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <span>All Clubs</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {showcaseClubs.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-6 sm:p-8 text-center space-y-2">
            <p className="text-sm font-medium text-zinc-200">No clubs added yet</p>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              Only verified partner clubs added by an admin appear here. Once venues are published in {appName} Super Admin Portal, they sync live.
            </p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {showcaseClubs.slice(0, 6).map((club) => {
              const isSelected = me.selectedClubId === club.id;
              return (
                <div
                  key={club.id}
                  className="rounded-3xl bg-[#100D18] border border-violet-500/20 overflow-hidden flex flex-col justify-between"
                >
                  <div className="relative aspect-[16/10] bg-[#161124]">
                    <img
                      src={getSafeImageSrc(club.coverImage, CLUB_DEFAULT_IMAGE)}
                      alt={club.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/35 to-transparent" />
                    <div className="absolute top-3 right-3 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-black/75 border border-white/15 text-amber-300 flex items-center gap-1">
                      <Flame className="w-3 h-3" />
                      <span>{club.isPeaking ? 'PEAKING' : club.energyStatus}</span>
                    </div>
                    <div className="absolute bottom-3 left-4 right-4 flex items-end gap-2.5">
                      {getSafeImageSrc(club.logoUrl) && (
                        <img
                          src={getSafeImageSrc(club.logoUrl)}
                          alt=""
                          className="w-9 h-9 rounded-xl object-cover border border-white/20 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <h3 className="text-lg font-display font-bold text-white truncate">
                          {club.name}
                        </h3>
                        <p className="text-xs text-zinc-300 flex items-center gap-1 truncate mt-0.5">
                          <MapPin className="w-3 h-3 text-violet-400 shrink-0" />
                          <span>
                            {club.city} · {club.address}
                          </span>
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="p-4 space-y-3">
                    <div className="flex items-center justify-between text-xs text-zinc-400">
                      <span className="truncate">{club.musicGenres.slice(0, 3).join(' · ') || club.vibe}</span>
                      <span className="font-mono-tabular text-zinc-200 shrink-0">
                        {club.energyLevel}/10
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-amber-400"
                        style={{ width: `${Math.min(100, Math.max(10, club.energyLevel * 10))}%` }}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectClub(club)}
                      className={`w-full min-h-[42px] rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-violet-600/25 border border-violet-400 text-violet-100'
                          : 'bg-white/5 hover:bg-violet-600 text-zinc-100 border border-white/10'
                      }`}
                    >
                      {isSelected ? 'Your Selected Destination' : 'Select as Destination'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* FEATURED EVENTS (Admin-Controlled) */}
      {features.eventsEnabled && publishedEvents.length > 0 && (
        <section className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-[0.16em] text-violet-400 uppercase">
                CURATED LINEUP
              </p>
              <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight mt-0.5">
                {settings?.eventsSectionTitle || DEFAULT_APP_SETTINGS.eventsSectionTitle}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('clubs')}
              className="text-xs font-semibold text-violet-300 hover:text-violet-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>All Events</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {publishedEvents.slice(0, 3).map((evt) => {
              const hostClub = activeClubs.find((c) => c.id === evt.clubId);
              return (
                <div
                  key={evt.id}
                  className="rounded-3xl bg-[#100D18] border border-white/10 overflow-hidden flex flex-col justify-between"
                >
                  <div className="relative aspect-[16/10] bg-[#161124]">
                    <img
                      src={getSafeImageSrc(evt.posterUrl || evt.thumbnailUrl, CLUB_DEFAULT_IMAGE)}
                      alt={evt.title}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/35 to-transparent" />
                    <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/75 border border-white/15 text-[11px] font-mono-tabular text-violet-200 flex items-center gap-1.5">
                      <Calendar className="w-3 h-3" />
                      <span>
                        {evt.eventDate}
                        {evt.startTime ? ` · ${evt.startTime}` : ''}
                      </span>
                    </div>
                    <div className="absolute bottom-3 left-4 right-4">
                      <h3 className="text-lg font-display font-bold text-white truncate">
                        {evt.title}
                      </h3>
                      <p className="text-xs text-zinc-300 truncate">{evt.clubName}</p>
                    </div>
                  </div>
                  <div className="p-4 space-y-2.5 text-xs">
                    {evt.offerText && (
                      <p className="text-emerald-300 font-medium truncate">{evt.offerText}</p>
                    )}
                    {evt.entryFee && <p className="text-zinc-400 truncate">Entry: {evt.entryFee}</p>}
                    {hostClub && (
                      <button
                        type="button"
                        onClick={() => onSelectClub(hostClub)}
                        className="w-full min-h-[40px] rounded-xl bg-white/5 hover:bg-violet-600 text-zinc-100 border border-white/10 font-semibold cursor-pointer transition-colors"
                      >
                        {me.selectedClubId === hostClub.id
                          ? `Selected: ${hostClub.name}`
                          : `Select ${hostClub.name}`}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* SECTION 2: YOUR NIGHT */}
      <section className="space-y-4">
        <div>
          <p className="text-xs font-medium tracking-[0.16em] text-violet-400 uppercase">
            YOUR NIGHT
          </p>
          <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight mt-0.5">
            Plan & Guest-List Status
          </h2>
        </div>

        <div className="grid md:grid-cols-3 gap-4">
          {/* Card A: Current Destination */}
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Current Destination</span>
                <MapPin className="w-4 h-4 text-violet-400" />
              </div>
              {myClub ? (
                <>
                  <h3 className="text-lg font-display font-bold text-white">{myClub.name}</h3>
                  <p className="text-xs text-zinc-400">
                    {myClub.city} · {myClub.entryInfo}
                  </p>
                </>
              ) : (
                <>
                  <h3 className="text-lg font-display font-bold text-white">Not Selected Yet</h3>
                  <p className="text-xs text-zinc-400">
                    Pick a club to boost discovery with people heading to the same venue.
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('clubs')}
              className="min-h-[42px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              {myClub ? 'Change Destination' : 'Choose Destination'}
            </button>
          </div>

          {/* Card B: Active Match & Guest-List */}
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Active Matches</span>
                <Ticket className="w-4 h-4 text-violet-400" />
              </div>
              {spotlightMatch ? (
                <>
                  <h3 className="text-lg font-display font-bold text-white">
                    {activeMatches.length} Active {activeMatches.length === 1 ? 'Match' : 'Matches'}
                  </h3>
                  <p className="text-xs text-zinc-400">
                    {spotlightMatch.confirmationStatus === 'confirmed'
                      ? `Confirmed for ${spotlightMatch.confirmedClubName}`
                      : `Coordinate with ${
                          spotlightMatch.userA === me.uid
                            ? spotlightMatch.userBName
                            : spotlightMatch.userAName
                        } before the ${durationHours}h timer ends.`}
                  </p>
                </>
              ) : (
                <>
                  <h3 className="text-lg font-display font-bold text-white">No Active Matches</h3>
                  <p className="text-xs text-zinc-400">
                    Match with someone going out tonight to unlock shared club guest-list access.
                  </p>
                </>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('matches')}
              style={{ backgroundColor: accentColor }}
              className="min-h-[42px] px-4 rounded-xl hover:opacity-90 text-xs font-semibold text-white cursor-pointer"
            >
              {spotlightMatch ? 'Open Matches & Guest-List' : 'Go to Matches'}
            </button>
          </div>

          {/* Card C: Matching Recommendations */}
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/20 p-5 flex flex-col justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Discovery Queue</span>
                <Sparkles className="w-4 h-4 text-violet-400" />
              </div>
              <h3 className="text-lg font-display font-bold text-white font-mono-tabular">
                {recommendations.length} {recommendations.length === 1 ? 'Profile' : 'Profiles'} Ready
              </h3>
              <p className="text-xs text-zinc-400">
                Ranked by shared club destination, {me.city}, vibe, and music preferences.
              </p>
            </div>
            <button
              type="button"
              disabled={!features.discoveryEnabled}
              onClick={() => onNavigate('swipe')}
              className="min-h-[42px] px-4 rounded-xl bg-white/5 hover:bg-white/10 disabled:opacity-50 border border-white/10 text-xs font-semibold text-white cursor-pointer"
            >
              {features.discoveryEnabled ? 'Start Swiping' : 'Discovery Paused by Admin'}
            </button>
          </div>
        </div>
      </section>

      {/* SECTION 3: PEOPLE GOING OUT */}
      {features.discoveryEnabled && (
        <section className="space-y-4">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-[0.16em] text-violet-400 uppercase">
                PEOPLE GOING OUT
              </p>
              <h2 className="text-xl sm:text-2xl font-display font-bold tracking-tight mt-0.5">
                Registered Profiles Active Tonight
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('swipe')}
              className="text-xs font-semibold text-violet-300 hover:text-violet-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>Swipe Deck</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {peopleGoingOut.length === 0 ? (
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-6 sm:p-8 text-center space-y-2">
              <Users className="w-6 h-6 text-zinc-500 mx-auto" />
              <p className="text-sm font-medium text-zinc-200">No other active profiles yet</p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                {appName} only displays real registered accounts. As people join and set their nightlife status or destination, they appear here in real time.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
              {peopleGoingOut.slice(0, 8).map((person) => (
                <button
                  key={person.uid}
                  type="button"
                  onClick={() => onInspectProfile(person)}
                  className="group text-left rounded-3xl bg-[#100D18] border border-white/10 hover:border-violet-500/40 overflow-hidden transition-colors cursor-pointer"
                >
                  <div className="relative aspect-[3/4] bg-[#161124]">
                    {getSafeImageSrc(person.primaryPhotoUrl) ? (
                      <img
                        src={getSafeImageSrc(person.primaryPhotoUrl)}
                        alt={person.name}
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-2xl font-display font-bold text-violet-300">
                        {person.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent" />
                    <div className="absolute bottom-3 left-3 right-3 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-display font-bold text-sm sm:text-base text-white truncate">
                          {person.name}, {person.age}
                        </span>
                        {person.isVerified && (
                          <ShieldCheck className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-zinc-300 truncate">
                        {person.selectedClubName
                          ? `Heading to ${person.selectedClubName}`
                          : person.nightlifeStatus}
                      </p>
                      <p className="text-[11px] text-zinc-400 flex items-center gap-1 truncate">
                        <Music className="w-3 h-3 text-violet-400 shrink-0" />
                        <span>{person.musicPreferences.slice(0, 2).join(' · ') || person.city}</span>
                      </p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
