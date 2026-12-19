# Data Flow

## 1. Anonymize (REST)

```
client ──POST /anonymize_unique (X-App-Id, X-Project-Id)──▶ AuthGuard
  AuthGuard: API key / JWT / OIDC → Principal
  TenantInterceptor: project membership → AsyncLocalStorage(projectId)
  AnonymizeService
    billing.assertWithinLimit()
    AppsRepository.findById(appId)         [project-scoped]
    RecognizerRegistry.recognizersForCurrentProject()
    NerCoordinator.analyze(text)           ──▶ LLM / Transformers / Presidio
                                             (strict failures abort)
    PiiEngine.anonymize(text, options)
      recognizers → pipeline → operators (replace/hash/encrypt/fake/mask)
    SessionsRepository.save()
      PiiVault.encrypt(anonymized_text, mappings) with AAD
        = projectId | sessionId | column
      INSERT sessions                      [project_id set]
  response: { id, text, anonymizedText, mappings, entities }
```

## 2. Deanonymize (REST)

```
client ──POST /deanonymize { id, text, includeHashed?, includeEncrypted? }──▶
  TenantInterceptor (membership)
  SessionsRepository.get(id)                [WHERE id AND project_id]
    PiiVault.decrypt per column              [AAD must match]
    legacy plaintext row → re-encrypt in place
  app binding: X-App-Id must equal session.appId (when both present)
  PiiEngine.deanonymize                     [exact-token, single pass]
```

## 3. Secure LLM gateway

```
client ──POST /proxy/chat { conversationId, text, system, appId }──▶
  TenantInterceptor
  conversationKey = projectId \0 appId \0 conversationId
  SessionStore.load(key)  [SQLite: AES-GCM codec, required]
  anonymize(text) and anonymize(system) with namespaced placeholders
  LlmGateway ──▶ upstream provider   (sanitized messages only)
  billing.record(...)
  restore(content)                    [exact tokens]
  tool calls:
    if tool ∈ TOOL_RESTORE_ALLOWLIST → restore arguments
    else → return placeholders, argumentsRestored=false
    audit decision (no sensitive values)

client ──POST /proxy/tool-result { conversationId, result, toolName }──▶
  mapStructured(result, anonymize, keys=true)
    strings, numbers, arrays, nested objects, object keys
  SessionStore.save(key)              [encrypted, bounded, TTL, CAS]
```

## 4. SDK embedding

```
PiiMiddleware.conversation(id)
  └─ ConversationAnonymizer
       SessionStore (InMemory | Sqlite)
       PiiEngine.anonymize(state-aware)
       StreamingDeanonymizer (holdback + exact-token restore)
```

## 5. File review (admin console)

```
browser file picker → ArrayBuffer in page memory
  → OCR / barcode / face detection (local assets, tesseract/ONNX)
  → redaction overlay / irreversible export
No document bytes are uploaded by this feature.
```

## 6. Fine-tuning

```
admin ──▶ API queue (finetune_jobs, project-scoped list/create)
       └─▶ child process: packages/sidecar/finetune.py
             dataset file → training → model dir
           logs/progress → SQLite
           model registered in finetuned_models
```

## 7. Telemetry

```
OTel SDK ──▶ collector ──▶ Grafana LGTM
Span attributes: counts, entity types, app id, latency.
Never: raw text, prompts, mappings, tokens, decrypted PII.
```

## 8. Persistence map

| Store | Content | Protection |
| --- | --- | --- |
| `sessions` table | anonymized text + mappings | AES-256-GCM via `PiiVault`, TTL, size bounds |
| `conversations` table (SDK) | accumulated mappings | AES-GCM codec required, TTL, bounds, CAS |
| `apps`, `settings`, `projects` | configuration | SQLite file ACL; tenant column |
| `audit_log` | actions and metadata | no original PII by convention |
| `usage_events` | token counts and cost | no text |
| `api_keys`, `refresh_tokens`, `password_reset_tokens` | hashes only | SHA-256 of high-entropy tokens |
| `users` | email, Argon2id hash | password hashes only |
| `finetune_jobs` / `finetuned_models` | dataset paths, logs | filesystem ACL |
| process env | master secrets | operator-managed / KMS |
