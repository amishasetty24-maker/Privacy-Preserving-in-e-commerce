# Security Specification & Payload-First TDD (`firestore.rules`)

## 1. Data Invariants
1. **Default-Deny Safety Net**: Every path not explicitly matched is denied (`match /{document=**} { allow read, write: if false; }`).
2. **Verified Identity**: All writes require `request.auth != null && request.auth.token.email_verified == true`.
3. **No Self-Assigned Admin Privileges**: A user creating `/users/{userId}` MUST have `userId == request.auth.uid`, `data.uid == request.auth.uid`, and `data.role == 'customer'`. Only an existing admin (`isAdmin()`) can create `/admins/{adminId}` or promote a user role.
4. **PII Isolation**: Email addresses live strictly under `/users/{userId}/private/profile` (owner or admin read/write only) and never leak via blanket `isSignedIn()` reads.
5. **Order Lifecycle Integrity**:
   - Customers can only create `/ecommerce_orders/{orderId}` for themselves (`uid == request.auth.uid`) in initial state `status == 'ORDER_PLACED'` and `paymentStatus == 'PENDING'`, with `createdAt == request.time` and `updatedAt == request.time`.
   - Customers can only advance their own order from `ORDER_PLACED` + `PENDING` to `PAYMENT_CONFIRMED` + `PAID` using `affectedKeys().hasOnly(['status', 'paymentStatus', 'updatedAt'])`.
   - Terminal status `DELIVERED` is locked against non-admin mutations.
   - `orderId`, `uid`, and `createdAt` are immutable after creation.
6. **Phishing Scan Immutability**: `/phishing_analyses/{analysisId}` summaries can only be created for `uid == request.auth.uid` with `createdAt == request.time`, and cannot be tampered with afterward by non-admins.
7. **Trusted Senders RBAC**: `/trusted_senders/{senderId}` is readable by verified signed-in users, and writable strictly by `isAdmin()`.
8. **Query Isolation (`allow list`)**: List queries on `/ecommerce_orders` and `/phishing_analyses` explicitly enforce `resource.data.uid == request.auth.uid || isAdmin()` without calling `get()` or `exists()`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on User Create**: `{ uid: "<uid>", displayName: "Alice", role: "customer", isAdmin: true, createdAt: "<serverTime>", updatedAt: "<serverTime>" }` -> Rejected by `hasOnly(...)`.
2. **Self-Role Escalation on User Create**: `{ uid: "<uid>", displayName: "Mallory", role: "admin", createdAt: "<serverTime>", updatedAt: "<serverTime>" }` -> Rejected by `data.role == 'customer'`.
3. **Cross-User Profile Read/Write**: Signed-in user `uidA` attempts `get` or `set` on `/users/uidB/private/profile` -> Rejected by `isOwner(userId)`.
4. **Admin Grant Forgery**: Non-admin `uidA` writes `/admins/uidA` -> Rejected by `isAdmin()`.
5. **Unverified Email Spoof**: Signed-in user with `email: "amishasetty24@gmail.com"` and `email_verified: false` attempts admin write -> Rejected by `email_verified == true`.
6. **Order Identity Spoofing**: `uidA` creates `/ecommerce_orders/ORD-1` with `uid: "uidB"` -> Rejected by `data.uid == request.auth.uid`.
7. **Pre-Marked Paid Order Creation**: `uidA` creates `/ecommerce_orders/ORD-2` with `status: "DELIVERED"`, `paymentStatus: "PAID"` -> Rejected by initial state guard.
8. **Order Total Tampering on Payment Update**: `uidA` updates `ORD-1` changing `totalAmount` alongside `paymentStatus` -> Rejected by `affectedKeys().hasOnly(['status', 'paymentStatus', 'updatedAt'])`.
9. **Terminal Order Mutation**: `uidA` updates a `DELIVERED` order back to `ORDER_PLACED` -> Rejected by terminal lock (`existing().status != 'DELIVERED'`).
10. **ID Poisoning**: Document ID contains `/` or > 128 chars or invalid characters (`../hack`) -> Rejected by `isValidId()`.
11. **Client Timestamp Spoofing**: Payload supplies `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> Rejected by `data.createdAt == request.time`.
12. **Blanket Collection Scraping**: `uidA` issues unbounded `list` query on `/ecommerce_orders` or `/phishing_analyses` without `where('uid', '==', uidA)` -> Rejected by `allow list: if isSignedIn() && (resource.data.uid == request.auth.uid || isAdmin())`.
