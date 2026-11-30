import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { RulesService } from './rules.service';
import { RuleConditionDto } from './dto/rule.dto';

const ACTOR = { id: 'user-1', role: Role.ADMIN, orgId: 'tenant-a' };
const SUPER = { id: 'platform-1', role: Role.SUPER_ADMIN, orgId: null };

const CONDITIONS: RuleConditionDto[] = [
  { field: 'amount', operator: 'gte', value: 100000 },
  { field: 'paymentChannel', operator: 'eq', value: 'Mobile Money' },
];

const ROW = {
  id: 'rule-1',
  orgId: 'tenant-a',
  name: 'Large mobile money transfer',
  description: 'Escalate high-value transfers',
  priority: 10,
  conditions: {
    match: 'ALL' as const,
    conditions: CONDITIONS,
  },
  action: 'REVIEW',
  enabled: true,
  version: 1,
  createdById: 'user-1',
  updatedById: 'user-1',
  createdAt: new Date('2026-11-26T10:00:00.000Z'),
  updatedAt: new Date('2026-11-26T10:00:00.000Z'),
};

function service(queryRaw: jest.Mock, overrides: Record<string, unknown> = {}) {
  const prisma = {
    $queryRaw: queryRaw,
    organization: { findUnique: jest.fn().mockResolvedValue({ id: 'tenant-a' }) },
    auditLog: { create: jest.fn().mockResolvedValue({}) },
    transaction: { create: jest.fn(), createMany: jest.fn(), update: jest.fn() },
    ...overrides,
  };
  return { prisma, rules: new RulesService(prisma as never) };
}

describe('RulesService', () => {
  it('forces tenant users to their own organisation and rejects cross-tenant lookups', async () => {
    const queryRaw = jest.fn().mockResolvedValue([ROW]);
    const { rules } = service(queryRaw);

    await expect(rules.list({ orgId: 'tenant-b' }, ACTOR)).rejects.toBeInstanceOf(ForbiddenException);
    const result = await rules.list({}, ACTOR);
    expect(result.scope).toEqual({ platformAggregate: false, orgId: 'tenant-a' });
    expect(result.rules[0]).toMatchObject({
      id: 'rule-1',
      match: 'ALL',
      action: 'REVIEW',
      enabled: true,
    });
  });

  it('allows platform-wide inventory but requires an explicit tenant for writes', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { rules } = service(queryRaw);

    const platform = await rules.list({}, SUPER);
    expect(platform.scope).toEqual({ platformAggregate: true, orgId: null });
    await expect(rules.create({
      name: 'Block crypto receipts',
      match: 'ALL',
      conditions: [{ field: 'paymentChannel', operator: 'eq', value: 'crypto' }],
      action: 'BLOCK',
      priority: 100,
      enabled: true,
    }, SUPER)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a tenant rule and writes an audit record', async () => {
    const queryRaw = jest.fn().mockResolvedValue([ROW]);
    const { prisma, rules } = service(queryRaw);

    const result = await rules.create({
      name: 'Large mobile money transfer',
      description: ' Escalate high-value transfers ',
      match: 'ALL',
      conditions: CONDITIONS,
      action: 'REVIEW',
      enabled: true,
      priority: 10,
      orgId: 'tenant-a',
    }, SUPER);

    expect(result).toMatchObject({ orgId: 'tenant-a', version: 1, action: 'REVIEW' });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: 'tenant-a' },
      select: { id: true },
    });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        orgId: 'tenant-a',
        action: 'RULE_CREATED',
        entity: 'FraudRule',
        entityId: 'rule-1',
      }),
    }));
  });

  it('increments the version on update and blocks cross-tenant mutation', async () => {
    const queryRaw = jest.fn()
      .mockResolvedValueOnce([ROW])
      .mockResolvedValueOnce([{ ...ROW, version: 2, enabled: false }]);
    const { prisma, rules } = service(queryRaw);

    const result = await rules.update('rule-1', { enabled: false }, ACTOR);
    expect(result.version).toBe(2);
    expect(result.enabled).toBe(false);
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'RULE_UPDATED', entityId: 'rule-1' }),
    }));

    queryRaw.mockResolvedValueOnce([{ ...ROW, orgId: 'tenant-b' }]);
    await expect(rules.update('rule-1', { enabled: false }, ACTOR)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects updates with invalid rule definitions', async () => {
    const { rules } = service(jest.fn().mockResolvedValue([ROW]));

    await expect(rules.update('rule-1', {
      match: 'ALL',
      conditions: [{ field: 'amount', operator: 'gte', value: 'not-a-number' }],
    } as never, ACTOR)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('runs dry-run tests without any database write', async () => {
    const queryRaw = jest.fn();
    const { prisma, rules } = service(queryRaw);

    const result = rules.test({
      match: 'ALL',
      conditions: [{ field: 'amount', operator: 'gte', value: 100000 }],
      sample: { amount: '150000', currency: 'NGN', rawPayload: { secret: 'ignored' } },
      action: 'BLOCK',
    }, ACTOR);

    expect(result.mode).toBe('DRY_RUN');
    expect(result.simulatedAction).toBe('BLOCK');
    expect(result.matched).toBe(true);
    expect(result.sample).not.toHaveProperty('rawPayload');
    expect(queryRaw).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
    expect(prisma.transaction.create).not.toHaveBeenCalled();
    expect(prisma.transaction.createMany).not.toHaveBeenCalled();
  });

  it('returns not found for an unknown rule', async () => {
    const { rules } = service(jest.fn().mockResolvedValue([]));
    await expect(rules.update('missing', {}, ACTOR)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('escalates matching transactions and lets BLOCK win over REVIEW', async () => {
    const rows = [
      { ...ROW, id: 'review-rule', priority: 1, action: 'REVIEW' },
      {
        ...ROW,
        id: 'block-rule',
        name: 'Block high risk',
        priority: 2,
        action: 'BLOCK',
        conditions: { match: 'ALL', conditions: [{ field: 'riskLevel', operator: 'eq', value: 'CRITICAL' }] },
      },
    ];
    const { rules } = service(jest.fn().mockResolvedValue(rows));

    const outcome = await rules.evaluateForTransaction('tenant-a', {
      amount: 150000,
      currency: 'NGN',
      paymentChannel: 'Mobile Money',
      riskLevel: 'CRITICAL',
    });

    expect(outcome.action).toBe('BLOCK');
    expect(outcome.ruleIds).toEqual(['review-rule', 'block-rule']);
    expect(outcome.reason).toBe('Rule matched: Block high risk');
  });

  it('never evaluates disabled or other tenants’ rules', async () => {
    const queryRaw = jest.fn().mockResolvedValue([]);
    const { rules } = service(queryRaw);

    await expect(rules.evaluateForTransaction('tenant-a', { amount: 1 })).resolves.toEqual({
      action: null,
      ruleIds: [],
      reason: null,
    });
  });
});
