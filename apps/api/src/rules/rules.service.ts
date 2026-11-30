import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateRuleDto,
  ListRulesDto,
  RuleDefinitionDto,
  TestRuleDto,
  UpdateRuleDto,
} from './dto/rule.dto';
import { evaluateCondition, evaluateRule, isValidRuleDefinition } from './rule-evaluation';
import {
  FraudRuleRecord,
  RULE_FIELDS,
  RuleAction,
  RuleCondition,
  RuleConditionValue,
  RuleDefinition,
  RuleField,
  RuleSample,
} from './rule-contract';

interface Actor {
  id: string;
  role: Role;
  orgId: string | null;
}

interface RuleOutcome {
  action: RuleAction | null;
  ruleIds: string[];
  reason: string | null;
}

const COLUMNS = Prisma.sql`
  "id", "orgId", "name", "description", "priority", "conditions", "action",
  "enabled", "version", "createdById", "updatedById", "createdAt", "updatedAt"
`;

function definition(dto: RuleDefinitionDto): RuleDefinition {
  return {
    match: dto.match,
    conditions: dto.conditions.map((condition) => ({
      field: condition.field,
      operator: condition.operator,
      value: condition.value as RuleConditionValue,
    })),
  };
}

function mapRow(row: Record<string, unknown>): FraudRuleRecord {
  const raw = row.conditions;
  return {
    id: String(row.id),
    orgId: String(row.orgId),
    name: String(row.name),
    description: row.description === null || row.description === undefined ? null : String(row.description),
    priority: Number(row.priority),
    conditions: isValidRuleDefinition(raw)
      ? raw
      : { match: 'ALL', conditions: [] },
    action: row.action === 'BLOCK' ? 'BLOCK' : 'REVIEW',
    enabled: row.enabled === true,
    version: Number(row.version),
    createdById: String(row.createdById),
    updatedById: String(row.updatedById),
    createdAt: row.createdAt as Date,
    updatedAt: row.updatedAt as Date,
  };
}

function publicRule(rule: FraudRuleRecord) {
  return {
    id: rule.id,
    orgId: rule.orgId,
    name: rule.name,
    description: rule.description,
    priority: rule.priority,
    match: rule.conditions.match,
    conditions: rule.conditions.conditions,
    action: rule.action,
    enabled: rule.enabled,
    version: rule.version,
    createdById: rule.createdById,
    updatedById: rule.updatedById,
    createdAt: rule.createdAt.toISOString(),
    updatedAt: rule.updatedAt.toISOString(),
  };
}

function safeSample(sample: Record<string, unknown>): RuleSample {
  const output: RuleSample = {};
  for (const field of RULE_FIELDS) {
    const value = sample[field];
    if (typeof value === 'string' || typeof value === 'number') {
      (output as Record<string, string | number>)[field] = value;
    }
  }
  return output;
}

/** Tenant-scoped rule inventory and a stateless dry-run test mode. */
@Injectable()
export class RulesService {
  constructor(private readonly prisma: PrismaService) {}

  private resolveScope(dto: ListRulesDto | CreateRuleDto, actor: Actor) {
    const requested = dto.orgId?.trim() ?? null;
    if (actor.role === Role.SUPER_ADMIN) {
      return { orgId: requested, platformAggregate: requested === null };
    }
    if (!actor.orgId) throw new ForbiddenException('Tenant context is required for rules.');
    if (requested && requested !== actor.orgId) {
      throw new ForbiddenException('Cross-tenant rules are not permitted.');
    }
    return { orgId: actor.orgId, platformAggregate: false };
  }

