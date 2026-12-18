import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AuditService } from '../audit/audit.service';
import { UsersRepository } from './users.repository';
import { CreateUserDto } from './users.dto';
import { PublicUser, toPublicUser, User, UserRole } from './users.models';

@Injectable()
export class UsersService {
  constructor(
    private readonly repository: UsersRepository,
    private readonly audit: AuditService,
  ) {}

  list(): PublicUser[] {
    return this.repository.findAll().map(toPublicUser);
  }

  count(): number {
    return this.repository.count();
  }

  async create(
    dto: CreateUserDto,
    actor: string,
  ): Promise<{ user: PublicUser; temporaryPassword: string }> {
    if (this.repository.findByEmail(dto.email)) {
      throw new ConflictException('Email is already registered.');
    }
    const temporaryPassword = randomBytes(9).toString('base64url');
    const passwordHash = await argon2.hash(temporaryPassword, {
      type: argon2.argon2id,
    });
    const user = this.repository.create({
      email: dto.email,
      name: dto.name,
      passwordHash,
      role: dto.role,
      status: 'active',
    });
    this.audit.record(
      'USER_CREATED',
      user.id,
      user.email,
      { role: user.role },
      actor,
    );
    return { user: toPublicUser(user), temporaryPassword };
  }

  updateRole(id: string, role: UserRole, actor: string): PublicUser {
    const user = this.getOrThrow(id);
    this.assertNotLastPlatformAdmin(user, role !== 'platform-admin');
    const updated = this.repository.updateRole(id, role);
    this.audit.record(
      'USER_ROLE_UPDATED',
      id,
      user.email,
      { from: user.role, to: role },
      actor,
    );
    return toPublicUser(updated as User);
  }

  updateStatus(
    id: string,
    status: 'active' | 'disabled',
    actor: string,
  ): PublicUser {
    const user = this.getOrThrow(id);
    this.assertNotLastPlatformAdmin(user, status === 'disabled');
    const updated = this.repository.updateStatus(id, status);
    this.audit.record('USER_STATUS_UPDATED', id, user.email, { status }, actor);
    return toPublicUser(updated as User);
  }

  remove(id: string, actor: string): void {
    const user = this.getOrThrow(id);
    this.assertNotLastPlatformAdmin(user, true);
    this.repository.delete(id);
    this.audit.record('USER_DELETED', id, user.email, '', actor);
  }

  private getOrThrow(id: string): User {
    const user = this.repository.findById(id);
    if (!user) throw new NotFoundException(`User '${id}' not found.`);
    return user;
  }

  private assertNotLastPlatformAdmin(
    user: User,
    removingAccess: boolean,
  ): void {
    if (
      removingAccess &&
      user.role === 'platform-admin' &&
      this.repository.countByRole('platform-admin') <= 1
    ) {
      throw new BadRequestException('At least one platform admin is required.');
    }
  }
}
