import { FormEvent, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Cpu,
  FileText,
  Play,
  Plus,
  RefreshCw,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Field,
  Modal,
  PageHeader,
  Spinner,
} from '../../components/ui';
import { Input } from '../../components/ui/input';
import { Textarea } from '../../components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import { findSensitive } from 'privacy-redact';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import {
  FinetuneJob,
  FinetunedModel,
  NerModelsResponse,
} from '../../lib/types';

const STATUS_TONE: Record<
  string,
  'default' | 'info' | 'success' | 'danger' | 'warning'
> = {
  queued: 'default',
  running: 'info',
  completed: 'success',
  failed: 'danger',
  cancelled: 'warning',
};

const SAMPLE_DATASET = [
  JSON.stringify({
    text: 'Rahul Sharma lives in Mumbai',
    entities: [
      { entityType: 'PERSON', start: 0, end: 12 },
      { entityType: 'LOCATION', start: 22, end: 28 },
    ],
  }),
  JSON.stringify({
    text: 'Email rahul@example.com or call +91 98450 12345',
    entities: [{ entityType: 'EMAIL_ADDRESS', start: 6, end: 24 }],
  }),
].join('\n');

const ENTITY_BY_PRIVACY_TYPE: Record<string, string> = {
  card: 'CREDIT_CARD',
  ssn: 'US_SSN',
  aadhaar: 'IN_AADHAAR',
  pan: 'IN_PAN',
  email: 'EMAIL_ADDRESS',
  phone: 'PHONE_NUMBER',
  address: 'ADDRESS',
  account: 'BANK_ACCOUNT',
  dob: 'DATE_TIME',
  secret: 'SECRET',
};

interface FormState {
  baseModel: string;
  outputName: string;
  dataset: string;
  epochs: string;
  batchSize: string;
  learningRate: string;
  maxLength: string;
  gradientAccumulation: string;
  warmupRatio: string;
  fp16: boolean;
  useLora: boolean;
}

const EMPTY_FORM: FormState = {
  baseModel: 'Xenova/bert-base-NER',
  outputName: '',
  dataset: SAMPLE_DATASET,
  epochs: '3',
  batchSize: '8',
  learningRate: '0.00005',
  maxLength: '128',
  gradientAccumulation: '1',
  warmupRatio: '0.06',
  fp16: false,
  useLora: false,
};

