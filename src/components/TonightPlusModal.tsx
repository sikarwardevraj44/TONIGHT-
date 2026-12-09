import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Crown,
  Lock,
  MessageSquarePlus,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  MembershipPlanConfig,
  PaymentTransaction,
  TONIGHT_SUBSCRIPTION_UPI_DEFAULT,
  UserPrivate,
  UserProfile,
  UserSubscription,
} from '../types';
import { TONIGHT_PLUS_BG_IMAGE } from '../lib/imageUtils';
import {
  cancelMySubscription,
  createSubscriptionCheckoutOrder,
  fetchGatewayStatus,
  GatewayStatusInfo,
  isSubscriptionPlusActive,
  verifyAndActivateSubscription,
} from '../lib/premiumService';
import type { ServerOrderRecord } from '../lib/serverPaymentStore';
import { loadRazorpayCheckoutScript } from '../lib/razorpayClient';

interface TonightPlusModalProps {
  open: boolean;
  me: UserProfile;
  myPrivate: UserPrivate | null;
  planConfig: MembershipPlanConfig;
  mySubscription: UserSubscription | null;
  myTransactions: PaymentTransaction[];
  onClose: () => void;
}

export const TonightPlusModal: React.FC<TonightPlusModalProps> = ({
  open,
  me,
  myPrivate,
  planConfig,
  mySubscription,
  myTransactions,
  onClose,
}) => {
  const [gatewayStatus, setGatewayStatus] = useState<GatewayStatusInfo | null>(null);
  const [pendingOrder, setPendingOrder] = useState<{
    order: ServerOrderRecord;
    gatewayKeyId: string;
    sandboxEnabled: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) {
      setPendingOrder(null);
      setConfirmCancel(false);
      setStatusMsg('');
      setErrorMsg('');
      return;
    }
    fetchGatewayStatus().then(setGatewayStatus).catch(() => {});
  }, [open]);

  if (!open) return null;

  const isPlus = isSubscriptionPlusActive(mySubscription);
  const subTransactions = myTransactions.filter((t) => t.purpose === 'tonight_plus_subscription');
  const destinationUpi =
    planConfig.tonightSubscriptionUpi ||
    gatewayStatus?.tonightSubscriptionUpi ||
    TONIGHT_SUBSCRIPTION_UPI_DEFAULT;

  const handleStartUpgrade = async () => {
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      const created = await createSubscriptionCheckoutOrder(me, planConfig);
      if (!created.sandboxEnabled && created.gatewayKeyId) {
        const loaded = await loadRazorpayCheckoutScript();
        if (loaded && window.Razorpay) {
          const rz = new window.Razorpay({
            key: created.gatewayKeyId,
            amount: created.order.amountInr * 100,
            currency: 'INR',
            name: 'TONIGHT',
            description: `TONIGHT PLUS · ${planConfig.billingCycleDays}-Day Membership`,
            order_id: created.order.gatewayOrderId,
            prefill: {
              name: me.name,
              email: myPrivate?.email || undefined,
              contact: myPrivate?.phone || undefined,
            },
            notes: {
              tonightId: me.tonightId || '',
              destinationUpi,
            },
            theme: { color: '#7C3AED' },
            handler: async (resp) => {
              setBusy(true);
              try {
                await verifyAndActivateSubscription(me, planConfig, {
                  gatewayOrderId: resp.razorpay_order_id,
                  gatewayPaymentId: resp.razorpay_payment_id,
                  gatewaySignature: resp.razorpay_signature,
                });
                setPendingOrder(null);
                setStatusMsg('TONIGHT PLUS verified and activated!');
              } catch (err) {
                setErrorMsg(
                  err instanceof Error ? err.message : 'Subscription payment verification failed.'
                );
              } finally {
                setBusy(false);
              }
            },
            modal: {
              ondismiss: () => setBusy(false),
            },
          });
          rz.open();
          return;
        }
      }
      setPendingOrder(created);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not initiate TONIGHT PLUS order.');
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxOutcome = async (outcome: 'success' | 'failed' | 'pending') => {
    if (!pendingOrder) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await verifyAndActivateSubscription(me, planConfig, {
        gatewayOrderId: pendingOrder.order.gatewayOrderId,
        sandboxChallengeToken: pendingOrder.order.sandboxChallengeToken,
        sandboxOutcome: outcome,
      });
      setPendingOrder(null);
      setStatusMsg('TONIGHT PLUS verified and activated via server sandbox.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Verification rejected.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelPlus = async () => {
    if (!mySubscription) return;
    setBusy(true);
    setErrorMsg('');
    setStatusMsg('');
    try {
      await cancelMySubscription(me, mySubscription);
      setConfirmCancel(false);
      setStatusMsg('Auto-renewal stopped. You have moved back to TONIGHT FREE.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to cancel subscription.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full max-w-2xl rounded-t-3xl sm:rounded-3xl bg-[#0D0A14] border border-violet-500/30 max-h-[92vh] overflow-y-auto shadow-2xl">
        {/* Top Luxury Banner */}
        <div className="relative h-44 sm:h-48 overflow-hidden rounded-t-3xl bg-[#161026]">
          <img
            src={TONIGHT_PLUS_BG_IMAGE}
            alt="TONIGHT PLUS lounge"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#0D0A14] via-[#0D0A14]/65 to-black/30" />
          <button
            type="button"
            onClick={onClose}
            className="absolute top-4 right-4 w-10 h-10 rounded-full bg-black/75 border border-white/15 text-white flex items-center justify-center cursor-pointer"
            aria-label="Close membership modal"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="absolute inset-x-5 bottom-4 flex items-end justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#FACC15] flex items-center gap-1.5">
                <Crown className="w-3.5 h-3.5" />
                <span>TONIGHT MEMBERSHIP</span>
              </p>
              <h2 className="text-2xl sm:text-3xl font-display font-extrabold text-white mt-0.5">
                {isPlus ? 'TONIGHT PLUS Active' : 'Upgrade to TONIGHT PLUS'}
              </h2>
            </div>
            <div className="text-right">
              <p className="text-2xl font-display font-extrabold font-mono-tabular text-[#FACC15]">
                ₹{planConfig.plusPriceInr}
              </p>
              <p className="text-[11px] text-zinc-300">per {planConfig.billingCycleDays} days</p>
            </div>
          </div>
        </div>

        <div className="p-5 sm:p-6 space-y-5">
          {statusMsg && (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/30 p-3.5 text-xs text-emerald-200">
              {statusMsg}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3.5 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Active PLUS Status Summary */}
          {isPlus && mySubscription && (
            <div className="rounded-2xl bg-gradient-to-r from-violet-950/60 to-amber-950/30 border border-[#FACC15]/40 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#FACC15] uppercase tracking-wider">
                    Active Membership · Cycle Valid Until{' '}
                    {new Date(mySubscription.currentPeriodEndMs).toLocaleDateString()}
                  </p>
                  <p className="text-[11px] text-zinc-300 font-mono-tabular mt-0.5">
                    Ref: {mySubscription.gatewayReference || mySubscription.lastPaymentTxId}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-display font-extrabold font-mono-tabular text-white">
                    {mySubscription.firstMoveCreditsRemaining} /{' '}
                    {mySubscription.firstMoveCreditsGranted}
                  </p>
                  <p className="text-[11px] text-violet-300">First Move Credits Left</p>
                </div>
              </div>

              {!confirmCancel ? (
                <button
                  type="button"
                  onClick={() => setConfirmCancel(true)}
                  className="text-xs font-semibold text-zinc-400 hover:text-rose-300 underline cursor-pointer"
                >
                  Cancel TONIGHT PLUS Membership
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCancelPlus}
                    className="min-h-[38px] px-4 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Confirm Downgrade to FREE
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmCancel(false)}
                    className="min-h-[38px] px-3 rounded-xl bg-white/10 text-zinc-200 text-xs font-semibold cursor-pointer"
                  >
                    Keep PLUS
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Plan Comparison */}
          <div className="grid sm:grid-cols-2 gap-3.5">
            <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-display font-bold text-white">TONIGHT FREE</h3>
                <span className="text-sm font-mono-tabular font-bold text-zinc-300">₹0</span>
              </div>
              <ul className="space-y-1.5 text-xs text-zinc-300">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>Standard profile &amp; unique TONIGHT ID</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{planConfig.freeDailyLikeLimit} daily Swipe likes + 24h matches</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>100% Free MY CROWD, Chats &amp; Networks</span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                  <span>Club Table Reservations</span>
                </li>
              </ul>
            </div>

            <div className="rounded-2xl bg-gradient-to-b from-violet-950/50 to-[#07050C] border border-[#FACC15]/40 p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-display font-bold text-[#FACC15] flex items-center gap-1.5">
                  <Crown className="w-4 h-4" />
                  <span>TONIGHT PLUS</span>
                </h3>
                <span className="text-sm font-mono-tabular font-bold text-[#FACC15]">
                  ₹{planConfig.plusPriceInr}/mo
                </span>
              </div>
              <ul className="space-y-1.5 text-xs text-zinc-100">
                <li className="flex items-start gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-[#FACC15] shrink-0 mt-0.5" />
                  <span>Unlimited daily likes + See Who Liked You</span>
                </li>
                <li className="flex items-start gap-2">
                  <MessageSquarePlus className="w-3.5 h-3.5 text-[#FACC15] shrink-0 mt-0.5" />
                  <span>
                    {planConfig.plusFirstMoveCredits} FIRST MOVE intro credits / cycle (24h unlock on reply)
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <RotateCcw className="w-3.5 h-3.5 text-[#FACC15] shrink-0 mt-0.5" />
                  <span>Swipe Rewind, Advanced Filters &amp; Travel Mode</span>
                </li>
                <li className="flex items-start gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#FACC15] shrink-0 mt-0.5" />
                  <span>Incognito Mode + Weekly Spotlight boost</span>
                </li>
              </ul>
            </div>
          </div>

          {/* Transparent Routing & Gateway Readiness */}
          <div className="rounded-2xl bg-[#07050C] border border-white/10 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-white flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-violet-400" />
                <span>Subscription Settlement Destination</span>
              </span>
              <span className="font-mono-tabular text-[#FACC15] font-semibold">
                {destinationUpi}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              Memberships settle exclusively to TONIGHT&apos;s official merchant account ({destinationUpi}) and activate only after server signature/webhook verification. Club table bookings never route here.
            </p>
            {gatewayStatus && !gatewayStatus.liveGatewayConfigured && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-[11px] text-amber-200 flex items-start gap-2 mt-1">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-semibold">Live Production Payment Gateway Pending Keys</p>
                  <p>
                    Missing credentials: {gatewayStatus.missingRequirements.join(', ')}. Real money settlement requires live Razorpay API keys + KYC. Server-signed Sandbox mode is enabled below so you can verify checkout validation end-to-end.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Checkout / Sandbox Confirmation Controls */}
          {!isPlus && (
            <div className="space-y-3">
              {!pendingOrder ? (
                <button
                  type="button"
                  disabled={busy || !planConfig.plusEnabled}
                  onClick={handleStartUpgrade}
                  className="w-full min-h-[50px] rounded-2xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-50 text-black font-display font-extrabold text-sm tracking-wide cursor-pointer shadow-lg shadow-amber-950/30"
                >
                  {!planConfig.plusEnabled
                    ? 'TONIGHT PLUS Temporarily Unavailable'
                    : busy
                      ? 'Creating Verified Order...'
                      : `Activate TONIGHT PLUS · ₹${planConfig.plusPriceInr}`}
                </button>
              ) : (
                <div className="rounded-2xl bg-[#151024] border border-[#FACC15]/45 p-4 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-white">
                      Server Order Ready · {pendingOrder.order.gatewayOrderId}
                    </span>
                    <span className="font-mono-tabular text-[#FACC15] font-bold">
                      ₹{pendingOrder.order.amountInr} → {pendingOrder.order.destinationUpi}
                    </span>
                  </div>
                  <p className="text-[11px] text-zinc-300">
                    Test how server verification behaves: only HMAC-verified successful payments activate PLUS; failed or pending payments stay strictly blocked.
                  </p>
                  <div className="grid sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSandboxOutcome('success')}
                      className="min-h-[42px] px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black font-bold text-xs cursor-pointer"
                    >
                      Verify &amp; Pay (Success)
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSandboxOutcome('failed')}
                      className="min-h-[42px] px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-200 font-semibold text-xs cursor-pointer"
                    >
                      Test Failed Payment
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleSandboxOutcome('pending')}
                      className="min-h-[42px] px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-semibold text-xs cursor-pointer"
                    >
                      Test Pending State
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Subscription Payment History */}
          {subTransactions.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-white/10">
              <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                Membership Payment History
              </p>
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {subTransactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="rounded-xl bg-[#07050C] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="text-white font-semibold truncate">
                        TONIGHT PLUS · ₹{tx.amountInr}
                      </p>
                      <p className="text-[11px] font-mono-tabular text-zinc-400 truncate">
                        {tx.gatewayPaymentId || tx.gatewayOrderId} · To {tx.destinationUpi}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-bold uppercase shrink-0 ${
                        tx.status === 'paid' ? 'text-emerald-300' : 'text-amber-300'
                      }`}
                    >
                      {tx.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
