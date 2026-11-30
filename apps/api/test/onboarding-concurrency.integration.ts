import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomInt, randomUUID } from 'node:crypto';
import { PrismaClient, Role } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { InvitationService } from '../src/onboarding/invitation.service';
import { PrismaService } from '../src/prisma/prisma.service';
async function main() {
  const standardUrl = new URL(process.env.DATABASE_URL!);
  assert.ok(['localhost','127.0.0.1'].includes(standardUrl.hostname) && standardUrl.port === '5456' && standardUrl.pathname === '/fraudsentinel');
  const name = process.env.FRAUDSENTINEL_ISOLATED_DB!; assert.match(name, /^fraudsentinel_onboarding_test_[a-f0-9]{12}$/);
  const isolatedUrl = new URL(standardUrl); isolatedUrl.pathname = '/' + name; isolatedUrl.searchParams.set('connection_limit','4');
  const standard = new PrismaClient(); const prisma = new PrismaClient({ datasourceUrl: isolatedUrl.href }); const secondClient = new PrismaClient({ datasourceUrl: isolatedUrl.href });
  let phoneSeed = randomInt(100000000, 900000000); const freshPhone = () => '+1557' + String(phoneSeed++);
  async function signatures() {
    const tables = await standard.$queryRawUnsafe<Array<{ tablename: string }>>("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
    const result: Record<string,unknown> = {};
    for (const { tablename } of tables) result[tablename] = await standard.$queryRawUnsafe('SELECT count(*)::int AS n,md5(coalesce(string_agg(md5(to_jsonb(t)::text),\'\' ORDER BY md5(to_jsonb(t)::text)),\'\')) AS digest FROM public."' + tablename.replaceAll('"','""') + '" t');
    return result;
  }
  const before = await signatures();
  try {
    assert.equal(await prisma.user.count({ where: { NOT: { email: { endsWith: '@example.invalid' } } } }),0,'Isolated schema must contain no real users');
    await Promise.all([prisma.$connect(), secondClient.$connect()]);
    const org = await prisma.organization.create({ data: { name: 'Isolated concurrency fixtures', slug: 'isolated-' + randomUUID() } });
    const issuer = await prisma.user.create({ data: { name: 'Isolated issuer', email: randomUUID() + '@example.invalid', password: randomUUID(), role: Role.ADMIN, orgId: org.id } });
    const actor = { id: issuer.id, role: Role.ADMIN, orgId: org.id };
    const service = new InvitationService(prisma as unknown as PrismaService, new ConfigService({ ONBOARDING_KEY: process.env.ONBOARDING_KEY, APP_PUBLIC_URL: 'https://test.example.invalid' }));
    const competingService = new InvitationService(secondClient as unknown as PrismaService, new ConfigService({ ONBOARDING_KEY: process.env.ONBOARDING_KEY, APP_PUBLIC_URL: 'https://test.example.invalid' }));
    const invite = await service.issueMember(actor,{role:Role.ANALYST,kind:'TEAM',capacity:1});
    const token = new URL(invite.link).hash.slice(1);
    const candidates = [0,1].map(i => ({ token, name:'Concurrent applicant',email:randomUUID()+'@example.invalid',phone:freshPhone(),password:randomUUID() }));
    const results = await Promise.allSettled(candidates.map((input,index)=>(index === 0 ? service : competingService).register(input)));
    console.log('Concurrent outcomes:', results.map(row => row.status === 'fulfilled' ? { status: 'fulfilled' } : { status: 'rejected', name: row.reason.name, code: row.reason.code, httpStatus: row.reason.status, sqlstate: row.reason.meta?.code, transactionState: row.reason.meta?.error?.includes('start') ? 'start-timeout' : row.reason.meta?.error?.includes('expired') ? 'expired' : 'other' }));
    assert.equal(results.filter(row=>row.status==='fulfilled').length,1); const rejected=results.find(row=>row.status==='rejected') as PromiseRejectedResult;
    assert.equal(rejected.reason.getStatus?.(),409,'Concurrent rejection: '+rejected.reason.name+' '+rejected.reason.code+' SQLSTATE '+rejected.reason.meta?.code); assert.equal(await prisma.onboardingRegistration.count({where:{invitationId:invite.id}}),1);
    console.log('Two independent Prisma transactions racing for one slot: exactly one success and one HTTP 409 PASS');
    const row=await prisma.onboardingRegistration.findFirstOrThrow({where:{invitationId:invite.id}});
    await prisma.onboardingRegistration.update({where:{id:row.id},data:{stage:'REJECTED',sessionExpiresAt:new Date(0)}});
    await assert.rejects(service.register({...candidates[1],email:randomUUID()+'@example.invalid',phone:freshPhone()}),error=>(error as any).getStatus()===409);
    console.log('Rejected completed application permanently consumes capacity PASS');
    const second=await service.issueMember(actor,{role:Role.VIEWER,kind:'TEAM',capacity:1});
    const first=await service.register({...candidates[0],token:new URL(second.link).hash.slice(1),email:randomUUID()+'@example.invalid',phone:freshPhone()});
    await prisma.onboardingRegistration.updateMany({where:{sessionHash:undefined,invitationId:second.id},data:{sessionExpiresAt:new Date(0)}});
    await service.register({...candidates[1],token:new URL(second.link).hash.slice(1),email:randomUUID()+'@example.invalid',phone:freshPhone()});
    assert.ok(first.session); assert.equal((await service.usage(prisma,second.id)).reservedRegistrations,1);
    console.log('Expired incomplete reservations release their slot PASS');
    const third=await service.issueMember(actor,{role:Role.MERCHANT_OWNER,kind:'TEAM',capacity:2}); const duplicate={token:new URL(third.link).hash.slice(1),name:'Duplicate applicant',email:randomUUID()+'@example.invalid',phone:freshPhone(),password:randomUUID()};
    await Promise.all([service.register(duplicate),competingService.register(duplicate)]); assert.equal(await prisma.onboardingRegistration.count({where:{invitationId:third.id}}),1);
    await assert.rejects(service.register({...duplicate,password:randomUUID()}),error=>(error as any).getStatus()===409);
    console.log('Concurrent duplicate identity resumes one reservation; wrong password cannot take it over PASS');
    const foreign=await prisma.organization.create({data:{name:'Foreign isolated fixture',slug:'foreign-'+randomUUID()}});
    await assert.rejects(prisma.onboardingMessage.create({data:{orgId:foreign.id,invitationId:third.id,channel:'EMAIL',purpose:'TEST',expiresAt:new Date(Date.now()+60000)}}));
    console.log('Database trigger rejects cross-tenant outbox associations PASS');
  } finally {
    assert.deepEqual(await signatures(),before,'Unified database signatures must remain unchanged'); console.log('All unified database table signatures unchanged PASS');
    await prisma.$disconnect(); await secondClient.$disconnect(); await standard.$disconnect();
  }
  console.log('Retained isolated test database for review: '+name);
}
main().catch(error=>{console.error('Isolated concurrency verification failed:',error.name,error instanceof assert.AssertionError || error instanceof TypeError ? error.message : 'Sensitive details suppressed.');process.exitCode=1;});





