const { PrismaClient } = require('@prisma/client');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const migration = '20261121_mandatory_mfa_onboarding';
async function main() {
  const connection = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost', '127.0.0.1'].includes(connection.hostname) && connection.port === '5456' && connection.pathname === '/fraudsentinel', 'Wrong database target.');
  const p = new PrismaClient();
  try {
    const rows = await p.$queryRawUnsafe('SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL');
    const pending = fs.readdirSync(path.resolve('prisma/migrations'), { withFileTypes: true }).filter(d => d.isDirectory() && !rows.some(r => r.migration_name === d.name)).map(d => d.name);
    if (process.argv[2] === 'before') {
      assert.deepEqual(pending, [migration], 'Only the phone-login migration may be pending.');
      const collisions = await p.$queryRawUnsafe(`SELECT
        (SELECT count(*)::int FROM (SELECT lower(btrim(email)) FROM "User" GROUP BY lower(btrim(email)) HAVING count(*)>1) e) AS emails,
        (SELECT count(*)::int FROM (SELECT btrim(phone) FROM "User" WHERE phone IS NOT NULL GROUP BY btrim(phone) HAVING count(*)>1) n) AS phones,
        (SELECT count(*)::int FROM "User" WHERE phone IS NOT NULL AND phone !~ '^\\+[1-9][0-9]{1,14}$') AS invalidphones`);
      assert.deepEqual(collisions, [{ emails: 0, phones: 0, invalidphones: 0 }], 'Identity conflicts prevent migration.');
    } else assert.deepEqual(pending, [], 'Unexpected pending migration.');
    const tables = await p.$queryRawUnsafe("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
    const snapshot = {};
    for (const { tablename } of tables) {
      const table = '"' + tablename.replaceAll('"', '""') + '"';
      const extras = { OnboardingInvitation: ['description','encryptedLink','nameRestriction','phoneRestriction'], OnboardingRegistration: ['decidedById','recoveryAcknowledgedAt','submittedAt'], OnboardingMessage: ['deduplicationKey'] };
      const expression = '(to_jsonb(t)' + (extras[tablename] || []).map(field => "-'" + field + "'").join('') + ')';
      const filter = tablename === '_prisma_migrations' ? ` WHERE migration_name <> '${migration}'` : '';
      snapshot[tablename] = (await p.$queryRawUnsafe(`SELECT count(*)::int AS records, md5(coalesce(string_agg(md5(${expression}::text),'' ORDER BY md5(${expression}::text)),'')) AS digest FROM public.${table} t${filter}`))[0];
    }
    if (process.argv[2] === 'before') fs.writeFileSync(process.argv[3], JSON.stringify(snapshot, null, 2));
    else {
      const original = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));
      for (const [name, value] of Object.entries(original)) assert.deepEqual(snapshot[name], value, 'Existing records changed: stop and inspect.');
      for (const name of ['MfaCredential','MfaResetRequest']) assert.equal(snapshot[name]?.records, 0, 'Unexpected MFA records during migration.');
      console.log('Existing records and historical migration signatures are unchanged.');
      console.log('Verified legacy phones:', await p.user.count({ where: { phoneVerifiedAt: { not: null } } }));
    }
    console.log(JSON.stringify(Object.fromEntries(Object.entries(snapshot).map(([table, value]) => [table, value.records]))));
  } finally { await p.$disconnect(); }
}
main().catch(error => { console.error('Phone-login preflight failed:', error.name, error.message.startsWith('Wrong') || error.name === 'AssertionError' ? error.message.split('\n')[0] : 'Check database access; sensitive details suppressed.'); process.exitCode = 1; });
