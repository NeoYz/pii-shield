import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import { User, UserRole, UserStatus } from './users.models';

interface UserRow {
  id: string;
  email: string;
  name: string;
  passwordHash: string | null;
  role: UserRole;
  status: UserStatus;
  imageUrl: string;
  emailVerified: number;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const SELECT_USER = `
  SELECT id, email, name, password_hash AS passwordHash, role, status,
         image_url AS imageUrl, email_verified AS emailVerified,
         last_login_at AS lastLoginAt, created_at AS createdAt, updated_at AS updatedAt
  FROM users`;

@Injectable()
export class UsersRepository {
  constructor(private readonly database: DatabaseService) {}

  count(): number {
    const row = this.database.db
      .prepare('SELECT COUNT(*) AS count FROM users')
      .get() as {
      count: number;
    };
    return row.count;
  }

  countByRole(role: UserRole): number {
    const row = this.database.db
      .prepare(
        "SELECT COUNT(*) AS count FROM users WHERE role = ? AND status != 'disabled'",
      )
      .get(role) as { count: number };
    return row.count;
  }

  findAll(): User[] {
    return (
      this.database.db
        .prepare(`${SELECT_USER} ORDER BY created_at ASC`)
        .all() as UserRow[]
    ).map(toUser);
  }

  findById(id: string): User | null {
    const row = this.database.db
      .prepare(`${SELECT_USER} WHERE id = ?`)
      .get(id) as UserRow | undefined;
    return row ? toUser(row) : null;
  }

  findByEmail(email: string): User | null {
    const row = this.database.db
      .prepare(`${SELECT_USER} WHERE email = ?`)
      .get(email.toLowerCase()) as UserRow | undefined;
    return row ? toUser(row) : null;
  }

  create(input: {
    email: string;
    name: string;
    passwordHash: string | null;
    role: UserRole;
    status?: UserStatus;
  }): User {
    const timestamp = new Date().toISOString();
    const id = randomUUID();
    this.database.db
      .prepare(
        `INSERT INTO users (id, email, name, password_hash, role, status, created_at, updated_at)
         VALUES (@id, @email, @name, @passwordHash, @role, @status, @createdAt, @updatedAt)`,
      )
      .run({
        id,
        email: input.email.toLowerCase(),
        name: input.name,
        passwordHash: input.passwordHash,
        role: input.role,
        status: input.status ?? 'active',
        createdAt: timestamp,
        updatedAt: timestamp,
      });
    return this.findById(id) as User;
  }

  updateRole(id: string, role: UserRole): User | null {
    this.database.db
      .prepare('UPDATE users SET role = ?, updated_at = ? WHERE id = ?')
      .run(role, new Date().toISOString(), id);
    return this.findById(id);
  }

  updateStatus(id: string, status: UserStatus): User | null {
    this.database.db
      .prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, new Date().toISOString(), id);
    return this.findById(id);
  }

  updatePassword(id: string, passwordHash: string): void {
    this.database.db
      .prepare(
        'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?',
      )
      .run(passwordHash, new Date().toISOString(), id);
  }

  updateLastLogin(id: string): void {
    this.database.db
      .prepare(
        'UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?',
      )
      .run(new Date().toISOString(), new Date().toISOString(), id);
  }

  delete(id: string): boolean {
    return (
      this.database.db.prepare('DELETE FROM users WHERE id = ?').run(id)
        .changes > 0
    );
  }
}

function toUser(row: UserRow): User {
  return { ...row, emailVerified: row.emailVerified === 1 };
}
