import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';
import {
  Project,
  ProjectMember,
  ProjectMemberView,
  ProjectRole,
} from './projects.models';

interface ProjectRow {
  id: string;
  displayName: string;
  createdAt: string;
  updatedAt: string;
}

@Injectable()
export class ProjectsRepository {
  constructor(private readonly database: DatabaseService) {}

  findAll(): Project[] {
    return this.database.db
      .prepare(
        'SELECT id, display_name AS displayName, created_at AS createdAt, updated_at AS updatedAt FROM projects ORDER BY created_at ASC',
      )
      .all() as ProjectRow[];
  }

  findById(id: string): Project | null {
    const row = this.database.db
      .prepare(
        'SELECT id, display_name AS displayName, created_at AS createdAt, updated_at AS updatedAt FROM projects WHERE id = ?',
      )
      .get(id) as ProjectRow | undefined;
    return row ?? null;
  }

  create(displayName: string): Project {
    const timestamp = new Date().toISOString();
    const project: Project = {
      id: randomUUID(),
      displayName,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.database.db
      .prepare(
        'INSERT INTO projects (id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?)',
      )
      .run(
        project.id,
        project.displayName,
        project.createdAt,
        project.updatedAt,
      );
    return project;
  }

  findMembershipsForUser(userId: string): Project[] {
    return this.database.db
      .prepare(
        `SELECT p.id, p.display_name AS displayName, p.created_at AS createdAt, p.updated_at AS updatedAt
         FROM projects p JOIN project_members m ON m.project_id = p.id
         WHERE m.user_id = ? ORDER BY p.created_at ASC`,
      )
      .all(userId) as ProjectRow[];
  }

  isMember(projectId: string, userId: string): boolean {
    const row = this.database.db
      .prepare(
        'SELECT 1 FROM project_members WHERE project_id = ? AND user_id = ?',
      )
      .get(projectId, userId);
    return row !== undefined;
  }

  memberRole(projectId: string, userId: string): ProjectRole | null {
    const row = this.database.db
      .prepare(
        'SELECT role FROM project_members WHERE project_id = ? AND user_id = ?',
      )
      .get(projectId, userId) as { role: ProjectRole } | undefined;
    return row?.role ?? null;
  }

  listMembers(projectId: string): ProjectMemberView[] {
    return this.database.db
      .prepare(
        `SELECT m.project_id AS projectId, m.user_id AS userId, m.role, m.created_at AS createdAt,
                u.name, u.email
         FROM project_members m JOIN users u ON u.id = m.user_id
         WHERE m.project_id = ? ORDER BY m.created_at ASC`,
      )
      .all(projectId) as ProjectMemberView[];
  }

  addMember(
    projectId: string,
    userId: string,
    role: ProjectRole,
  ): ProjectMember {
    const member: ProjectMember = {
      projectId,
      userId,
      role,
      createdAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `INSERT INTO project_members (project_id, user_id, role, created_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(project_id, user_id) DO UPDATE SET role = excluded.role`,
      )
      .run(member.projectId, member.userId, member.role, member.createdAt);
    return member;
  }

  removeMember(projectId: string, userId: string): boolean {
    return (
      this.database.db
        .prepare(
          'DELETE FROM project_members WHERE project_id = ? AND user_id = ?',
        )
        .run(projectId, userId).changes > 0
    );
  }

  count(): number {
    const row = this.database.db
      .prepare('SELECT COUNT(*) AS count FROM projects')
      .get() as {
      count: number;
    };
    return row.count;
  }
}
