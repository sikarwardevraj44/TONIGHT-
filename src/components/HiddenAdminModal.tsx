import React, { useEffect, useState } from 'react';
import { signInWithPopup, signOut, User } from 'firebase/auth';
import { ArrowRight, CheckCircle2, KeyRound, ShieldCheck, X } from 'lucide-react';
import { auth, BOOTSTRAPPED_ADMIN_EMAIL, googleAuthProvider } from '../lib/firebase';
import { TONIGHT_LOGO_IMAGE } from '../lib/imageUtils';
import { logAdminAction } from '../lib/nightlifeService';

interface HiddenAdminModalProps {
  open: boolean;
  authUser: User | null;
  isAdmin: boolean;
  existingSessionToken: string | null;
  onClose: () => void;
  onAuthenticated: (token: string) => void;
}

interface AdminStatusResponse {
  requiresInitialSetup: boolean;
  mode: 'env' | 'claimed' | 'unclaimed';
  lockedOut: boolean;
  retryAfterSeconds: number;
  maxAttempts: number;
}

export const HiddenAdminModal: React.FC<HiddenAdminModalProps> = ({
  open,
  authUser,
  isAdmin,
  existingSessionToken,
  onClose,
  onAuthenticated,
}) => {
  const [statusLoading, setStatusLoading] = useState(true);
  const [status, setStatus] = useState<AdminStatusResponse | null>(null);
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [lockSeconds, setLockSeconds] = useState(0);
  const [verifiedToken, setVerifiedToken] = useState<string | null>(existingSessionToken);

  useEffect(() => {
    setVerifiedToken(existingSessionToken);
  }, [existingSessionToken]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setErrorMsg('');
    setPasscode('');
    setConfirmPasscode('');
    setStatusLoading(true);

    (async () => {
      try {
        const res = await fetch('/api/admin/status');
        if (!res.ok) throw new Error('Unable to reach admin security service.');
        const data = (await res.json()) as AdminStatusResponse;
        if (!cancelled) {
          setStatus(data);
          setLockSeconds(data.retryAfterSeconds || 0);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Security endpoint unavailable.');
        }
      } finally {
        if (!cancelled) setStatusLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || lockSeconds <= 0) return;
    const id = window.setInterval(() => {
      setLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [open, lockSeconds]);

  const isOwnerEmail = Boolean(
    authUser?.email &&
      authUser.email.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase() &&
      authUser.emailVerified
  );

  // Once both server passcode session AND verified owner account are active, enter portal
  useEffect(() => {
    if (open && verifiedToken && isAdmin && isOwnerEmail) {
      if (authUser) {
        logAdminAction(
          authUser.uid,
          authUser.email || '',
          'admin_portal_login',
          'admin_session',
          authUser.uid,
          'Unlocked Super Admin Portal via 10-tap gate',
          'success'
        );
      }
      onAuthenticated(verifiedToken);
    }
  }, [open, verifiedToken, isAdmin, isOwnerEmail, authUser, onAuthenticated]);

  if (!open) return null;

  const handleClaimPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    const trimmed = passcode.trim();
    if (trimmed.length < 4 || trimmed.length > 64) {
      setErrorMsg('Passcode must be 4 to 64 characters.');
      return;
    }
    if (trimmed !== confirmPasscode.trim()) {
      setErrorMsg('Passcodes do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const firebaseIdToken = authUser ? await authUser.getIdToken() : undefined;
      const res = await fetch('/api/admin/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: trimmed, firebaseIdToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Failed to save initial passcode.');
      }
      setVerifiedToken(data.sessionToken);
      setStatus((prev) => (prev ? { ...prev, requiresInitialSetup: false, mode: 'claimed' } : prev));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save passcode.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockSeconds > 0) return;
    setErrorMsg('');
    if (!passcode.trim()) {
      setErrorMsg('Enter your Super Admin passcode.');
      return;
    }
    setSubmitting(true);
    try {
      const firebaseIdToken = authUser ? await authUser.getIdToken() : undefined;
      const res = await fetch('/api/admin/verify-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode: passcode.trim(), firebaseIdToken }),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.retryAfterSeconds) {
          setLockSeconds(data.retryAfterSeconds);
        }
        if (authUser && isAdmin) {
          logAdminAction(
            authUser.uid,
            authUser.email || '',
            'admin_passcode_failed',
            'admin_session',
            authUser.uid,
            data.error || 'Incorrect passcode attempt',
            'failed'
          );
        }
        throw new Error(data.error || 'Incorrect passcode.');
      }
      setVerifiedToken(data.sessionToken);
      setPasscode('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Passcode verification failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleAdminLogin = async () => {
    setErrorMsg('');
    setSubmitting(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in cancelled.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-[#0D0A16] border border-violet-500/35 p-6 sm:p-7 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <img
              src={TONIGHT_LOGO_IMAGE}
              alt="TONIGHT logo"
              className="w-10 h-10 object-contain drop-shadow-[0_0_14px_rgba(168,85,247,0.7)] shrink-0"
            />
            <div>
              <p className="text-[11px] font-semibold tracking-[0.2em] text-violet-400 uppercase">
                Restricted Access
              </p>
              <h2 className="text-xl font-display font-bold text-white">TONIGHT Super Admin</h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
            aria-label="Close admin access modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {statusLoading ? (
          <div className="py-8 text-center text-xs text-zinc-400">
            Verifying security state...
          </div>
        ) : !isOwnerEmail ? (
          <div className="space-y-4">
            {authUser ? (
              <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-4 space-y-3 text-xs text-rose-200">
                <p>
                  TONIGHT OS is strictly restricted to the main owner account. Signed in as{' '}
                  <strong>{authUser.email || authUser.phoneNumber || authUser.uid}</strong>.
                </p>
                <button
                  type="button"
                  onClick={async () => {
                    await signOut(auth);
                    await handleGoogleAdminLogin();
                  }}
                  disabled={submitting}
                  className="w-full min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold cursor-pointer"
                >
                  Switch to Owner Google Account
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleGoogleAdminLogin}
                disabled={submitting}
                className="w-full min-h-[46px] rounded-2xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>{submitting ? 'Connecting...' : 'Sign In as Owner with Google'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        ) : verifiedToken && !isAdmin ? (
          <div className="space-y-4">
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/25 p-3.5 text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Owner identity &amp; passcode verified.</span>
            </div>
          </div>
        ) : status?.requiresInitialSetup ? (
          <form onSubmit={handleClaimPasscode} className="space-y-4">
            <div className="rounded-2xl bg-violet-500/10 border border-violet-500/25 p-3.5 text-xs text-violet-200 leading-relaxed">
              First-run setup: configure the Super Admin passcode on the server to lock this portal. For persistent production storage across restarts, also set <span className="font-mono-tabular text-white">ADMIN_PASSCODE</span> in Secrets.
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Set Admin Passcode</label>
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Enter admin passcode"
                  autoComplete="new-password"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#06050A] border border-violet-500/25 text-sm text-white tracking-widest font-mono-tabular focus:outline-none focus:border-violet-400"
                />
              </div>
              <div>
                <label className="text-xs text-zinc-400 block mb-1">Confirm Passcode</label>
                <input
                  type="password"
                  value={confirmPasscode}
                  onChange={(e) => setConfirmPasscode(e.target.value)}
                  placeholder="Re-enter passcode"
                  autoComplete="new-password"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#06050A] border border-violet-500/25 text-sm text-white tracking-widest font-mono-tabular focus:outline-none focus:border-violet-400"
                />
              </div>
            </div>
            <button
              type="submit"
              disabled={submitting}
              className="w-full min-h-[46px] rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{submitting ? 'Securing...' : 'Save Passcode & Unlock'}</span>
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyPasscode} className="space-y-4">
            <p className="text-xs text-zinc-400 leading-relaxed">
              Enter your server-verified Super Admin passcode. Five failed attempts trigger a temporary security lockout.
            </p>
            <div>
              <label className="text-xs text-zinc-400 block mb-1.5">Admin Passcode</label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                disabled={lockSeconds > 0}
                placeholder="••••••••"
                autoComplete="current-password"
                className="w-full min-h-[46px] px-4 rounded-xl bg-[#06050A] border border-violet-500/25 text-sm text-white tracking-widest font-mono-tabular focus:outline-none focus:border-violet-400"
              />
            </div>

            {lockSeconds > 0 && (
              <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 font-mono-tabular">
                Security lockout active. Retry in {lockSeconds}s.
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || lockSeconds > 0}
              className="w-full min-h-[46px] rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" />
              <span>{submitting ? 'Verifying...' : 'Unlock Super Admin Portal'}</span>
            </button>
          </form>
        )}

        {errorMsg && (
          <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3">
            {errorMsg}
          </p>
        )}
      </div>
    </div>
  );
};
