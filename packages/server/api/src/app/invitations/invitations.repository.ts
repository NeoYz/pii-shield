import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { DatabaseService } from '../database/database.service';

export interface Invitation {
  id: string;
  email: string;
  role: string;
  invitedBy: string;
  expiresAt: number;
  acceptedAt: string | null;
  createdAt: string;
}

interface InvitationRow extends Invitation {
  tokenHash: string;
}

const SELECT_INVITATION = `
  SELECT id, email, role, token_hash AS tokenHash, invited_by AS invitedBy,
         expires_at AS expiresAt, accepted_at AS acceptedAt, created_at AS createdAt
  FROM invitations`;

@Injectable()
export class InvitationsRepository {
  constructor(private readonly database: DatabaseService) {}

  list(): Invitation[] {
    return (
      this.database.db
        .prepare(`${SELECT_INVITATION} ORDER BY created_at DESC`)
        .all() as InvitationRow[]
    ).map(toInvitation);
  }

  findById(id: string): Invitation | null {
    const row = this.database.db
      .prepare(`${SELECT_INVITATION} WHERE id = ?`)
      .get(id) as InvitationRow | undefined;
    return row ? toInvitation(row) : null;
  }

  findByTokenHash(tokenHash: string): InvitationRow | null {
    const row = this.database.db
      .prepare(`${SELECT_INVITATION} WHERE token_hash = ?`)
      .get(tokenHash) as InvitationRow | undefined;
    return row ?? null;
  }

  findPendingByEmail(email: string): Invitation | null {
    const row = this.database.db
      .prepare(
        `${SELECT_INVITATION} WHERE email = ? AND accepted_at IS NULL ORDER BY created_at DESC LIMIT 1`,
      )
      .get(email.toLowerCase()) as InvitationRow | undefined;
    return row ? toInvitation(row) : null;
  }

  create(input: {
    email: string;
    role: string;
    tokenHash: string;
    invitedBy: string;
    expiresAt: number;
  }): Invitation {
    const invitation: Invitation = {
      id: randomUUID(),
      email: input.email.toLowerCase(),
      role: input.role,
      invitedBy: input.invitedBy,
      expiresAt: input.expiresAt,
      acceptedAt: null,
      createdAt: new Date().toISOString(),
    };
    this.database.db
      .prepare(
        `INSERT INTO invitations (id, email, role, token_hash, invited_by, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        invitation.id,
        invitation.email,
        invitation.role,
        input.tokenHash,
        invitation.invitedBy,
        invitation.expiresAt,
        invitation.createdAt,
      );
    return invitation;
  }

  markAccepted(id: string): void {
    this.database.db
      .prepare('UPDATE invitations SET accepted_at = ? WHERE id = ?')
      .run(new Date().toISOString(), id);
  }

  delete(id: string): boolean {
    return (
      this.database.db.prepare('DELETE FROM invitations WHERE id = ?').run(id)
        .changes > 0
    );
  }
}

function toInvitation(row: InvitationRow): Invitation {
  const { tokenHash: _tokenHash, ...invitation } = row;
  return invitation;
}
