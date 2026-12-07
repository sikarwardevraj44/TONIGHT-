import React, { useEffect, useState } from 'react';
import { Check, Copy, QrCode, Share2, X } from 'lucide-react';
import { buildEntityShareUrl, generateQrDataUrl } from '../lib/networkService';

interface QrShareModalProps {
  open: boolean;
  entityType: 'profile' | 'network' | 'crew';
  code: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
}

export const QrShareModal: React.FC<QrShareModalProps> = ({
  open,
  entityType,
  code,
  title,
  subtitle,
  onClose,
}) => {
  const [qrUrl, setQrUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedId, setCopiedId] = useState(false);

  const shareUrl = code ? buildEntityShareUrl(entityType, code) : '';

  useEffect(() => {
    if (!open || !shareUrl) return;
    let active = true;
    generateQrDataUrl(shareUrl)
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {
        if (active) setQrUrl('');
      });
    return () => {
      active = false;
    };
  }, [open, shareUrl]);

  if (!open) return null;

  const copyText = async (text: string, which: 'url' | 'id') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'url') {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 1800);
      } else {
        setCopiedId(true);
        window.setTimeout(() => setCopiedId(false), 1800);
      }
    } catch {
      // Fallback ignored if clipboard blocked
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="max-w-sm w-full rounded-3xl bg-[#100D18] border border-violet-500/30 p-6 space-y-5 shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-semibold tracking-[0.18em] text-[#EAB308] uppercase flex items-center gap-1.5">
              <QrCode className="w-3.5 h-3.5" />
              <span>Share {entityType}</span>
            </p>
            <h3 className="text-lg font-display font-bold text-white truncate mt-0.5">{title}</h3>
            {subtitle && <p className="text-xs text-zinc-400 truncate">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center shrink-0 cursor-pointer"
            aria-label="Close share dialog"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-2xl bg-[#07050C] border border-white/10 p-5 flex flex-col items-center gap-3">
          {qrUrl ? (
            <img
              src={qrUrl}
              alt={`QR code for ${code}`}
              className="w-48 h-48 rounded-xl border border-violet-500/25"
            />
          ) : (
            <div className="w-48 h-48 rounded-xl bg-white/5 flex items-center justify-center text-xs text-zinc-500">
              Generating QR...
            </div>
          )}

          <button
            type="button"
            onClick={() => copyText(code, 'id')}
            className="min-h-[36px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-mono-tabular font-semibold text-amber-300 flex items-center gap-2 cursor-pointer"
          >
            <span>{code}</span>
            {copiedId ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
          </button>
        </div>

        <div className="space-y-2">
          <p className="text-[11px] text-zinc-400 break-all bg-[#07050C] border border-white/10 rounded-xl px-3 py-2 font-mono-tabular">
            {shareUrl}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => copyText(shareUrl, 'url')}
              className="min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {copiedUrl ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedUrl ? 'Link Copied' : 'Copy Link'}</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                if (navigator.share) {
                  try {
                    await navigator.share({ title: `${title} · TONIGHT`, url: shareUrl });
                    return;
                  } catch {
                    // Fallback to copy
                  }
                }
                copyText(shareUrl, 'url');
              }}
              className="min-h-[44px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-black text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Share2 className="w-4 h-4" />
              <span>Share</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
