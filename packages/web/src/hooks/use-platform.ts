import { useApi } from './use-api';
import { PlatformInfo } from '../lib/platform-types';

export function usePlatform() {
  return useApi<PlatformInfo>('/platform');
}
