import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Save,
  Server,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { Badge, Button, Card, Field, PageHeader } from '../../components/ui';
import { Input } from '../../components/ui/input';
import { useToast } from '../../components/custom/toast';
import { api, errorMessage, getSettings, saveSettings } from '../../lib/api';
import { MeResponse, NerModelsResponse } from '../../lib/types';
import { useApi } from '../../hooks/use-api';
import { usePlatform } from '../../hooks/use-platform';
import { ApiKeysCard } from './api-keys-card';
import { LockedFeatureGuard } from '../../components/custom/locked-feature-guard';
import { PlatformAppearance, PlatformPlan } from '../../lib/platform-types';

const METHOD_STYLES: Record<string, string> = {
  GET: 'bg-sky-500/15 text-accent-11',
  POST: 'bg-emerald-500/15 text-emerald-300',
  PUT: 'bg-amber-500/15 text-warning-11',
  DELETE: 'bg-rose-500/15 text-rose-300',
};

const ENDPOINTS: Array<[string, string, string]> = [
  ['GET', '/health', 'Liveness probe (public)'],
  ['GET', '/me', 'Caller identity and roles'],
  ['GET', '/supported-entities', 'Detectable entity types'],
  ['GET', '/ner-backends', 'Async NER backend availability'],
  ['GET', '/ner-models', 'Transformer NER model + catalog'],
  ['POST', '/ner-models', 'Select the transformer NER model'],
  ['DELETE', '/ner-models', 'Reset the model to its default'],
  ['GET', '/stats', 'Dashboard counters'],
  ['GET', '/platform', 'Edition, plan and branding'],
  ['POST', '/platform/appearance', 'Update white-label appearance'],
  ['POST', '/platform/plan', 'Update plan flags'],
  ['POST', '/anonymize_unique', 'Detect, anonymize, create session'],
  ['POST', '/deanonymize', 'Restore PII from a session'],
  ['POST', '/detect', 'Detection only (no session)'],
  ['GET', '/apps', 'List applications'],
  ['POST', '/apps', 'Register application'],
  ['GET', '/apps/:id', 'Application detail'],
  ['POST', '/apps/:id/config', 'Per-entity strategy'],
  ['DELETE', '/apps/:id', 'Delete application'],
  ['POST', '/apps/:id/allow-list', 'Set allow-list'],
  ['POST', '/apps/:id/entity-type-allow-list', 'Set type allow-list'],
  ['POST', '/apps/:id/entity-keyword-allow-list', 'Set keyword allow-list'],
  ['GET', '/recognizers', 'Global recognizers + overrides'],
  ['POST', '/recognizers/:name', 'Override a recognizer'],
  ['DELETE', '/recognizers/:name', 'Reset a recognizer override'],
  ['GET', '/custom-recognizers', 'Runtime regex recognizers'],
  ['POST', '/custom-recognizers', 'Create a recognizer'],
  ['GET', '/audit-log', 'Audit entries'],
  ['GET', '/finetune/jobs', 'Fine-tuning jobs'],
  ['POST', '/finetune/jobs', 'Start a fine-tuning job'],
  ['GET', '/finetune/models', 'Fine-tuned model registry'],
  ['GET', '/billing', 'Plan and usage summary'],
  ['GET', '/billing/usage', 'Recent metered usage'],
  ['POST', '/billing/subscription', 'Change the billing plan'],
];