export default function FinetunePage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const jobsApi = useApi<FinetuneJob[]>('/finetune/jobs');
  const modelsApi = useApi<FinetunedModel[]>('/finetune/models');
  const nerModelsApi = useApi<NerModelsResponse>('/ner-models');

  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<FinetuneJob | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const jobDetail = useApi<FinetuneJob>(
    selectedJobId ? `/finetune/jobs/${selectedJobId}` : null,
  );

  const hasActive = useMemo(
    () =>
      (jobsApi.data ?? []).some(
        (job) => job.status === 'running' || job.status === 'queued',
      ) ||
      (jobDetail.data
        ? ['running', 'queued'].includes(jobDetail.data.status)
        : false),
    [jobsApi.data, jobDetail.data],
  );

  useEffect(() => {
    if (!hasActive && !selectedJobId) return;
    const timer = window.setInterval(() => {
      jobsApi.reload();
      if (selectedJobId) jobDetail.reload();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasActive, selectedJobId, jobsApi.reload, jobDetail.reload]);

  const patch = (changes: Partial<FormState>) =>
    setForm((current) => ({ ...current, ...changes }));

  const datasetStats = useMemo(() => {
    const lines = form.dataset
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const labels = new Map<string, number>();
    let rows = 0;
    let entities = 0;
    let invalid = 0;
    for (const line of lines) {
      try {
        const row = JSON.parse(line) as {
          text?: unknown;
          entities?: Array<{ entityType?: string }>;
        };
        if (typeof row.text !== 'string' || !Array.isArray(row.entities))
          throw new Error('bad row');
        rows += 1;
        entities += row.entities.length;
        for (const entity of row.entities) {
          if (entity.entityType) {
            labels.set(
              entity.entityType,
              (labels.get(entity.entityType) ?? 0) + 1,
            );
          }
        }
      } catch {
        invalid += 1;
      }
    }
    return {
      rows,
      entities,
      invalid,
      labels: [...labels.entries()].sort((a, b) => b[1] - a[1]),
    };
  }, [form.dataset]);

  const autoLabel = () => {
    const lines = form.dataset
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    let labeled = 0;
    const next = lines.map((line) => {
      try {
        const row = JSON.parse(line) as { text?: string; entities?: unknown[] };
        if (typeof row.text !== 'string') return line;
        if (Array.isArray(row.entities) && row.entities.length > 0) return line;
        const entities = findSensitive(row.text).map((hit) => ({
          entityType:
            ENTITY_BY_PRIVACY_TYPE[hit.type] ?? hit.type.toUpperCase(),
          start: hit.start,
          end: hit.end,
        }));
        labeled += entities.length;
        return JSON.stringify({ ...row, entities });
      } catch {
        return line;
      }
    });
    patch({ dataset: next.join('\n') });
    toast(t('Auto-labeled {{count}} entities', { count: labeled }), 'success');
  };

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await api('/finetune/jobs', {
        method: 'POST',
        body: {
          baseModel: form.baseModel.trim(),
          outputName: form.outputName.trim(),
          dataset: form.dataset,
          epochs: Number(form.epochs) || 3,
          batchSize: Number(form.batchSize) || 8,
          learningRate: Number(form.learningRate) || 5e-5,
          maxLength: Number(form.maxLength) || 128,
          gradientAccumulation: Number(form.gradientAccumulation) || 1,
          warmupRatio: Number(form.warmupRatio) || 0,
          fp16: form.fp16,
          useLora: form.useLora,
        },
      });
      toast(t('Fine-tune job queued'), 'success');
      setCreateOpen(false);
      setForm({ ...EMPTY_FORM, outputName: '' });
      jobsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSaving(false);
    }
  };

  const cancel = async (job: FinetuneJob) => {
    setBusyAction(job.id);
    try {
      await api(`/finetune/jobs/${job.id}/cancel`, { method: 'POST' });
      toast(t('Job cancelled'), 'success');
      jobsApi.reload();
      if (selectedJobId === job.id) jobDetail.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setBusyAction(pendingDelete.id);
    try {
      await api(`/finetune/jobs/${pendingDelete.id}`, { method: 'DELETE' });
      toast(t('Job deleted'), 'success');
      setPendingDelete(null);
      jobsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const useModel = async (model: FinetunedModel) => {
    setBusyAction(model.id);
    try {
      await api('/ner-models', {
        method: 'POST',
        body: { model: model.modelId },
      });
      toast(t('NER model set to {{name}}', { name: model.name }), 'success');
      nerModelsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const removeModel = async (model: FinetunedModel) => {
    setBusyAction(model.id);
    try {
      await api(`/finetune/models/${model.id}`, { method: 'DELETE' });
      toast(t('Model removed from the registry'), 'success');
      modelsApi.reload();
      nerModelsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Fine-tuning')}
        subtitle={t(
          'Train NER models on your own labeled data. Jobs run in the training worker; finished models appear in the NER model selector.',
        )}
        actions={
          <>
            <Button
              icon={<RefreshCw className="size-4" />}
              onClick={() => {
                jobsApi.reload();
                modelsApi.reload();
              }}
            >
              {t('Refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={() => setCreateOpen(true)}
            >
              {t('New fine-tune job')}
            </Button>
          </>
        }
      />

      {jobsApi.error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {jobsApi.error}
        </div>
      )}

      <Card
        title={t('Jobs')}
        subtitle={t('Queued jobs run one at a time.')}
        padded={false}
      >
        {jobsApi.loading && !jobsApi.data && <Spinner />}
        {jobsApi.data && jobsApi.data.length === 0 && (
          <EmptyState
            icon={<Cpu className="size-5" />}
            title="No fine-tuning jobs yet"
            description={t(
              'Create a job with a base model and a JSONL dataset of labeled text.',
            )}
            action={
              <Button
                variant="primary"
                icon={<Plus className="size-4" />}
                onClick={() => setCreateOpen(true)}
              >
                {t('New fine-tune job')}
              </Button>
            }
          />
        )}
        {jobsApi.data && jobsApi.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Model')}</TableHead>
                <TableHead>{t('Base model')}</TableHead>
                <TableHead>{t('Status')}</TableHead>
                <TableHead>{t('Progress')}</TableHead>
                <TableHead>{t('Created')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobsApi.data.map((job) => (
                <TableRow key={job.id}>
                  <TableCell>
                    <strong className="text-sm">{job.outputName}</strong>
                    <div className="font-mono text-xs text-muted-foreground">
                      {job.id.slice(0, 8)}…
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {job.baseModel}
                  </TableCell>
                  <TableCell>
                    <Badge tone={STATUS_TONE[job.status] ?? 'default'}>
                      {t(job.status)}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-[140px] items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-gray-4">
                        <span
                          className="block h-full rounded-full bg-gradient-to-r from-primary to-violet-500 transition-[width] duration-300"
                          style={{ width: `${job.progress}%` }}
                        />
                      </div>
                      <small className="text-xs text-muted-foreground">
                        {job.progress.toFixed(0)}%
                      </small>
                    </div>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {new Date(job.createdAt).toLocaleString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        title="Logs"
                        aria-label={t('Open logs')}
                        onClick={() => setSelectedJobId(job.id)}
                      >
                        <FileText className="size-4" />
                      </Button>
                      {(job.status === 'running' ||
                        job.status === 'queued') && (
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          title="Cancel"
                          aria-label={t('Cancel job')}
                          loading={busyAction === job.id}
                          onClick={() => cancel(job)}
                        >
                          <Square className="size-3.5" />
                        </Button>
                      )}
                      {job.status !== 'running' && (
                        <Button
                          variant="ghost"
                          className="size-8 p-0"
                          title="Delete"
                          aria-label={t('Delete job')}
                          onClick={() => setPendingDelete(job)}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Card
        title={t('Fine-tuned models')}
        subtitle={t('Registered artifacts. Use one as the active NER model.')}
        padded={false}
      >
        {modelsApi.data && modelsApi.data.length === 0 && (
          <EmptyState
            icon={<Cpu className="size-5" />}
            title="No fine-tuned models"
            description={t('A completed job registers its model here.')}
          />
        )}
        {modelsApi.data && modelsApi.data.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Name')}</TableHead>
                <TableHead>{t('Model id')}</TableHead>
                <TableHead>{t('Base model')}</TableHead>
                <TableHead>{t('Created')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {modelsApi.data.map((model) => (
                <TableRow key={model.id}>
                  <TableCell>
                    <strong className="text-sm">{model.name}</strong>
                  </TableCell>
                  <TableCell>
                    <code className="font-mono text-xs text-muted-foreground">
                      {model.modelId}
                    </code>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {model.baseModel}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">
                    {new Date(model.createdAt).toLocaleDateString()}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        title="Use as NER model"
                        aria-label={t('Use as NER model')}
                        loading={busyAction === model.id}
                        onClick={() => useModel(model)}
                        icon={<Play className="size-3.5" />}
                      >
                        {t('Use')}
                      </Button>
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        title="Delete model"
                        aria-label={t('Delete model')}
                        onClick={() => removeModel(model)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>

      <Modal
        open={createOpen}
        title={t('New fine-tuning job')}
        onClose={() => setCreateOpen(false)}
        footer={
          <>
            <Button onClick={() => setCreateOpen(false)}>{t('Cancel')}</Button>
            <Button variant="primary" loading={saving} form="finetune-form">
              {t('Start fine-tuning')}
            </Button>
          </>
        }
      >
        <form
          id="finetune-form"
          className="flex flex-col gap-4"
          onSubmit={create}
        >
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field
              label={t('Base model')}
              hint={t('Any Hugging Face token-classification checkpoint.')}
            >
              <Input
                list="finetune-base-models"
                value={form.baseModel}
                onChange={(event) => patch({ baseModel: event.target.value })}
                placeholder={t('HooshvareLab/bert-fa-base-uncased-ner-peyma')}
              />
              <datalist id="finetune-base-models">
                {(nerModelsApi.data?.catalog ?? []).map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label} · {option.language}
                  </option>
                ))}
              </datalist>
            </Field>
            <Field
              label={t('Output name')}
              hint={t('Letters, digits, dot, dash, underscore.')}
            >
              <Input
                value={form.outputName}
                onChange={(event) => patch({ outputName: event.target.value })}
                placeholder={t('my-persian-ner')}
              />
            </Field>
          </div>

          <Field
            label={t('Dataset (JSONL)')}
            hint={t(
              'One row per line: {"text": "...", "entities": [{"entityType": "PERSON", "start": 0, "end": 12}]}',
            )}
          >
            <Textarea
              className="font-mono text-xs"
              rows={9}
              spellCheck={false}
              value={form.dataset}
              onChange={(event) => patch({ dataset: event.target.value })}
            />
          </Field>

          <div>
            <Button
              type="button"
              variant="secondary"
              icon={<Wand2 className="size-4" />}
              onClick={autoLabel}
            >
              {t('Auto-label with privacy-redact')}
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <Badge tone="info">
              {datasetStats.rows} {t('rows')}
            </Badge>
            <Badge tone="default">
              {datasetStats.entities} {t('entities')}
            </Badge>
            {datasetStats.invalid > 0 && (
              <Badge tone="danger">
                {datasetStats.invalid} {t('invalid lines')}
              </Badge>
            )}
            {datasetStats.labels.map(([label, count]) => (
              <Badge key={label} tone="default">
                {label}: {count}
              </Badge>
            ))}
          </div>

          <div className="grid gap-3.5 sm:grid-cols-3">
            <Field label={t('Epochs')}>
              <Input
                type="number"
                min={1}
                max={50}
                value={form.epochs}
                onChange={(event) => patch({ epochs: event.target.value })}
              />
            </Field>
            <Field label={t('Batch size')}>
              <Input
                type="number"
                min={1}
                max={128}
                value={form.batchSize}
                onChange={(event) => patch({ batchSize: event.target.value })}
              />
            </Field>
            <Field label={t('Learning rate')}>
              <Input
                type="number"
                min={0.000001}
                max={1}
                step={0.00001}
                value={form.learningRate}
                onChange={(event) =>
                  patch({ learningRate: event.target.value })
                }
              />
            </Field>
            <Field label={t('Max length')}>
              <Input
                type="number"
                min={16}
                max={512}
                value={form.maxLength}
                onChange={(event) => patch({ maxLength: event.target.value })}
              />
            </Field>
            <Field
              label={t('Gradient accumulation')}
              hint={t('Effective batch = batch × this.')}
            >
              <Input
                type="number"
                min={1}
                max={64}
                value={form.gradientAccumulation}
                onChange={(event) =>
                  patch({ gradientAccumulation: event.target.value })
                }
              />
            </Field>
            <Field label={t('Warmup ratio')}>
              <Input
                type="number"
                min={0}
                max={0.5}
                step={0.01}
                value={form.warmupRatio}
                onChange={(event) => patch({ warmupRatio: event.target.value })}
              />
            </Field>
          </div>

          <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={form.useLora}
                onChange={(event) => patch({ useLora: event.target.checked })}
              />
              {t('LoRA (PEFT) — much less memory, merges after training')}
            </label>
            <label className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={form.fp16}
                onChange={(event) => patch({ fp16: event.target.checked })}
              />
              {t('fp16 (only on CUDA)')}
            </label>
          </div>

          <div className="rounded-lg border border-border bg-gray-2 px-3.5 py-3 text-xs text-muted-foreground">
            {t(
              'The training worker needs torch, transformers and optimum (see packages/sidecar/requirements-finetune.txt). The job log shows missing dependencies.',
            )}
          </div>
        </form>
      </Modal>

      <Modal
        open={selectedJobId !== null}
        title={
          jobDetail.data
            ? `${t('Logs')} · ${jobDetail.data.outputName}`
            : t('Logs')
        }
        onClose={() => setSelectedJobId(null)}
        footer={
          <Button onClick={() => setSelectedJobId(null)}>{t('Close')}</Button>
        }
      >
        {jobDetail.data && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5">
              <Badge tone={STATUS_TONE[jobDetail.data.status] ?? 'default'}>
                {t(jobDetail.data.status)}
              </Badge>
              <Badge tone="info">{jobDetail.data.progress.toFixed(0)}%</Badge>
              {jobDetail.data.error && (
                <Badge tone="danger">{jobDetail.data.error}</Badge>
              )}
            </div>
            <pre className="max-h-[360px] overflow-auto rounded-md border border-border bg-background p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words text-muted-foreground">
              {jobDetail.data.logs || t('Waiting for the trainer…')}
            </pre>
          </div>
        )}
        {jobDetail.loading && !jobDetail.data && <Spinner />}
      </Modal>

      <Modal
        open={pendingDelete !== null}
        title={t('Delete fine-tune job')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="danger"
              icon={<Trash2 className="size-4" />}
              loading={busyAction === pendingDelete?.id}
              onClick={remove}
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          {t(
            'Delete {{name}}? The job record and logs are removed; an already registered model stays in the model list.',
            { name: pendingDelete?.outputName },
          )}
        </p>
      </Modal>
    </div>
  );
}
