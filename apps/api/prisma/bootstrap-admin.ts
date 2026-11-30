import 'dotenv/config';
import { PrismaClient, Role } from '@prisma/client';
import * as argon2 from 'argon2';

const prisma = new PrismaClient();

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

async function main(): Promise<void> {
  const orgName = requiredEnv('BOOTSTRAP_ORG_NAME');
  const orgSlug = requiredEnv('BOOTSTRAP_ORG_SLUG').toLowerCase();
  const adminName = requiredEnv('BOOTSTRAP_ADMIN_NAME');
  const adminEmail = requiredEnv('BOOTSTRAP_ADMIN_EMAIL').toLowerCase();
  const adminPassword = requiredEnv('BOOTSTRAP_ADMIN_PASSWORD');
  const adminPhone = requiredEnv('BOOTSTRAP_ADMIN_PHONE');
  if (!/^\+[1-9]\d{1,14}$/.test(adminPhone)) throw new Error('BOOTSTRAP_ADMIN_PHONE must use E.164 format.');

  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(orgSlug)) {
    throw new Error('Organisation slug must contain lowercase letters, numbers, and hyphens.');
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    throw new Error('A valid administrator email is required.');
  }

  if (adminPassword.length < 16 || adminPassword.length > 128) {
    throw new Error('Administrator password must be between 16 and 128 characters.');
  }

  const hashedPassword = await argon2.hash(adminPassword);

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(72419031)) AS advisory_lock`;

    const existingAdmin = await tx.user.findFirst({
      where: { role: Role.SUPER_ADMIN },
      select: { id: true },
    });

    if (existingAdmin) {
      throw new Error('A SUPER_ADMIN already exists. Bootstrap cancelled.');
    }

    const existingOrg = await tx.organization.findUnique({
      where: { slug: orgSlug },
      select: { id: true },
    });

    if (existingOrg) {
      throw new Error('This organisation slug already exists. Bootstrap cancelled.');
    }

    const existingUser = await tx.user.findFirst({
      where: { email: adminEmail },
      select: { id: true },
    });

    if (existingUser) {
      throw new Error('This administrator email already exists. Bootstrap cancelled.');
    }

    const organization = await tx.organization.create({
      data: {
        name: orgName,
        slug: orgSlug,
      },
    });

    const admin = await tx.user.create({
      data: {
        orgId: null,
        name: adminName,
        email: adminEmail,
        phone: adminPhone,
        password: hashedPassword,
        role: Role.SUPER_ADMIN,
        isActive: true,
      },
    });

    console.log('FraudSentinel platform bootstrap completed successfully.');
    console.log(`First organisation: ${organization.name}`);
    console.log(`Organisation slug: ${organization.slug}`);
    console.log(`Platform administrator: ${admin.email}`);
    console.log(`Administrator role: ${admin.role}`);
    console.log(`Administrator organisation: ${admin.orgId ?? 'Platform-level'}`);
  });
}

main()
  .catch((error: unknown) => {
    console.error('Bootstrap failed:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