export default function SettingsPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const initial = getSettings();
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<
    { ok: true; me: MeResponse } | { ok: false; error: string } | null
  >(null);

  const platformApi = usePlatform();
  const meApi = useApi<MeResponse>('/me');
  const isPlatformAdmin = meApi.data?.isPlatformAdmin ?? false;
  const appearanceAvailable = Boolean(
    platformApi.data?.features.customAppearance,
  );
  const appearanceUnlocked = appearanceAvailable && isPlatformAdmin;
  const [appearance, setAppearance] = useState<PlatformAppearance>({
    websiteName: '',
    primaryColor: '#6e41e2',
    logoIconUrl: '',
    fullLogoUrl: '',
    favIconUrl: '',
  });
  const [plan, setPlan] = useState<PlatformPlan>({
    customAppearanceEnabled: false,
  });
  const [savingAppearance, setSavingAppearance] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [deployment, setDeployment] = useState({
    defaultLanguage: 'en',
    currency: 'USD',
    regionPack: 'generic',
  });
  const [savingDeployment, setSavingDeployment] = useState(false);

  useEffect(() => {
    if (!platformApi.data) return;
    setAppearance(platformApi.data.appearance);
    setPlan(platformApi.data.plan);
    setDeployment(platformApi.data.settings);
  }, [platformApi.data]);

  const edition = platformApi.data?.edition ?? 'ce';
  const editionLabel = t(EDITION_LABELS[edition] ?? edition);

  const saveAppearance = async () => {
    setSavingAppearance(true);
    try {
      await api('/platform/appearance', { method: 'POST', body: appearance });
      toast(t('Appearance updated'), 'success');
      platformApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingAppearance(false);
    }
  };

  const savePlan = async () => {
    setSavingPlan(true);
    try {
      await api('/platform/plan', { method: 'POST', body: plan });
      toast(t('Plan updated'), 'success');
      platformApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingPlan(false);
    }
  };

  const saveDeployment = async () => {
    setSavingDeployment(true);
    try {
      await api('/platform/settings', { method: 'POST', body: deployment });
      toast(t('Deployment settings updated'), 'success');
      platformApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingDeployment(false);
    }
  };

  const applyPreset = async (presetId: string) => {
    setSavingDeployment(true);
    try {
      await api(`/platform/presets/${presetId}`, { method: 'POST' });
      toast(t('Preset applied'), 'success');
      platformApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingDeployment(false);
    }
  };

  const modelsApi = useApi<NerModelsResponse>('/ner-models');
  const [model, setModel] = useState('');
  const [savingModel, setSavingModel] = useState(false);

  useEffect(() => {
    if (modelsApi.data?.current) setModel(modelsApi.data.current);
  }, [modelsApi.data?.current]);

  const save = () => {
    saveSettings({
      baseUrl: baseUrl.trim().replace(/\/$/, ''),
      apiKey: apiKey.trim(),
    });
    toast(t('Settings saved'), 'success');
  };

  const test = async () => {
    saveSettings({
      baseUrl: baseUrl.trim().replace(/\/$/, ''),
      apiKey: apiKey.trim(),
    });
    setTesting(true);
    setTestResult(null);
    try {
      await api('/health');
      const me = await api<MeResponse>('/me');
      setTestResult({ ok: true, me });
      toast(t('Connection successful'), 'success');
    } catch (cause) {
      setTestResult({ ok: false, error: errorMessage(cause) });
      toast(t('Connection failed'), 'error');
    } finally {
      setTesting(false);
    }
  };

  const saveModel = async () => {
    if (!model.trim()) return;
    setSavingModel(true);
    try {
      await api('/ner-models', {
        method: 'POST',
        body: { model: model.trim() },
      });
      toast(t('NER model updated'), 'success');
      modelsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingModel(false);
    }
  };

  const resetModel = async () => {
    setSavingModel(true);
    try {
      await api('/ner-models', { method: 'DELETE' });
      toast(t('NER model reset to default'), 'success');
      modelsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSavingModel(false);
    }
  };

  const selectedModel = modelsApi.data?.catalog.find(
    (option) => option.id === model,
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Settings')}
        subtitle={t(
          'Where this console finds the API and how it authenticates.',
        )}
      />

      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Card
          title={t('API connection')}
          subtitle={t("Stored in this browser's local storage.")}
        >
          <div className="flex flex-col gap-4">
            <Field
              label={t('API base URL')}
              hint={t('The NestJS API origin, e.g. http://localhost:8000.')}
            >
              <Input
                value={baseUrl}
                onChange={(event) => setBaseUrl(event.target.value)}
                placeholder={t('http://localhost:8000')}
              />
            </Field>
            <Field
              label={t('API key or access token')}
              hint={t(
                'An opaque API key is sent as X-API-Key; a JWT (OIDC access token) as Authorization: Bearer.',
              )}
            >
              <div className="relative flex items-center">
                <Input
                  className="pr-10"
                  type={showKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(event) => setApiKey(event.target.value)}
                  placeholder={t('Optional API key or OIDC token')}
                />
                <button
                  type="button"
                  className="absolute right-1 grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
                  onClick={() => setShowKey((value) => !value)}
                  aria-label={showKey ? t('Hide key') : t('Show key')}
                >
                  {showKey ? (
                    <EyeOff className="size-4" />
                  ) : (
                    <Eye className="size-4" />
                  )}
                </button>
              </div>
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                icon={<Save className="size-4" />}
                onClick={save}
              >
                {t('Save')}
              </Button>
              <Button
                icon={<Server className="size-4" />}
                loading={testing}
                onClick={test}
              >
                {t('Test connection')}
              </Button>
            </div>

            {testResult && (
              <div
                className={
                  testResult.ok
                    ? 'flex items-start gap-2.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-3 text-sm text-success-11'
                    : 'flex items-start gap-2.5 rounded-lg border border-destructive/35 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11'
                }
              >
                {testResult.ok ? (
                  <>
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0" />
                    <div>
                      {t(
                        'Connected as {{name}} ({{kind}}) · auth {{auth}} · roles {{roles}}',
                        {
                          name: testResult.me.name,
                          kind: testResult.me.kind,
                          auth: testResult.me.authEnabled
                            ? t('enabled')
                            : t('disabled'),
                          roles: testResult.me.roles.join(', ') || t('none'),
                        },
                      )}
                      {testResult.me.expiresAt
                        ? ` · ${t('expires')} ${new Date(testResult.me.expiresAt * 1000).toLocaleString()}`
                        : ''}
                    </div>
                  </>
                ) : (
                  <>
                    <XCircle className="mt-0.5 size-4 shrink-0" />
                    <div>{testResult.error}</div>
                  </>
                )}
              </div>
            )}
          </div>
        </Card>

        <Card
          title={t('Authentication')}
          subtitle={t('Optional API-key or OIDC protection on the API.')}
        >
          <div className="flex flex-col gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 size-4.5 shrink-0 text-primary" />
              <div>
                <strong className="text-sm">{t('Open by default')}</strong>
                <p className="text-xs text-muted-foreground">
                  {t(
                    "With AUTH_ENABLED=false every caller gets user and admin access. Enable it in the API's .env and set API_KEY_USER / API_KEY_ADMIN, or configure OIDC with OIDC_ISSUER_URL and OIDC_AUDIENCE.",
                  )}
                </p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Server className="mt-0.5 size-4.5 shrink-0 text-primary" />
              <div>
                <strong className="text-sm">{t('Send as')}</strong>
                <p className="text-xs text-muted-foreground">
                  <code className="font-mono">X-API-Key: &lt;key&gt;</code> or{' '}
                  <code className="font-mono">
                    Authorization: Bearer &lt;key-or-jwt&gt;
                  </code>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="success">{t('user')}</Badge>
              <span className="text-xs text-muted-foreground">
                {t('anonymize · deanonymize · read apps')}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">{t('admin')}</Badge>
              <span className="text-xs text-muted-foreground">
                {t('manage apps · allow-lists · audit log')}
              </span>
            </div>
          </div>
        </Card>

        <Card
          title={t('Transformer NER model')}
          subtitle={t(
            'Model used by the in-process ONNX backend (Transformers.js).',
          )}
        >
          <div className="flex flex-col gap-4">
            <Field
              label={t('Hugging Face model id')}
              hint={t(
                'A token-classification model with ONNX weights (or one Transformers.js can convert).',
              )}
            >
              <Input
                list="ner-model-catalog"
                value={model}
                onChange={(event) => setModel(event.target.value)}
                placeholder={t('Xenova/bert-base-NER')}
              />
              <datalist id="ner-model-catalog">
                {(modelsApi.data?.catalog ?? []).map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} · {option.language}
                  </option>
                ))}
              </datalist>
            </Field>

            {selectedModel && (
              <p className="flex items-center gap-2 text-xs text-muted-foreground">
                <Badge tone="info">{selectedModel.language}</Badge>
                {selectedModel.note}
              </p>
            )}

            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                icon={<Save className="size-4" />}
                loading={savingModel}
                onClick={saveModel}
              >
                {t('Save model')}
              </Button>
              <Button
                icon={<Cpu className="size-4" />}
                loading={savingModel}
                onClick={resetModel}
              >
                {t('Reset to default')}
              </Button>
            </div>

            <p className="text-xs text-muted-foreground">
              {t('Default:')}{' '}
              <code className="font-mono">
                {modelsApi.data?.default ?? '…'}
              </code>
              .{' '}
              {t(
                'The model loads on first use (download + ONNX init) and is then cached. Persian text is handled by the transformer backend; the base engine is English-oriented.',
              )}
            </p>
          </div>
        </Card>
        <Card
          title={t('Appearance')}
          subtitle={t(
            'White-label the console: name, primary color and logos.',
          )}
        >
          <LockedFeatureGuard
            locked={!appearanceUnlocked}
            title={
              appearanceAvailable
                ? t('Platform admin required')
                : t('Custom appearance is locked')
            }
            description={
              appearanceAvailable
                ? t(
                    'Only a platform admin can change appearance and plan settings.',
                  )
                : t(
                    'Custom appearance is available in the Cloud edition or on the Enterprise plan.',
                  )
            }
          >
            <div className="flex flex-col gap-4">
              <Field label={t('Website name')}>
                <Input
                  value={appearance.websiteName}
                  onChange={(event) =>
                    setAppearance((current) => ({
                      ...current,
                      websiteName: event.target.value,
                    }))
                  }
                />
              </Field>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field label={t('Primary color')}>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      aria-label={t('Primary color')}
                      className="h-9 w-12 shrink-0 cursor-pointer rounded-lg border border-gray-8 bg-field p-1"
                      value={appearance.primaryColor}
                      onChange={(event) =>
                        setAppearance((current) => ({
                          ...current,
                          primaryColor: event.target.value,
                        }))
                      }
                    />
                    <Input
                      value={appearance.primaryColor}
                      onChange={(event) =>
                        setAppearance((current) => ({
                          ...current,
                          primaryColor: event.target.value,
                        }))
                      }
                    />
                  </div>
                </Field>
                <Field label={t('Favicon URL')}>
                  <Input
                    value={appearance.favIconUrl}
                    onChange={(event) =>
                      setAppearance((current) => ({
                        ...current,
                        favIconUrl: event.target.value,
                      }))
                    }
                    placeholder="https://…/favicon.png"
                  />
                </Field>
              </div>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Field label={t('Logo icon URL')}>
                  <Input
                    value={appearance.logoIconUrl}
                    onChange={(event) =>
                      setAppearance((current) => ({
                        ...current,
                        logoIconUrl: event.target.value,
                      }))
                    }
                    placeholder="https://…/icon.svg"
                  />
                </Field>
                <Field label={t('Full logo URL')}>
                  <Input
                    value={appearance.fullLogoUrl}
                    onChange={(event) =>
                      setAppearance((current) => ({
                        ...current,
                        fullLogoUrl: event.target.value,
                      }))
                    }
                    placeholder="https://…/logo.svg"
                  />
                </Field>
              </div>
              <div>
                <Button
                  variant="primary"
                  icon={<Save className="size-4" />}
                  loading={savingAppearance}
                  onClick={saveAppearance}
                >
                  {t('Save appearance')}
                </Button>
              </div>
            </div>
          </LockedFeatureGuard>
        </Card>

        <Card
          title={t('Edition & plan')}
          subtitle={t('Appearance is edition-gated.')}
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="accent">{editionLabel}</Badge>
              <span className="text-xs text-muted-foreground">
                {t('Custom appearance')}:{' '}
                {platformApi.data?.features.customAppearance
                  ? t('enabled')
                  : t('disabled')}
              </span>
            </div>
            {edition === 'ce' ? (
              <p className="text-xs text-muted-foreground">
                {t('Community edition always uses the default appearance.')}
              </p>
            ) : !isPlatformAdmin ? (
              <p className="text-xs text-muted-foreground">
                {t(
                  'Only a platform admin can change appearance and plan settings.',
                )}
              </p>
            ) : (
              <>
                <label className="flex items-center gap-2 text-sm text-muted-foreground">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={plan.customAppearanceEnabled}
                    onChange={(event) =>
                      setPlan((current) => ({
                        ...current,
                        customAppearanceEnabled: event.target.checked,
                      }))
                    }
                  />
                  {t('customAppearanceEnabled')}
                </label>
                <div>
                  <Button
                    icon={<Save className="size-4" />}
                    loading={savingPlan}
                    onClick={savePlan}
                  >
                    {t('Save plan')}
                  </Button>
                </div>
              </>
            )}
          </div>
        </Card>
        <Card
          title={t('Deployment')}
          subtitle={t(
            'Defaults for this installation: language, currency and PII region pack.',
          )}
        >
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5">
              {(platformApi.data?.presets ?? []).map((preset) => (
                <Button
                  key={preset.id}
                  variant="secondary"
                  title={preset.description}
                  disabled={!isPlatformAdmin || savingDeployment}
                  onClick={() => applyPreset(preset.id)}
                >
                  {preset.name}
                </Button>
              ))}
            </div>
            <div className="grid gap-3.5 sm:grid-cols-3">
              <Field label={t('Default language')}>
                <select
                  className="h-9 w-full rounded-lg border border-gray-8 bg-field px-3 text-sm"
                  value={deployment.defaultLanguage}
                  onChange={(event) =>
                    setDeployment((current) => ({
                      ...current,
                      defaultLanguage: event.target.value,
                    }))
                  }
                >
                  <option value="en">English</option>
                  <option value="fa">فارسی</option>
                  <option value="ar">العربية</option>
                </select>
              </Field>
              <Field
                label={t('Currency')}
                hint={t('ISO 4217 code, e.g. USD, EUR, IRR.')}
              >
                <Input
                  value={deployment.currency}
                  onChange={(event) =>
                    setDeployment((current) => ({
                      ...current,
                      currency: event.target.value.toUpperCase(),
                    }))
                  }
                  maxLength={3}
                />
              </Field>
              <Field label={t('PII region pack')}>
                <select
                  className="h-9 w-full rounded-lg border border-gray-8 bg-field px-3 text-sm"
                  value={deployment.regionPack}
                  onChange={(event) =>
                    setDeployment((current) => ({
                      ...current,
                      regionPack: event.target.value,
                    }))
                  }
                >
                  <option value="generic">Generic</option>
                  <option value="in">India</option>
                  <option value="us">United States</option>
                  <option value="eu">Europe</option>
                </select>
              </Field>
            </div>
            <div>
              <Button
                variant="primary"
                icon={<Save className="size-4" />}
                loading={savingDeployment}
                disabled={!isPlatformAdmin}
                onClick={saveDeployment}
              >
                {t('Save deployment settings')}
              </Button>
            </div>
          </div>
        </Card>

        {isPlatformAdmin && <ApiKeysCard />}
      </div>

      <Card
        title={t('API surface')}
        subtitle={t('Endpoints exposed by the NestJS service.')}
      >
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {ENDPOINTS.map(([method, path, description]) => (
            <div
              key={`${method}-${path}`}
              className="flex min-w-0 items-center gap-2 rounded-md border border-border bg-gray-2 px-2.5 py-2"
            >
              <span
                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-xs font-bold tracking-wide ${
                  METHOD_STYLES[method] ?? 'bg-muted text-muted-foreground'
                }`}
              >
                {method}
              </span>
              <code className="truncate font-mono text-xs text-foreground">
                {path}
              </code>
              <span className="ml-auto hidden text-right text-xs text-muted-foreground xl:block">
                {description}
              </span>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}

const EDITION_LABELS: Record<string, string> = {
  ce: 'Community',
  ee: 'Enterprise',
  cloud: 'Cloud',
};
