import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateTenantDto } from './create-tenant.dto';

const payload = {
  name: ' Example Organisation ',
  slug: ' Example-Organisation ',
  organizationEmail: ' CONTACT@EXAMPLE.COM ',
  organizationPhone: ' +2348012345678 ',
  adminName: ' Example Administrator ',
  adminEmail: ' ADMIN@EXAMPLE.COM ',
  adminPhone: ' +2348023456789 ',
};

describe('CreateTenantDto', () => {
  it('normalizes the independent contacts', async () => {
    const dto = plainToInstance(CreateTenantDto, payload);
    expect(await validate(dto)).toEqual([]);
    expect(dto).toMatchObject({
      slug: 'example-organisation',
      organizationEmail: 'contact@example.com',
      organizationPhone: '+2348012345678',
      adminEmail: 'admin@example.com',
      adminPhone: '+2348023456789',
    });
  });

  it.each(['organizationEmail', 'organizationPhone', 'adminEmail', 'adminPhone'] as const)(
    'rejects missing or malformed %s',
    async (property) => {
      for (const value of [undefined, 'invalid']) {
        const dto = plainToInstance(CreateTenantDto, { ...payload, [property]: value });
        expect(await validate(dto)).toEqual([expect.objectContaining({ property })]);
      }
    },
  );

  it('rejects a caller-supplied administrator password or role', async () => {
    const dto = plainToInstance(CreateTenantDto, { ...payload, adminPassword: 'unused', role: 'SUPER_ADMIN' });
    const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
    expect(errors.map((error) => error.property).sort()).toEqual(['adminPassword', 'role']);
  });
});
