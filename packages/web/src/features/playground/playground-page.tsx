import { ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Download, Eye, Play, RotateCcw, Wand2 } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  CopyButton,
  Field,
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
import { PrivacyRedactReview, RedactResult } from 'privacy-redact/react';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import { cn } from '../../lib/utils';
import {
  AnonymizeResponse,
  AppListResponse,
  DeanonymizeResponse,
  DetectedEntity,
} from '../../lib/types';

type Mode = 'anonymize' | 'detect' | 'deanonymize';

const MODES: Array<{ id: Mode; label: string; icon: ReactNode }> = [
  { id: 'anonymize', label: 'Anonymize', icon: <Wand2 className="size-3.5" /> },
  { id: 'detect', label: 'Detect only', icon: <Eye className="size-3.5" /> },
  {
    id: 'deanonymize',
    label: 'De-anonymize',
    icon: <RotateCcw className="size-3.5" />,
  },
];

const SAMPLES: Array<{ label: string; text: string }> = [
  {
    label: 'Bank KYC',
    text: 'Customer: Rahul Sharma, A/c No: 50100234567890, IFSC: HDFC0001234, PAN ABCDE1234F, Aadhaar 2345 6789 0123, mobile +91 98450 12345, address Flat 302, Prestige Towers, MG Road, Bengaluru 560001.',
  },
  {
    label: 'Support email',
    text: 'Hi team, I am Priya Nair (priya.nair@example.com). My UPI priya@okaxis failed and the amount 4500 was debited on 22nd February 2025. Please call me on 98765 43210. Do not share my Aadhaar 9876 5432 1098.',
  },
  {
    label: 'LLM prompt',
    text: 'Summarize this ticket for Vikram Mehta (vikram.mehta@example.org), card 4111 1111 1111 1111, IP 10.20.30.40, server https://internal.example.com/customer. He lives in Mumbai, Maharashtra 400001.',
  },
  {
    label: 'Cisco output',
    text: 'Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.2(2)E9, RELEASE SOFTWARE (fc1)\nTechnical Support: http://www.cisco.com/techsupport\nCustomer: Rahul Sharma, mobile +91 98450 12345',
  },
];

const SELECT_CLASS =
  'h-9 w-full rounded-lg border border-gray-8 bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:border-gray-8 focus-visible:ring-[3px] focus-visible:ring-gray-8/50 dark:bg-gray-6/30';

const SECTION_LABEL =
  'text-xs font-semibold uppercase tracking-wide text-muted-foreground';

