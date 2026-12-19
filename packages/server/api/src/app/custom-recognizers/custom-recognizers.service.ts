import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import {
  CreateCustomRecognizerDto,
  CustomPatternDto,
  UpdateCustomRecognizerDto,
} from './custom-recognizers.dto';
import {
  CustomRecognizerRecord,
  CustomRecognizersRepository,
} from './custom-recognizers.repository';
import { RecognizerRegistryService } from '../recognizers/recognizer-registry.service';
import { assertSafeRegex } from '../pii/recognizers/regex-safety';

export const MAX_PATTERNS_PER_RECOGNIZER = 50;

/**
 * CRUD for regex recognizers defined from the admin panel.
 *
 * Every change asks the registry to rebuild the engine's recognizer list, so
 * a new entity type is usable in the Playground (and configurable per app)
 * without restarting the API.
 */
@Injectable()
export class CustomRecognizersService {
  constructor(
    private readonly repository: CustomRecognizersRepository,
    private readonly registry: RecognizerRegistryService,
    private readonly audit: AuditService,
  ) {}

  list(): CustomRecognizerRecord[] {
    return this.repository.findAll();
  }

  create(
    dto: CreateCustomRecognizerDto,
    actor: string,
  ): CustomRecognizerRecord {
    this.validatePatterns(dto.patterns);
    const record = this.repository.create(dto);
    this.registry.refresh();
    this.audit.record(
      'CUSTOM_RECOGNIZER_CREATED',
      record.id,
      record.entityType,
      {
        name: record.name,
        patterns: record.patterns.length,
        context: record.context,
      },
      actor,
    );
    return record;
  }

  update(
    id: string,
    dto: UpdateCustomRecognizerDto,
    actor: string,
  ): CustomRecognizerRecord {
    if (dto.patterns) this.validatePatterns(dto.patterns);
    const record = this.repository.update(id, dto);
    if (!record)
      throw new NotFoundException(`Custom recognizer '${id}' not found.`);
    this.registry.refresh();
    this.audit.record(
      'CUSTOM_RECOGNIZER_UPDATED',
      record.id,
      record.entityType,
      {
        name: record.name,
        enabled: record.enabled,
        patterns: record.patterns.length,
      },
      actor,
    );
    return record;
  }

  remove(id: string, actor: string): void {
    const existing = this.repository.findById(id);
    if (!this.repository.delete(id)) {
      throw new NotFoundException(`Custom recognizer '${id}' not found.`);
    }
    this.registry.refresh();
    this.audit.record(
      'CUSTOM_RECOGNIZER_DELETED',
      id,
      existing?.entityType ?? '',
      { name: existing?.name ?? '' },
      actor,
    );
  }

  private validatePatterns(patterns: CustomPatternDto[]): void {
    if (!patterns?.length) {
      throw new BadRequestException('At least one pattern is required.');
    }
    if (patterns.length > MAX_PATTERNS_PER_RECOGNIZER) {
      throw new BadRequestException(
        `At most ${MAX_PATTERNS_PER_RECOGNIZER} patterns are allowed per recognizer.`,
      );
    }
    for (const pattern of patterns) {
      try {
        assertSafeRegex(pattern.regex);
      } catch (cause) {
        throw new BadRequestException(
          `Unsafe regular expression '${pattern.regex}': ${(cause as Error).message}`,
        );
      }
      try {
        new RegExp(pattern.regex);
      } catch (cause) {
        throw new BadRequestException(
          `Invalid regular expression '${pattern.regex}': ${(cause as Error).message}`,
        );
      }
    }
  }
}
