import React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Heart, MapPin, Music, Sparkles, Ticket, X } from 'lucide-react';
import { DEFAULT_APP_SETTINGS, MatchRecord, UserProfile } from '../types';
import { getSafeImageSrc, TONIGHT_LOGO_IMAGE } from '../lib/imageUtils';

interface MatchCelebrationModalProps {
  open: boolean;
  me: UserProfile;
  partner: UserProfile | null;
  match: MatchRecord | null;
  matchDurationHours?: number;
  accentColor?: string;
  onViewMatches: () => void;
  onClose: () => void;
}

interface BurstParticle {
  id: number;
  x: number;
  y: number;
  rotate: number;
  delay: number;
  sizeClass: string;
  kind: 'heart' | 'sparkle' | 'note' | 'dot';
  colorClass: string;
}

const BURST_PARTICLES: BurstParticle[] = [
  { id: 1, x: -128, y: -118, rotate: -24, delay: 0.08, sizeClass: 'w-4 h-4', kind: 'heart', colorClass: 'text-pink-400' },
  { id: 2, x: 132, y: -110, rotate: 22, delay: 0.12, sizeClass: 'w-4 h-4', kind: 'sparkle', colorClass: 'text-amber-300' },
  { id: 3, x: -146, y: -24, rotate: -18, delay: 0.16, sizeClass: 'w-3.5 h-3.5', kind: 'note', colorClass: 'text-violet-300' },
  { id: 4, x: 148, y: -18, rotate: 20, delay: 0.14, sizeClass: 'w-4 h-4', kind: 'heart', colorClass: 'text-fuchsia-400' },
  { id: 5, x: -112, y: 74, rotate: -30, delay: 0.2, sizeClass: 'w-3.5 h-3.5', kind: 'sparkle', colorClass: 'text-violet-200' },
  { id: 6, x: 116, y: 78, rotate: 26, delay: 0.18, sizeClass: 'w-3.5 h-3.5', kind: 'note', colorClass: 'text-pink-300' },
  { id: 7, x: -56, y: -145, rotate: -12, delay: 0.1, sizeClass: 'w-2 h-2', kind: 'dot', colorClass: 'bg-amber-300' },
  { id: 8, x: 64, y: -142, rotate: 14, delay: 0.15, sizeClass: 'w-2 h-2', kind: 'dot', colorClass: 'bg-pink-400' },
  { id: 9, x: -158, y: 32, rotate: -40, delay: 0.22, sizeClass: 'w-1.5 h-1.5', kind: 'dot', colorClass: 'bg-violet-400' },
  { id: 10, x: 158, y: 34, rotate: 38, delay: 0.24, sizeClass: 'w-1.5 h-1.5', kind: 'dot', colorClass: 'bg-emerald-300' },
  { id: 11, x: 0, y: -152, rotate: 0, delay: 0.06, sizeClass: 'w-4.5 h-4.5', kind: 'heart', colorClass: 'text-rose-400' },
  { id: 12, x: -78, y: 115, rotate: -16, delay: 0.25, sizeClass: 'w-2 h-2', kind: 'dot', colorClass: 'bg-fuchsia-400' },
];

