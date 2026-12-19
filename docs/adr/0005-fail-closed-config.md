# ADR-0005: Fail-closed production configuration

- **Status:** accepted
- **Context:** defaults were optimized for local development (auth off, weak secrets,
  trust all proxies), and nothing prevented them from reaching production.
- **Decision:** an explicit environment (`PII_SHIELD_ENV`, else `NODE_ENV`) selects
  behavior. In `production`, startup throws unless: auth is enabled, JWT/vault secrets are
  strong and non-default, PQC keys are persistent (or the AES backend is chosen), session
  TTL is bounded, proxy trust is explicit and limited, CORS is explicit HTTPS, cookies are
  `Secure`, a bootstrap token exists, and external PII processing is explicitly approved.
  Development keeps convenient defaults.
- **Consequences:** some existing deployments must set new variables before upgrading;
  the failure message lists every problem at once.
