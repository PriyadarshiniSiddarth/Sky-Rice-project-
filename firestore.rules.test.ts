/**
 * SkyRice Security Rules Verification Harness (Dirty Dozen Specification)
 * Validates identity, integrity, ownership isolation, and schema constraints
 * across all 13 SkyRice Firestore collections.
 */

export const DIRTY_DOZEN_PAYLOADS = [
  { name: 'Unauthenticated read', collection: 'cultivation_chambers', op: 'get', auth: null },
  { name: 'Unverified email write', collection: 'cultivation_chambers', op: 'create', auth: { uid: 'u1', email_verified: false } },
  { name: 'Owner spoofing on create', collection: 'cultivation_chambers', op: 'create', payload: { ownerId: 'victim' }, auth: { uid: 'attacker', email_verified: true } },
  { name: 'Self-assigned admin role', collection: 'users', op: 'create', payload: { uid: 'attacker', role: 'admin' }, auth: { uid: 'attacker', email_verified: true } },
  { name: 'Shadow ghost field injection', collection: 'sensor_readings', op: 'create', payload: { isSystemVerified: true }, auth: { uid: 'u1', email_verified: true } },
  { name: 'Owner reassignment update', collection: 'cultivation_chambers', op: 'update', payload: { ownerId: 'other' }, auth: { uid: 'u1', email_verified: true } },
  { name: 'Cross-user PII get', collection: 'users', docId: 'victim', op: 'get', auth: { uid: 'attacker', email_verified: true } },
  { name: 'Unfiltered collection list', collection: 'sensor_readings', op: 'list', auth: { uid: 'attacker', email_verified: true } },
  { name: 'Document ID poisoning', collection: 'device_registry', docId: 'invalid/id$poison', op: 'create', auth: { uid: 'u1', email_verified: true } },
  { name: 'Oversized string payload', collection: 'alerts', op: 'create', payload: { message: 'x'.repeat(2000) }, auth: { uid: 'u1', email_verified: true } },
  { name: 'Invalid controlMode enum', collection: 'cultivation_chambers', op: 'create', payload: { controlMode: 'UNSAFE' }, auth: { uid: 'u1', email_verified: true } },
  { name: 'Type poisoning on actuator update', collection: 'actuator_status', op: 'update', payload: { ledIntensity: 'OVERDRIVE' }, auth: { uid: 'u1', email_verified: true } },
] as const;
