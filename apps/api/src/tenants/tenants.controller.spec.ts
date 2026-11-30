import { ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { RolesGuard } from '../auth/roles/roles.guard';
import { TenantsController } from './tenants.controller';
import { TenantsService } from './tenants.service';

describe('Tenant onboarding HTTP contract', () => {
  let app: INestApplication;
  const create = jest.fn();
  const payload = {
    name: 'Example Organisation',
    slug: 'example-organisation',
    organizationEmail: 'contact@example.com',
    organizationPhone: '+2348012345678',
    adminName: 'Example Administrator',
    adminEmail: 'admin@example.com',
    adminPhone: '+2348023456789',
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [TenantsController],
      providers: [RolesGuard, { provide: TenantsService, useValue: { create } }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest();
          const tenantAdmin = req.headers['x-test-role'] === Role.ADMIN;
          req.user = { id: 'test-user', role: tenantAdmin ? Role.ADMIN : Role.SUPER_ADMIN, orgId: tenantAdmin ? 'tenant' : null };
          return true;
        },
      })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await app.init();
  });

  beforeEach(() => create.mockReset());
  afterAll(async () => app?.close());

  it('accepts valid onboarding details from a platform administrator', async () => {
    create.mockResolvedValue({ id: 'new-tenant', name: payload.name, slug: payload.slug });
    await request(app.getHttpServer()).post('/api/v1/tenants').send(payload).expect(201);
    expect(create).toHaveBeenCalledWith(expect.objectContaining(payload), {
      id: 'test-user', role: Role.SUPER_ADMIN, orgId: null,
    }, expect.any(String));
  });

  it('rejects an invalid phone without calling persistence', async () => {
    await request(app.getHttpServer()).post('/api/v1/tenants').send({ ...payload, adminPhone: '08012345678' }).expect(400);
    expect(create).not.toHaveBeenCalled();
  });

  it('denies tenant administrators at the HTTP guard', async () => {
    await request(app.getHttpServer()).post('/api/v1/tenants').set('x-test-role', Role.ADMIN).send(payload).expect(403);
    expect(create).not.toHaveBeenCalled();
  });
});