export const MatchCelebrationModal: React.FC<MatchCelebrationModalProps> = ({
  open,
  me,
  partner,
  match,
  matchDurationHours = DEFAULT_APP_SETTINGS.matchDurationHours,
  accentColor = DEFAULT_APP_SETTINGS.accentColor,
  onViewMatches,
  onClose,
}) => {
  const prefersReduced = useReducedMotion();
  const isConfirmedClub =
    match?.confirmationStatus === 'confirmed' && Boolean(match.confirmedClubName);

  return (
    <AnimatePresence>
      {open && partner && match && (
        <motion.div
          key="match-celebration-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.22 }}
          onClick={onClose}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-center justify-center p-5 overflow-hidden"
        >
          {/* Glowing ambient aura rings */}
          <motion.div
            aria-hidden="true"
            initial={prefersReduced ? { opacity: 0.4 } : { scale: 0.5, opacity: 0 }}
            animate={
              prefersReduced
                ? { opacity: 0.45 }
                : { scale: [0.85, 1.12, 1], opacity: [0.35, 0.65, 0.45] }
            }
            transition={{ duration: 2.8, repeat: Infinity, repeatType: 'mirror', ease: 'easeInOut' }}
            style={{
              background: `radial-gradient(circle, ${accentColor}55 0%, rgba(236,72,153,0.22) 45%, transparent 72%)`,
            }}
            className="absolute w-[420px] h-[420px] rounded-full blur-2xl pointer-events-none"
          />

          {/* Cute celebration card */}
          <motion.div
            key={match.id}
            onClick={(e) => e.stopPropagation()}
            initial={prefersReduced ? { opacity: 0 } : { scale: 0.78, y: 28, opacity: 0 }}
            animate={prefersReduced ? { opacity: 1 } : { scale: 1, y: 0, opacity: 1 }}
            exit={prefersReduced ? { opacity: 0 } : { scale: 0.9, y: 16, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 320, damping: 21 }}
            className="relative max-w-md w-full rounded-3xl bg-[#110C1E] border border-violet-400/40 p-7 text-center space-y-6 shadow-2xl"
          >
            {/* Close icon */}
            <button
              type="button"
              onClick={onClose}
              className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              aria-label="Close match celebration"
            >
              <X className="w-4 h-4" />
            </button>

            {/* Cute particle burst */}
            {!prefersReduced && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute left-1/2 top-[135px] -translate-x-1/2 -translate-y-1/2"
              >
                {BURST_PARTICLES.map((p) => (
                  <motion.div
                    key={p.id}
                    initial={{ x: 0, y: 0, scale: 0, opacity: 0, rotate: 0 }}
                    animate={{
                      x: p.x,
                      y: [0, p.y - 12, p.y],
                      scale: [0, 1.25, 1, 0.85],
                      opacity: [0, 1, 1, 0],
                      rotate: p.rotate,
                    }}
                    transition={{
                      duration: 1.65,
                      delay: p.delay,
                      ease: 'easeOut',
                      repeat: Infinity,
                      repeatDelay: 1.4,
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2"
                  >
                    {p.kind === 'heart' && (
                      <Heart className={`${p.colorClass} ${p.sizeClass} fill-current`} />
                    )}
                    {p.kind === 'sparkle' && (
                      <Sparkles className={`${p.colorClass} ${p.sizeClass}`} />
                    )}
                    {p.kind === 'note' && (
                      <Music className={`${p.colorClass} ${p.sizeClass}`} />
                    )}
                    {p.kind === 'dot' && (
                      <span className={`block rounded-full ${p.colorClass} ${p.sizeClass}`} />
                    )}
                  </motion.div>
                ))}
              </div>
            )}

            {/* Cute photo-booth avatars coming together */}
            <div className="relative flex items-center justify-center pt-2">
              <motion.div
                initial={prefersReduced ? { opacity: 1 } : { x: -72, rotate: -16, scale: 0.75, opacity: 0 }}
                animate={prefersReduced ? { opacity: 1 } : { x: 10, rotate: -6, scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 280, damping: 18, delay: 0.08 }}
                className="relative z-10 w-24 h-28 rounded-2xl p-1 bg-gradient-to-br from-violet-400 via-fuchsia-400 to-pink-400 shadow-xl"
              >
                <div className="w-full h-full rounded-[12px] overflow-hidden bg-[#1B1330]">
                  {getSafeImageSrc(me.primaryPhotoUrl) ? (
                    <img
                      src={getSafeImageSrc(me.primaryPhotoUrl)}
                      alt={me.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-display font-bold text-2xl text-violet-200">
                      {me.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
              </motion.div>

              {/* Center pulsing heart charm */}
              <motion.div
                initial={prefersReduced ? { scale: 1 } : { scale: 0, rotate: -25 }}
                animate={
                  prefersReduced
                    ? { scale: 1 }
                    : {
                        scale: [0, 1.35, 0.95, 1.15, 1],
                        rotate: [-25, 10, -4, 0],
                      }
                }
                transition={{ duration: 0.7, delay: 0.24, ease: 'easeOut' }}
                className="relative z-20 -mx-3"
              >
                <motion.div
                  animate={prefersReduced ? undefined : { scale: [1, 1.12, 1] }}
                  transition={{ duration: 1.3, repeat: Infinity, ease: 'easeInOut' }}
                  className="w-11 h-11 rounded-full bg-gradient-to-tr from-pink-500 via-rose-500 to-amber-400 border-2 border-[#110C1E] flex items-center justify-center shadow-lg shadow-pink-500/40"
                >
                  <Heart className="w-5 h-5 text-white fill-white" />
                </motion.div>
              </motion.div>

              <motion.div
                initial={prefersReduced ? { opacity: 1 } : { x: 72, rotate: 16, scale: 0.75, opacity: 0 }}
                animate={prefersReduced ? { opacity: 1 } : { x: -10, rotate: 6, scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 280, damping: 18, delay: 0.12 }}
                className="relative z-10 w-24 h-28 rounded-2xl p-1 bg-gradient-to-bl from-amber-300 via-pink-400 to-violet-500 shadow-xl"
              >
                <div className="w-full h-full rounded-[12px] overflow-hidden bg-[#1B1330]">
                  {getSafeImageSrc(partner.primaryPhotoUrl) ? (
                    <img
                      src={getSafeImageSrc(partner.primaryPhotoUrl)}
                      alt={partner.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center font-display font-bold text-2xl text-violet-200">
                      {partner.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                </div>
              </motion.div>
            </div>

            {/* Animated Headline & Copy */}
            <motion.div
              initial={prefersReduced ? { opacity: 1 } : { y: 14, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.35, delay: 0.22 }}
              className="space-y-2"
            >
              <div className="inline-flex items-center justify-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-violet-400/25 mx-auto">
                <img
                  src={TONIGHT_LOGO_IMAGE}
                  alt="TONIGHT"
                  className="w-5 h-5 object-contain drop-shadow-[0_0_8px_rgba(168,85,247,0.8)]"
                />
                <span className="text-[10px] font-semibold tracking-[0.22em] text-pink-300 uppercase">
                  Tonight&apos;s Crew Locked
                </span>
              </div>
              <motion.h2
                initial={prefersReduced ? { scale: 1 } : { scale: 0.86 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 360, damping: 16, delay: 0.25 }}
                className="text-3xl sm:text-4xl font-display font-extrabold tracking-tight text-white"
              >
                IT&apos;S A MATCH!
              </motion.h2>
              <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
                You and <span className="font-semibold text-white">{partner.name}</span> both want to head out tonight.
              </p>
              <p className="text-xs text-violet-300 flex items-center justify-center gap-1.5 pt-0.5">
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isConfirmedClub
                    ? `Same destination: ${match.confirmedClubName} · Guest-list ready`
                    : `Select a shared club within ${matchDurationHours} hours`}
                </span>
              </p>
            </motion.div>

            {/* Actions */}
            <motion.div
              initial={prefersReduced ? { opacity: 1 } : { y: 12, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ duration: 0.3, delay: 0.32 }}
              className="space-y-2.5 pt-1"
            >
              <motion.button
                type="button"
                whileTap={{ scale: 0.97 }}
                onClick={onViewMatches}
                style={{ backgroundColor: accentColor }}
                className="w-full min-h-[48px] rounded-2xl hover:opacity-90 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer shadow-lg shadow-violet-600/25"
              >
                <Ticket className="w-4 h-4" />
                <span>{isConfirmedClub ? 'Get Guest-Listed' : 'View Match & Pick Club'}</span>
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.98 }}
                onClick={onClose}
                className="w-full min-h-[44px] rounded-2xl bg-white/5 hover:bg-white/10 text-zinc-200 font-medium text-sm cursor-pointer"
              >
                Keep Browsing
              </motion.button>
            </motion.div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
