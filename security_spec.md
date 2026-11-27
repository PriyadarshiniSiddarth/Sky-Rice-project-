# SkyRice Firestore Security Specification

## 1. Data Invariants
1. **Owner Isolation**: Every chamber, variety, growth record, sensor reading, environmental target, actuator status, irrigation log, nutrient log, crop image report, AI recommendation, alert, and ESP32 device document must carry an immutable `ownerId` matching `request.auth.uid`.
2. **Verified Identity**: Write and read operations require a verified Google account (`request.auth.token.email_verified == true`).
3. **Role Protection**: Standard operators cannot self-assign `role: "admin"` during user profile creation or profile updates.
4. **Terminal State Protection**: Dismissed or Executed AI recommendations cannot be silently reverted by standard users; acknowledged alerts remain traceable.
5. **Bounded Payloads**: Every string field enforces strict `.size()` upper bounds, and document IDs match `^[a-zA-Z0-9_-]+$`.

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read**: `get(/cultivation_chambers/chamber_1)` with `auth == null`.
2. **Unverified Email Write**: `create(/cultivation_chambers/chamber_1)` with `email_verified: false`.
3. **Identity Spoofing on Create**: `create(/cultivation_chambers/chamber_1)` with `ownerId: "victim_uid"` while authenticated as `"attacker_uid"`.
4. **Self-Assigned Admin Role**: `create(/users/attacker_uid)` with `role: "admin"` from non-admin email.
5. **Shadow Field Injection**: `create(/sensor_readings/r1)` with extra ghost field `isSystemVerified: true`.
6. **Owner Reassignment on Update**: `update(/cultivation_chambers/chamber_1)` changing `ownerId` to `"other_uid"`.
7. **PII Cross-User Read**: `get(/users/victim_uid)` authenticated as `"attacker_uid"`.
8. **Blanket List Scraping**: `list(/sensor_readings)` without `where("ownerId", "==", auth.uid)`.
9. **ID Poisoning**: `create(/device_registry/../../../etc/passwd)` or 500-char document ID.
10. **String Resource Exhaustion**: `create(/alerts/a1)` with a 50,000-character `message` string.
11. **Invalid Enum Poisoning**: `create(/cultivation_chambers/c1)` with `controlMode: "BYPASS_SAFETY"`.
12. **Type Poisoning on Update**: `update(/actuator_status/a1)` setting `ledIntensity: "MAX_OVERDRIVE"` instead of a bounded number.
