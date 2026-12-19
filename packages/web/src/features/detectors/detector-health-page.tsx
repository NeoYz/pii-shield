import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, Cpu, Database, ShieldCheck } from 'lucide-react';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  PageHeader,
  Spinner,
} from '../../components/ui';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../../components/ui/table';
import { useToast } from '../../components/custom/toast';
import { useApi } from '../../hooks/use-api';
import { api, errorMessage } from '../../lib/api';
import {
  NerBackendsResponse,
  NerModelsResponse,
  StatsResponse,
} from '../../lib/types';

export default function DetectorHealthPage() {
  const { t } = useTranslation();
  const { toast } = useToast();
  const backendsApi = useApi<NerBackendsResponse>('/ner-backends');
  const modelsApi = useApi<NerModelsResponse>('/ner-models');
  const entitiesApi = useApi<string[]>('/supported-entities');
  const statsApi = useApi<StatsResponse>('/stats');
  const [selectedModel, setSelectedModel] = useState('');
  const [saving, setSaving] = useState(false);

  const models = modelsApi.data;
  const activeModel = selectedModel || models?.current || '';
  const entities = entitiesApi.data ?? [];
  const stats = statsApi.data;

  const activateModel = async () => {
    if (!activeModel) return;
    setSaving(true);
    try {
      await api('/ner-models', {
        method: 'PUT',
        body: { model: activeModel },
      });
      toast(t('NER model updated'), 'success');
      setSelectedModel('');
      modelsApi.reload();
    } catch (cause) {
      toast(errorMessage(cause), 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t('Detector health')}
        subtitle={t(
          'Detection backends, the active NER model and the entity types this deployment can produce.',
        )}
      />

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="flex flex-col gap-2 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Activity className="size-4 text-primary" />
            {t('Detection backends')}
          </div>
          {backendsApi.loading ? (
            <Spinner />
          ) : (
            <div className="flex flex-col gap-1.5">
              {(backendsApi.data?.backends ?? []).map((backend) => (
                <div
                  key={backend.id}
                  className="flex items-center justify-between gap-2 text-sm"
                >
                  <span className="font-mono">{backend.id}</span>
                  <Badge tone={backend.enabled ? 'success' : 'default'}>
                    {backend.enabled ? t('Enabled') : t('Disabled')}
                  </Badge>
                </div>
              ))}
              <p className="mt-1 text-xs text-gray-11">
                {t('Defaults')}:{' '}
                <span className="font-mono">
                  {backendsApi.data?.defaults.join(', ') || t('none')}
                </span>
              </p>
            </div>
          )}
        </Card>

        <Card className="flex flex-col gap-2 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Cpu className="size-4 text-primary" />
            {t('NER model')}
          </div>
          {modelsApi.loading ? (
            <Spinner />
          ) : (
            <>
              <p className="text-sm">
                {t('Current model')}:{' '}
                <span className="font-mono">{models?.current}</span>
              </p>
              <p className="text-xs text-gray-11">
                {t('Default')}:{' '}
                <span className="font-mono">{models?.default}</span>
              </p>
              <div className="mt-2 flex gap-2">
                <select
                  aria-label={t('NER model')}
                  className="h-8 min-w-0 flex-1 rounded-md border border-gray-8 bg-gray-1 px-2 text-sm"
                  value={activeModel}
                  onChange={(event) => setSelectedModel(event.target.value)}
                >
                  {(models?.catalog ?? []).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  loading={saving}
                  disabled={!selectedModel || selectedModel === models?.current}
                  onClick={() => void activateModel()}
                >
                  {t('Activate')}
                </Button>
              </div>
            </>
          )}
        </Card>

        <Card className="flex flex-col gap-2 p-4">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Database className="size-4 text-primary" />
            {t('Platform stats')}
          </div>
          {statsApi.loading ? (
            <Spinner />
          ) : stats ? (
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <dt className="text-gray-11">{t('Applications')}</dt>
              <dd className="text-end font-mono">{stats.apps}</dd>
              <dt className="text-gray-11">{t('Active sessions')}</dt>
              <dd className="text-end font-mono">{stats.sessions}</dd>
              <dt className="text-gray-11">{t('Entity types')}</dt>
              <dd className="text-end font-mono">{stats.supportedEntities}</dd>
              <dt className="text-gray-11">{t('Strategies configured')}</dt>
              <dd className="text-end font-mono">
                {stats.strategiesConfigured}
              </dd>
            </dl>
          ) : (
            <EmptyState title={t('No data')} />
          )}
        </Card>
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3 text-sm font-semibold">
          <ShieldCheck className="size-4 text-primary" />
          {t('Model catalog')}
        </div>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('Model')}</TableHead>
              <TableHead>{t('Language')}</TableHead>
              <TableHead>{t('Notes')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {(models?.catalog ?? []).map((option) => (
              <TableRow key={option.id}>
                <TableCell className="font-mono text-xs">{option.id}</TableCell>
                <TableCell>{option.language}</TableCell>
                <TableCell className="text-xs text-gray-11">
                  {option.note}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <Card className="flex flex-col gap-3 p-4">
        <div className="text-sm font-semibold">
          {t('Supported entity types')} ({entities.length})
        </div>
        {entitiesApi.loading ? (
          <Spinner />
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {entities.map((entity) => (
              <Badge key={entity} tone="default" className="font-mono">
                {entity}
              </Badge>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
