# Security Specification & Invariants — DEADLINE: Sector 9

## 1. Data Invariants
1. **Player Profile Ownership**: A player profile at `/players/{uid}` can only be created, read, or updated by the verified authenticated user whose `request.auth.uid == uid`. `uid` and `createdAt` are immutable after creation. No PII (email, phone, address) is stored.
2. **Mission Progress Relational Gate**: A mission document at `/players/{uid}/missions/{missionId}` cannot exist unless the parent `/players/{uid}` document exists, and can only be read/written by the verified owner (`request.auth.uid == uid`). `uid` and `missionId` are immutable.
3. **Leaderboard Integrity**: A leaderboard entry at `/leaderboard/{entryId}` must belong to `request.auth.uid`, enforce bounded numeric ranges (`score` 0..10000000, `waveReached` 1..999, `accuracy` 0..100), and cannot be modified or deleted once created (immutable run record).
4. **Multiplayer Room Governance**: A room at `/rooms/{roomId}` must be created by an authenticated verified user (`hostUid == request.auth.uid`) in `'waiting'` status with `playerCount == 1`. Only the host can transition `status` (`waiting` -> `playing` -> `finished`) or update room settings; once `'finished'`, the room is terminally locked.
5. **Room Member Gate**: A member document at `/rooms/{roomId}/members/{uid}` requires the parent room `/rooms/{roomId}` to exist. A user can only create/update/delete their own member document (`uid == request.auth.uid`), and cannot join a `'finished'` room.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Player Profile**: `{ "uid": "victim-uid", "displayName": "Attacker", ... }` written to `/players/attacker-uid` -> MUST FAIL (`PERMISSION_DENIED`).
2. **Ghost Field Shadow Update on Player Profile**: `{ "uid": "u1", "displayName": "Valid", "isAdmin": true, ... }` -> MUST FAIL (`hasOnly` rejection).
3. **Unverified Email Write**: Authenticated user with `email_verified: false` attempts to create `/leaderboard/entry1` -> MUST FAIL.
4. **Client Timestamp Forgery**: `{ ..., "createdAt": "2020-01-01T00:00:00Z" }` instead of `serverTimestamp()` (`request.time`) -> MUST FAIL.
5. **Oversized String / Resource Poisoning**: `displayName` of 500 characters or `roomId` of 200 characters -> MUST FAIL.
6. **Leaderboard Score Tampering / Update**: Existing leaderboard entry updated with `{ "score": 9999999 }` -> MUST FAIL (leaderboard entries are immutable).
7. **Out-of-Bounds Leaderboard Metrics**: `{ ..., "accuracy": 250, "waveReached": -5 }` -> MUST FAIL.
8. **Orphaned Mission Creation**: Creating `/players/u1/missions/m1` when `/players/u1` does not exist -> MUST FAIL.
9. **Host Hijack on Room Update**: Non-host user attempts to change `hostUid` or `status` of `/rooms/room1` -> MUST FAIL.
10. **Terminal State Bypass on Finished Room**: Host attempts to change `/rooms/room1` from `status: "finished"` back to `status: "waiting"` -> MUST FAIL.
11. **Member Spoofing**: User `u1` attempts to create `/rooms/room1/members/u2` with `uid: "u2"` -> MUST FAIL.
12. **Blanket Unauthenticated List**: Unauthenticated client runs `list` on `/players` or `/rooms` -> MUST FAIL.
