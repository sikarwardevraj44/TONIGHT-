import React from 'react';
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Clock,
  Globe,
  MapPin,
  MessageSquare,
  Sparkles,
  Ticket,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { AppNotification, AppTab } from '../types';
import { markAllNotificationsRead, markNotificationRead } from '../lib/nightlifeService';

interface NotificationsDrawerProps {
  open: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onNavigate: (tab: AppTab) => void;
  onSelectNotification?: (notification: AppNotification) => void;
}

export const NotificationsDrawer: React.FC<NotificationsDrawerProps> = ({
  open,
  notifications,
  onClose,
  onNavigate,
  onSelectNotification,
}) => {
  if (!open) return null;

  const iconForType = (type: AppNotification['type']) => {
    switch (type) {
      case 'match':
        return <Sparkles className="w-4 h-4 text-violet-400" />;
      case 'destination':
      case 'confirmation':
        return <MapPin className="w-4 h-4 text-emerald-400" />;
      case 'expiry':
        return <Clock className="w-4 h-4 text-amber-400" />;
      case 'guest_list':
      case 'promotion':
        return <Ticket className="w-4 h-4 text-fuchsia-400" />;
      case 'follow':
        return <UserPlus className="w-4 h-4 text-[#FACC15]" />;
      case 'network_request':
      case 'network_invite':
        return <Globe className="w-4 h-4 text-violet-300" />;
      case 'crew_request':
        return <Users className="w-4 h-4 text-violet-300" />;
      case 'network_approved':
      case 'crew_approved':
        return <CheckCircle2 className="w-4 h-4 text-emerald-400" />;
      case 'network_declined':
      case 'crew_declined':
        return <XCircle className="w-4 h-4 text-rose-400" />;
      case 'crowd_invite':
      case 'crowd_invite_accepted':
        return <Users className="w-4 h-4 text-[#FACC15]" />;
      case 'temp_chat_request':
      case 'temp_chat_accepted':
      case 'temp_chat_message':
        return <MessageSquare className="w-4 h-4 text-violet-300" />;
      default:
        return <Bell className="w-4 h-4 text-zinc-400" />;
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex justify-end">
      <div className="w-full max-w-md bg-[#0B0813] border-l border-violet-500/20 h-full flex flex-col">
        <div className="p-5 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-display font-bold text-white">Notifications</h2>
            <p className="text-xs text-zinc-400">Matches, networks, crews &amp; guest-list updates</p>
          </div>
          <div className="flex items-center gap-2">
            {notifications.some((n) => !n.read) && (
              <button
                type="button"
                onClick={() => markAllNotificationsRead(notifications)}
                className="min-h-[36px] px-3 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-medium text-violet-300 flex items-center gap-1 cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5" />
                <span>Mark read</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="w-10 h-10 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-300 flex items-center justify-center cursor-pointer"
              aria-label="Close notifications"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {notifications.length === 0 ? (
            <div className="text-center py-16 space-y-2">
              <Bell className="w-7 h-7 text-zinc-600 mx-auto" />
              <p className="text-sm font-medium text-zinc-300">No alerts yet</p>
              <p className="text-xs text-zinc-500">
                Real-time match, network, crew, and guest-list notifications appear here.
              </p>
            </div>
          ) : (
            notifications.map((n) => (
              <button
                key={n.id}
                type="button"
                onClick={async () => {
                  if (!n.read) await markNotificationRead(n.id);
                  if (onSelectNotification) {
                    onSelectNotification(n);
                    onClose();
                    return;
                  }
                  if (n.type === 'match' || n.type === 'destination' || n.type === 'confirmation' || n.type === 'expiry' || n.type === 'guest_list') {
                    onNavigate('matches');
                    onClose();
                  } else if (n.type === 'promotion') {
                    onNavigate('clubs');
                    onClose();
                  } else if (
                    n.type === 'follow' ||
                    n.type === 'network_request' ||
                    n.type === 'network_approved' ||
                    n.type === 'network_declined' ||
                    n.type === 'crew_request' ||
                    n.type === 'crew_approved' ||
                    n.type === 'crew_declined' ||
                    n.type === 'network_invite' ||
                    n.type === 'crowd_invite' ||
                    n.type === 'crowd_invite_accepted' ||
                    n.type === 'temp_chat_request' ||
                    n.type === 'temp_chat_accepted' ||
                    n.type === 'temp_chat_message'
                  ) {
                    onNavigate('networks');
                    onClose();
                  }
                }}
                className={`w-full text-left rounded-2xl p-4 border transition-colors cursor-pointer ${
                  n.read
                    ? 'bg-[#100D18]/60 border-white/5 text-zinc-400'
                    : 'bg-[#161124] border-violet-500/30 text-white'
                }`}
              >
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 shrink-0">{iconForType(n.type)}</div>
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold truncate">{n.title}</p>
                      {!n.read && (
                        <span className="text-[10px] font-semibold text-violet-300 shrink-0">
                          New
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400 leading-relaxed">{n.body}</p>
                  </div>
                </div>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
