import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Compass,
  Crown,
  Flame,
  MapPin,
  Pin,
  QrCode,
  Sparkles,
  Ticket,
} from 'lucide-react';
import {
  AppSettings,
  AppTab,
  Club,
  ClubEvent,
  ClubPaymentConfig,
  CrowdBooking,
  DEFAULT_APP_SETTINGS,
  MatchRecord,
  TableCategory,
  UserProfile,
} from '../types';
import {
  CLUB_DEFAULT_IMAGE,
  getSafeImageSrc,
  HERO_FALLBACK_IMAGE,
  TONIGHT_PLUS_BG_IMAGE,
  VIP_TABLE_DEFAULT_IMAGE,
} from '../lib/imageUtils';
import {
  formatPosterDateLabel,
  getLocalDateStr,
  getPosterLifecycleStatus,
  isPosterActiveForFeed,
  sortPostersForFeed,
} from '../lib/nightlifeService';
import { validateClubPaymentRouting } from '../lib/paymentEngine';
import { PosterDetailModal } from './PosterDetailModal';
import { BookingQRPassModal } from './BookingQRPassModal';

interface HomeViewProps {
  me: UserProfile;
  settings: AppSettings | null;
  clubs: Club[];
  events: ClubEvent[];
  users: UserProfile[];
  activeMatches: MatchRecord[];
  recommendations: UserProfile[];
  myBookings?: CrowdBooking[];
  clubPaymentConfigs?: ClubPaymentConfig[];
  tableCategories?: TableCategory[];
  isPlusUser?: boolean;
  plusPriceInr?: number;
  onNavigate: (tab: AppTab) => void;
  onSelectClub: (club: Club) => Promise<void>;
  onOpenBookTable?: (clubId?: string) => void;
  onOpenPlusModal?: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  me,
  settings,
  clubs,
  events,
  users,
  activeMatches,
  recommendations,
  myBookings = [],
  clubPaymentConfigs = [],
  tableCategories = [],
  isPlusUser = false,
  plusPriceInr = 199,
  onNavigate,
  onSelectClub,
  onOpenBookTable,
  onOpenPlusModal,
}) => {
  const [selectedPoster, setSelectedPoster] = useState<ClubEvent | null>(null);
  const [inspectBooking, setInspectBooking] = useState<CrowdBooking | null>(null);
  const activeClubs = clubs.filter((c) => c.isActive);
  const peakingClubs = activeClubs.filter((c) => c.isPeaking || c.isHotTonight);
  const featuredClubs = activeClubs.filter((c) => c.isFeatured || c.isTrending);
  const showcaseClubs =
    peakingClubs.length > 0
      ? peakingClubs
      : featuredClubs.length > 0
        ? featuredClubs
        : activeClubs;

  const todayStr = getLocalDateStr();
  const activeClubById = useMemo(
    () => new Map(activeClubs.map((c) => [c.id, c])),
    [activeClubs]
  );

  const activePosters = useMemo(() => {
    const filtered = events.filter(
      (evt) => activeClubById.has(evt.clubId) && isPosterActiveForFeed(evt, todayStr)
    );
    return sortPostersForFeed(filtered);
  }, [events, activeClubById, todayStr]);

  const tonightPosters = useMemo(
    () => activePosters.filter((evt) => getPosterLifecycleStatus(evt, todayStr) === 'tonight'),
    [activePosters, todayStr]
  );

  const upcomingPosters = useMemo(
    () => activePosters.filter((evt) => getPosterLifecycleStatus(evt, todayStr) === 'upcoming'),
    [activePosters, todayStr]
  );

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
  const rawEventsTitle = (settings?.eventsSectionTitle || '').trim();
  const whatsOnTitle =
    !rawEventsTitle || rawEventsTitle === 'Upcoming Nights & Events'
      ? "What's On Tonight"
      : rawEventsTitle;
  const peakingLabel =
    peakingClubs.length > 0
      ? `${peakingClubs[0].name} is peaking`
      : `${me.city || 'Downtown'} is peaking`;

  const renderPosterCard = (evt: ClubEvent, isTonightEvent: boolean) => {
    const hostClub = activeClubById.get(evt.clubId) || null;
    const isChosenClub = Boolean(hostClub && me.selectedClubId === hostClub.id);
    const posterSrc = getSafeImageSrc(
      evt.posterUrl || evt.thumbnailUrl || hostClub?.coverImage,
      CLUB_DEFAULT_IMAGE
    );
    const readableDate = formatPosterDateLabel(evt.eventDate);

    return (
      <button
        key={evt.id}
        type="button"
        onClick={() => setSelectedPoster(evt)}
        className={`group relative w-[224px] sm:w-[248px] shrink-0 snap-start rounded-3xl overflow-hidden bg-[#100D18] text-left cursor-pointer transition-all duration-300 border ${
          isChosenClub
            ? 'border-violet-400 shadow-lg shadow-violet-950/50'
            : 'border-white/10 hover:border-violet-400/60'
        }`}
      >
        <div className="relative aspect-[3/4] w-full bg-[#151022] overflow-hidden">
          <img
            src={posterSrc}
            alt={`${evt.title} at ${evt.clubName}`}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.04]"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#06050A] via-[#06050A]/35 to-black/20" />

          {/* Top Edge Minimal Indicators */}
          <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
            {isTonightEvent ? (
              <span className="px-2.5 py-1 rounded-md bg-violet-600/95 text-white text-[10px] font-bold tracking-[0.14em] uppercase shadow-md">
                Tonight
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-md bg-black/75 border border-white/15 text-zinc-200 text-[10px] font-mono-tabular uppercase tracking-wider">
                {readableDate}
              </span>
            )}

            {evt.isPinned ? (
              <span
                className="w-7 h-7 rounded-full bg-black/75 border border-amber-400/40 text-amber-300 flex items-center justify-center"
                title="Pinned event"
              >
                <Pin className="w-3.5 h-3.5" />
              </span>
            ) : isChosenClub ? (
              <span
                className="w-7 h-7 rounded-full bg-emerald-500/90 text-white flex items-center justify-center"
                title="Selected destination"
              >
                <CheckCircle2 className="w-4 h-4" />
              </span>
            ) : null}
          </div>

          {/* Bottom Poster Copy */}
          <div className="absolute inset-x-0 bottom-0 p-4 space-y-1.5">
            <p className="text-[11px] font-bold tracking-[0.14em] text-violet-300 uppercase truncate">
              {evt.clubName}
            </p>
            <h3 className="text-lg font-display font-extrabold text-white leading-tight line-clamp-2">
              {evt.title}
            </h3>
            <p className="text-[11px] text-zinc-300 font-mono-tabular truncate">
              {isTonightEvent ? `Tonight · ${readableDate}` : readableDate}
              {evt.startTime ? ` · ${evt.startTime}` : ''}
            </p>
          </div>
        </div>
      </button>
    );
  };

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

      {/* BOOK A TABLE HERO SHOWCASE + TONIGHT PLUS DISCOVERY BANNER */}
      {(onOpenBookTable || onOpenPlusModal) && (
        <section className="grid lg:grid-cols-12 gap-4">
          {onOpenBookTable && (
            <div className="lg:col-span-7 relative rounded-3xl overflow-hidden border border-[#FACC15]/30 bg-[#100D18] min-h-[210px] flex flex-col justify-between p-5 sm:p-6">
              <img
                src={VIP_TABLE_DEFAULT_IMAGE}
                alt="VIP Club Table Reservation"
                className="absolute inset-0 w-full h-full object-cover opacity-50"
              />
              <div className="absolute inset-0 bg-gradient-to-r from-[#06050A] via-[#06050A]/80 to-[#06050A]/30" />
              <div className="relative space-y-2 max-w-md">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#FACC15]">
                  DIRECT VENUE TABLES
                </p>
                <h2 className="text-2xl sm:text-3xl font-display font-extrabold text-white leading-tight">
                  BOOK A TABLE
                </h2>
                <p className="text-xs sm:text-sm text-zinc-200 leading-relaxed">
                  Reserve VIP booths, rooftop lounges, and bottle tables with live slot locks and verified direct-to-club settlement.
                </p>
              </div>
              <div className="relative pt-4 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onOpenBookTable(me.selectedClubId || undefined)}
                  className="min-h-[44px] px-5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-display font-extrabold text-xs tracking-wide uppercase flex items-center gap-2 cursor-pointer"
                >
                  <span>Reserve a Table</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                <span className="text-[11px] font-mono-tabular text-zinc-300">
                  {tableCategories.filter((t) => t.isActive).length} active table tiers ·{' '}
                  {activeClubs.filter((c) => validateClubPaymentRouting(clubPaymentConfigs.find((cfg) => cfg.clubId === c.id)).valid).length}{' '}
                  verified clubs
                </span>
              </div>
            </div>
          )}

          {onOpenPlusModal && (
            <div className="lg:col-span-5 relative rounded-3xl overflow-hidden border border-violet-500/35 bg-[#110C1D] min-h-[210px] flex flex-col justify-between p-5 sm:p-6">
              <img
                src={TONIGHT_PLUS_BG_IMAGE}
                alt="TONIGHT PLUS Membership"
                className="absolute inset-0 w-full h-full object-cover opacity-40"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#08060F] via-[#08060F]/75 to-[#08060F]/35" />
              <div className="relative space-y-2">
                <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-violet-300 flex items-center gap-1.5">
                  <Crown className="w-3.5 h-3.5 text-[#FACC15]" />
                  <span>{isPlusUser ? 'MEMBERSHIP ACTIVE' : 'PREMIUM DISCOVERY'}</span>
                </p>
                <h2 className="text-xl sm:text-2xl font-display font-extrabold text-white">
                  {isPlusUser ? 'TONIGHT PLUS Active' : `TONIGHT PLUS · ₹${plusPriceInr}/mo`}
                </h2>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  Unlimited likes, See Who Liked You, 4 First Move intro credits/month, Swipe Rewind, Incognito, Travel Mode &amp; Weekly Spotlight.
                </p>
              </div>
              <div className="relative pt-4">
                <button
                  type="button"
                  onClick={onOpenPlusModal}
                  className="min-h-[44px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-bold text-xs flex items-center gap-2 cursor-pointer"
                >
                  <Sparkles className="w-4 h-4 text-[#FACC15]" />
                  <span>{isPlusUser ? 'Manage Membership & Credits' : 'Upgrade to TONIGHT PLUS'}</span>
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {/* DAILY CLUB POSTERS — WHAT'S ON TONIGHT */}
      {features.eventsEnabled && (
        <section className="space-y-5">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="text-xs font-medium tracking-[0.16em] text-violet-400 uppercase">
                CURATED LINEUP &amp; FLYERS
              </p>
              <h2 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-white mt-0.5">
                {whatsOnTitle}
              </h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('clubs')}
              className="text-xs font-semibold text-violet-300 hover:text-violet-200 flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <span>All Lineups</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {activePosters.length === 0 ? (
            <div className="rounded-3xl bg-[#100D18] border border-white/10 p-6 sm:p-8 text-center space-y-2">
              <Calendar className="w-6 h-6 text-violet-400 mx-auto" />
              <p className="text-sm font-semibold text-zinc-200">
                Tonight&apos;s club posters drop shortly
              </p>
              <p className="text-xs text-zinc-400 max-w-md mx-auto">
                Official DJ lineups, club flyers, and guest-list nights published for today or upcoming nights appear right here.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {tonightPosters.length > 0 && (
                <div className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
                  {tonightPosters.map((evt) => renderPosterCard(evt, true))}
                </div>
              )}

              {upcomingPosters.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-semibold tracking-[0.14em] text-zinc-400 uppercase">
                      {tonightPosters.length > 0 ? 'Upcoming Nights' : 'Upcoming Club Posters'}
                    </p>
                    <span className="text-[11px] font-mono-tabular text-zinc-500">
                      {upcomingPosters.length}{' '}
                      {upcomingPosters.length === 1 ? 'Event' : 'Events'}
                    </span>
                  </div>
                  <div className="flex gap-4 overflow-x-auto snap-x snap-mandatory pb-2 -mx-4 px-4 sm:mx-0 sm:px-0">
                    {upcomingPosters.map((evt) => renderPosterCard(evt, false))}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* SECTION: TONIGHT'S ENERGY (PARTNER CLUBS) */}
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

        {/* Live Booking & QR Pass Bar (Guest / Promoter / Coordinator) */}
        {myBookings.length > 0 && (
          <div className="rounded-3xl bg-[#100D18] border border-violet-500/25 p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-[11px] font-mono-tabular uppercase tracking-wider text-violet-300">
                  Live Booking & Gate Passes
                </p>
                <p className="text-sm font-display font-bold text-white">
                  {myBookings.length} Active {myBookings.length === 1 ? 'Event Pass' : 'Event Passes'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('networks')}
                className="text-xs font-semibold text-violet-300 hover:text-white cursor-pointer"
              >
                Open Crowd Hub →
              </button>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {myBookings.slice(0, 3).map((bk) => (
                <div
                  key={bk.id}
                  className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-mono-tabular text-violet-300 font-bold">
                      {bk.bookingCode} · {bk.workflowStatus}
                    </p>
                    <p className="text-sm font-semibold text-white truncate">{bk.eventTitle}</p>
                    <p className="text-[11px] text-zinc-400 truncate">
                      {bk.clubName} · {bk.checkedInCount}/{bk.totalGuests} checked in
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setInspectBooking(bk)}
                    className="px-3 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    <span>QR</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
      {/* Full-Size Poster Detail & Choose Club Modal */}
      <PosterDetailModal
        event={selectedPoster}
        hostClub={selectedPoster ? activeClubById.get(selectedPoster.clubId) || null : null}
        selectedClubId={me.selectedClubId}
        accentColor={accentColor}
        onClose={() => setSelectedPoster(null)}
        onChooseClub={onSelectClub}
      />

      {inspectBooking && (
        <BookingQRPassModal
          booking={inspectBooking}
          viewerUid={me.uid}
          onClose={() => setInspectBooking(null)}
        />
      )}
    </div>
  );
};
