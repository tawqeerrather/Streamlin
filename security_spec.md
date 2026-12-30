# Streamline Firestore Security Specification

## 1. Data Invariants
- `users/{userId}` holds private creator email/PII. Only the authenticated owner with `request.auth.uid == userId` and `email_verified == true` can read, create, or update their profile. `uid` and `createdAt` are immutable after creation; `createdAt` and `updatedAt` must equal `request.time`.
- `socialConnections/{connectionId}` stores third-party OAuth `accessToken` and `refreshToken`. Browser clients are completely forbidden from reading or writing this collection (`allow read, write: if false`). Only the server-side Firebase Admin SDK accesses it.
- `videoAssets/{assetId}` is created, updated, and cleaned up strictly by the server-side upload handler. Authenticated owners can read (`get` / `list` scoped to `resource.data.userId == request.auth.uid`) their own asset metadata only.
- `publishJobs/{jobId}` is created and transitioned (`queued` -> `uploading` -> `published` | `failed`) strictly by the server-side publishing scheduler. Authenticated owners can read (`get` / `list` scoped to `resource.data.userId == request.auth.uid`) their own jobs only.
- `aiCaptions/{captionId}` is generated and persisted strictly by the server-side Gemini endpoint. Authenticated owners can read (`get` / `list` scoped to `resource.data.userId == request.auth.uid`) their own drafts only.

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated user read**: `GET /users/alice` with `auth = null` -> `PERMISSION_DENIED`.
2. **Cross-user PII read**: `GET /users/alice` with `auth.uid = 'bob'` -> `PERMISSION_DENIED`.
3. **Spoofed email claim**: `CREATE /users/alice` with `email = 'alice@example.com'`, `email_verified = false` -> `PERMISSION_DENIED`.
4. **Shadow field on user profile**: `CREATE /users/alice` with extra `isAdmin: true` -> `PERMISSION_DENIED`.
5. **Poisoned document ID**: `GET /users/a$b%c...` -> `PERMISSION_DENIED`.
6. **Direct client token read**: `GET /socialConnections/alice_youtube` as owner `alice` -> `PERMISSION_DENIED`.
7. **Direct client token write**: `SET /socialConnections/alice_youtube` as owner `alice` -> `PERMISSION_DENIED`.
8. **Blanket user list scrape**: `LIST /users` as `alice` -> `PERMISSION_DENIED`.
9. **Unscoped job list query**: `LIST /publishJobs` without `where('userId', '==', auth.uid)` -> `PERMISSION_DENIED`.
10. **Client status shortcutting**: `UPDATE /publishJobs/job1` setting `status: 'published'` as owner `alice` -> `PERMISSION_DENIED`.
11. **Direct client videoAsset spoof**: `CREATE /videoAssets/v1` as `alice` -> `PERMISSION_DENIED`.
12. **Mutated immutable uid/createdAt**: `UPDATE /users/alice` modifying `uid` or `createdAt` -> `PERMISSION_DENIED`.
