import { ExecutionContext, INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { Role } from '@prisma/client';
import request from 'supertest';
import { JwtAuthGuard } from '../auth/jwt-auth/jwt-auth.guard';
import { PermissionsGuard } from '../auth/permissions/permissions.guard';
import { InvitationService } from '../onboarding/invitation.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('POST /api/v1/users invitation contract', () => {
  let app: INestApplication;
  const invitations = { issueUser: jest.fn() };
  const prisma = { organization: { findUnique: jest.fn() } };
  const payload = {
    name: 'Invited Analyst', email: 'analyst@example.com',
    phone: '+2348012345678', role: 'ANALYST',
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        UsersService,
        { provide: PrismaService, useValue: prisma },
        { provide: InvitationService, useValue: invitations },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate(context: ExecutionContext) {
        const req = context.switchToHttp().getRequest();
        req.user = { id: 'admin-a', orgId: 'tenant-a', role: req.headers['x-test-role'] || Role.ADMIN };
        return true;
      } })
      .overrideGuard(PermissionsGuard).useValue({ canActivate: () => true })
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.organization.findUnique.mockResolvedValue({ isActive: true });
    invitations.issueUser.mockResolvedValue({
      id: 'invite-a', expiresAt: new Date('2030-01-01T00:00:00Z'), deliveryStatus: 'QUEUED',
      link: 'sensitive-link', token: 'sensitive-token',
    });
  });
  afterAll(async () => app?.close());

  it('returns 201 with invitation metadata and no account credentials', async () => {
    const response = await request(app.getHttpServer()).post('/api/v1/users').send(payload).expect(201);
    expect(response.body).toEqual({ invitation: {
      id: 'invite-a', expiresAt: '2030-01-01T00:00:00.000Z', deliveryStatus: 'QUEUED',
    } });
    expect(invitations.issueUser).toHaveBeenCalledWith(
      { id: 'admin-a', orgId: 'tenant-a', role: Role.ADMIN }, payload,
    );
  });

  it.each([
    { ...payload, password: 'administrator-selected-password' },
    { ...payload, phone: undefined },
    { ...payload, phone: '08012345678' },
    { ...payload, email: undefined },
    { ...payload, role: 'ADMIN' },
    { ...payload, role: 'SUPER_ADMIN' },
    { ...payload, orgId: 'another-tenant' },
  ])('rejects an invalid or overprivileged creation request (%j)', async (body) => {
    await request(app.getHttpServer()).post('/api/v1/users').send(body).expect(400);
    expect(invitations.issueUser).not.toHaveBeenCalled();
  });

  it('denies a non-administrator even if a permissive guard grants users.manage', async () => {
    await request(app.getHttpServer()).post('/api/v1/users')
      .set('x-test-role', Role.ANALYST).send(payload).expect(403);
    expect(invitations.issueUser).not.toHaveBeenCalled();
  });
});
