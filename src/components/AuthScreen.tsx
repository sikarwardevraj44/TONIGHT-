import React, { useEffect, useRef, useState } from 'react';
import {
  ConfirmationResult,
  createUserWithEmailAndPassword,
  RecaptchaVerifier,
  reload,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import { ArrowRight, CheckCircle2, KeyRound, Mail, Phone, RefreshCw, ShieldCheck, Smartphone } from 'lucide-react';
import { appleAuthProvider, auth, googleAuthProvider } from '../lib/firebase';
import { AUTH_BACKDROP_IMAGE, TONIGHT_LOGO_IMAGE } from '../lib/imageUtils';

interface AuthScreenProps {
  unverifiedUser: User | null;
  referralCode: string;
  onReferralChange: (code: string) => void;
  onVerifiedRefresh: () => void;
  onLogoTrigger: () => void;
}

type AuthTab = 'google' | 'phone' | 'email' | 'apple';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  unverifiedUser,
  referralCode,
  onReferralChange,
  onVerifiedRefresh,
  onLogoTrigger,
}) => {
  const [tab, setTab] = useState<AuthTab>('google');
  const [emailMode, setEmailMode] = useState<'signin' | 'register'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('+91');
  const [otp, setOtp] = useState('');
  const [confirmationResult, setConfirmationResult] = useState<ConfirmationResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [providerHelp, setProviderHelp] = useState('');
  const [infoMsg, setInfoMsg] = useState('');
  const recaptchaRef = useRef<RecaptchaVerifier | null>(null);

  const resetRecaptcha = () => {
    if (recaptchaRef.current) {
      try {
        recaptchaRef.current.clear();
      } catch {
        // Ignore clear error if already removed
      }
      recaptchaRef.current = null;
    }
    const el = document.getElementById('recaptcha-container');
    if (el) el.innerHTML = '';
  };

  useEffect(() => {
    return () => {
      resetRecaptcha();
    };
  }, []);

  const mapAuthError = (err: unknown, providerLabel: string) => {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : String(err);

    if (
      code === 'auth/operation-not-allowed' ||
      code === 'auth/configuration-not-found' ||
      code === 'auth/invalid-app-credential' ||
      code === 'auth/billing-not-enabled'
    ) {
      setProviderHelp(
        code === 'auth/billing-not-enabled'
          ? 'Phone SMS OTP requires Firebase Blaze billing to send real SMS codes (or test numbers configured in Firebase Console → Authentication → Sign-in method → Phone). You can sign up immediately with Google or Email above.'
          : `${providerLabel} sign-in is not yet enabled in Firebase Console. Open Firebase Console → Authentication → Sign-in method → Enable ${providerLabel} (or sign in instantly with Google).`
      );
      setErrorMsg(`${providerLabel} sign-in is not enabled on this Firebase project yet.`);
      return;
    }
    if (code === 'auth/unauthorized-domain') {
      const host = typeof window !== 'undefined' ? window.location.hostname : 'this domain';
      setProviderHelp(
        `Add "${host}" in Firebase Console → Authentication → Settings → Authorized domains so authentication can complete on this URL.`
      );
      setErrorMsg(`Domain "${host}" is not authorized in Firebase Authentication yet.`);
      return;
    }
    if (code === 'auth/popup-blocked') {
      setErrorMsg('Sign-in popup was blocked by your browser. Allow popups for this site or use Email signup.');
      return;
    }
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
      setErrorMsg('Sign-in window was closed before completing.');
      return;
    }
    if (code === 'auth/account-exists-with-different-credential') {
      setErrorMsg('An account with this email already exists using another sign-in method (such as Google).');
      return;
    }
    if (code === 'auth/invalid-email') {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    if (code === 'auth/user-not-found' || code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
      setErrorMsg(
        emailMode === 'signin'
          ? 'Incorrect email or password. If you originally signed up using Google or Apple, use that sign-in tab above to open your existing profile.'
          : 'Unable to authenticate with these credentials.'
      );
      return;
    }
    if (code === 'auth/email-already-in-use') {
      setEmailMode('signin');
      setErrorMsg('An account with this email already exists. Switched to Sign In — enter your password to open your profile.');
      return;
    }
    if (code === 'auth/weak-password') {
      setErrorMsg('Use a password of at least 6 characters.');
      return;
    }
    if (code === 'auth/invalid-phone-number') {
      setErrorMsg('Enter a valid phone number in international format (e.g. +919876543210).');
      return;
    }
    if (code === 'auth/invalid-verification-code') {
      setErrorMsg('Incorrect OTP code. Check the 6-digit SMS code and try again.');
      return;
    }
    if (code === 'auth/code-expired') {
      setErrorMsg('This OTP code expired. Request a fresh code.');
      return;
    }
    if (code === 'auth/too-many-requests') {
      setErrorMsg('Too many attempts right now. Wait a moment before trying again.');
      return;
    }
    if (code === 'auth/network-request-failed') {
      setErrorMsg('Network error reaching authentication servers. Check your connection and retry.');
      return;
    }
    setErrorMsg(msg);
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg('');
    setProviderHelp('');
    setLoading(true);
    try {
      await signInWithPopup(auth, googleAuthProvider);
    } catch (err) {
      mapAuthError(err, 'Google');
    } finally {
      setLoading(false);
    }
  };

  const handleAppleSignIn = async () => {
    setErrorMsg('');
    setProviderHelp('');
    setLoading(true);
    try {
      await signInWithPopup(auth, appleAuthProvider);
    } catch (err) {
      mapAuthError(err, 'Apple');
    } finally {
      setLoading(false);
    }
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setProviderHelp('');
    setInfoMsg('');
    const cleanEmail = email.trim();
    if (!cleanEmail || !password) {
      setErrorMsg('Enter both your email and password.');
      return;
    }
    if (emailMode === 'register' && password.length < 6) {
      setErrorMsg('Password must be at least 6 characters.');
      return;
    }
    setLoading(true);
    try {
      if (emailMode === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, cleanEmail, password);
        sendEmailVerification(cred.user).catch(() => {
          // Verification link delivery should never block initial onboarding
        });
        setInfoMsg('Account created! Continuing to profile setup...');
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      }
    } catch (err) {
      mapAuthError(err, 'Email/Password');
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setProviderHelp('');
    setInfoMsg('');
    const formatted = phone.replace(/\s+/g, '').trim();
    if (!/^\+[1-9]\d{7,14}$/.test(formatted)) {
      setErrorMsg('Enter a valid phone number in international format (e.g. +919876543210).');
      return;
    }
    setLoading(true);
    try {
      resetRecaptcha();
      recaptchaRef.current = new RecaptchaVerifier(auth, 'recaptcha-container', {
        size: 'invisible',
      });
      const res = await signInWithPhoneNumber(auth, formatted, recaptchaRef.current);
      setConfirmationResult(res);
      setInfoMsg('OTP code sent via SMS.');
    } catch (err) {
      resetRecaptcha();
      mapAuthError(err, 'Phone');
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmationResult) return;
    setErrorMsg('');
    setLoading(true);
    try {
      await confirmationResult.confirm(otp.trim());
    } catch (err) {
      mapAuthError(err, 'Phone');
    } finally {
      setLoading(false);
    }
  };

  if (unverifiedUser) {
    return (
      <div className="min-h-screen bg-[#06050A] flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-3xl bg-[#100D18] border border-violet-500/20 p-7 space-y-5">
          <div className="flex items-center gap-3">
            <img
              src={TONIGHT_LOGO_IMAGE}
              alt="TONIGHT logo"
              className="w-11 h-11 object-contain drop-shadow-[0_0_16px_rgba(168,85,247,0.75)] shrink-0"
            />
            <span className="font-display text-xl font-extrabold tracking-[0.22em] text-white">
              TONIGHT
            </span>
          </div>
          <div className="space-y-2">
            <h2 className="text-2xl font-display font-bold tracking-tight">Verify your email</h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              We sent a verification link to <span className="text-zinc-100 font-medium">{unverifiedUser.email}</span>.
              Verify your address before entering TONIGHT.
            </p>
          </div>
          {infoMsg && <p className="text-xs text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3">{infoMsg}</p>}
          {errorMsg && <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl p-3">{errorMsg}</p>}
          <div className="space-y-2.5">
            <button
              onClick={async () => {
                setLoading(true);
                setErrorMsg('');
                try {
                  const target = auth.currentUser || unverifiedUser;
                  await reload(target);
                  await target.getIdToken(true);
                  if (!target.emailVerified) {
                    setErrorMsg('Email not verified yet. Open the link in your inbox (check spam) and tap again.');
                    return;
                  }
                  onVerifiedRefresh();
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh verification state.');
                } finally {
                  setLoading(false);
                }
              }}
              disabled={loading}
              className="w-full min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" />
              I verified my email
            </button>
            <button
              onClick={async () => {
                setLoading(true);
                setErrorMsg('');
                try {
                  await sendEmailVerification(auth.currentUser || unverifiedUser);
                  setInfoMsg('Verification email resent.');
                } catch (err) {
                  setErrorMsg(err instanceof Error ? err.message : 'Failed to resend email.');
                } finally {
                  setLoading(false);
                }
              }}
              disabled={loading}
              className="w-full min-h-[44px] rounded-xl bg-white/5 hover:bg-white/10 text-zinc-200 font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              Resend link
            </button>
            <button
              onClick={() => signOut(auth)}
              className="w-full min-h-[40px] text-xs text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              Sign in with another account
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#06050A] text-[#F5F3FF] grid lg:grid-cols-12">
      {/* Left atmospheric photography column (Desktop) */}
      <div className="relative hidden lg:block lg:col-span-6 xl:col-span-7 overflow-hidden">
        <img
          src={AUTH_BACKDROP_IMAGE}
          alt="Midnight rooftop nightlife atmosphere"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-[#06050A]/30 via-[#06050A]/55 to-[#06050A]" />
        <div className="absolute inset-0 bg-gradient-to-t from-[#06050A] via-transparent to-[#06050A]/60" />

        <div className="relative h-full flex flex-col justify-between p-12 max-w-2xl">
          <button
            type="button"
            onClick={onLogoTrigger}
            className="w-fit flex items-center gap-3.5 font-display text-2xl font-extrabold tracking-[0.2em] text-white select-none text-left bg-transparent border-0 p-0 cursor-default"
            aria-label="TONIGHT"
          >
            <img
              src={TONIGHT_LOGO_IMAGE}
              alt="TONIGHT logo"
              className="w-11 h-11 object-contain drop-shadow-[0_0_18px_rgba(168,85,247,0.8)] shrink-0"
            />
            <span>TONIGHT</span>
          </button>
          <div className="space-y-5">
            <p className="text-xs font-medium tracking-[0.22em] text-violet-300 uppercase">
              Social Nightlife & Guest-List Ecosystem
            </p>
            <h1 className="text-5xl xl:text-6xl font-display font-bold leading-[1.04] tracking-tight text-balance">
              Find your people. Choose your night. Make it happen.
            </h1>
            <p className="text-base text-zinc-300 max-w-lg leading-relaxed">
              Connect with people heading out tonight, align on a shared club destination within 24 hours, and request guest-list entry together.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-4 text-xs text-zinc-400">
              <span>18+ Verified Community</span>
              <span aria-hidden="true">·</span>
              <span>24-Hour Active Matches</span>
              <span aria-hidden="true">·</span>
              <span>Direct Club Guest-Lists</span>
            </div>
          </div>
        </div>
      </div>

      {/* Right auth panel */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center px-5 py-10 sm:px-10 relative">
        <div className="lg:hidden absolute inset-0 pointer-events-none opacity-25">
          <img
            src={AUTH_BACKDROP_IMAGE}
            alt=""
            referrerPolicy="no-referrer"
            className="w-full h-72 object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent via-[#06050A]/80 to-[#06050A]" />
        </div>

        <div className="relative w-full max-w-md mx-auto space-y-6">
          <div className="space-y-2.5 lg:hidden">
            <button
              type="button"
              onClick={onLogoTrigger}
              className="w-fit flex items-center gap-3 font-display text-2xl font-extrabold tracking-[0.2em] text-white select-none text-left bg-transparent border-0 p-0 cursor-default"
              aria-label="TONIGHT"
            >
              <img
                src={TONIGHT_LOGO_IMAGE}
                alt="TONIGHT logo"
                className="w-10 h-10 object-contain drop-shadow-[0_0_16px_rgba(168,85,247,0.75)] shrink-0"
              />
              <span>TONIGHT</span>
            </button>
            <h1 className="text-3xl font-display font-bold leading-tight text-balance">
              Find your people. Choose your night.
            </h1>
            <p className="text-sm text-zinc-400">
              Not a dating app — your nightlife crew and guest-list pass.
            </p>
          </div>

          <div className="hidden lg:block space-y-1">
            <h2 className="text-2xl font-display font-bold tracking-tight">Enter TONIGHT</h2>
            <p className="text-sm text-zinc-400">Sign in or create your permanent nightlife account.</p>
          </div>

          {/* Auth Method Tabs */}
          <div className="grid grid-cols-4 gap-1 p-1 rounded-2xl bg-[#110D1B] border border-violet-500/15">
            {(
              [
                { id: 'google', label: 'Google', icon: ShieldCheck },
                { id: 'phone', label: 'Phone', icon: Smartphone },
                { id: 'email', label: 'Email', icon: Mail },
                { id: 'apple', label: 'Apple', icon: KeyRound },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setTab(item.id);
                    setErrorMsg('');
                    setProviderHelp('');
                  }}
                  className={`min-h-[42px] rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-violet-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Auth Card */}
          <div className="rounded-3xl bg-[#100D18]/95 border border-violet-500/20 p-6 space-y-5 backdrop-blur-md">
            {tab === 'google' && (
              <div className="space-y-4">
                <p className="text-sm text-zinc-300 leading-relaxed">
                  Continue with your verified Google account for instant access across devices.
                </p>
                <button
                  type="button"
                  onClick={handleGoogleSignIn}
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-2xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <span>{loading ? 'Connecting...' : 'Continue with Google'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {tab === 'phone' && (
              <div className="space-y-4">
                {!confirmationResult ? (
                  <form onSubmit={handleSendOtp} className="space-y-3">
                    <label className="block text-xs font-medium text-zinc-400">
                      Mobile Number (with country code)
                    </label>
                    <div className="relative">
                      <Phone className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="tel"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        placeholder="+919876543210"
                        className="w-full min-h-[46px] pl-10 pr-4 rounded-xl bg-[#07050C] border border-violet-500/20 text-sm text-white focus:outline-none focus:border-violet-400 font-mono-tabular"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                    >
                      {loading ? 'Sending OTP...' : 'Send OTP Code'}
                    </button>
                  </form>
                ) : (
                  <form onSubmit={handleVerifyOtp} className="space-y-3">
                    <label className="block text-xs font-medium text-zinc-400">
                      Enter 6-digit SMS verification code
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      placeholder="123456"
                      className="w-full min-h-[46px] px-4 rounded-xl bg-[#07050C] border border-violet-500/20 text-sm text-white tracking-widest font-mono-tabular focus:outline-none focus:border-violet-400"
                    />
                    <div className="flex gap-2">
                      <button
                        type="submit"
                        disabled={loading}
                        className="flex-1 min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-semibold text-sm cursor-pointer"
                      >
                        {loading ? 'Verifying...' : 'Verify & Enter'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmationResult(null);
                          setOtp('');
                          resetRecaptcha();
                        }}
                        className="px-4 min-h-[46px] rounded-xl bg-white/5 text-xs text-zinc-300 cursor-pointer"
                      >
                        Change
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {tab === 'email' && (
              <form onSubmit={handleEmailAuth} className="space-y-3.5">
                <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[#07050C] border border-white/10">
                  <button
                    type="button"
                    onClick={() => {
                      setEmailMode('register');
                      setErrorMsg('');
                    }}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                      emailMode === 'register' ? 'bg-violet-600 text-white' : 'text-zinc-400'
                    }`}
                  >
                    Create Account
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEmailMode('signin');
                      setErrorMsg('');
                    }}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold cursor-pointer ${
                      emailMode === 'signin' ? 'bg-violet-600 text-white' : 'text-zinc-400'
                    }`}
                  >
                    Sign In
                  </button>
                </div>

                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  autoComplete="email"
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#07050C] border border-violet-500/20 text-sm text-white focus:outline-none focus:border-violet-400"
                />
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (min 6 characters)"
                  autoComplete={emailMode === 'register' ? 'new-password' : 'current-password'}
                  className="w-full min-h-[46px] px-4 rounded-xl bg-[#07050C] border border-violet-500/20 text-sm text-white focus:outline-none focus:border-violet-400"
                />
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full min-h-[46px] rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white font-semibold text-sm cursor-pointer"
                >
                  {loading
                    ? 'Processing...'
                    : emailMode === 'register'
                      ? 'Create Account'
                      : 'Sign In'}
                </button>
              </form>
            )}

            {tab === 'apple' && (
              <div className="space-y-4">
                <p className="text-sm text-zinc-300 leading-relaxed">
                  Use Apple Sign-In on supported devices and browsers.
                </p>
                <button
                  type="button"
                  onClick={handleAppleSignIn}
                  disabled={loading}
                  className="w-full min-h-[48px] rounded-2xl bg-white text-black hover:bg-zinc-200 disabled:opacity-60 font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{loading ? 'Connecting...' : 'Continue with Apple'}</span>
                </button>
              </div>
            )}

            {/* Optional Promoter Referral Code */}
            <div className="pt-2 border-t border-white/10">
              <label className="block text-xs text-zinc-400 mb-1.5">
                Promoter / Invite Code (optional)
              </label>
              <input
                type="text"
                value={referralCode}
                onChange={(e) => onReferralChange(e.target.value.toUpperCase())}
                placeholder="e.g. SKYLINE26"
                maxLength={32}
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-[#07050C] border border-white/10 text-xs text-zinc-200 font-mono-tabular tracking-wider focus:outline-none focus:border-violet-400"
              />
            </div>

            {infoMsg && (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 rounded-xl p-3">
                {infoMsg}
              </p>
            )}
            {errorMsg && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-xl p-3">
                {errorMsg}
              </p>
            )}
            {providerHelp && (
              <p className="text-xs text-amber-200 bg-amber-500/10 border border-amber-500/25 rounded-xl p-3 leading-relaxed">
                {providerHelp}
              </p>
            )}
          </div>

          <p className="text-center text-xs text-zinc-500 leading-relaxed">
            Strictly 18+ only. Community guidelines & zero-harassment policy apply.
          </p>
        </div>
        <div id="recaptcha-container" />
      </div>
    </div>
  );
};
