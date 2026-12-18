import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { UsersRepository } from '../users/users.repository';
import { UserRole } from '../users/users.models';
import {
  LocalAuthService,
  AuthSession,
  RequestMeta,
} from '../auth/local-auth.service';
import { hashToken } from '../auth/auth-tokens.service';
import { EmailService } from '../mail/email.service';
import { invitationEmail } from '../mail/email.templates';
import { PlatformService } from '../platform/platform.service';
import { AuditService } from '../audit/audit.service';
import { InvitationsRepository, Invitation } from './invitations.repository';
import { AcceptInvitationDto, CreateInvitationDto } from './invitations.dto';

const INVITATION_TTL_SECONDS = 7 * 24 * 3600;

@Injectable()
export class InvitationsService {
  constructor(
    private readonly repository: InvitationsRepository,
    private readonly users: UsersRepository,
    private readonly localAuth: LocalAuthService,
    private readonly email: EmailService,
    private readonly platform: PlatformService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  list(): Invitation[] {
    return this.repository.list();
  }

  async create(
    dto: CreateInvitationDto,
    actor: string,
  ): Promise<{ invitation: Invitation; delivered: boolean }> {
    const email = dto.email.toLowerCase();
    if (this.users.findByEmail(email)) {
      throw new ConflictException('Email is already registered.');
    }
    const pending = this.repository.findPendingByEmail(email);
    if (pending) this.repository.delete(pending.id);

    const token = randomBytes(32).toString('base64url');
    const invitation = this.repository.create({
      email,
      role: dto.role,
      tokenHash: hashToken(token),
      invitedBy: actor,
      expiresAt: Math.floor(Date.now() / 1000) + INVITATION_TTL_SECONDS,
    });

    const delivery = await this.email.send(
      invitationEmail({
        websiteName: this.platform.branding.websiteName,
        email,
        role: invitation.role,
        link: `${this.webUrl()}/accept-invitation?token=${token}`,
      }),
    );
    this.audit.record(
      'INVITATION_CREATED',
      invitation.id,
      email,
      { role: invitation.role, delivered: delivery.delivered },
      actor,
    );
    return { invitation, delivered: delivery.delivered };
  }

  async accept(
    dto: AcceptInvitationDto,
    meta: RequestMeta,
  ): Promise<AuthSession> {
    const record = this.repository.findByTokenHash(hashToken(dto.token));
    if (
      !record ||
      record.acceptedAt ||
      record.expiresAt < Math.floor(Date.now() / 1000)
    ) {
      throw new BadRequestException('Invalid or expired invitation.');
    }
    if (this.users.findByEmail(record.email)) {
      throw new ConflictException('Email is already registered.');
    }

    const user = this.users.create({
      email: record.email,
      name: dto.name,
      passwordHash: await argon2.hash(dto.password, { type: argon2.argon2id }),
      role: record.role as UserRole,
      status: 'active',
    });
    this.repository.markAccepted(record.id);
    this.audit.record(
      'INVITATION_ACCEPTED',
      record.id,
      record.email,
      '',
      record.email,
    );
    return this.localAuth.issueSessionForUser(user, meta);
  }

  revoke(id: string, actor: string): void {
    const invitation = this.repository.findById(id);
    if (!invitation)
      throw new NotFoundException(`Invitation '${id}' not found.`);
    this.repository.delete(id);
    this.audit.record('INVITATION_REVOKED', id, invitation.email, '', actor);
  }

  private webUrl(): string {
    return this.config.get<string>('WEB_URL') ?? 'http://localhost:5173';
  }
}
