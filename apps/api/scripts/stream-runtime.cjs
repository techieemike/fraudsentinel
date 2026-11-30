// Guarded local operations. Existing rows are represented only by keys/digests.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const assert = require('node:assert/strict');
const { PrismaClient } = require('@prisma/client');
const { Kafka } = require('kafkajs');
const root = path.resolve(__dirname, '../../..');
const quote = value => '"' + value.replaceAll('"','""') + '"';
function target() {
  const url = new URL(process.env.DATABASE_URL);
  assert.ok(['localhost','127.0.0.1'].includes(url.hostname) && url.port === '5456' && url.pathname === '/fraudsentinel', 'Wrong unified database target');
  return url;
}
function docker(args, input, output) {
  const infd = input ? fs.openSync(input,'r') : 'ignore', outfd = output ? fs.openSync(output,'wx') : 'ignore';
  try { const result = spawnSync('docker.exe',args,{stdio:[infd,outfd,'pipe'],timeout:120000}); if(result.status !== 0) throw new Error('Docker database operation failed; preserve files and inspect safely.'); }
  finally {if(typeof infd === 'number') fs.closeSync(infd); if(typeof outfd === 'number') fs.closeSync(outfd);}
}
async function snapshot(db, baseline) {
  const tables = baseline ? Object.keys(baseline) : (await db.$queryRawUnsafe("SELECT tablename FROM pg_tables WHERE schemaname='public' ORDER BY tablename")).map(row=>row.tablename);
  const result = {};
  for(const table of tables) {
    const fields = baseline?.[table].fields || (await db.$queryRawUnsafe("SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=$1 ORDER BY ordinal_position",table)).map(row=>row.column_name);
    const primary = baseline?.[table].primary || (await db.$queryRawUnsafe("SELECT k.column_name FROM information_schema.table_constraints c JOIN information_schema.key_column_usage k ON c.constraint_name=k.constraint_name AND c.table_schema=k.table_schema WHERE c.constraint_type='PRIMARY KEY' AND c.table_schema='public' AND c.table_name=$1 ORDER BY k.ordinal_position",table)).map(row=>row.column_name);
    assert.ok(primary.length,'Missing primary key '+table);
    const object = 'jsonb_build_object('+fields.map(field=>"'"+field.replaceAll("'","''")+"',t."+quote(field)).join(',')+')';
    const rows = await db.$queryRawUnsafe('SELECT jsonb_build_array('+primary.map(field=>'t.'+quote(field)).join(',')+')::text AS key,md5('+object+'::text) AS digest FROM public.'+quote(table)+' t');
    result[table]={fields,primary,rows};
  }
  return result;
}
async function verify(db, filename) {
  const before=JSON.parse(fs.readFileSync(filename,'utf8')), after=await snapshot(db,before);
  for(const [table, original] of Object.entries(before)) {
    const current=new Map(after[table].rows.map(row=>[row.key,row.digest]));
    for(const row of original.rows) assert.equal(current.get(row.key),row.digest,'Original record changed/missing in '+table);
  }
  console.log('Original row preservation: PASS ('+Object.keys(before).length+' tables; appended records allowed)');
}
async function main() {
  target(); const db=new PrismaClient();
  try {
    if(process.argv[2]==='verify') return await verify(db,process.argv[3]);
    assert.equal(process.argv[2],'prepare');
    const run=randomBytes(6).toString('hex'), backup=path.join(root,'database-backups','streaming-'+run+'.dump');
    const baseline=backup+'.baseline.json'; fs.writeFileSync(baseline,JSON.stringify(await snapshot(db)));
    docker(['exec','fraudsentinel-postgres','pg_dump','-Fc','-U','fraudsentinel','-d','fraudsentinel'],null,backup);
    docker(['exec','-i','fraudsentinel-postgres','pg_restore','--file=/dev/null'],backup);
    const database='fraudsentinel_stream_test_'+run;
    docker(['exec','fraudsentinel-postgres','createdb','-U','fraudsentinel',database]);
    docker(['exec','-i','fraudsentinel-postgres','pg_restore','--schema-only','--no-owner','--no-privileges','-U','fraudsentinel','-d',database],backup);
    const topic='fraudsentinel.integration.'+run;
    const admin=new Kafka({clientId:'fraudsentinel-local-setup',brokers:['127.0.0.1:9092'],logLevel:0}).admin();
    try {
      await admin.connect(); const existing=await admin.listTopics();
      const desired=['fraudsentinel.transactions.v1','fraudsentinel.transactions.v1.dead-letter',topic,topic+'.dead-letter'];
      await admin.createTopics({waitForLeaders:true,topics:desired.filter(name=>!existing.includes(name)).map(topic=>({topic,numPartitions:3,replicationFactor:1,configEntries:[{name:'retention.ms',value:'604800000'}]}))});
      const remaining=await admin.listTopics(); for(const name of desired) assert.ok(remaining.includes(name));
      assert.ok(existing.every(name=>remaining.includes(name)),'Existing topics must remain');
    } finally {await admin.disconnect();}
    await verify(db,baseline);
    const manifest={run,database,topic,groupId:'fraudsentinel-integration-'+run,baseline,backup};
    const manifestPath=path.join(root,'database-backups','streaming-'+run+'.json'); fs.writeFileSync(manifestPath,JSON.stringify(manifest,null,2));
    console.log('Validated backup and isolated fixture manifest: '+manifestPath);
  } finally {await db.$disconnect();}
}
module.exports={target,docker,snapshot,verify};
if(require.main===module) main().catch(error=>{console.error('Streaming preparation failed:',error.name,error instanceof assert.AssertionError?error.message:'Sensitive details suppressed. No destructive recovery attempted.');process.exitCode=1;});
