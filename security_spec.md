# Dhanlaxmi Kirana Store Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied (`allow read, write: if false`).
2. **RBAC Hierarchy**:
   - `owner`: Bootstrapped email (`abhinavgaikwad063@gmail.com` with `email_verified == true`) or active doc in `staff/{uid}` with `role == 'owner'`.
   - `manager`: Active doc in `staff/{uid}` with `role == 'manager'`.
   - `inventory_manager`: Active doc in `staff/{uid}` with `role == 'inventory_manager'` (may manage products, categories, brands, inventory, movements).
   - `order_manager`: Active doc in `staff/{uid}` with `role == 'order_manager'` (may manage orders, payments, refunds, customers).
   - `delivery_driver`: Active doc in `staff/{uid}` with `role == 'delivery_driver'` (least-privilege doorstep access: may read only orders assigned to them or unassigned `'Ready for Delivery'` orders, update delivery status & COD payment confirmation on those orders, and append audit logs; strictly denied from `/inventory`, `/inventory_movements`, `/customers`, `/refunds`, `/users`, `/staff` list, `/audit_logs` reads, and `/products` writes).
3. **PII Isolation**: `users`, `customers`, `addresses`, `carts`, `orders`, `order_items`, `payments`, `refunds`, `staff`, `audit_logs` are never publicly listable. Only the resource owner (`userId == request.auth.uid`) or authorized staff can read them.
4. **Immutable Audit & Movement Logs**: `audit_logs` and `inventory_movements` are append-only (no `update` or `delete` allowed, even by staff).
5. **Terminal Order Locking**: Once an order reaches `Delivered` or `Cancelled`, non-owner actors cannot alter its status.
6. **Temporal & Schema Integrity**: Every write validates field types, `.size()` bounds, ID regex (`^[a-zA-Z0-9_\-]+$`), exact allowed keys (`hasAll` + `hasOnly`), and `affectedKeys().hasOnly(...)` on updates.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Shadow Field Injection on User Profile**: Creating `/users/u1` with `{ uid: 'u1', displayName: 'A', role: 'owner', createdAt: now, updatedAt: now }` -> MUST FAIL (`hasOnly` rejects `role`).
2. **Email Spoofing Admin Bypass**: Request with `email: 'abhinavgaikwad063@gmail.com'` and `email_verified: false` reading `/staff/s1` -> MUST FAIL (`email_verified == true` enforced).
3. **Cross-User PII Read**: User `u2` reading `/addresses/addr_u1` belonging to `u1` -> MUST FAIL (`resource.data.userId == request.auth.uid`).
4. **Unscoped List Scraping on Orders**: Non-staff user running `list` on `/orders` without `where('userId', '==', uid)` -> MUST FAIL (`allow list` enforces `resource.data.userId == request.auth.uid || canManageOrders()`).
5. **Identity Spoofing on Address Create**: User `u2` creating `/addresses/a9` with `userId: 'u1'` -> MUST FAIL (`incoming().userId == request.auth.uid`).
6. **Resource Poisoning via Oversized ID**: Creating `/products/<200-char-id>` -> MUST FAIL (`isValidId` caps ID at 128 chars and alphanumeric/dash/underscore).
7. **Value Poisoning on Order Update**: Customer attempting to update `paymentStatus` or `grandTotal` on `/orders/o1` -> MUST FAIL (customers cannot change price/payment fields).
8. **Role Escalation via Staff Self-Write**: Non-owner user writing `/staff/{ownUid}` with `role: 'owner'` -> MUST FAIL (only `isOwner()` writes `/staff`).
9. **Audit Log Tampering**: Staff attempting to `update` or `delete` `/audit_logs/log1` -> MUST FAIL (`allow update, delete: if false`).
10. **Negative Price / Stock Poisoning**: Inventory manager creating `/products/p1` with `sellingPrice: -50` or `mrp: -10` -> MUST FAIL (`sellingPrice >= 0 && mrp >= 0`).
11. **Terminal Order State Modification**: Order manager attempting to revert a `Delivered` order back to `Processing` -> MUST FAIL (terminal state lock; only owner override allowed).
12. **Client-Forged CreatedAt Mutation**: Updating `/addresses/a1` while mutating `createdAt` or `userId` -> MUST FAIL (immortal fields must equal `existing()`).
