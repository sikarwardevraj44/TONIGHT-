import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  MapPin,
  Music,
  Phone,
  Pin,
  ShieldCheck,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import { AppSettings, Club, ClubEvent, DEFAULT_APP_SETTINGS, UserProfile } from '../types';
import { CLUB_DEFAULT_IMAGE, getSafeImageSrc } from '../lib/imageUtils';
import {
  formatPosterDateLabel,
  getLocalDateStr,
  getPosterLifecycleStatus,
  isPosterActiveForFeed,
  sortPostersForFeed,
} from '../lib/nightlifeService';
import { PosterDetailModal } from './PosterDetailModal';

interface ClubsViewProps {
  me: UserProfile;
  clubs: Club[];
  events: ClubEvent[];
  settings: AppSettings | null;
  onSelectClub: (club: Club) => Promise<void>;
  onBack?: () => void;
  onOpenBookTable?: (clubId: string) => void;
}

export const ClubsView: React.FC<ClubsViewProps> = ({
  me,
  clubs,
  events,
  settings,
  onSelectClub,
  onBack,
  onOpenBookTable,
}) => {
  const activeClubs = clubs.filter((c) => c.isActive);
  const todayStr = getLocalDateStr();
  const activeClubById = useMemo(
    () => new Map(activeClubs.map((c) => [c.id, c])),
    [activeClubs]
  );
  const publishedEvents = useMemo(
    () =>
      sortPostersForFeed(
        events.filter((e) => activeClubById.has(e.clubId) && isPosterActiveForFeed(e, todayStr))
      ),
    [events, activeClubById, todayStr]
  );
  const eventsEnabled = settings?.features?.eventsEnabled ?? true;
  const cities = Array.from(new Set(activeClubs.map((c) => c.city))).filter(Boolean);
  const [viewMode, setViewMode] = useState<'clubs' | 'events'>('clubs');
  const [cityFilter, setCityFilter] = useState<string>('ALL');
  const [inspectClub, setInspectClub] = useState<Club | null>(null);
  const [inspectPoster, setInspectPoster] = useState<ClubEvent | null>(null);
  const [selectingId, setSelectingId] = useState<string | null>(null);

  const visibleClubs =
    cityFilter === 'ALL'
      ? activeClubs
      : activeClubs.filter((c) => c.city.toLowerCase() === cityFilter.toLowerCase());

  const handleSelect = async (club: Club) => {
    setSelectingId(club.id);
    try {
      await onSelectClub(club);
    } finally {
      setSelectingId(null);
    }
  };

  return (
    <div className="space-y-6 pb-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-violet-300 hover:text-white mb-2 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Home</span>
            </button>
          )}
          <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight">
            {viewMode === 'clubs'
              ? settings?.clubsSectionTitle || DEFAULT_APP_SETTINGS.clubsSectionTitle
              : settings?.eventsSectionTitle || DEFAULT_APP_SETTINGS.eventsSectionTitle}
          </h1>
          <p className="text-sm text-zinc-400 mt-1">
            {viewMode === 'clubs'
              ? 'Select your destination and start matching with people going there.'
              : 'Live partner club nights, guest-list offers, and event schedules.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {eventsEnabled && (
            <div className="flex items-center gap-1 p-1 rounded-2xl bg-[#100D18] border border-white/10">
              <button
                type="button"
                onClick={() => setViewMode('clubs')}
                className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  viewMode === 'clubs' ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Venues ({activeClubs.length})
              </button>
              <button
                type="button"
                onClick={() => setViewMode('events')}
                className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  viewMode === 'events' ? 'bg-violet-600 text-white' : 'text-zinc-400 hover:text-white'
                }`}
              >
                Events ({publishedEvents.length})
              </button>
            </div>
          )}

          {viewMode === 'clubs' && cities.length > 0 && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              <button
                type="button"
                onClick={() => setCityFilter('ALL')}
                className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                  cityFilter === 'ALL'
                    ? 'bg-violet-600 text-white'
                    : 'bg-[#100D18] border border-white/10 text-zinc-400 hover:text-white'
                }`}
              >
                All Cities
              </button>
              {cities.map((city) => (
                <button
                  key={city}
                  type="button"
                  onClick={() => setCityFilter(city)}
                  className={`min-h-[38px] px-3.5 rounded-xl text-xs font-semibold whitespace-nowrap cursor-pointer ${
                    cityFilter === city
                      ? 'bg-violet-600 text-white'
                      : 'bg-[#100D18] border border-white/10 text-zinc-400 hover:text-white'
                  }`}
                >
                  {city}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {viewMode === 'events' && eventsEnabled ? (
        publishedEvents.length === 0 ? (
          <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-2">
            <Calendar className="w-7 h-7 text-zinc-500 mx-auto" />
            <p className="text-base font-display font-semibold text-zinc-200">
              No upcoming events published yet
            </p>
            <p className="text-xs text-zinc-400 max-w-md mx-auto">
              Events published by TONIGHT admins appear here with posters, offers, and host club links.
            </p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {publishedEvents.map((evt) => {
              const hostClub = activeClubById.get(evt.clubId) || null;
              const isTonightEvent = getPosterLifecycleStatus(evt, todayStr) === 'tonight';
              const readableDate = formatPosterDateLabel(evt.eventDate);
              return (
                <div
                  key={evt.id}
                  className="rounded-3xl bg-[#100D18] border border-white/10 overflow-hidden flex flex-col justify-between"
                >
                  <button
                    type="button"
                    onClick={() => setInspectPoster(evt)}
                    className="group relative aspect-[3/4] bg-[#161124] w-full text-left cursor-pointer overflow-hidden"
                  >
                    <img
                      src={getSafeImageSrc(
                        evt.posterUrl || evt.thumbnailUrl || hostClub?.coverImage,
                        CLUB_DEFAULT_IMAGE
                      )}
                      alt={evt.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/35 to-black/15" />
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-2">
                      {isTonightEvent ? (
                        <span className="px-2.5 py-1 rounded-md bg-violet-600 text-white text-[10px] font-bold tracking-[0.14em] uppercase">
                          Tonight
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 rounded-md bg-black/75 border border-white/15 text-zinc-200 text-[11px] font-mono-tabular">
                          {readableDate}
                        </span>
                      )}
                      {evt.isPinned && (
                        <span className="w-7 h-7 rounded-full bg-black/75 border border-amber-400/40 text-amber-300 flex items-center justify-center">
                          <Pin className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </div>
                    <div className="absolute bottom-3 left-4 right-4 space-y-1">
                      <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-violet-300 truncate">
                        {evt.clubName}
                      </p>
                      <h2 className="text-xl font-display font-bold text-white leading-tight line-clamp-2">
                        {evt.title}
                      </h2>
                      <p className="text-xs text-zinc-300 font-mono-tabular">
                        {isTonightEvent ? `Tonight · ${readableDate}` : readableDate}
                        {evt.startTime ? ` · ${evt.startTime}` : ''}
                      </p>
                    </div>
                  </button>
                  <div className="p-4 space-y-3 text-xs">
                    {evt.offerText && (
                      <p className="text-emerald-300 font-medium truncate">{evt.offerText}</p>
                    )}
                    <div className="flex items-center gap-2">
                      {hostClub && (
                        <button
                          type="button"
                          onClick={() => handleSelect(hostClub)}
                          className={`flex-1 min-h-[42px] px-3 rounded-xl text-xs font-semibold cursor-pointer ${
                            me.selectedClubId === hostClub.id
                              ? 'bg-violet-600 text-white'
                              : 'bg-[#1B162B] hover:bg-violet-600 text-zinc-100 border border-violet-500/25'
                          }`}
                        >
                          {me.selectedClubId === hostClub.id
                            ? 'Chosen Club'
                            : 'Choose This Club'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setInspectPoster(evt)}
                        className="min-h-[42px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-200 font-medium cursor-pointer"
                      >
                        View Poster
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : visibleClubs.length === 0 ? (
        <div className="rounded-3xl bg-[#100D18] border border-white/10 p-10 text-center space-y-2">
          <Music className="w-7 h-7 text-zinc-500 mx-auto" />
          <p className="text-base font-display font-semibold text-zinc-200">
            No active clubs listed yet
          </p>
          <p className="text-xs text-zinc-400 max-w-md mx-auto">
            Partner venues added by admins appear here immediately with live energy status, entry rules, and guest-list perks.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {visibleClubs.map((club) => {
            const isSelected = me.selectedClubId === club.id;
            return (
              <div
                key={club.id}
                className={`rounded-3xl bg-[#100D18] border overflow-hidden flex flex-col justify-between transition-colors ${
                  isSelected ? 'border-violet-400/70' : 'border-white/10 hover:border-violet-500/30'
                }`}
              >
                <div>
                  <button
                    type="button"
                    onClick={() => setInspectClub(club)}
                    className="relative w-full aspect-[16/10] block bg-[#161124] text-left cursor-pointer"
                  >
                    <img
                      src={getSafeImageSrc(club.coverImage, CLUB_DEFAULT_IMAGE)}
                      alt={club.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/30 to-transparent" />
                    <div className="absolute top-3 right-3 px-2.5 py-1 rounded-lg bg-black/75 border border-white/15 text-[11px] font-semibold flex items-center gap-1 text-amber-300">
                      <Flame className="w-3 h-3" />
                      <span>{club.isPeaking ? 'PEAKING' : club.energyStatus}</span>
                    </div>
                    <div className="absolute bottom-3 left-4 right-4 flex items-end gap-2.5">
                      {getSafeImageSrc(club.logoUrl) && (
                        <img
                          src={getSafeImageSrc(club.logoUrl)}
                          alt=""
                          className="w-10 h-10 rounded-xl object-cover border border-white/20 shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <h2 className="text-xl font-display font-bold text-white truncate">
                          {club.name}
                        </h2>
                        <p className="text-xs text-zinc-300 flex items-center gap-1 mt-0.5 truncate">
                          <MapPin className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                          <span>
                            {club.city} · {club.address}
                          </span>
                        </p>
                      </div>
                    </div>
                  </button>

                  <div className="p-5 space-y-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400 uppercase tracking-wider font-medium">
                        Energy Level
                      </span>
                      <span className="font-mono-tabular font-semibold text-white">
                        {club.energyLevel}/10
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-amber-400 via-fuchsia-500 to-violet-500"
                        style={{ width: `${Math.min(100, Math.max(10, club.energyLevel * 10))}%` }}
                      />
                    </div>

                    <div className="space-y-1 text-xs text-zinc-300">
                      <p className="truncate">
                        <span className="text-zinc-500">Music: </span>
                        {club.musicGenres.join(' · ') || 'Open Format'}
                      </p>
                      <p className="truncate">
                        <span className="text-zinc-500">Vibe: </span>
                        {club.vibe}
                      </p>
                      <p className="truncate">
                        <span className="text-zinc-500">Entry: </span>
                        {club.entryInfo}
                      </p>
                      {club.openingHours && (
                        <p className="truncate">
                          <span className="text-zinc-500">Hours: </span>
                          {club.openingHours}
                        </p>
                      )}
                    </div>

                    {club.benefits.length > 0 && (
                      <div className="pt-2 border-t border-white/10 space-y-1">
                        <p className="text-[11px] font-semibold text-violet-300 flex items-center gap-1">
                          <Ticket className="w-3.5 h-3.5" />
                          <span>Guest-List Benefits</span>
                        </p>
                        <p className="text-xs text-zinc-400 line-clamp-2">
                          {club.benefits.join(' · ')}
                        </p>
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-5 pb-5 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={selectingId === club.id}
                    onClick={() => handleSelect(club)}
                    className={`flex-1 min-h-[44px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-violet-600 text-white'
                        : 'bg-[#1B162B] hover:bg-violet-600 text-zinc-100 border border-violet-500/25'
                    }`}
                  >
                    {isSelected && <CheckCircle2 className="w-4 h-4" />}
                    <span>
                      {selectingId === club.id
                        ? 'Syncing...'
                        : isSelected
                          ? 'Selected Destination'
                          : 'Select Destination'}
                    </span>
                  </button>
                  {onOpenBookTable && (
                    <button
                      type="button"
                      onClick={() => onOpenBookTable(club.id)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold cursor-pointer"
                    >
                      Book Table
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setInspectClub(club)}
                    className="min-h-[44px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-medium text-zinc-300 cursor-pointer"
                  >
                    Details
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Club Details & Gallery Modal */}
      {inspectClub && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="w-full max-w-xl rounded-t-3xl sm:rounded-3xl bg-[#100D18] border border-violet-500/25 max-h-[90vh] overflow-y-auto">
            <div className="relative aspect-[16/9] bg-[#161124]">
              <img
                src={getSafeImageSrc(inspectClub.coverImage, CLUB_DEFAULT_IMAGE)}
                alt={inspectClub.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#100D18] via-black/30 to-transparent" />
              <button
                type="button"
                onClick={() => setInspectClub(null)}
                className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                aria-label="Close club details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-start gap-3">
                {getSafeImageSrc(inspectClub.logoUrl) && (
                  <img
                    src={getSafeImageSrc(inspectClub.logoUrl)}
                    alt=""
                    className="w-12 h-12 rounded-2xl object-cover border border-white/15 shrink-0"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="text-2xl font-display font-bold text-white truncate">
                      {inspectClub.name}
                    </h3>
                    <span className="text-xs font-mono-tabular font-semibold text-amber-300 shrink-0">
                      {inspectClub.energyStatus} · {inspectClub.energyLevel}/10
                    </span>
                  </div>
                  <p className="text-sm text-zinc-400 mt-1">
                    {inspectClub.city} · {inspectClub.address}
                  </p>
                </div>
              </div>

              {inspectClub.description && (
                <p className="text-xs text-zinc-300 leading-relaxed">{inspectClub.description}</p>
              )}

              {inspectClub.activePromotion && (
                <div className="rounded-2xl bg-violet-600/15 border border-violet-500/30 p-3.5 text-xs text-violet-200 flex items-start gap-2">
                  <Sparkles className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
                  <span>{inspectClub.activePromotion}</span>
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-1">
                  <p className="text-zinc-500">Music & Vibe</p>
                  <p className="text-zinc-100 font-medium">
                    {inspectClub.musicGenres.join(' · ')}
                  </p>
                  <p className="text-zinc-400">{inspectClub.vibe}</p>
                </div>
                <div className="rounded-2xl bg-[#07050C] border border-white/10 p-3.5 space-y-1">
                  <p className="text-zinc-500">Entry & Dress Code</p>
                  <p className="text-zinc-100 font-medium">{inspectClub.entryInfo}</p>
                  {inspectClub.dressCode && (
                    <p className="text-zinc-400">Dress: {inspectClub.dressCode}</p>
                  )}
                </div>
                {(inspectClub.openingHours || inspectClub.contactInfo) && (
                  <div className="sm:col-span-2 rounded-2xl bg-[#07050C] border border-white/10 p-3.5 flex flex-wrap gap-4">
                    {inspectClub.openingHours && (
                      <span className="text-zinc-300 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-violet-400" />
                        {inspectClub.openingHours}
                      </span>
                    )}
                    {inspectClub.contactInfo && (
                      <span className="text-zinc-300 flex items-center gap-1.5">
                        <Phone className="w-3.5 h-3.5 text-violet-400" />
                        {inspectClub.contactInfo}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {inspectClub.benefits.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-zinc-300">Partner Benefits</p>
                  <div className="space-y-1.5">
                    {inspectClub.benefits.map((b) => (
                      <div key={b} className="flex items-center gap-2 text-xs text-zinc-300">
                        <ShieldCheck className="w-4 h-4 text-violet-400 shrink-0" />
                        <span>{b}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {inspectClub.galleryImages.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-zinc-300">Venue Gallery</p>
                  <div className="grid grid-cols-3 gap-2">
                    {inspectClub.galleryImages.map((img, i) => (
                      <img
                        key={i}
                        src={getSafeImageSrc(img, CLUB_DEFAULT_IMAGE)}
                        alt={`${inspectClub.name} ${i + 1}`}
                        referrerPolicy="no-referrer"
                        className="aspect-[4/3] rounded-xl object-cover border border-white/10"
                      />
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={async () => {
                    await handleSelect(inspectClub);
                    setInspectClub(null);
                  }}
                  className="flex-1 min-h-[48px] rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm cursor-pointer"
                >
                  {me.selectedClubId === inspectClub.id
                    ? 'Currently Selected Destination'
                    : `Select ${inspectClub.name} for Tonight`}
                </button>
                {onOpenBookTable && (
                  <button
                    type="button"
                    onClick={() => {
                      const cid = inspectClub.id;
                      setInspectClub(null);
                      onOpenBookTable(cid);
                    }}
                    className="min-h-[48px] px-5 rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] text-black font-bold text-sm cursor-pointer"
                  >
                    Book a Table
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
      {/* Full-Size Poster Detail & Choose Club Modal */}
      <PosterDetailModal
        event={inspectPoster}
        hostClub={inspectPoster ? activeClubById.get(inspectPoster.clubId) || null : null}
        selectedClubId={me.selectedClubId}
        accentColor={settings?.accentColor}
        onClose={() => setInspectPoster(null)}
        onChooseClub={onSelectClub}
      />
    </div>
  );
};
