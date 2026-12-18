import { FormEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pencil, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { Badge, Button, Card, Field, Modal, Spinner } from '../ui';
import { Input } from '../ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../ui/table';
import { PatternDraft, PatternEditor, PatternTester } from './pattern-editor';
import { useToast } from './toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import { RecognizerView } from '../../lib/types';

interface FormState {
  enabled: boolean;
  context: string;
  contextScore: string;
  patterns: PatternDraft[];
}

const EMPTY_FORM: FormState = {
  enabled: true,
  context: '',
  contextScore: '0.85',
  patterns: [{ regex: '', score: '0.6' }],
};

export default function GlobalRecognizersSection() {
  const { t } = useTranslation();
  const { data, loading, error, reload } =
    useApi<RecognizerView[]>('/recognizers');
  const { toast } = useToast();

  const [query, setQuery] = useState('');
  const [editing, setEditing] = useState<RecognizerView | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!data) return [];
    if (!term) return data;
    return data.filter(
      (view) =>
        view.name.toLowerCase().includes(term) ||
        view.entityType.toLowerCase().includes(term),
    );
  }, [data, query]);

  const openEdit = (view: RecognizerView) => {
    setForm({
      enabled: view.enabled,
      context: view.context.join(', '),
      contextScore: String(view.contextScore),
      patterns: view.patterns.length
        ? view.patterns.map((pattern) => ({
            regex: pattern.regex,
            score: String(pattern.score),
          }))
        : [{ regex: '', score: '0.6' }],
    });
    setEditing(view);
  };

  const patch = (changes: Partial<FormState>) =>
    setForm((current) => ({ ...current, ...changes }));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!editing) return;
    const patterns = form.patterns
      .filter((pattern) => pattern.regex.trim())
      .map((pattern) => ({
        regex: pattern.regex.trim(),
        score: pattern.score === '' ? undefined : Number(pattern.score),
      }));
    if (patterns.length === 0) {
      toast(t('At least one pattern is required'), 'error');
      return;
    }
    setSaving(true);
    try {
      await api(`/recognizers/${encodeURIComponent(editing.key)}`, {
        method: 'POST',
        body: {
          enabled: form.enabled,
          context: form.context
            .split(',')
            .map((word) => word.trim())
            .filter(Boolean),
          contextScore: Number(form.contextScore) || 0.85,
          patterns,
        },
      });
      toast(
        t('Override saved for {{type}}', { type: editing.entityType }),
        'success',
      );
      setEditing(null);
      reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSaving(false);
    }
  };

  const reset = async (view: RecognizerView) => {
    setResetting(view.key);
    try {
      await api(`/recognizers/${encodeURIComponent(view.key)}`, {
        method: 'DELETE',
      });
      toast(
        t('Override reset for {{type}}', { type: view.entityType }),
        'success',
      );
      reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setResetting(null);
    }
  };

  return (
    <Card
      title={t('Global recognizers')}
      subtitle={t(
        'Built-in and file-based recognizers. Overrides apply immediately to every request.',
      )}
      actions={
        <Button icon={<RefreshCw className="size-4" />} onClick={reload}>
          {t('Refresh')}
        </Button>
      }
      padded={false}
    >
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3.5">
        <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-md border border-border bg-background px-3 py-1.5 text-muted-foreground">
          <Search className="size-4" />
          <input
            className="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
            placeholder={t('Search by entity type or recognizer name…')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <Badge tone="default">
          {filtered.length} {t('recognizers')}
        </Badge>
      </div>

      {error && (
        <div className="m-4 rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {error}
        </div>
      )}
      {loading && !data && <Spinner />}

      {data && (
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t('Entity type')}</TableHead>
              <TableHead>{t('Recognizer')}</TableHead>
              <TableHead>{t('Patterns')}</TableHead>
              <TableHead>{t('Context')}</TableHead>
              <TableHead>{t('Status')}</TableHead>
              <TableHead aria-label="Actions" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.map((view) => (
              <TableRow key={view.key}>
                <TableCell>
                  <code className="font-mono text-xs text-muted-foreground">
                    {view.entityType}
                  </code>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {view.name}
                </TableCell>
                <TableCell className="text-sm">
                  {view.patterns.length}
                </TableCell>
                <TableCell className="text-xs text-muted-foreground">
                  {view.context.length
                    ? view.context.slice(0, 4).join(', ')
                    : '—'}
                  {view.context.length > 4 ? '…' : ''}
                </TableCell>
                <TableCell>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge tone={view.enabled ? 'success' : 'default'}>
                      {view.enabled ? 'enabled' : 'disabled'}
                    </Badge>
                    {view.overridden && (
                      <Badge tone="warning">{t('overridden')}</Badge>
                    )}
                  </div>
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-1">
                    {view.overridden && (
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label={t('Reset override')}
                        title="Reset to defaults"
                        loading={resetting === view.key}
                        onClick={() => reset(view)}
                      >
                        <RotateCcw className="size-4" />
                      </Button>
                    )}
                    <Button
                      variant="ghost"
                      className="size-8 p-0"
                      aria-label={t('Edit recognizer')}
                      title="Edit"
                      onClick={() => openEdit(view)}
                    >
                      <Pencil className="size-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Modal
        open={editing !== null}
        title={editing ? `Edit ${editing.entityType}` : 'Edit recognizer'}
        onClose={() => setEditing(null)}
        footer={
          <>
            <Button onClick={() => setEditing(null)}>{t('Cancel')}</Button>
            <Button
              variant="primary"
              loading={saving}
              form="global-recognizer-form"
            >
              {t('Save override')}
            </Button>
          </>
        }
      >
        {editing && (
          <form
            id="global-recognizer-form"
            className="flex flex-col gap-4"
            onSubmit={save}
          >
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="info">{editing.entityType}</Badge>
              <span className="text-xs text-muted-foreground">
                {editing.name}
              </span>
            </div>

            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={form.enabled}
                onChange={(event) => patch({ enabled: event.target.checked })}
              />
              <span>{t('Enabled')}</span>
            </label>

            <Field
              label="Context words"
              hint={t('Comma separated; boost matches nearby.')}
            >
              <Input
                value={form.context}
                onChange={(event) => patch({ context: event.target.value })}
                placeholder={t('phone, mobile, contact')}
              />
            </Field>

            <div className="grid gap-3.5 sm:grid-cols-2">
              <Field
                label="Context score"
                hint={t('Score used when context matches (0–1).')}
              >
                <Input
                  type="number"
                  min={0}
                  max={1}
                  step={0.05}
                  value={form.contextScore}
                  onChange={(event) =>
                    patch({ contextScore: event.target.value })
                  }
                />
              </Field>
            </div>

            <PatternEditor
              patterns={form.patterns}
              onChange={(patterns) => patch({ patterns })}
            />
            <PatternTester patterns={form.patterns} />

            <p className="text-xs text-muted-foreground">
              Overrides are stored in the database; reset them with the ↺ button
              in the table.
            </p>
          </form>
        )}
      </Modal>
    </Card>
  );
}
