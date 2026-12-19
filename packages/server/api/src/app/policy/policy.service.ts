import {
  forwardRef,
  Inject,
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AppsService } from '../apps/apps.service';
import { AuditService } from '../audit/audit.service';
import { Principal } from '../auth/principal';
import { ProjectRole } from '../projects/projects.models';
import { TenantService } from '../projects/tenant.service';
import {
  canRestore,
  EffectivePolicy,
  mergePolicyLayers,
  PolicyEntityInput,
  PolicySimulation,
  simulatePolicy,
} from './policy-engine';
import {
  PolicyDocument,
  PolicyLayer,
  PolicyScopeType,
  validatePolicyDocument,
} from './policy.models';
import { PolicyRepository, PolicyVersionRecord } from './policy.repository';
import { diffPolicyDocuments, PolicyChange } from './policy-diff';

export const PLATFORM_SCOPE_ID = 'platform';

/**
 * Policy management and effective-policy resolution.
 *
 * Scope ownership: platform policies are readable by any authenticated user
 * and writable only by platform admins; project/application policies live in
 * the active project. Request-scoped policies are never persisted.
 */
@Injectable()
export class PolicyService {
  constructor(
    private readonly repository: PolicyRepository,
    @Inject(forwardRef(() => AppsService))
    private readonly apps: AppsService,
    private readonly audit: AuditService,
    private readonly tenant: TenantService = new TenantService(),
  ) {}

  list(scopeType: PolicyScopeType, scopeId: string): PolicyVersionRecord[] {
    this.assertScope(scopeType, scopeId);
    return this.repository.list(scopeType, scopeId);
  }

  createDraft(
    scopeType: PolicyScopeType,
    scopeId: string,
    document: unknown,
    principal: Principal,
  ): PolicyVersionRecord {
    this.assertWriteScope(scopeType, scopeId, principal);
    const policy = validatePolicyDocument(document);
    const record = this.repository.createDraft({
      scopeType,
      scopeId,
      document: policy,
      actor: principal.name,
    });
    this.audit.record(
      'POLICY_DRAFT_CREATED',
      scopeId,
      scopeType,
      { version: record.version },
      principal.name,
    );
    return record;
  }

  publish(
    scopeType: PolicyScopeType,
    scopeId: string,
    version: number,
    principal: Principal,
  ): PolicyVersionRecord {
    this.assertWriteScope(scopeType, scopeId, principal);
    const target = this.version(scopeType, scopeId, version);
    const record = this.repository.publish(target.id);
    this.audit.record(
      'POLICY_PUBLISHED',
      scopeId,
      scopeType,
      { version: record.version },
      principal.name,
    );
    return record;
  }

  /** Publish a copy of an old version as a new version (history is kept). */
  rollback(
    scopeType: PolicyScopeType,
    scopeId: string,
    version: number,
    principal: Principal,
  ): PolicyVersionRecord {
    this.assertWriteScope(scopeType, scopeId, principal);
    const target = this.version(scopeType, scopeId, version);
    const draft = this.repository.createDraft({
      scopeType,
      scopeId,
      document: target.document,
      actor: principal.name,
    });
    const record = this.repository.publish(draft.id);
    this.audit.record(
      'POLICY_ROLLED_BACK',
      scopeId,
      scopeType,
      { fromVersion: version, newVersion: record.version },
      principal.name,
    );
    return record;
  }

  /** Compare two stored versions of the same scope. */
  diff(
    scopeType: PolicyScopeType,
    scopeId: string,
    fromVersion: number,
    toVersion: number,
  ): { from: number; to: number; changes: PolicyChange[] } {
    this.assertScope(scopeType, scopeId);
    const from = this.version(scopeType, scopeId, fromVersion);
    const to = this.version(scopeType, scopeId, toVersion);
    return {
      from: fromVersion,
      to: toVersion,
      changes: diffPolicyDocuments(from.document, to.document),
    };
  }

