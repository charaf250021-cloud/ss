# Security Specification — Midar Social Platform

## 1. Data Invariants
1. **Identity Integrity**: Every user-created resource (`users_public`, `users_private`, `posts`, `likes`, `comments`, `follows`, `bookmarks`, `messages`, `calls`, `candidates`) must bind its author/owner UID strictly to `request.auth.uid`, and require `request.auth.token.email_verified == true`.
2. **PII Isolation**: User email addresses are stored exclusively in `/users_private/{userId}` and are strictly readable and writable only by `request.auth.uid == userId`. `/users_public/{userId}` never stores PII.
3. **Immutability & Temporal Integrity**: `uid`, `authorId`, `createdAt`, `postId`, `conversationId`, `senderId`, `followerId`, `followingId`, `callerId`, `calleeId`, and `callId` are immutable after creation; `createdAt` must equal `request.time` on create, and `updatedAt` must equal `request.time` on update.
4. **Relational Sync & Atomicity**: Subcollection items (`likes`, `comments`, `messages`, `candidates`) require the parent document to exist (`exists()` / `get()`), and post like/unlike mutations enforce atomic sync with `/posts/{postId}/likes/{userId}` via `existsAfter()`.
5. **Strict Schema & Bounds**: Every document enforces exact `hasAll` + `hasOnly` key sets on creation, `affectedKeys().hasOnly(...)` on update, string length bounds, and regex checks (`^[a-zA-Z0-9_]+$` for usernames, `^[a-zA-Z0-9_\-]+$` for IDs).
6. **Participant Scoping for Messaging & Calling**: Conversations, direct messages (including voice attachments and authorized participant deletion), and WebRTC call sessions (`/calls/{callId}` + `/candidates/{candidateId}`) are strictly accessible only to the two participating users (`participantIds`), blocked if either user blocked the other, and terminal call states (`ended`, `declined`, `missed`) are locked against reopening.
7. **Founder RBAC & Anti-Escalation**: Only the bootstrapped verified founder email (`charaf250021@gmail.com` with `email_verified == true`) may edit other users' profiles, grant/revoke `isVerified`, or delete accounts/moderation targets. Standard members are blocked from setting `isVerified: true` or `role: "founder"`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Identity Spoofing on Post Create**: Authenticated user A submits a post with `authorId: "user_B"`. Expected: `PERMISSION_DENIED`.
2. **Unverified Email Bypass**: User with `email_verified: false` attempts to create a post or send a message. Expected: `PERMISSION_DENIED`.
3. **Privilege Escalation / Verification Spoofing**: Non-founder user creates or updates `users_public` with `isVerified: true`, `role: "founder"`, or extra admin field. Expected: `PERMISSION_DENIED`.
4. **PII Leak Attempt**: User A calls `get` on `/users_private/user_B`. Expected: `PERMISSION_DENIED`.
5. **Path ID Poisoning**: Attacker creates `/posts/<1500-char-invalid-id>` or `/posts/bad$id`. Expected: `PERMISSION_DENIED`.
6. **Denial-of-Wallet Oversized String**: User submits post `content` with 1,500 characters (limit 1,000). Expected: `PERMISSION_DENIED`.
7. **Unauthorized Account / Post Edit**: Non-founder User B attempts to edit User A's profile/post or delete User A's account. Expected: `PERMISSION_DENIED`.
8. **Fake Like Count Inflation**: User A updates `likesCount` by `+100` instead of `+1` or without creating `/likes/{uid}`. Expected: `PERMISSION_DENIED`.
9. **Timestamp Backdating**: User creates a post with `createdAt` set to a client-chosen past date instead of `request.time`. Expected: `PERMISSION_DENIED`.
10. **DM Eavesdropping**: User C (not in `participantIds`) attempts to read or list `/conversations/{convId}/messages`. Expected: `PERMISSION_DENIED`.
11. **Conversation Participant Flooding**: User attempts to create a conversation with 3+ participants or duplicate UIDs in `participantIds`. Expected: `PERMISSION_DENIED`.
12. **Self-Follow or Impersonated Follow**: User A creates `/follows/user_B_user_A` pretending User B followed User A, or follows themselves. Expected: `PERMISSION_DENIED`.
