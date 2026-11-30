// Only task-owned, ephemeral containers. No migrations, seeds or production deployment.
const {spawnSync}=require('node:child_process');
const {randomBytes,createHash}=require('node:crypto');
const path=require('node:path');
const {createServer}=require('node:net');
const fs=require('node:fs'),assert=require('node:assert/strict');
const {PrismaClient}=require('@prisma/client');
const {target,snapshot}=require('./stream-runtime.cjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function docker(args,env){const result=spawnSync('docker.exe',args,{env:env??process.env,encoding:'utf8',timeout:60000});if(result.status!==0)throw new Error('Owned container command failed; sensitive details suppressed.');return result.stdout.trim();}
async function main(){
  const kind=process.argv[2];assert.ok(['ml','api','web'].includes(kind));
  const listener=createServer();await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));const port=listener.address().port;await new Promise(resolve=>listener.close(resolve));
  const env={...process.env},args=['run','--detach','--rm','--name','fraudsentinel-'+kind+'-smoke-'+randomBytes(6).toString('hex')];
  let db,before,id;
  if(kind==='ml'){env.FRAUD_SCORER_API_KEY=randomBytes(32).toString('hex');args.push('--env','FRAUD_SCORER_API_KEY','-p','127.0.0.1:'+port+':8001','fraudsentinel-ml:v3.1-local');}
  if(kind==='web')args.push('-p','127.0.0.1:'+port+':3001','fraudsentinel-web:v3-local');
  if(kind==='api'){
    const url=target(),manifest=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));assert.match(manifest.database,/^fraudsentinel_stream_test_[a-f0-9]{12}$/);url.pathname='/'+manifest.database;db=new PrismaClient({datasourceUrl:url.href});before=await snapshot(db);
    url.hostname='postgres';url.port='5432';Object.assign(env,{DATABASE_URL:url.href,REDIS_URL:'redis://redis:6379',NODE_ENV:'test',PORT:'3300',JWT_SECRET:randomBytes(48).toString('hex'),MFA_ENCRYPTION_KEY:randomBytes(32).toString('hex'),ONBOARDING_KEY:randomBytes(32).toString('hex'),KAFKA_WORKER_ENABLED:'false',SIMULATOR_ENABLED:'false',IN_APP_NOTIFICATIONS_ENABLED:'false',SANDBOX_ALERTS_ENABLED:'false'});
    for(const key of ['DATABASE_URL','REDIS_URL','NODE_ENV','PORT','JWT_SECRET','MFA_ENCRYPTION_KEY','ONBOARDING_KEY','KAFKA_WORKER_ENABLED','SIMULATOR_ENABLED','IN_APP_NOTIFICATIONS_ENABLED','SANDBOX_ALERTS_ENABLED'])args.push('--env',key);
    args.push('--network','fraudsentinel-v2_default','-p','127.0.0.1:'+port+':3300','fraudsentinel-api:v3-local');
  }
  try{
    id=docker(args,env);assert.match(id,/^[a-f0-9]{64}$/);const base='http://127.0.0.1:'+port;let response;
    const sources=kind==='api'?['src/transactions/transaction-worker.ts','src/transactions/live-transactions.service.ts','src/transactions/simulation.service.ts']:kind==='web'?['src/app/risk-explanation.tsx','src/app/live-transactions.tsx','src/app/notification-centre.tsx']:['enterprise_server.py'];
    const hostRoot=path.resolve(__dirname,kind==='api'?'..':kind==='web'?'../../web':'../../ml-service');
    for(const file of sources){const expected=createHash('sha256').update(fs.readFileSync(path.join(hostRoot,file))).digest('hex');const actual=kind==='ml'?docker(['exec',id,'python','-c',`import hashlib;print(hashlib.sha256(open(${JSON.stringify(file)},'rb').read()).hexdigest())`]):docker(['exec',id,'node','-e',`console.log(require('node:crypto').createHash('sha256').update(require('node:fs').readFileSync(${JSON.stringify(file)})).digest('hex'))`]);assert.equal(actual,expected,'Container must contain the current verified source: '+file);}
    for(let attempt=0;attempt<80;attempt++){try{response=await fetch(base+(kind==='api'?'/api/v1/health':kind==='ml'?'/health':''),{signal:AbortSignal.timeout(2000)});if(response.ok)break;}catch{}await delay(500);}
    assert.ok(response?.ok,'Container health failed; no other container will be stopped.');
    if(kind==='ml'){
      const payload={amount:'5000.00',timestamp:'2026-11-22T01:00:00Z',currency:'NGN',graph:{merchant:['5000'],accountId:['5000'],deviceId:['5000'],networkId:['5000']}};
      const options={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)};
      assert.equal((await fetch(base+'/score',options)).status,401);
      const scored=await fetch(base+'/score',{...options,headers:{...options.headers,Authorization:'Bearer '+env.FRAUD_SCORER_API_KEY}});assert.equal(scored.status,200);const result=await scored.json();assert.equal(result.version,'synthetic-trees-graphsage-v3.1');assert.equal(result.explanationEvidence.status,'AVAILABLE');assert.ok(Math.abs(result.score-90.5406265307148)<.01);
    }
    if(kind==='api'){const result=await response.json();assert.equal(result.database,'connected');assert.equal(result.redis,'connected');assert.deepEqual(await snapshot(db),before);}
    console.log(JSON.stringify({containerSmoke:kind,status:'PASS',ephemeralOnly:true,productionDeployment:false}));
  }finally{if(id&&/^[a-f0-9]{64}$/.test(id))docker(['stop','--time','10',id]);await db?.$disconnect();}
}
main().catch(error=>{console.error('Container smoke stopped:',error.name,error instanceof assert.AssertionError?error.message:'Sensitive details suppressed.');process.exitCode=1;});