  private async findById(id: string, actor: Actor): Promise<FraudRuleRecord> {
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT ${COLUMNS} FROM "FraudRule" WHERE "id" = ${id}
    `);
    const rule = rows[0] ? mapRow(rows[0]) : null;
    if (!rule) throw new NotFoundException('Rule not found.');
    if (actor.role !== Role.SUPER_ADMIN && rule.orgId !== actor.orgId) {
      throw new ForbiddenException('Cross-tenant rules are not permitted.');
    }
    return rule;
  }

  private async audit(actor: Actor, orgId: string, action: string, rule: FraudRuleRecord) {
    await this.prisma.auditLog.create({
      data: {
        orgId,
        userId: actor.id,
        action,
        entity: 'FraudRule',
        entityId: rule.id,
        metadata: { name: rule.name, version: rule.version, action: rule.action, enabled: rule.enabled },
      },
    });
  }

  async list(dto: ListRulesDto, actor: Actor) {
    const scope = this.resolveScope(dto, actor);
    const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
    if (scope.orgId) conditions.push(Prisma.sql`"orgId" = ${scope.orgId}`);
    if (dto.enabled !== undefined) conditions.push(Prisma.sql`"enabled" = ${dto.enabled}`);

    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT ${COLUMNS} FROM "FraudRule"
      WHERE ${Prisma.join(conditions, ' AND ')}
      ORDER BY "priority" ASC, "name" ASC
    `);
    return {
      generatedAt: new Date().toISOString(),
      scope: { platformAggregate: scope.platformAggregate, orgId: scope.orgId },
      rules: rows.map(mapRow).map(publicRule),
    };
  }

  async create(dto: CreateRuleDto, actor: Actor) {
    const scope = this.resolveScope(dto, actor);
    if (!scope.orgId) throw new BadRequestException('A tenant organisation is required.');
    const organisation = await this.prisma.organization.findUnique({
      where: { id: scope.orgId },
      select: { id: true },
    });
    if (!organisation) throw new NotFoundException('Organisation not found.');

    const ruleDefinition = definition(dto);
    if (!isValidRuleDefinition(ruleDefinition)) {
      throw new BadRequestException('Rule conditions are invalid.');
    }
    const id = randomUUID();
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      INSERT INTO "FraudRule" (
        "id", "orgId", "name", "description", "priority", "conditions", "action",
        "enabled", "version", "createdById", "updatedById", "createdAt", "updatedAt"
      ) VALUES (
        ${id}, ${scope.orgId}, ${dto.name.trim()}, ${dto.description?.trim() || null},
        ${dto.priority}, ${JSON.stringify(ruleDefinition)}::jsonb, ${dto.action},
        ${dto.enabled}, 1, ${actor.id}, ${actor.id}, NOW(), NOW()
      )
      RETURNING ${COLUMNS}
    `);
    const rule = mapRow(rows[0]);
    await this.audit(actor, scope.orgId, 'RULE_CREATED', rule);
    return publicRule(rule);
  }

  async update(id: string, dto: UpdateRuleDto, actor: Actor) {
    const current = await this.findById(id, actor);
    const merged: FraudRuleRecord = {
      ...current,
      name: dto.name?.trim() ?? current.name,
      description: dto.description === undefined ? current.description : dto.description.trim() || null,
      priority: dto.priority ?? current.priority,
      action: dto.action ?? current.action,
      enabled: dto.enabled ?? current.enabled,
      version: current.version + 1,
      conditions: dto.conditions
        ? { match: dto.match ?? current.conditions.match, conditions: dto.conditions as RuleCondition[] }
        : current.conditions,
      updatedById: actor.id,
    };
    if (!isValidRuleDefinition(merged.conditions)) {
      throw new BadRequestException('Rule conditions are invalid.');
    }

    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      UPDATE "FraudRule" SET
        "name" = ${merged.name}, "description" = ${merged.description},
        "priority" = ${merged.priority}, "conditions" = ${JSON.stringify(merged.conditions)}::jsonb,
        "action" = ${merged.action}, "enabled" = ${merged.enabled},
        "version" = ${merged.version}, "updatedById" = ${actor.id}, "updatedAt" = NOW()
      WHERE "id" = ${id} AND "orgId" = ${current.orgId}
      RETURNING ${COLUMNS}
    `);
    const rule = mapRow(rows[0]);
    await this.audit(actor, current.orgId, 'RULE_UPDATED', rule);
    return publicRule(rule);
  }

  test(dto: TestRuleDto, actor: Actor) {
    const sample = safeSample(dto.sample);
    const ruleDefinition: RuleDefinition = {
      match: dto.match,
      conditions: dto.conditions as RuleCondition[],
    };
    if (!isValidRuleDefinition(ruleDefinition)) {
      throw new BadRequestException('Rule conditions are invalid.');
    }
    const result = evaluateRule(ruleDefinition, sample, dto.action ?? 'REVIEW');
    const observed = Object.entries(result.observations).map(([field, value]) => ({
      field: field as RuleField,
      observed: value,
      matched: result.matchedConditionFields.includes(field as RuleField),
    }));

    return {
      generatedAt: new Date().toISOString(),
      mode: 'DRY_RUN',
      scope: { platformAggregate: actor.role === Role.SUPER_ADMIN, orgId: actor.orgId },
      sample,
      match: dto.match,
      conditions: dto.conditions,
      simulatedAction: result.action,
      matched: result.matched,
      observed,
      audit: 'No rule, transaction, or decision was written.',
    };
  }

  async evaluateForTransaction(orgId: string, sample: RuleSample): Promise<RuleOutcome> {
    const rows = await this.prisma.$queryRaw<Record<string, unknown>[]>(Prisma.sql`
      SELECT ${COLUMNS} FROM "FraudRule"
      WHERE "orgId" = ${orgId} AND "enabled" = TRUE
      ORDER BY "priority" ASC, "name" ASC
    `);
    const matches = rows
      .map(mapRow)
      .map((rule) => ({ rule, result: evaluateRule(rule.conditions, sample, rule.action) }))
      .filter((entry) => entry.result.matched);

    const blocking = matches.find((entry) => entry.rule.action === 'BLOCK');
    const selected = blocking ?? matches[0];
    return {
      action: selected?.rule.action ?? null,
      ruleIds: matches.map((entry) => entry.rule.id),
      reason: selected ? `Rule matched: ${selected.rule.name}` : null,
    };
  }
}
