import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Badge,
  Button,
  Card,
  Field,
  Modal,
  Spinner,
} from '../../components/ui';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import { cn } from '../../lib/utils';
import {
  AppRecord,
  AppType,
  ApplicationTemplate,
  NerBackendsResponse,
} from '../../lib/types';

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-gray-8 bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 dark:bg-gray-6/30';

const STEPS = [
  'General',
  'Template',
  'Detection',
  'AI integration',
  'Review',
] as const;

const APP_TYPES: AppType[] = [
  'general',
  'customer-support',
  'hr',
  'healthcare',
  'financial',
  'legal',
  'developer',
  'custom',
];

export function ApplicationWizard({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (app: AppRecord) => void;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const templates = useApi<ApplicationTemplate[]>('/apps/templates');
  const ner = useApi<NerBackendsResponse>('/ner-backends');
  const models = useApi<{ data: Array<{ id: string }> }>('/v1/models');

  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugTouched, setSlugTouched] = useState(false);
  const [description, setDescription] = useState('');
  const [environment, setEnvironment] =
    useState<AppRecord['environment']>('development');
  const [appType, setAppType] = useState<AppType>('general');
  const [templateId, setTemplateId] = useState<string>('');
  const [nerBackends, setNerBackends] = useState<string[]>([]);
  const [languages, setLanguages] = useState('en');
  const [allowedModels, setAllowedModels] = useState<string[]>([]);
  const [defaultModel, setDefaultModel] = useState('');
  const [streaming, setStreaming] = useState(true);
  const [restoration, setRestoration] = useState(true);
  const [toolCalling, setToolCalling] = useState(true);
  const [maxTokens, setMaxTokens] = useState('');
  const [timeoutMs, setTimeoutMs] = useState('');

  useEffect(() => {
    if (!slugTouched) {
      setSlug(
        name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 50),
      );
    }
  }, [name, slugTouched]);

  const template = useMemo(
    () => templates.data?.find((entry) => entry.id === templateId),
    [templateId, templates.data],
  );

  const dirty = Boolean(name || description || templateId);

  const reset = () => {
    setStep(0);
    setName('');
    setSlug('');
    setSlugTouched(false);
    setDescription('');
    setEnvironment('development');
    setAppType('general');
    setTemplateId('');
    setNerBackends([]);
    setLanguages('en');
    setAllowedModels([]);
    setDefaultModel('');
    setStreaming(true);
    setRestoration(true);
    setToolCalling(true);
    setMaxTokens('');
    setTimeoutMs('');
    setError(null);
  };

  const requestClose = () => {
    if (dirty && !window.confirm(t('Discard the application draft?'))) return;
    reset();
    onClose();
  };

  const next = () => {
    if (step === 0 && !name.trim()) {
      setError(t('Application name is required.'));
      return;
    }
    setError(null);
    setStep((current) => Math.min(current + 1, STEPS.length - 1));
  };

  const create = async (event: FormEvent, activate: boolean) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const app = await api<AppRecord>('/apps', {
        method: 'POST',
        body: {
          appName: name.trim(),
          slug: slug.trim() || undefined,
          description,
          environment,
          appType,
          templateId: templateId || undefined,
          config: {
            nerBackends,
            settings: {
              languages: languages
                .split(',')
                .map((entry) => entry.trim())
                .filter(Boolean),
              allowedModels,
              defaultModel: defaultModel || undefined,
              streamingEnabled: streaming,
              restoreEnabled: restoration,
              toolCalling,
              maxOutputTokens: maxTokens ? Number(maxTokens) : undefined,
              requestTimeoutMs: timeoutMs ? Number(timeoutMs) : undefined,
            },
          },
        },
      });
      if (activate) {
        try {
          await api(`/apps/${app.appId}/lifecycle`, {
            method: 'POST',
            body: { action: 'activate' },
          });
          toast(t('Application created and activated'), 'success');
        } catch (cause) {
          toast(
            t('Application created as a draft: {{reason}}', {
              reason: errorMessage(cause),
            }),
            'info',
          );
        }
      } else {
        toast(t('Application draft created'), 'success');
      }
      reset();
      onCreated(app);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  };

  const review = [
    [t('Name'), name],
    [t('Slug'), slug],
    [t('Environment'), environment],
    [t('Type'), appType],
    [t('Template'), template?.name ?? t('Project defaults')],
    [
      t('NER backends'),
      nerBackends.length ? nerBackends.join(', ') : t('global defaults'),
    ],
    [t('Languages'), languages],
    [
      t('Allowed models'),
      allowedModels.length
        ? allowedModels.join(', ')
        : t('all deployment models'),
    ],
    [t('Restoration'), restoration ? t('enabled') : t('disabled')],
  ];

  return (
    <Modal
      open={open}
      title={t('Create application')}
      onClose={requestClose}
      footer={
        <>
          <Button onClick={requestClose}>{t('Cancel')}</Button>
          {step > 0 && (
            <Button onClick={() => setStep((current) => current - 1)}>
              {t('Back')}
            </Button>
          )}
          {step < STEPS.length - 1 && (
            <Button variant="primary" onClick={next}>
              {t('Next')}
            </Button>
          )}
          {step === STEPS.length - 1 && (
            <>
              <Button loading={busy} onClick={(event) => create(event, false)}>
                {t('Save as draft')}
              </Button>
              <Button
                variant="primary"
                loading={busy}
                onClick={(event) => create(event, true)}
              >
                {t('Create and activate')}
              </Button>
            </>
          )}
        </>
      }
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(event) => event.preventDefault()}
      >
        <ol className="flex flex-wrap items-center gap-2 text-xs">
          {STEPS.map((label, index) => (
            <li
              key={label}
              className={cn(
                'rounded-full border px-3 py-1',
                index === step
                  ? 'border-primary bg-primary/10 text-primary'
                  : index < step
                    ? 'border-border text-foreground'
                    : 'border-border text-muted-foreground',
              )}
            >
              {index + 1}. {t(label)}
            </li>
          ))}
        </ol>

        {error && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
            {error}
          </div>
        )}

        {step === 0 && (
          <div className="flex flex-col gap-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Application name')}>
                <Input
                  autoFocus
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder={t('Customer Support Copilot')}
                />
              </Field>
              <Field
                label={t('Slug')}
                hint={t('Used in URLs and the integration examples.')}
              >
                <Input
                  value={slug}
                  onChange={(event) => {
                    setSlugTouched(true);
                    setSlug(event.target.value);
                  }}
                />
              </Field>
              <Field label={t('Environment')}>
                <select
                  className={SELECT_CLASS}
                  value={environment}
                  onChange={(event) =>
                    setEnvironment(
                      event.target.value as AppRecord['environment'],
                    )
                  }
                >
                  <option value="development">development</option>
                  <option value="staging">staging</option>
                  <option value="production">production</option>
                </select>
              </Field>
              <Field label={t('Application type')}>
                <select
                  className={SELECT_CLASS}
                  value={appType}
                  onChange={(event) =>
                    setAppType(event.target.value as AppType)
                  }
                >
                  {APP_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label={t('Description')}>
              <Textarea
                rows={2}
                value={description}
                onChange={(event) => setDescription(event.target.value)}
              />
            </Field>
          </div>
        )}

        {step === 1 && (
          <div className="grid gap-3 md:grid-cols-2">
            <button
              type="button"
              onClick={() => setTemplateId('')}
              className={cn(
                'rounded-xl border p-4 text-left transition-colors',
                templateId === ''
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/40',
              )}
            >
              <strong className="text-sm">{t('Project defaults')}</strong>
              <p className="mt-1 text-xs text-muted-foreground">
                {t(
                  'Use the deployment default strategies and inherit platform and project policy.',
                )}
              </p>
            </button>
            {(templates.data ?? []).map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  setTemplateId(entry.id);
                  setAppType(entry.appType);
                  setNerBackends(entry.detectorRequirements.nerBackends);
                  setRestoration(entry.restorationRestrictions.restoreEnabled);
                }}
                className={cn(
                  'rounded-xl border p-4 text-left transition-colors',
                  templateId === entry.id
                    ? 'border-primary bg-primary/5'
                    : 'border-border hover:border-primary/40',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm">{entry.name}</strong>
                  <Badge tone="default">v{entry.version}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {entry.description}
                </p>
                <p className="mt-2 text-[11px] text-muted-foreground">
                  {entry.enforcementMode} · {entry.retentionSeconds}s retention
                </p>
              </button>
            ))}
            {templates.loading && <Spinner />}
          </div>
        )}

        {step === 2 && (
          <div className="flex flex-col gap-4">
            <Card title={t('Detector backends')}>
              {ner.loading && <Spinner />}
              {ner.error && (
                <p className="text-sm text-danger-11">{ner.error}</p>
              )}
              <div className="flex flex-col gap-2">
                {(ner.data?.backends ?? []).map((backend) => (
                  <label
                    key={backend.id}
                    className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      checked={nerBackends.includes(backend.id)}
                      onChange={() =>
                        setNerBackends((current) =>
                          current.includes(backend.id)
                            ? current.filter((id) => id !== backend.id)
                            : [...current, backend.id],
                        )
                      }
                    />
                    {backend.id}
                    <Badge tone={backend.enabled ? 'success' : 'default'}>
                      {backend.enabled ? 'available' : 'disabled globally'}
                    </Badge>
                  </label>
                ))}
                {(ner.data?.backends ?? []).length === 0 && !ner.loading && (
                  <p className="text-sm text-muted-foreground">
                    {t('No NER backends configured in this deployment.')}
                  </p>
                )}
              </div>
            </Card>
            <Field
              label={t('Expected languages')}
              hint={t('BCP-47 tags, comma separated.')}
            >
              <Input
                value={languages}
                onChange={(event) => setLanguages(event.target.value)}
              />
            </Field>
            <p className="text-xs text-muted-foreground">
              {t(
                'Confidence thresholds and per-entity actions are configured in the Privacy Policy editor after creation.',
              )}
            </p>
          </div>
        )}

        {step === 3 && (
          <div className="flex flex-col gap-4">
            <Field
              label={t('Allowed models')}
              hint={t('Empty means every model advertised by the deployment.')}
            >
              <div className="flex flex-wrap gap-2">
                {(models.data?.data ?? []).map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    onClick={() =>
                      setAllowedModels((current) =>
                        current.includes(model.id)
                          ? current.filter((id) => id !== model.id)
                          : [...current, model.id],
                      )
                    }
                    className={cn(
                      'rounded-full border px-3 py-1 text-xs',
                      allowedModels.includes(model.id)
                        ? 'border-primary bg-primary/10 text-primary'
                        : 'border-border text-muted-foreground',
                    )}
                  >
                    {model.id}
                  </button>
                ))}
              </div>
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={t('Default model')}>
                <select
                  className={SELECT_CLASS}
                  value={defaultModel}
                  onChange={(event) => setDefaultModel(event.target.value)}
                >
                  <option value="">{t('Provider default')}</option>
                  {allowedModels.map((id) => (
                    <option key={id} value={id}>
                      {id}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label={t('Max output tokens')}>
                <Input
                  type="number"
                  min={1}
                  value={maxTokens}
                  onChange={(event) => setMaxTokens(event.target.value)}
                />
              </Field>
              <Field label={t('Request timeout (ms)')}>
                <Input
                  type="number"
                  min={100}
                  value={timeoutMs}
                  onChange={(event) => setTimeoutMs(event.target.value)}
                />
              </Field>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              {[
                [t('Streaming'), streaming, setStreaming],
                [t('Restoration'), restoration, setRestoration],
                [t('Tool calling'), toolCalling, setToolCalling],
              ].map(([label, value, setter]) => (
                <label
                  key={String(label)}
                  className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(value)}
                    onChange={(event) =>
                      (setter as (value: boolean) => void)(event.target.checked)
                    }
                  />
                  {String(label)}
                </label>
              ))}
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="flex flex-col gap-3">
            <dl className="grid grid-cols-[minmax(120px,auto)_1fr] gap-x-4 gap-y-2 text-sm">
              {review.map(([label, value]) => (
                <div key={String(label)} className="contents">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="break-words">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
              {t(
                'Activation runs backend validation. Platform and project policy always take precedence over this configuration.',
              )}
            </p>
          </div>
        )}
      </form>
    </Modal>
  );
}
