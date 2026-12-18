export type UserRole = 'platform-admin' | 'admin' | 'user';
export type UserStatus = 'active' | 'invited' | 'disabled';

export interface User {
  id: string;
  email: string;
  name: string;
  passwordHash: string | null;
  role: UserRole;
  status: UserStatus;
  imageUrl: string;
  emailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  status: UserStatus;
  imageUrl: string;
  emailVerified: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export const USER_ROLES: UserRole[] = ['platform-admin', 'admin', 'user'];

export function toPublicUser(user: User): PublicUser {
  const {
    passwordHash: _passwordHash,
    updatedAt: _updatedAt,
    ...publicUser
  } = user;
  return publicUser;
}

export function rolesForUserRole(role: UserRole): string[] {
  if (role === 'platform-admin') return ['platform-admin', 'admin', 'user'];
  if (role === 'admin') return ['admin', 'user'];
  return ['user'];
}
