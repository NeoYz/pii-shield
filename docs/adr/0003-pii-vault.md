# ADR-0003: PII vault format, key derivation and rotation

- **Status:** accepted
- **Context:** reversible mappings and original text were stored in plaintext, and
  ciphertext was not bound to its record.
- **Decision:**
  - AES-256-GCM (Node crypto, no custom primitives).
  - Per-tenant key = HKDF-SHA256(master key, salt=projectId, info=`pii-shield-vault-dek-v1`).
  - Token: `psv1.<keyId>.<base64url(nonce|tag|ciphertext)>`,
    `keyId = sha256(masterKey)[0..16) hex`.
  - AAD: `pii-vault|psv1|projectId|recordId|field`.
  - Rotation: the current key encrypts; old master keys are accepted for decryption by
    key id. Legacy plaintext rows are re-encrypted on read.
- **Consequences:** stolen DB files, cross-tenant record swaps and field swaps fail
  authentication. Key material must be backed up; losing all keys loses mappings.
