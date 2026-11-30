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