  /** Merge platform -> project -> application -> request policies. */
  effectiveForRequest(input: {
    appId?: string;
    request?: Partial<PolicyDocument>;
  }): EffectivePolicy {
    const layers: PolicyLayer[] = [];
    const add = (scope: PolicyScopeType, scopeId: string): void => {
      const record = this.repository.findPublished(scope, scopeId);
      if (record) layers.push({ scope, document: record.document });
    };
    add('platform', PLATFORM_SCOPE_ID);
    add('project', this.tenant.projectId);
    if (input.appId) add('application', input.appId);
    if (input.request)
      layers.push({ scope: 'request', document: input.request });
    return mergePolicyLayers(layers);
  }

  canRestore(appId: string | undefined, role: ProjectRole | null): boolean {
    return canRestore(this.effectiveForRequest({ appId }), role);
  }

  /**
   * Effective policy for one application with every contributing layer and
   * its source, so the UI can explain inheritance instead of showing only the
   * merged result.
   */
  effectiveForApplication(appId: string): {
    appId: string;
    effective: ReturnType<typeof mergePolicyLayers>;
    layers: Array<{
      scope: PolicyScopeType;
      scopeId: string;
      version: number | null;
      document: Partial<PolicyDocument>;
    }>;
    lockedFields: string[];
    conflicts: Array<{ field: string; scopes: string[] }>;
  } {
    if (!this.apps.findAny(appId)) {
      throw new NotFoundException(`Application '${appId}' not found.`);
    }
    const sources: Array<[PolicyScopeType, string]> = [
      ['platform', PLATFORM_SCOPE_ID],
      ['project', this.tenant.projectId],
      ['application', appId],
    ];
    const layers = sources.map(([scope, scopeId]) => {
      const record = this.repository.findPublished(scope, scopeId);
      return {
        scope,
        scopeId,
        version: record?.version ?? null,
        document: record?.document ?? {},
      };
    });
    const effective = mergePolicyLayers(
      layers.map((layer) => ({ scope: layer.scope, document: layer.document })),
    );
    const platformFields = Object.keys(layers[0].document);
    const conflicts = platformFields
      .map((field) => ({
        field,
        scopes: layers
          .filter(
            (layer) =>
              (layer.document as Record<string, unknown>)[field] !== undefined,
          )
          .map((layer) => `${layer.scope}:${layer.scopeId}`),
      }))
      .filter((entry) => entry.scopes.length > 1);
    return {
      appId,
      effective,
      layers,
      // Fields constrained by the platform layer cannot be relaxed below it.
      lockedFields: platformFields,
      conflicts,
    };
  }

  /** Dry-run: no state is persisted and no PII is touched. */
  simulate(input: {
    appId?: string;
    request?: Partial<PolicyDocument>;
    entities: PolicyEntityInput[];
  }): PolicySimulation {
    return simulatePolicy(
      this.effectiveForRequest({
        appId: input.appId,
        request: input.request,
      }),
      input.entities,
    );
  }

  private version(
    scopeType: PolicyScopeType,
    scopeId: string,
    version: number,
  ): PolicyVersionRecord {
    const target = this.repository
      .list(scopeType, scopeId)
      .find((record) => record.version === version);
    if (!target) {
      throw new NotFoundException(
        `Policy version ${version} not found for ${scopeType} '${scopeId}'.`,
      );
    }
    return target;
  }

  private assertScope(scopeType: PolicyScopeType, scopeId: string): void {
    if (scopeType === 'platform') return;
    if (scopeType === 'request') {
      throw new BadRequestException('Request policies are not persisted.');
    }
    if (scopeType === 'project') {
      if (scopeId !== this.tenant.projectId) {
        throw new ForbiddenException(
          'Project policy scope must match the active project.',
        );
      }
      return;
    }
    if (!this.apps.findAny(scopeId)) {
      throw new NotFoundException(`Application '${scopeId}' not found.`);
    }
  }

  private assertWriteScope(
    scopeType: PolicyScopeType,
    scopeId: string,
    principal: Principal,
  ): void {
    this.assertScope(scopeType, scopeId);
    if (scopeType === 'platform' && !principal.isPlatformAdmin) {
      throw new ForbiddenException(
        'Platform admin required for platform policy.',
      );
    }
  }
}

export type { PolicyDocument };
