import { normalizeIdentifier, normalizePhone } from './login-identifier';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { ProvisionTenantAdminDto } from '../users/dto/provision-tenant-admin.dto';

describe('Login identity normalization', () => {
  it('normalizes case and outer whitespace without guessing country codes', () => {
    expect(normalizeIdentifier(' Person@Example.COM ')).toEqual({ email: 'person@example.com' });
    expect(normalizeIdentifier(' +2348012345678 ')).toEqual({ phone: '+2348012345678' });
  });
  it.each(['08012345678', '2348012345678', '+234 8012345678', '+234-8012345678', '+0123', '+234801234567890123', '＋2348012345678'])('rejects noncanonical phone %s', phone => {
    expect(normalizePhone(phone)).toBeNull();
  });
  it('requires valid phones in direct administrator provisioning', () => {
    const input = { name: 'New Admin', email: 'new@example.com', password: 'a-strong-password-value', role: 'ADMIN' };
    expect(validateSync(plainToInstance(ProvisionTenantAdminDto, input)).some(error => error.property === 'phone')).toBe(true);
    expect(validateSync(plainToInstance(ProvisionTenantAdminDto, { ...input, phone: '+2348012345678' }))).toHaveLength(0);
  });
});
