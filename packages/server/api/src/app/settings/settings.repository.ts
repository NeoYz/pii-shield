import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

/** Key/value store for runtime settings, scoped per project ('' = platform). */
@Injectable()
export class SettingsRepository {
  constructor(private readonly database: DatabaseService) {}

  get(key: string, projectId = ''): string | null {
    const row = this.database.db
      .prepare('SELECT value FROM settings WHERE key = ? AND project_id = ?')
      .get(key, projectId) as { value: string } | undefined;
    return row?.value ?? null;
  }

  /** Project value, falling back to the platform-level value. */
  getScoped(key: string, projectId: string): string | null {
    return this.get(key, projectId) ?? this.get(key);
  }

  set(key: string, value: string, projectId = ''): void {
    this.database.db
      .prepare(
        `INSERT OR REPLACE INTO settings (project_id, key, value, updated_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(projectId, key, value, new Date().toISOString());
  }

  delete(key: string, projectId = ''): boolean {
    return (
      this.database.db
        .prepare('DELETE FROM settings WHERE key = ? AND project_id = ?')
        .run(key, projectId).changes > 0
    );
  }
}
