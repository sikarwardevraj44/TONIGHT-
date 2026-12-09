# TONIGHT Security Specification (Phase 0)

## 1. Data Invariants
1. **PII Isolation**: Private contact info (`email`, `phone`) and `blockedUserIds` live exclusively in `/userPrivate/{uid}` and are readable only by the owner (`uid == request.auth.uid`) or verified admin (`isAdmin()`).
2. **No Self-Privilege Escalation**: Users cannot set `isVerified: true`, `isFeatured: true`, `accountStatus: 'suspended'`, `auraScore != 10`, or `auraBadges` on profile creation, nor modify RBAC fields on update.
3. **18+ Enforcement**: `UserProfile.age` must be numeric `>= 18` and `<= 99`, and `UserPrivate.ageConfirmed18Plus == true`.
4. **Mutual Match Integrity**: A `/matches/{matchId}` document can only be created when `request.auth.uid in participants` AND both `/swipes/{userA}_{userB}` and `/swipes/{userB}_{userA}` exist (enforced via `existsAfter`).
5. **Participant-Only Match Access**: Only participants (`request.auth.uid in resource.data.participants`) or `isAdmin()` can read or update a match or guest-list request.
6. **Promoter & Admin Scoping**: Only admins can create/edit/delete clubs, global settings, and admin roles, or change user verification/aura/suspension status. Promoters can read/confirm guest-list requests for their assigned clubs and log referrals.
7. **Strict Temporal Integrity**: `createdAt` is immutable and equals `request.time` on creation; `updatedAt` equals `request.time` on write. `expiresAt` on matches must be bounded within 25 hours of `request.time`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Shadow Field Injection on Profile Create**: `{ uid: "u1", name: "Alex", ..., isAdmin: true, role: "admin" }` -> `PERMISSION_DENIED` (blocked by `hasOnly`).
2. **Self-Verify & Self-Aura Boost**: `{ uid: "u1", ..., isVerified: true, auraScore: 999 }` -> `PERMISSION_DENIED`.
3. **Underage Registration**: `{ uid: "u1", name: "Kid", age: 17, ... }` -> `PERMISSION_DENIED` (`age >= 18`).
4. **PII Scraping**: Signed-in user `u2` calls `getDoc(/userPrivate/u1)` -> `PERMISSION_DENIED`.
5. **Blanket User Private List**: Signed-in user `u2` queries `collection(db, 'userPrivate')` -> `PERMISSION_DENIED`.
6. **Spoofed Swipe**: User `u1` creates `/swipes/u2_u1` with `fromUid: "u2"` -> `PERMISSION_DENIED`.
7. **Unilateral Fake Match**: User `u1` creates `/matches/u1_u2` without `/swipes/u2_u1` existing -> `PERMISSION_DENIED`.
8. **Third-Party Match Hijack**: User `u3` reads or updates `/matches/u1_u2` -> `PERMISSION_DENIED`.
9. **Unauthorized Club Creation**: Regular user `u1` creates `/clubs/club1` -> `PERMISSION_DENIED`.
10. **Email Spoof Admin Escalation**: User with unverified admin email attempts club write -> `PERMISSION_DENIED` (`email_verified == true` required).
11. **Oversized ID Poisoning**: Creating `/userPhotos/<200-char-junk>` -> `PERMISSION_DENIED` (`isValidId` <= 128 chars).
12. **Terminal State Mutation**: Regular user updates a `'removed'` match back to `'active'` -> `PERMISSION_DENIED`.

## 3. Business System Invariants & Adversarial Safeguards
1. **No Duplicate Event Guests**: `/eventGuestLocks/{eventId}_{guestKey}` deterministically prevents submitting the same guest to the same event twice while active.
2. **Immutable Original Attribution**: `sourcePromoterUid` and `sourceTonightId` on `crowdSubmissions`, `crowdBookings`, and `bookingEarnings` can NEVER be overwritten after creation (even on coordinator handover).
3. **Atomic Single Claim**: `/bookingClaims/{bookingId}` enforces single-owner active claim; non-coordinator actors cannot steal an already claimed assignment.
4. **3-Rejection Escalation & Separate Expiry**: `rejectedCoordinatorUids` tracks deliberate rejections (escalating to `ops_escalated` at 3 unique eligible coordinators) separately from `nonResponseCoordinatorUids`.
5. **Club/Event-Scoped Gate Scanner**: Only verified active `/staff/{uid}` assigned to `resource.data.clubId` or `resource.data.eventId` (or Admins) may execute QR/guest check-in transitions.
6. **Zero Double Payment & Rate Lock**: Locked per-guest rates are immutable once booked unless modified by an Admin with mandatory `businessAuditLogs`; `Paid` earnings require `settlementConfirmedAt` & `settlementReference`.
7. **Single Entry-Gated Feedback**: `/staffFeedback/fb_{bookingId}` can be created only by authorized gate staff after `checkedInCount > 0`; negative ratings (`rating <= 3`) must include a non-empty `reason`.
8. **Append-Only Business Audit Trail**: `/businessAuditLogs/{logId}` allows create by involved authorized actors/staff/admins and strictly forbids update/delete.

## 4. 24-Hour MY CROWD & Temporary Chat Invariants
1. **Strict Backend 24h Expiry**: Both `/temporaryGroups/{groupId}` and `/temporaryChats/{chatId}` enforce `expiresAt <= request.time + 24h` on creation and **immutable `expiresAt`** on update (`incoming().expiresAt == existing().expiresAt`), so ordinary messages NEVER extend an expired group or chat.
2. **Backend Message & Direct-Read Cutoff**: `/temporaryChats/{chatId}/messages/{messageId}` checks parent `request.time < parentChat.expiresAt` on `get`, `list`, and `create`, immediately denying access to expired message content across both participants, reloads, and stale notification links.
3. **Expired Groups Cannot Assign Promoters**: `/temporaryGroups/{groupId}` denies `selectedPromoterUid` / `hostLocked` updates whenever `request.time >= existing().expiresAt`.
4. **Member Lock After Host Selection**: Once `hostLocked == true` (`CHOOSE YOUR HOST`), group roster fields (`members`, `participantUids`, `acceptedUids`, `pendingUids`, `acceptedCount`) are immutable.
5. **Anti-Spam & Message Request Consent**: Exact `TON-XXXXXX` requests use deterministic pair IDs (`tc_dm_{minUid}_{maxUid}`), open in `status: 'pending'`, forbid messaging until `status == 'accepted'`, block `declined -> pending` re-requests by initiator, and enforce `!isUserBlockedPair`.
6. **Zero Private Phone Exposure**: Temporary chats never leak `userPrivate.phone`; only explicit promoter opt-in venue WhatsApp contact sharing is supported inside promoter threads.
7. **Separate Non-Message Business Retention**: Booking, attendance, earning, and audit collections (`crowdBookings`, `bookingEarnings`, `businessAuditLogs`) live independently and remain intact when temporary groups/chats expire and purge.

