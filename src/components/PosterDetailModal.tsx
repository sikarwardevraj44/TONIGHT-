import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Flame,
  MapPin,
  Pin,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import { Club, ClubEvent } from '../types';
import { CLUB_DEFAULT_IMAGE, getSafeImageSrc } from '../lib/imageUtils';
import {
  formatPosterDateLabel,
  getLocalDateStr,
  getPosterLifecycleStatus,
} from '../lib/nightlifeService';

interface PosterDetailModalProps {
  event: ClubEvent | null;
  hostClub: Club | null;
  selectedClubId: string;
  accentColor?: string;
  onClose: () => void;
  onChooseClub: (club: Club) => Promise<void>;
}

export const PosterDetailModal: React.FC<PosterDetailModalProps> = ({
  event,
  hostClub,
  selectedClubId,
  accentColor = '#7C3AED',
  onClose,
  onChooseClub,
}) => {
  const [choosing, setChoosing] = useState(false);
  const [justChosen, setJustChosen] = useState(false);

  useEffect(() => {
    setJustChosen(false);
    setChoosing(false);
  }, [event?.id]);

  useEffect(() => {
    if (!event) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [event, onClose]);

  if (!event) return null;

  const todayStr = getLocalDateStr();
  const status = getPosterLifecycleStatus(event, todayStr);
  const isTonight = status === 'tonight';
  const isAlreadySelected = Boolean(hostClub && selectedClubId === hostClub.id);
  const posterSrc = getSafeImageSrc(
    event.posterUrl || event.thumbnailUrl || hostClub?.coverImage,
    CLUB_DEFAULT_IMAGE
  );
  const venueLocation =
    (event.location || '').trim() ||
    (hostClub ? `${hostClub.city} · ${hostClub.address}` : '');
  const formattedDate = formatPosterDateLabel(event.eventDate);

  const handleChoose = async () => {
    if (!hostClub || choosing) return;
    setChoosing(true);
    try {
      await onChooseClub(hostClub);
      setJustChosen(true);
    } finally {
      setChoosing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="poster-modal-title"
    >
      <div className="w-full max-w-4xl rounded-t-3xl sm:rounded-3xl bg-[#0D0A14] border border-violet-500/30 shadow-2xl shadow-violet-950/50 overflow-hidden max-h-[92vh] flex flex-col md:grid md:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)]">
        {/* Left: Full-Size Poster Artwork Showcase */}
        <div className="relative bg-[#050409] flex items-center justify-center min-h-[290px] sm:min-h-[380px] md:max-h-[86vh] overflow-hidden border-b md:border-b-0 md:border-r border-white/10">
          <img
            src={posterSrc}
            alt={`${event.title} poster at ${event.clubName}`}
            referrerPolicy="no-referrer"
            className="w-full h-full max-h-[54vh] md:max-h-[84vh] object-contain"
          />

          <button
            type="button"
            onClick={onClose}
            aria-label="Close poster details"
            className="md:hidden absolute top-3.5 right-3.5 w-11 h-11 rounded-full bg-black/80 border border-white/15 text-white flex items-center justify-center cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="absolute top-3.5 left-3.5 flex items-center gap-2">
            {isTonight && (
              <span className="px-2.5 py-1 rounded-md bg-violet-600 text-white text-[11px] font-bold tracking-[0.14em] uppercase shadow-md">
                Tonight
              </span>
            )}
            {event.isPinned && (
              <span className="px-2.5 py-1 rounded-md bg-black/80 border border-amber-400/40 text-amber-300 text-[11px] font-semibold tracking-wider uppercase flex items-center gap-1">
                <Pin className="w-3 h-3" />
                <span>Pinned</span>
              </span>
            )}
          </div>
        </div>

        {/* Right: Event Details & Choose This Club Action */}
        <div className="p-5 sm:p-7 flex flex-col justify-between gap-5 overflow-y-auto">
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-bold tracking-[0.16em] text-violet-300 uppercase">
                  {event.clubName}
                </p>
                <h2
                  id="poster-modal-title"
                  className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight text-white leading-tight"
                >
                  {event.title}
                </h2>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close poster details"
                className="hidden md:flex w-10 h-10 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-zinc-300 items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Key Date, Time, & Location */}
            <div className="rounded-2xl bg-[#141021] border border-white/10 p-4 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-zinc-200">
                <span className="flex items-center gap-1.5 font-medium">
                  <Calendar className="w-4 h-4 text-violet-400 shrink-0" />
                  <span>
                    {isTonight ? `Tonight · ${formattedDate}` : formattedDate}
                  </span>
                </span>
                {event.startTime && (
                  <span className="flex items-center gap-1.5 font-mono-tabular text-zinc-300">
                    <Clock className="w-4 h-4 text-violet-400 shrink-0" />
                    <span>{event.startTime}</span>
                  </span>
                )}
              </div>

              {venueLocation && (
                <p className="flex items-start gap-1.5 text-zinc-300">
                  <MapPin className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
                  <span>{venueLocation}</span>
                </p>
              )}

              {hostClub && (
                <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-3 text-zinc-400">
                  <span className="truncate">{hostClub.vibe}</span>
                  <span className="flex items-center gap-1 text-amber-300 font-semibold font-mono-tabular shrink-0">
                    <Flame className="w-3.5 h-3.5" />
                    <span>
                      {hostClub.isPeaking ? 'PEAKING' : hostClub.energyStatus} ·{' '}
                      {hostClub.energyLevel}/10
                    </span>
                  </span>
                </div>
              )}
            </div>

            {event.description && (
              <p className="text-sm text-zinc-300 leading-relaxed">{event.description}</p>
            )}

            {(event.offerText || event.entryFee) && (
              <div className="space-y-2 text-xs">
                {event.offerText && (
                  <div className="rounded-2xl bg-violet-600/15 border border-violet-500/30 p-3.5 flex items-start gap-2.5 text-violet-100">
                    <Sparkles className="w-4 h-4 text-violet-300 shrink-0 mt-0.5" />
                    <span>{event.offerText}</span>
                  </div>
                )}
                {event.entryFee && (
                  <div className="rounded-2xl bg-[#141021] border border-white/10 p-3.5 flex items-start gap-2.5 text-zinc-300">
                    <Ticket className="w-4 h-4 text-violet-400 shrink-0 mt-0.5" />
                    <span>
                      <strong className="text-zinc-100">Entry:</strong> {event.entryFee}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Primary Club Destination CTA */}
          <div className="pt-3 border-t border-white/10 space-y-2.5">
            {hostClub ? (
              <>
                <button
                  type="button"
                  disabled={choosing}
                  onClick={handleChoose}
                  style={
                    isAlreadySelected ? undefined : { backgroundColor: accentColor }
                  }
                  className={`w-full min-h-[50px] px-5 rounded-2xl text-sm font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-lg ${
                    isAlreadySelected
                      ? 'bg-emerald-500/20 border border-emerald-400/60 text-emerald-200 hover:bg-emerald-500/25'
                      : 'text-white hover:opacity-95 shadow-violet-950/50'
                  }`}
                >
                  {(isAlreadySelected || justChosen) && (
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {choosing
                      ? 'Updating Your Destination...'
                      : isAlreadySelected
                        ? `Chosen Destination · ${hostClub.name}`
                        : 'Choose This Club'}
                  </span>
                </button>
                <p className="text-[11px] text-center text-zinc-400">
                  {isAlreadySelected
                    ? `Your profile is set to ${hostClub.name} tonight — matches & guest-list sync automatically.`
                    : `Sets ${hostClub.name} as your destination tonight so nearby people going here can match with you.`}
                </p>
              </>
            ) : (
              <div className="rounded-2xl bg-white/5 border border-white/10 p-3.5 text-xs text-zinc-400 text-center">
                This club is currently inactive or unavailable for tonight&apos;s destination check-in.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
