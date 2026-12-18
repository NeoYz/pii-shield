export const DEFAULT_PROJECT_ID = '00000000-0000-0000-0000-000000000001';

export type ProjectRole = 'owner' | 'admin' | 'member';

export interface Project {
  id: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectMember {
  projectId: string;
  userId: string;
  role: ProjectRole;
  createdAt: string;
}

export interface ProjectMemberView extends ProjectMember {
  name: string;
  email: string;
}

export const PROJECT_ROLES: ProjectRole[] = ['owner', 'admin', 'member'];
