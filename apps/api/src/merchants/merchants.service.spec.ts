import {
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Role } from '@prisma/client';
import { MerchantsService } from './merchants.service';

describe('MerchantsService security', () => {
  let service: MerchantsService;
  let prisma: any;

  const admin = {
    id: 'admin-1',
    role: Role.ADMIN,
    orgId: 'org-a',
  };

  const owner = {
    id: 'owner-1',
    role: Role.MERCHANT_OWNER,
    orgId: 'org-a',
  };

  const viewer = {
    id: 'viewer-1',
    role: Role.VIEWER,
    orgId: 'org-a',
  };

  const analyst = {
    id: 'analyst-1',
    role: Role.ANALYST,
    orgId: 'org-a',
  };

  beforeEach(() => {
    prisma = {
      merchant: {
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn().mockResolvedValue(null),
      },
      merchantOwnership: {
        findMany: jest.fn().mockResolvedValue([]),
      },
      $transaction: jest.fn(),
    };

    service = new MerchantsService(prisma);
  });

  it('restricts unassigned merchant owners to their assignments', async () => {
    const result = await service.findAll(owner);

    expect(result).toEqual([]);
    expect(prisma.merchant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orgId: 'org-a',
          ownerships: {
            some: {
              orgId: 'org-a',
              userId: 'owner-1',
            },
          },
        },
      }),
    );
  });

  it('restricts administrators to their organisation', async () => {
    await service.findAll(admin);

    expect(prisma.merchant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: 'org-a' },
      }),
    );
  });

  it('allows viewers tenant-scoped read access', async () => {
    await service.findAll(viewer);

    expect(prisma.merchant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: 'org-a' },
      }),
    );
  });

  it('allows analysts tenant-scoped read access', async () => {
    await service.findAll(analyst);

    expect(prisma.merchant.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { orgId: 'org-a' },
      }),
    );
  });

  it('denies platform administrators direct tenant merchant access', async () => {
    await expect(
      service.findAll({
        id: 'platform-1',
        role: Role.SUPER_ADMIN,
        orgId: null,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('denies merchant access without an organisation', async () => {
    await expect(
      service.findAll({
        id: 'owner-1',
        role: Role.MERCHANT_OWNER,
        orgId: null,
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('returns 404 when a merchant is outside the accessible scope', async () => {
    await expect(
      service.findOne('merchant-other-org', owner),
    ).rejects.toThrow(NotFoundException);

    expect(prisma.merchant.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          AND: [
            { id: 'merchant-other-org' },
            {
              orgId: 'org-a',
              ownerships: {
                some: {
                  orgId: 'org-a',
                  userId: 'owner-1',
                },
              },
            },
          ],
        },
      }),
    );
  });

  it.each([
    ['VIEWER', viewer],
    ['ANALYST', analyst],
    ['MERCHANT_OWNER', owner],
  ])('prevents %s from assigning merchant ownership', async (_, actor) => {
    await expect(
      service.assignOwner('merchant-1', 'owner-1', actor),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([
    ['VIEWER', viewer],
    ['ANALYST', analyst],
    ['MERCHANT_OWNER', owner],
  ])('prevents %s from removing merchant ownership', async (_, actor) => {
    await expect(
      service.removeOwner('merchant-1', 'owner-1', actor),
    ).rejects.toThrow(ForbiddenException);

    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('prevents viewers from listing ownership assignments', async () => {
    await expect(
      service.listOwners('merchant-1', viewer),
    ).rejects.toThrow(ForbiddenException);
  });
});
