export type Strategy =
  'replace' | 'hash' | 'encrypt' | 'fake' | 'mask' | 'redact';

export const STRATEGIES: Strategy[] = [
  'replace',
  'hash',
  'encrypt',
  'fake',
  'mask',
  'redact',
];

export type AppEnvironment = 'development' | 'staging' | 'production';
export type AppStatus = 'draft' | 'active' | 'disabled' | 'archived';
export type AppType =
  | 'general'
  | 'customer-support'
  | 'hr'
  | 'healthcare'
  | 'financial'
  | 'legal'
  | 'developer'
  | 'custom';

export interface AppSettings {
  languages: string[];
  allowedModels: string[];
  defaultModel?: string;
  streamingEnabled: boolean;
  structuredOutputs: boolean;
  toolCalling: boolean;
  restoreEnabled: boolean;
  requestTimeoutMs?: number;
  maxOutputTokens?: number;
  retentionSeconds?: number;
  loggingEnabled: boolean;
}

export interface AppRecord {
  appId: string;
  appName: string;
  config: Record<string, Strategy>;
  allowList: string[];
  entityTypeAllowList: string[];
  entityKeywordAllowList: Record<string, string[]>;
  nerBackends: string[];
  createdAt: string;
  slug: string;
  description: string;
  appType: AppType;
  environment: AppEnvironment;
  status: AppStatus;
  tags: string[];
  createdBy: string;
  updatedBy: string;
  updatedAt: string;
  configVersion: number;
  settings: AppSettings;
}

