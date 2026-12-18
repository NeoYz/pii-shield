import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { ProjectsRepository } from './projects.repository';
import { AddProjectMemberDto, CreateProjectDto } from './projects.dto';
import { Project, ProjectMember, ProjectMemberView } from './projects.models';
import { Principal } from '../auth/principal';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class ProjectsService {
  constructor(
    private readonly repository: ProjectsRepository,
    private readonly audit: AuditService,
    private readonly database: DatabaseService,
  ) {}

  list(principal?: Principal): Project[] {
    if (principal?.subject && !principal.isPlatformAdmin) {
      return this.repository.findMembershipsForUser(principal.subject);
    }
    return this.repository.findAll();
  }

  get(id: string): Project {
    const project = this.repository.findById(id);
    if (!project) throw new NotFoundException(`Project '${id}' not found.`);
    return project;
  }

  create(dto: CreateProjectDto, principal: Principal): Project {
    const project = this.repository.create(dto.displayName.trim());
    if (
      principal.subject &&
      principal.kind !== 'service' &&
      principal.kind !== 'anonymous'
    ) {
      this.repository.addMember(project.id, principal.subject, 'owner');
    }
    this.audit.record(
      'PROJECT_CREATED',
      project.id,
      project.displayName,
      '',
      principal.name,
    );
    return project;
  }

  listMembers(projectId: string): ProjectMemberView[] {
    this.get(projectId);
    return this.repository.listMembers(projectId);
  }

  addMember(
    projectId: string,
    dto: AddProjectMemberDto,
    actor: string,
  ): ProjectMember {
    this.get(projectId);
    const member = this.repository.addMember(projectId, dto.userId, dto.role);
    this.audit.record(
      'PROJECT_MEMBER_ADDED',
      projectId,
      dto.userId,
      { role: dto.role },
      actor,
    );
    return member;
  }

  exportData(projectId: string, actor: string): Record<string, unknown> {
    const project = this.get(projectId);
    const db = this.database.db;
    const exported = {
      project,
      members: this.repository.listMembers(projectId),
      apps: db
        .prepare('SELECT * FROM apps WHERE project_id = ?')
        .all(projectId),
      customRecognizers: db
        .prepare('SELECT * FROM custom_recognizers WHERE project_id = ?')
        .all(projectId),
      recognizerOverrides: db
        .prepare('SELECT * FROM recognizer_overrides WHERE project_id = ?')
        .all(projectId),
      usageEvents: db
        .prepare(
          'SELECT * FROM usage_events WHERE project_id = ? ORDER BY created_at DESC LIMIT 10000',
        )
        .all(projectId),
      auditLog: db
        .prepare(
          'SELECT * FROM audit_log WHERE project_id = ? ORDER BY timestamp DESC LIMIT 10000',
        )
        .all(projectId),
      exportedAt: new Date().toISOString(),
    };
    this.audit.record(
      'PROJECT_DATA_EXPORTED',
      projectId,
      project.displayName,
      '',
      actor,
    );
    return exported;
  }

  deleteData(projectId: string, actor: string): Record<string, number> {
    const project = this.get(projectId);
    const db = this.database.db;
    const tables = [
      'apps',
      'sessions',
      'audit_log',
      'custom_recognizers',
      'recognizer_overrides',
      'usage_events',
      'finetune_jobs',
      'finetuned_models',
    ];
    const deleted: Record<string, number> = {};
    const remove = db.transaction(() => {
      for (const table of tables) {
        deleted[table] = db
          .prepare(`DELETE FROM ${table} WHERE project_id = ?`)
          .run(projectId).changes;
      }
    });
    remove();
    this.audit.record(
      'PROJECT_DATA_DELETED',
      projectId,
      project.displayName,
      deleted,
      actor,
    );
    return deleted;
  }

  removeMember(projectId: string, userId: string, actor: string): void {
    this.get(projectId);
    if (!this.repository.removeMember(projectId, userId)) {
      throw new NotFoundException(
        `Member '${userId}' not found in project '${projectId}'.`,
      );
    }
    this.audit.record('PROJECT_MEMBER_REMOVED', projectId, userId, '', actor);
  }
}
