import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '../lib/api';

interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Thin TanStack Query adapter with the shape the pages already consume.
 * Query keys are the request path, so mutations can invalidate by prefix.
 */
export function useApi<T>(path: string | null): ApiState<T> {
  const query = useQuery({
    queryKey: ['api', path],
    queryFn: () => api<T>(path as string),
    enabled: Boolean(path),
    retry: false,
  });

  return {
    data: query.data ?? null,
    loading: query.isLoading || query.isFetching,
    error: query.error ? errorMessage(query.error) : null,
    reload: () => {
      void query.refetch();
    },
  };
}

export function apiQueryKey(path: string): string[] {
  return ['api', path];
}
