const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {PrismaClient}=require('@prisma/client');
const {target,docker,snapshot,verify}=require('./stream-runtime.cjs');
const migration='20261122110000_continuous_simulator';
async function main(){
  const original=target();const manifest=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));const isolated=process.argv[2]==='isolated';
  assert.ok(isolated||process.argv[2]==='live');assert.match(manifest.database,/^fraudsentinel_stream_test_[a-f0-9]{12}$/);
  const url=new URL(original);if(isolated)url.pathname='/'+manifest.database;
  const db=new PrismaClient({datasourceUrl:url.href});
  try{
    if(isolated&&(await db.$queryRawUnsafe('SELECT count(*)::int n FROM "_prisma_migrations"'))[0].n===0)docker(['exec','-i','fraudsentinel-postgres','pg_restore','--data-only','--table=_prisma_migrations','--no-owner','--no-privileges','-U','fraudsentinel','-d',manifest.database],manifest.backup);
    const history=await db.$queryRawUnsafe('SELECT migration_name,finished_at,rolled_back_at FROM "_prisma_migrations"');
    assert.equal(history.filter(row=>!row.finished_at&&!row.rolled_back_at).length,0,'Unresolved migration must be reviewed');
    const dirs=fs.readdirSync('prisma/migrations',{withFileTypes:true}).filter(row=>row.isDirectory()).map(row=>row.name);
    const pending=dirs.filter(name=>!history.some(row=>row.migration_name===name&&row.finished_at&&!row.rolled_back_at));assert.deepEqual(pending,[migration],'Only approved additive ledger migration may be pending');
    const sql=fs.readFileSync('prisma/migrations/'+migration+'/migration.sql','utf8');assert.ok(!/^\s*(DROP|TRUNCATE|DELETE|UPDATE)\b/im.test(sql));assert.ok(!/^ALTER TABLE "(?!(?:SimulationRun|TransactionIngestion))/m.test(sql));assert.ok(sql.includes("lock_timeout = '5s'"));
    const stamp=Date.now();const backup=path.resolve('../../database-backups','pre-simulation-'+(isolated?'isolated-':'live-')+stamp+'.dump');const baseline=backup+'.baseline.json';fs.writeFileSync(baseline,JSON.stringify(await snapshot(db)));
    const name=isolated?manifest.database:'fraudsentinel';docker(['exec','fraudsentinel-postgres','pg_dump','-Fc','-U','fraudsentinel','-d',name],null,backup);docker(['exec','-i','fraudsentinel-postgres','pg_restore','--file=/dev/null'],backup);
    const result=spawnSync(process.execPath,['node_modules/prisma/build/index.js','migrate','deploy'],{env:{...process.env,DATABASE_URL:url.href},encoding:'utf8',timeout:120000});
    if(result.status!==0){console.error((result.stdout+result.stderr).replace(/postgres(?:ql)?:\/\/[^\s]+/g,'[redacted]'));throw new Error('Migration failed; stop without recovery.');}
    // The migration history only appends a new record; original-row checks include history.
    await verify(db,baseline);assert.equal((await db.$queryRawUnsafe('SELECT count(*)::int n FROM "SimulationRun"'))[0].n,0);
    console.log(JSON.stringify({migration,target:name,status:'APPLIED',validatedBackup:backup,originalRecords:'PRESERVED'}));
  }finally{await db.$disconnect();}
}
main().catch(error=>{console.error('Ledger migration stopped:',error.name,error instanceof assert.AssertionError?error.message:'Sensitive details suppressed; inspect safely.');process.exitCode=1;});
