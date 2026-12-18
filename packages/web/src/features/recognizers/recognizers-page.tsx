import { FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Braces, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import {
  PatternDraft,
  PatternEditor,
  PatternTester,
} from '../../components/custom/pattern-editor';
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
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import { useToast } from '../../components/custom/toast';
import GlobalRecognizersSection from '../../components/custom/global-recognizers-section';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import { CustomRecognizer } from '../../lib/types';

interface FormState {
  name: string;
  entityType: string;
  context: string;
  contextScore: string;
  enabled: boolean;
  patterns: PatternDraft[];
}

const EMPTY_FORM: FormState = {
  name: '',
  entityType: '',
  context: '',
  contextScore: '0.85',
  enabled: true,
  patterns: [{ regex: '', score: '0.6' }],
};

type Editor = { mode: 'create' } | { mode: 'edit'; record: CustomRecognizer };

export default function CustomRecognizersPage() {
  const { t } = useTranslation();
  const {
    data: recognizers,
    loading,
    error,
    reload,
  } = useApi<CustomRecognizer[]>('/custom-recognizers');
  const { toast } = useToast();

  const [editor, setEditor] = useState<Editor | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<CustomRecognizer | null>(
    null,
  );
  const [deleting, setDeleting] = useState(false);

  const openCreate = () => {
    setForm(EMPTY_FORM);
    setEditor({ mode: 'create' });
  };

  const openEdit = (record: CustomRecognizer) => {
    setForm({
      name: record.name,
      entityType: record.entityType,
      context: record.context.join(', '),
      contextScore: String(record.contextScore),
      enabled: record.enabled,
      patterns: record.patterns.map((pattern) => ({
        regex: pattern.regex,
        score: String(pattern.score ?? 0.5),
      })),
    });
    setEditor({ mode: 'edit', record });
  };

  const patch = (changes: Partial<FormState>) =>
    setForm((current) => ({ ...current, ...changes }));

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!editor) return;
    const patterns = form.patterns
      .map((pattern) => ({
        regex: pattern.regex.trim(),
        score: pattern.score === '' ? undefined : Number(pattern.score),
      }))
      .filter((pattern) => pattern.regex);
    if (!form.name.trim() || !form.entityType.trim() || patterns.length === 0) {
      toast(
        t('Name, entity type and at least one pattern are required'),
        'error',
      );
      return;
    }
    const body = {
      name: form.name.trim(),
      entityType: form.entityType.trim(),
      context: form.context
        .split(',')
        .map((word) => word.trim())
        .filter(Boolean),
      contextScore: Number(form.contextScore) || 0.85,
      enabled: form.enabled,
      patterns,
    };
    setSaving(true);
    try {
      if (editor.mode === 'create') {
        await api('/custom-recognizers', { method: 'POST', body });
        toast(
          t('Recognizer "{{type}}" created', { type: body.entityType }),
          'success',
        );
      } else {
        await api(`/custom-recognizers/${editor.record.id}`, {
          method: 'POST',
          body,
        });
        toast(
          t('Recognizer "{{type}}" updated', { type: body.entityType }),
          'success',
        );
      }
      setEditor(null);
      reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!pendingDelete) return;
    setDeleting(true);
    try {
      await api(`/custom-recognizers/${pendingDelete.id}`, {
        method: 'DELETE',
      });
      toast(
        t('Recognizer "{{type}}" deleted', { type: pendingDelete.entityType }),
        'success',
      );
      setPendingDelete(null);
      reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t('Recognizers')}
        subtitle={t(
          'Built-in recognizers plus regex entity types defined at runtime. Changes apply immediately to the Playground and per-app strategies.',
        )}
        actions={
          <>
            <Button icon={<RefreshCw className="size-4" />} onClick={reload}>
              {t('Refresh')}
            </Button>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={openCreate}
            >
              {t('New custom recognizer')}
            </Button>
          </>
        }
      />

      <GlobalRecognizersSection />

      {error && (
        <div className="rounded-lg border border-destructive/30 bg-destructive/10 px-3.5 py-3 text-sm text-danger-11">
          {error}
        </div>
      )}

      <Card padded={false}>
        {loading && !recognizers && <Spinner />}

        {recognizers && recognizers.length === 0 && (
          <EmptyState
            icon={<Braces className="size-5" />}
            title="No runtime recognizers yet"
            description={t(
              'Define an entity type with one or more regex patterns, e.g. CISCO_VERSION. The built-in recognizers are always active.',
            )}
            action={
              <Button
                variant="primary"
                icon={<Plus className="size-4" />}
                onClick={openCreate}
              >
                {t('New recognizer')}
              </Button>
            }
          />
        )}

        {recognizers && recognizers.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t('Entity type')}</TableHead>
                <TableHead>{t('Name')}</TableHead>
                <TableHead>{t('Patterns')}</TableHead>
                <TableHead>{t('Context')}</TableHead>
                <TableHead>{t('Enabled')}</TableHead>
                <TableHead aria-label="Actions" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {recognizers.map((record) => (
                <TableRow key={record.id}>
                  <TableCell>
                    <code className="font-mono text-xs text-muted-foreground">
                      {record.entityType}
                    </code>
                  </TableCell>
                  <TableCell className="text-sm">{record.name}</TableCell>
                  <TableCell>
                    <div className="flex flex-col gap-0.5">
                      {record.patterns.slice(0, 2).map((pattern, index) => (
                        <code
                          key={index}
                          className="font-mono text-xs text-muted-foreground"
                        >
                          {pattern.regex.length > 42
                            ? `${pattern.regex.slice(0, 42)}…`
                            : pattern.regex}
                        </code>
                      ))}
                      {record.patterns.length > 2 && (
                        <span className="text-xs text-muted-foreground">
                          +{record.patterns.length - 2} {t('more')}
                        </span>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {record.context.length ? record.context.join(', ') : '—'}
                  </TableCell>
                  <TableCell>
                    <Badge tone={record.enabled ? 'success' : 'default'}>
                      {record.enabled ? 'enabled' : 'disabled'}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label={t('Edit recognizer')}
                        onClick={() => openEdit(record)}
                      >
                        <Pencil className="size-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        className="size-8 p-0"
                        aria-label={t('Delete recognizer')}
                        onClick={() => setPendingDelete(record)}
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
        open={editor !== null}
        title={
          editor?.mode === 'edit'
            ? `Edit ${editor.record.entityType}`
            : 'New recognizer'
        }
        onClose={() => setEditor(null)}
        footer={
          <>
            <Button onClick={() => setEditor(null)}>{t('Cancel')}</Button>
            <Button variant="primary" loading={saving} form="recognizer-form">
              {editor?.mode === 'edit' ? 'Save changes' : 'Create recognizer'}
            </Button>
          </>
        }
      >
        <form
          id="recognizer-form"
          className="flex flex-col gap-4"
          onSubmit={save}
        >
          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field
              label="Entity type"
              hint={t('Uppercase label, e.g. CISCO_VERSION.')}
            >
              <Input
                value={form.entityType}
                onChange={(event) => patch({ entityType: event.target.value })}
                placeholder={t('CISCO_VERSION')}
              />
            </Field>
            <Field label="Recognizer name">
              <Input
                value={form.name}
                onChange={(event) => patch({ name: event.target.value })}
                placeholder={t('CiscoVersionRecognizer')}
              />
            </Field>
          </div>

          <Field
            label="Context words"
            hint={t('Comma separated; they boost matches nearby.')}
          >
            <Input
              value={form.context}
              onChange={(event) => patch({ context: event.target.value })}
              placeholder={t('cisco, ios, firmware, version')}
            />
          </Field>

          <PatternEditor
            patterns={form.patterns}
            onChange={(patterns) => patch({ patterns })}
          />

          <div className="grid gap-3.5 sm:grid-cols-2">
            <Field
              label="Context score"
              hint={t('Score used when a context word is nearby (0–1).')}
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
            <label className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={form.enabled}
                onChange={(event) => patch({ enabled: event.target.checked })}
              />
              <span>{t('Enabled')}</span>
            </label>
          </div>

          <PatternTester patterns={form.patterns} />
        </form>
      </Modal>

      <Modal
        open={pendingDelete !== null}
        title={t('Delete recognizer')}
        onClose={() => setPendingDelete(null)}
        footer={
          <>
            <Button onClick={() => setPendingDelete(null)}>
              {t('Cancel')}
            </Button>
            <Button
              variant="danger"
              loading={deleting}
              onClick={remove}
              icon={<Trash2 className="size-4" />}
            >
              {t('Delete')}
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted-foreground">
          Delete{' '}
          <strong className="text-foreground">
            {pendingDelete?.entityType}
          </strong>
          ? Per-app strategies that reference it stay in the database but stop
          matching anything.
        </p>
      </Modal>
    </div>
  );
}
