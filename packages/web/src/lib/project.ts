const STORAGE_KEY = 'pii-shield.project';

export function getActiveProjectId(): string | null {
  return localStorage.getItem(STORAGE_KEY);
}

export function setActiveProjectId(projectId: string | null): void {
  if (projectId) localStorage.setItem(STORAGE_KEY, projectId);
  else localStorage.removeItem(STORAGE_KEY);
}