export interface AppListResponse {
  items: AppRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ApplicationTemplate {
  id: string;
  version: number;
  name: string;
  description: string;
  appType: AppType;
  strategies: Record<string, Strategy>;
  suggestedPolicyActions: Record<string, string>;
  enforcementMode: 'standard' | 'strict';
  retentionSeconds: number;
  detectorRequirements: {
    nerBackends: string[];
    minimumDetectionCoverage?: number;
  };
  restorationRestrictions: { restoreEnabled: boolean };
}

export interface AppConfigVersion {
  id: string;
  appId: string;
  version: number;
  status: string;
  document: Record<string, unknown>;
  comment: string;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
}

export interface AppMetrics {
  available: boolean;
  source: string;
  since: string;
  usageEvents: number;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  byEndpoint: Array<{ endpoint: string; events: number; tokens: number }>;
  auditEvents: number;
  byAuditAction: Array<{ action: string; count: number }>;
  unavailable: string[];
}

export interface EffectivePolicyResponse {
  appId: string;
  effective: Record<string, unknown>;
  layers: Array<{
    scope: string;
    scopeId: string;
    version: number | null;
    document: Record<string, unknown>;
  }>;
  lockedFields: string[];
  conflicts: Array<{ field: string; scopes: string[] }>;
}

export interface EffectiveAppConfig {
  appId: string;
  appName: string;
  slug: string;
  environment: AppEnvironment;
  status: AppStatus;
  configurationVersion: number;
  configuration: Record<string, unknown>;
  detectors: Array<{
    id: string;
    configured: boolean;
    available: boolean;
    verified: boolean;
    state: string;
  }>;
  detectorReadiness: 'ready' | 'degraded' | 'unverified' | 'unavailable';
  policy: Record<string, unknown>;
  models: {
    allowedModels: string[];
    defaultModel: string | null;
    catalog: string;
    note: string;
  };
  settings: AppSettings;
}

export interface NerBackendStatus {
  id: 'llm' | 'transformers' | 'presidio';
  enabled: boolean;
}

export interface NerBackendsResponse {
  backends: NerBackendStatus[];
  defaults: string[];
}

export interface NerModelOption {
  id: string;
  label: string;
  language: string;
  note: string;
}

export interface NerModelsResponse {
  current: string;
  default: string;
  catalog: NerModelOption[];
}

export type FinetuneStatus =
  'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface FinetuneJob {
  id: string;
  baseModel: string;
  outputName: string;
  status: FinetuneStatus;
  dataset: string;
  hyperparameters: {
    epochs: number;
    batchSize: number;
    learningRate: number;
    maxLength: number;
  };
  progress: number;
  logs: string;
  artifactPath: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface FinetunedModel {
  id: string;
  name: string;
  baseModel: string;
  modelId: string;
  path: string;
  jobId: string | null;
  createdAt: string;
}

export interface DetectedEntity {
  entityType: string;
  start: number;
  end: number;
  score: number;
  text: string;
  recognizer?: string;
  detectorCategory?: 'pattern' | 'statistical' | 'ner' | 'external';
  model?: string;
  revision?: string;
  sources?: Array<{
    recognizer: string;
    score: number;
    model?: string;
    revision?: string;
  }>;
}

export interface AnonymizeResponse {
  id: string;
  text: string;
  anonymizedText: string;
  entityMapping: Record<string, string>;
  hashMapping: Record<string, string>;
  encryptMapping: Record<string, string>;
  entities: DetectedEntity[];
}

export interface DeanonymizeResponse {
  id: string;
  text: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  action: string;
  appId: string;
  appName: string;
  details: string;
  actor: string;
}

export interface StatsResponse {
  apps: number;
  sessions: number;
  supportedEntities: number;
  strategiesConfigured: number;
  recentAudit: AuditEntry[];
}

export interface CustomPattern {
  name?: string;
  regex: string;
  score?: number;
}

export interface CustomRecognizer {
  id: string;
  name: string;
  entityType: string;
  patterns: CustomPattern[];
  context: string[];
  contextScore: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecognizerView {
  key: string;
  name: string;
  entityType: string;
  source: 'default' | 'custom';
  enabled: boolean;
  overridden: boolean;
  context: string[];
  contextScore: number;
  patterns: Array<{ name: string; regex: string; score: number }>;
}

export interface MeResponse {
  authEnabled: boolean;
  subject: string | null;
  name: string;
  kind: 'anonymous' | 'user' | 'admin' | 'platform-admin' | 'service';
  roles: string[];
  isUser: boolean;
  isAdmin: boolean;
  isPlatformAdmin: boolean;
  expiresAt: number | null;
}

export type UserRole = 'platform-admin' | 'admin' | 'user';
export type UserStatus = 'active' | 'invited' | 'disabled';

export interface AuthStatus {
  authEnabled: boolean;
  hasUsers: boolean;
  signupAllowed: boolean;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  imageUrl: string;
  emailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface AuthSession {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
  user: AuthUser;
}

export interface BillingPlan {
  id: string;
  name: string;
  description: string;
  includedTokens: number;
  pricePerMillionTokens: number;
  highlight?: boolean;
}

export interface BillingSubscription {
  planId: string;
  status: string;
  startedAt: string;
  updatedAt: string;
  monthlyLimitTokens: number;
}

export interface UsageEvent {
  id: string;
  appId: string;
  endpoint: string;
  provider: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  createdAt: string;
}

export interface UsageSummary {
  periodStart: string;
  totalTokens: number;
  billableTokens: number;
  estimatedCostUsd: number;
  includedTokens: number;
  includedRemaining: number;
  eventCount: number;
  byEndpoint: Array<{ key: string; tokens: number; events: number }>;
  byApp: Array<{ key: string; tokens: number; events: number }>;
}

export interface BillingOverview {
  plan: BillingPlan;
  plans: BillingPlan[];
  subscription: BillingSubscription;
  usage: UsageSummary;
  currency: string;
}

export interface Project {
  id: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
}

export type ProjectRole = 'owner' | 'admin' | 'member';

export interface ProjectMember {
  projectId: string;
  userId: string;
  role: ProjectRole;
  createdAt: string;
  name: string;
  email: string;
}

export type ApiKeyRole = 'user' | 'admin' | 'platform-admin';

export interface ApiKeyRecord {
  id: string;
  name: string;
  prefix: string;
  role: ApiKeyRole;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

export interface OidcConfig {
  enabled: boolean;
  issuer?: string;
  clientId?: string;
  authorizationEndpoint?: string;
  scopes?: string;
  redirectUri?: string;
}

export interface Invitation {
  id: string;
  email: string;
  role: UserRole;
  invitedBy: string;
  expiresAt: number;
  acceptedAt: string | null;
  createdAt: string;
}

export interface PolicyVersion {
  id: string;
  scopeType: 'platform' | 'project' | 'application' | 'request';
  scopeId: string;
  projectId: string;
  version: number;
  status: 'draft' | 'published' | 'superseded';
  document: Record<string, unknown>;
  createdBy: string;
  createdAt: string;
  publishedAt: string | null;
}

export interface PolicyDecision {
  index: number;
  entityType: string;
  decision:
    'allow' | 'redact' | 'tokenize' | 'block' | 'quarantine' | 'transform';
  strategy?: string;
  reason: string;
}

export interface PolicySimulation {
  blocked: boolean;
  quarantined: boolean;
  transformed: number;
  allowed: number;
  decisions: PolicyDecision[];
}

export interface PolicyChange {
  path: string;
  kind: 'added' | 'removed' | 'changed';
  from?: unknown;
  to?: unknown;
}

export interface PolicyDiff {
  from: number;
  to: number;
  changes: PolicyChange[];
}
