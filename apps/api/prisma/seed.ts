import { PrismaClient, Role } from '@prisma/client';

const prisma = new PrismaClient();

const permissions: Record<Role, string[]> = {
  [Role.SUPER_ADMIN]: [
    'dashboard.read',
    'transactions.read',
    'transactions.review',
    'transactions.block',
    'transactions.export',
    'escalations.read',
    'escalations.manage',
    'merchants.read',
    'merchants.manage',
    'users.read',
    'users.manage',
    'permissions.read',
    'permissions.manage',
    'alerts.read',
    'alerts.manage',
    'audit_logs.read',
    'models.read',
    'models.manage',
    'rules.read',
    'rules.manage',
    'rules.test',
    'settings.read',
    'settings.manage',
    'organizations.manage',
  ],

  [Role.ADMIN]: [
    'transactions.ingest',
    'dashboard.read',
    'transactions.read',
    'transactions.review',
    'transactions.block',
    'transactions.export',
    'escalations.read',
    'escalations.manage',
    'escalations.resolve',
    'merchants.read',
    'merchants.manage',
    'users.read',
    'users.manage',
    'permissions.read',
    'alerts.read',
    'alerts.manage',
    'audit_logs.read',
    'models.read',
    'models.manage',
    'rules.read',
    'rules.manage',
    'rules.test',
    'settings.read',
    'settings.manage',
  ],

  [Role.ANALYST]: [
    'dashboard.read',
    'transactions.read',
    'transactions.review',
    'escalations.read',
    'escalations.manage',
    'merchants.read',
    'alerts.read',
    'models.read',
    'rules.read',
    'rules.test',
  ],

  [Role.MERCHANT_OWNER]: [
    'dashboard.read',
    'transactions.read',
    'merchants.read',
    'alerts.read',
    // Simplified, merchant-scoped service status only; the telemetry service
    // projects out all technical model detail for this role.
    'models.read',
  ],

  [Role.VIEWER]: [
    'dashboard.read',
    'transactions.read',
    'escalations.read',
    'merchants.read',
    'alerts.read',
    'audit_logs.read',
    'models.read',
    'rules.read',
  ],
};

async function main(): Promise<void> {
  let created = 0;
  let existing = 0;

  for (const [role, actions] of Object.entries(permissions)) {
    for (const action of actions) {
      const existingPermission = await prisma.permission.findFirst({
        where: {
          orgId: null,
          role: role as Role,
          action,
        },
        select: { id: true },
      });

      if (existingPermission) {
        existing++;
        continue;
      }

      await prisma.permission.create({
        data: {
          orgId: null,
          role: role as Role,
          action,
        },
      });

      created++;
    }
  }

  console.log(`Permission seeding completed.`);
  console.log(`Created: ${created}`);
  console.log(`Already existed: ${existing}`);
}

main()
  .catch((error: unknown) => {
    console.error('Permission seeding failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