export default function PlaygroundPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const appsApi = useApi<AppListResponse>('/apps?pageSize=100');
  const supportedApi = useApi<string[]>('/supported-entities');

  const [mode, setMode] = useState<Mode>('anonymize');
  const [appId, setAppId] = useState('');
  const [inputText, setInputText] = useState(SAMPLES[0].text);
  const [allowListText, setAllowListText] = useState('');
  const [running, setRunning] = useState(false);
  const [fileResult, setFileResult] = useState<RedactResult | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [anonymizedTranscript, setAnonymizedTranscript] = useState<
    string | null
  >(null);
  const [busyTranscript, setBusyTranscript] = useState(false);

  const [anonymized, setAnonymized] = useState<AnonymizeResponse | null>(null);
  const [detected, setDetected] = useState<DetectedEntity[] | null>(null);
  const [restored, setRestored] = useState<DeanonymizeResponse | null>(null);

  const [sessionId, setSessionId] = useState('');
  const [sessionText, setSessionText] = useState('');
  const [includeHashed, setIncludeHashed] = useState(false);
  const [includeEncrypted, setIncludeEncrypted] = useState(false);

  const allowList = useMemo(
    () =>
      allowListText
        .split(/[\n,]/)
        .map((term) => term.trim())
        .filter(Boolean),
    [allowListText],
  );

  const appOptions = appsApi.data?.items ?? [];
  const selectedApp = appOptions.find((app) => app.appId === appId);

  const handleFileResult = (result: RedactResult) => {
    if (fileUrl) URL.revokeObjectURL(fileUrl);
    setFileResult(result);
    setFileUrl(URL.createObjectURL(result.file));
    setAnonymizedTranscript(null);
  };

  const anonymizeTranscript = async () => {
    if (!fileResult?.transcript) return;
    setBusyTranscript(true);
    try {
      const result = await api<AnonymizeResponse>('/anonymize_unique', {
        method: 'POST',
        headers: appId ? { 'X-App-Id': appId } : undefined,
        body: { text: fileResult.transcript, language: 'en', allowList },
      });
      setAnonymizedTranscript(result.anonymizedText);
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setBusyTranscript(false);
    }
  };

  const run = async (overrideMode?: Mode) => {
    const activeMode = overrideMode ?? mode;
    if (!inputText.trim()) {
      toast(t('Enter some text first'), 'error');
      return;
    }
    setRunning(true);
    try {
      if (activeMode === 'anonymize') {
        const result = await api<AnonymizeResponse>('/anonymize_unique', {
          method: 'POST',
          headers: appId ? { 'X-App-Id': appId } : undefined,
          body: { text: inputText, language: 'en', allowList },
        });
        setAnonymized(result);
        setDetected(null);
        setRestored(null);
        setSessionId(result.id);
        setSessionText(result.anonymizedText);
        toast(
          t('{{count}} entities anonymized', { count: result.entities.length }),
          'success',
        );
      } else if (activeMode === 'detect') {
        const result = await api<{ entities: DetectedEntity[] }>('/detect', {
          method: 'POST',
          headers: appId ? { 'X-App-Id': appId } : undefined,
          body: { text: inputText, language: 'en', allowList },
        });
        setDetected(result.entities);
        setAnonymized(null);
        setRestored(null);
        toast(
          t('{{count}} entities detected', { count: result.entities.length }),
          'success',
        );
      } else {
        const result = await api<DeanonymizeResponse>('/deanonymize', {
          method: 'POST',
          headers: appId ? { 'X-App-Id': appId } : undefined,
          body: {
            id: sessionId.trim(),
            text: sessionText || inputText,
            includeHashed,
            includeEncrypted,
          },
        });
        setRestored(result);
        toast(t('Text restored from session mapping'), 'success');
      }
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setRunning(false);
    }
  };

  const entities = anonymized?.entities ?? detected ?? [];
  const resultText =
    mode === 'deanonymize' ? restored?.text : anonymized?.anonymizedText;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Playground')}
        subtitle={t(
          'Run text through detection, anonymize it, then restore it from the session mapping.',
        )}
        actions={
          <Badge tone="info">
            {supportedApi.data?.length ?? '…'} {t('entity types')}
          </Badge>
        }
      />

      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
        <Card title={t('Input')}>
          <div className="flex flex-col gap-4">
            <Field
              label={t('Application context')}
              hint={t("Uses the app's strategies and allow-lists.")}
            >
              <select
                className={SELECT_CLASS}
                value={appId}
                onChange={(event) => setAppId(event.target.value)}
              >
                <option value="">
                  {t('No application (global defaults)')}
                </option>
                {appOptions.map((app) => (
                  <option key={app.appId} value={app.appId}>
                    {app.appName}
                  </option>
                ))}
              </select>
            </Field>
            {selectedApp && (
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(selectedApp.config).map(
                  ([entity, strategy]) => (
                    <Badge key={entity} tone="default">
                      {entity}: {strategy}
                    </Badge>
                  ),
                )}
              </div>
            )}

            <Field label={t('Text')}>
              <Textarea
                rows={10}
                value={inputText}
                onChange={(event) => setInputText(event.target.value)}
                placeholder={t('Paste text containing PII…')}
              />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              {SAMPLES.map((sample) => (
                <button
                  key={t(sample.label)}
                  type="button"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border bg-secondary px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:border-primary hover:text-foreground"
                  onClick={() => setInputText(sample.text)}
                >
                  {t(sample.label)}
                </button>
              ))}
            </div>

            <Field
              label={t('Extra allow-list')}
              hint={t('Comma or newline separated terms to keep.')}
            >
              <Input
                value={allowListText}
                onChange={(event) => setAllowListText(event.target.value)}
                placeholder={t('Contoso Bank, India')}
              />
            </Field>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex gap-1 rounded-lg border border-border bg-background p-1">
                {MODES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition-colors',
                      mode === item.id
                        ? 'bg-primary/15 text-primary shadow-[inset_0_0_0_1px_rgba(91,140,255,0.25)]'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => setMode(item.id)}
                  >
                    {item.icon}
                    {t(item.label)}
                  </button>
                ))}
              </div>
              <Button
                variant="primary"
                loading={running}
                icon={<Play className="size-4" />}
                onClick={() => void run()}
              >
                {t('Run')}
              </Button>
            </div>
          </div>
        </Card>

        <Card title={t('Result')}>
          <div className="flex flex-col">
            {!anonymized && !detected && !restored && (
              <p className="text-sm text-muted-foreground">
                {t(
                  "Run one of the modes to see the output here. Anonymize returns a session id you can use to de-anonymize the LLM's answer later.",
                )}
              </p>
            )}

            {resultText !== undefined && (
              <ResultBlock
                label={
                  mode === 'deanonymize' ? 'Restored text' : 'Anonymized text'
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={SECTION_LABEL}>
                    {mode === 'deanonymize'
                      ? 'Restored text'
                      : 'Anonymized text'}
                  </span>
                  <CopyButton value={resultText} />
                </div>
                <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3.5 text-sm leading-relaxed">
                  {resultText}
                </pre>
              </ResultBlock>
            )}

            {anonymized && (
              <ResultBlock label={t('Session')}>
                <span className={SECTION_LABEL}>{t('Session')}</span>
                <div className="inline-flex items-center gap-1">
                  <code className="break-all font-mono text-xs text-muted-foreground">
                    {anonymized.id}
                  </code>
                  <CopyButton value={anonymized.id} />
                </div>
                <p className="text-xs text-muted-foreground">
                  Keep this id to restore PII later with{' '}
                  <code className="font-mono">POST /deanonymize</code>.
                </p>
              </ResultBlock>
            )}

            {entities.length > 0 && (
              <ResultBlock label={t('Detected entities')}>
                <span className={SECTION_LABEL}>
                  {t('Detected entities')} ({entities.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {entities.map((entity, index) => {
                    const hue = entityHue(entity.entityType);
                    return (
                      <span
                        key={`${entity.entityType}-${entity.start}-${index}`}
                        className="inline-flex max-w-full flex-col gap-px rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide"
                        style={{
                          color: `hsl(${hue} 75% 78%)`,
                          background: `hsl(${hue} 70% 50% / 0.12)`,
                          borderColor: `hsl(${hue} 60% 50% / 0.35)`,
                        }}
                        title={`${entity.entityType} · score ${entity.score.toFixed(2)} · chars ${entity.start}–${entity.end}`}
                      >
                        {entity.entityType}
                        <small className="max-w-[220px] truncate font-mono font-normal text-muted-foreground">
                          {entity.text.length > 24
                            ? `${entity.text.slice(0, 24)}…`
                            : entity.text}
                        </small>
                        <span className="mt-0.5 flex items-center gap-1.5">
                          <span className="h-1 w-14 overflow-hidden rounded-full bg-gray-5">
                            <span
                              className="block h-full rounded-full"
                              style={{
                                width: `${Math.round(entity.score * 100)}%`,
                                background: `hsl(${hue} 70% 55%)`,
                              }}
                            />
                          </span>
                          <span className="font-mono text-[10px] font-normal text-muted-foreground">
                            {Math.round(entity.score * 100)}%
                          </span>
                        </span>
                      </span>
                    );
                  })}
                </div>
                <HighlightedText text={inputText} entities={entities} />
              </ResultBlock>
            )}

            {anonymized && Object.keys(anonymized.entityMapping).length > 0 && (
              <MappingTable
                title={t('Entity mapping')}
                mapping={anonymized.entityMapping}
              />
            )}
            {anonymized && Object.keys(anonymized.hashMapping).length > 0 && (
              <MappingTable
                title={t('Hash mapping (one-way)')}
                mapping={anonymized.hashMapping}
              />
            )}
            {anonymized &&
              Object.keys(anonymized.encryptMapping).length > 0 && (
                <MappingTable
                  title={t('Encrypted mapping')}
                  mapping={anonymized.encryptMapping}
                />
              )}

            {(mode === 'deanonymize' || anonymized) && (
              <ResultBlock label={t('Restore from session')}>
                <span className={SECTION_LABEL}>
                  {t('Restore from session')}
                </span>
                <div className="flex flex-col gap-4">
                  <Field label={t('Session id')}>
                    <Input
                      value={sessionId}
                      onChange={(event) => setSessionId(event.target.value)}
                      placeholder={t('UUID returned by /anonymize_unique')}
                    />
                  </Field>
                  <Field
                    label={t('Text containing placeholders')}
                    hint={t('May be rewritten by an LLM.')}
                  >
                    <Textarea
                      rows={4}
                      value={sessionText}
                      onChange={(event) => setSessionText(event.target.value)}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-4 text-sm text-muted-foreground">
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={includeHashed}
                        onChange={(event) =>
                          setIncludeHashed(event.target.checked)
                        }
                      />
                      {t('Include hashed values')}
                    </label>
                    <label className="inline-flex items-center gap-1.5">
                      <input
                        type="checkbox"
                        className="size-4 accent-primary"
                        checked={includeEncrypted}
                        onChange={(event) =>
                          setIncludeEncrypted(event.target.checked)
                        }
                      />
                      {t('Include encrypted values')}
                    </label>
                  </div>
                  <Button
                    icon={<RotateCcw className="size-4" />}
                    loading={running && mode === 'deanonymize'}
                    onClick={() => {
                      setMode('deanonymize');
                      void run('deanonymize');
                    }}
                  >
                    {t('Restore')}
                  </Button>
                </div>
              </ResultBlock>
            )}

            {restored && (
              <ResultBlock label={t('Restored')}>
                <div className="flex items-center justify-between gap-2">
                  <span className={SECTION_LABEL}>{t('Restored')}</span>
                  <CopyButton value={restored.text} />
                </div>
                <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3.5 text-sm leading-relaxed">
                  {restored.text}
                </pre>
              </ResultBlock>
            )}
          </div>
        </Card>
      </div>

      <Card
        title={t('File review')}
        subtitle={t(
          'Drop an image or PDF to redact faces, barcodes and text locally.',
        )}
      >
        <PrivacyRedactReview
          style="blur"
          strength={0.65}
          onResult={handleFileResult}
        />

        {fileResult && (
          <div className="mt-4 flex flex-col gap-3 border-t border-border pt-4">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="success">{fileResult.filename}</Badge>
              {fileResult.clean && (
                <Badge tone="info">{t('metadata clean')}</Badge>
              )}
              {fileResult.truncated && (
                <Badge tone="warning">{t('truncated (first 60 pages)')}</Badge>
              )}
              {fileResult.findings.map((finding) => (
                <Badge key={finding.type} tone="default">
                  {finding.label}: {finding.count}
                </Badge>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              {fileUrl && (
                <a
                  href={fileUrl}
                  download={fileResult.filename}
                  className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-secondary px-4 text-sm font-semibold text-secondary-foreground hover:bg-accent"
                >
                  <Download className="size-4" /> {t('Download redacted file')}
                </a>
              )}
              <Button
                icon={<Wand2 className="size-4" />}
                loading={busyTranscript}
                disabled={!fileResult.transcript}
                onClick={() => void anonymizeTranscript()}
              >
                {t('Anonymize transcript')}
              </Button>
            </div>
            {anonymizedTranscript && (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {t('Transcript anonymized')}
                </span>
                <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3.5 text-sm leading-relaxed">
                  {anonymizedTranscript}
                </pre>
              </div>
            )}
            {fileResult.transcript && (
              <details>
                <summary className="cursor-pointer text-xs font-semibold text-primary">
                  {t('Transcript')}
                </summary>
                <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3 font-mono text-xs text-muted-foreground">
                  {fileResult.transcript}
                </pre>
              </details>
            )}
          </div>
        )}
      </Card>

      {appsApi.loading && !appsApi.data && (
        <Spinner label={t('Loading applications…')} />
      )}
    </div>
  );
}

function ResultBlock({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  void label;
  return (
    <div className="mb-4 flex flex-col gap-2 border-b border-border pb-4 last:mb-0 last:border-b-0 last:pb-0">
      {children}
    </div>
  );
}

function entityHue(entityType: string): number {
  let hash = 0;
  for (let i = 0; i < entityType.length; i++) {
    hash = (hash * 31 + entityType.charCodeAt(i)) % 360;
  }
  return hash;
}

function HighlightedText({
  text,
  entities,
}: {
  text: string;
  entities: DetectedEntity[];
}) {
  const parts: ReactNode[] = [];
  let cursor = 0;
  const ordered = [...entities].sort((a, b) => a.start - b.start);
  ordered.forEach((entity, index) => {
    if (entity.start < cursor) return;
    parts.push(text.slice(cursor, entity.start));
    const hue = entityHue(entity.entityType);
    parts.push(
      <mark
        key={`${entity.start}-${entity.end}-${index}`}
        className="relative rounded-[5px] border-b-[1.5px] px-1 py-px text-inherit"
        style={{
          background: `hsl(${hue} 80% 55% / 0.20)`,
          borderColor: `hsl(${hue} 70% 55% / 0.65)`,
        }}
        title={`${entity.entityType} (${entity.score.toFixed(2)})`}
      >
        {text.slice(entity.start, entity.end)}
        <span
          className="ml-1 inline-block align-super font-mono text-xs font-bold tracking-wide"
          style={{ color: `hsl(${hue} 70% 70%)` }}
        >
          {entity.entityType}
        </span>
      </mark>,
    );
    cursor = entity.end;
  });
  parts.push(text.slice(cursor));
  return (
    <pre className="whitespace-pre-wrap break-words rounded-md border border-border bg-background p-3.5 font-sans text-sm leading-8">
      {parts}
    </pre>
  );
}

function MappingTable({
  title,
  mapping,
}: {
  title: string;
  mapping: Record<string, string>;
}) {
  const { t } = useTranslation();
  return (
    <div className="mb-4 flex flex-col gap-2 border-b border-border pb-4 last:mb-0 last:border-b-0 last:pb-0">
      <span className={SECTION_LABEL}>{title}</span>
      <Table className="[&_td]:py-1.5 [&_th]:h-8">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead>{t('Placeholder / token')}</TableHead>
            <TableHead>{t('Original value')}</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {Object.entries(mapping).map(([key, value]) => (
            <TableRow key={key}>
              <TableCell>
                <code className="font-mono text-xs text-muted-foreground">
                  {key.length > 32 ? `${key.slice(0, 32)}…` : key}
                </code>
              </TableCell>
              <TableCell className="text-sm">{value}</TableCell>
              <TableCell>
                <CopyButton value={value} label={t('Copy original value')} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
