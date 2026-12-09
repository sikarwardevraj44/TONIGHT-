import type {
  TemporaryChatThread,
  TemporaryCrowdGroup,
  TemporaryCrowdMember,
} from '../types';

export const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

export function makeTempPairId(uidA: string, uidB: string): string {
  const [a, b] = [uidA, uidB].sort();
  return `${a}_${b}`;
}

export function getExpiresAtMillis(
  expiresAt: { toMillis?: () => number } | number | null | undefined
): number {
  if (!expiresAt) return 0;
  if (typeof expiresAt === 'number') return expiresAt;
  if (typeof expiresAt.toMillis === 'function') return expiresAt.toMillis();
  return 0;
}

export function isTemporaryExpired(
  item: { expiresAt?: { toMillis?: () => number } | number | null; status?: string },
  nowMs = Date.now()
): boolean {
  if (item.status === 'expired') return true;
  const expMs = getExpiresAtMillis(item.expiresAt);
  if (!expMs) return true;
  return nowMs >= expMs;
}

export function formatRemainingCountdown(
  expiresAt: { toMillis?: () => number } | number | null | undefined,
  nowMs = Date.now()
): string {
  const expMs = getExpiresAtMillis(expiresAt);
  const diff = expMs - nowMs;
  if (diff <= 0) return 'Expired';
  const totalMinutes = Math.floor(diff / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${mins}m left`;
  if (mins > 0) return `${mins}m left`;
  const secs = Math.max(1, Math.floor(diff / 1000));
  return `${secs}s left`;
}

export function resolveCapped24hExpiryMs(createdAtMs: number, requestedExpiryMs?: number): number {
  const maxAllowed = createdAtMs + TWENTY_FOUR_HOURS_MS;
  if (!requestedExpiryMs || requestedExpiryMs > maxAllowed) {
    return maxAllowed;
  }
  return requestedExpiryMs;
}

export function canModifyCrowdMembers(
  group: Pick<TemporaryCrowdGroup, 'hostUid' | 'hostLocked' | 'status' | 'expiresAt'>,
  actorUid: string,
  nowMs = Date.now()
): boolean {
  if (group.hostUid !== actorUid) return false;
  if (group.hostLocked) return false;
  if (isTemporaryExpired(group, nowMs)) return false;
  return true;
}

export function canAssignPromoterToGroup(
  group: Pick<TemporaryCrowdGroup, 'hostUid' | 'hostLocked' | 'status' | 'expiresAt' | 'acceptedCount'>,
  actorUid: string,
  nowMs = Date.now()
): { allowed: boolean; reason?: string } {
  if (group.hostUid !== actorUid) {
    return { allowed: false, reason: 'Only the MY CROWD host can choose a promoter.' };
  }
  if (isTemporaryExpired(group, nowMs)) {
    return {
      allowed: false,
      reason: 'This MY CROWD group has expired after 24 hours and cannot be assigned to a promoter.',
    };
  }
  if (group.hostLocked) {
    return { allowed: false, reason: 'A promoter host has already been chosen for this group.' };
  }
  if ((group.acceptedCount || 0) < 1) {
    return { allowed: false, reason: 'At least one accepted profile is required in the group.' };
  }
  return { allowed: true };
}

export function partitionCrowdMembers(members: TemporaryCrowdMember[]): {
  accepted: TemporaryCrowdMember[];
  pending: TemporaryCrowdMember[];
  declined: TemporaryCrowdMember[];
} {
  const accepted: TemporaryCrowdMember[] = [];
  const pending: TemporaryCrowdMember[] = [];
  const declined: TemporaryCrowdMember[] = [];
  for (const m of members) {
    if (m.status === 'accepted') accepted.push(m);
    else if (m.status === 'pending') pending.push(m);
    else if (m.status === 'declined') declined.push(m);
  }
  return { accepted, pending, declined };
}

export function filterActiveTemporaryGroups(
  groups: TemporaryCrowdGroup[],
  blockedUids: Set<string>,
  nowMs = Date.now()
): TemporaryCrowdGroup[] {
  return groups
    .filter((g) => !isTemporaryExpired(g, nowMs) && !blockedUids.has(g.hostUid))
    .sort((a, b) => getExpiresAtMillis(a.expiresAt) - getExpiresAtMillis(b.expiresAt));
}

export function filterActiveTemporaryChats(
  chats: TemporaryChatThread[],
  myUid: string,
  blockedUids: Set<string>,
  nowMs = Date.now()
): TemporaryChatThread[] {
  return chats
    .filter((c) => {
      if (isTemporaryExpired(c, nowMs)) return false;
      const otherParticipantBlocked = c.participantUids.some(
        (pid) => pid !== myUid && blockedUids.has(pid)
      );
      if (c.participantUids.length <= 2 && otherParticipantBlocked) return false;
      return true;
    })
    .sort((a, b) => {
      const aActivity = a.lastMessageAt?.toMillis() || a.updatedAt?.toMillis() || a.createdAt?.toMillis() || 0;
      const bActivity = b.lastMessageAt?.toMillis() || b.updatedAt?.toMillis() || b.createdAt?.toMillis() || 0;
      return bActivity - aActivity;
    });
}
