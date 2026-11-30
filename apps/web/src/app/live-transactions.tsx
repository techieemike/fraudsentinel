'use client';
import { useEffect, useState } from 'react';
import RiskExplanation from './risk-explanation';
type Mix={LOW:number;MEDIUM:number;HIGH:number;CRITICAL:number};
type ChannelMix={'Mobile Money':number;Card:number;'Bank Transfer':number;USSD:number};
const CHANNEL_KEYS=['Mobile Money','Card','Bank Transfer','USSD'] as const;
const CHANNEL_PRESETS:Record<string,ChannelMix>={'Default (illustrative)':{'Mobile Money':45,Card:25,'Bank Transfer':20,USSD:10},Balanced:{'Mobile Money':25,Card:25,'Bank Transfer':25,USSD:25},'Mobile Money Operator':{'Mobile Money':70,Card:5,'Bank Transfer':15,USSD:10},'Commercial Bank':{'Mobile Money':10,Card:30,'Bank Transfer':45,USSD:15},'Card Processor':{'Mobile Money':5,Card:80,'Bank Transfer':10,USSD:5}};
interface ChannelCounters {channel:string;generated:number;accepted:number;published:number;scored:number;pending:number;failed:number}
interface Run {id:string;status:string;rate:number;scenarioMix:Mix;channelMix?:ChannelMix|null;channels?:ChannelCounters[];generated:number;accepted:number;published:number;scored:number;failed:number;pending:number;lastError:string|null;scenarios?:Array<{syntheticScenario:string|null;syntheticGroundTruthFraud:boolean|null;_count:{_all:number}}> }
interface Snapshot {data:Array<{id:string;orgId:string;transactionRef:string;amount:string;currency:string;riskScore:number|null;riskLevel:string|null;reviewStatus:string;decision:string|null;transactionTimestamp:string;provenance:string;syntheticScenario:string|null;syntheticGroundTruthFraud:boolean|null;merchant:{name:string}}>;
  pagination:{total:number};risk:Array<{riskLevel:string|null;_count:{_all:number}}>;
  activeSimulations?:Array<{id:string;status:string;rate:number;generated:number;org:{name:string}}>;metrics:{explanationsAvailable?:number;explanationsUnavailable?:number;modelInferenceMs?:Record<string,number|null>;processing?:Array<{eventId:string;transactionRef:string;status:string;attempts:number;errorCode:string|null}>;acceptedPerSecond:number;publishedPerSecond:number;scoredPerSecond:number;meanProcessingMs:number|null;meanInferenceHttpMs:number|null;meanExplanationMs:number|null;errors:number;retries:number;states:Array<{status:string;_count:{_all:number}}>;models:Array<{modelVersion:string|null;_count:{_all:number}}>;delivery:Array<{status:string;_count:{_all:number}}>};pendingInvestigations:number;pendingEscalations:number;merchants:Array<{id:string;name:string}>}
const style='rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm';
export default function LiveTransactions({platform=false,view='full'}:{platform?:boolean;view?:'full'|'simulator'}){
  const [org,setOrg]=useState(''),[organisations,setOrganisations]=useState<Array<{id:string;name:string}>>([]);
  const [risk,setRisk]=useState(''),[review,setReview]=useState(''),[merchant,setMerchant]=useState(''),[source,setSource]=useState(''),[from,setFrom]=useState(''),[to,setTo]=useState(''),[page,setPage]=useState(1);
  const [data,setData]=useState<Snapshot>(),[simulation,setSimulation]=useState<{enabled:boolean;disabledReason:string|null;run:Run|null}>(),[error,setError]=useState(''),[message,setMessage]=useState(''),[busy,setBusy]=useState(false),[refresh,setRefresh]=useState(0),[updated,setUpdated]=useState('');
  const [rate,setRate]=useState(1),[mix,setMix]=useState<Mix>({LOW:85,MEDIUM:10,HIGH:4,CRITICAL:1});
  const [channelMix,setChannelMix]=useState<ChannelMix>({'Mobile Money':45,Card:25,'Bank Transfer':20,USSD:10}),[preset,setPreset]=useState('Default (illustrative)');
  useEffect(()=>{if(!platform)return;const abort=new AbortController();void fetch('/api/tenants',{cache:'no-store',signal:abort.signal}).then(async response=>{if(!response.ok)throw new Error('Cannot load organisations.');return response.json();}).then(result=>setOrganisations(result.tenants)).catch(error=>{if(!abort.signal.aborted)setError(error.message);});return()=>abort.abort();},[platform]);
  useEffect(()=>{
    const abort=new AbortController();let timer:ReturnType<typeof setTimeout>;
    const query=new URLSearchParams({page:String(page),pageSize:'25'});if(platform&&org)query.set('orgId',org);if(risk)query.set('riskLevel',risk);if(review)query.set('reviewStatus',review);if(merchant)query.set('merchantId',merchant);if(source)query.set('provenance',source);if(from)query.set('from',new Date(from).toISOString());if(to)query.set('to',new Date(to).toISOString());
    async function loadSimulation(){if(!platform||org){const status=await fetch('/api/stream/simulations'+(platform?'?orgId='+encodeURIComponent(org):''),{cache:'no-store',signal:abort.signal});if(!status.ok)throw new Error('Simulation status unavailable.');setSimulation(await status.json());}else setSimulation(undefined);}
    async function load(){try{
      if(view!=='simulator'){
        if(document.hidden)return;
        const response=await fetch('/api/stream/live?'+query,{cache:'no-store',signal:abort.signal});if(response.status===401){window.location.replace('/api/auth/session-expired');return;}if(!response.ok)throw new Error('Live monitoring unavailable.');setData(await response.json());
      }
      await loadSimulation();
      setError('');setUpdated(new Date().toLocaleTimeString());
    }catch(error){if(!abort.signal.aborted)setError(error instanceof Error?error.message:'Refresh failed.');}finally{if(!abort.signal.aborted)timer=setTimeout(load,5000);}}
    setData(undefined);setSimulation(undefined);void load();return()=>{abort.abort();clearTimeout(timer);};
  },[platform,org,risk,review,merchant,source,from,to,page,refresh,view]);
  async function control(action:'start'|'pause'|'resume'|'stop'){
    setBusy(true);setError('');setMessage('');try{
      const endpoint=action==='start'?'simulations':'simulations/'+simulation!.run!.id+'/'+action;
      const response=await fetch('/api/stream/'+endpoint+(platform&&action!=='start'?'?orgId='+encodeURIComponent(org):''),{method:'POST',headers:{'Content-Type':'application/json'},...(action==='start'?{body:JSON.stringify({rate,scenarioMix:mix,channelMix,...(platform?{orgId:org}:{})})}:{})});
      const result=await response.json();if(!response.ok)throw new Error(Array.isArray(result.message)?result.message.join(' '):result.message??'Simulation request failed.');setMessage('Simulation '+(action==='start'?'started':action==='stop'?'stopped':action==='pause'?'paused':'resumed')+'.');setRefresh(value=>value+1);
    }catch(error){setError(error instanceof Error?error.message:'Simulation request failed.');}finally{setBusy(false);}
  }
  const count=(level:string)=>data?.risk.filter(row=>row.riskLevel===level).reduce((n,row)=>n+row._count._all,0)??0;
  const ms=(value:number|null|undefined)=>value==null?'No samples':value.toFixed(1)+' ms';
  const run=simulation?.run,active=run&&run.status!=='STOPPED',canControl=(!platform||!!org)&&simulation?.enabled&&!busy;
  const isValidPercentage=(value:number)=>Number.isFinite(value)&&Number.isInteger(value)&&value>=0&&value<=100;
  const rateValid=Number.isFinite(rate)&&rate>=.1&&rate<=10;
  const scenarioValid=Object.values(mix).every(isValidPercentage)&&Object.values(mix).reduce((a,b)=>a+b,0)===100;
  const channelValid=CHANNEL_KEYS.every(key=>isValidPercentage(channelMix[key]))&&CHANNEL_KEYS.reduce((sum,key)=>sum+channelMix[key],0)===100;
  const observedRows=run?.channels?.length?run.channels:CHANNEL_KEYS.map(channel=>({channel,generated:0,accepted:0,published:0,scored:0,pending:0,failed:0}));
  const observedTotal=observedRows.reduce((sum,row)=>sum+row.generated,0);
  return <div className="space-y-6 text-slate-100">
    {platform&&<label className="block">Organisation <select aria-label="Monitoring organisation" className={style} value={org} onChange={event=>{setOrg(event.target.value);setMerchant('');setPage(1);}}><option value="">All Organisations</option>{organisations.map(item=><option key={item.id} value={item.id}>{item.name}</option>)}</select></label>}
    <p role="status" className="text-sm text-slate-400">{updated?'Last measured update '+updated:(view==='simulator'?'Connecting to simulator status…':'Connecting…')} · refresh every 5 seconds</p>
    {error&&<p role="alert" className="rounded-lg bg-red-500/10 p-3 text-red-300">{error}</p>}{message&&<p role="status">{message}</p>}
    {view==='full'&&<>
    <section aria-label="Live transaction metrics" className="grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {['LOW','MEDIUM','HIGH','CRITICAL'].map(level=><div className={style} key={level}>{level}<strong className="block text-2xl">{data?count(level):'—'}</strong></div>)}
      <div className={style}>Matching transactions<strong className="block text-2xl">{data?.pagination.total??'—'}</strong></div>
      {Object.entries({'Accepted TPS':data?.metrics.acceptedPerSecond,'Kafka-published TPS':data?.metrics.publishedPerSecond,'Scored TPS':data?.metrics.scoredPerSecond}).map(([label,value])=><div key={label} className={style}>{label}<strong className="block">{value?.toFixed(2)??'—'}</strong><small>Measured trailing60seconds</small></div>)}
      <div className={style}>Processing {ms(data?.metrics.meanProcessingMs)}<br/>Inference HTTP {ms(data?.metrics.meanInferenceHttpMs)}<br/>Explanation {ms(data?.metrics.meanExplanationMs)}</div>
      <div className={style}>Errors {data?.metrics.errors??'—'} · retries {data?.metrics.retries??'—'}<br/>Investigations {data?.pendingInvestigations??'—'}<br/>Pending escalations {data?.pendingEscalations??'—'}</div>
    </section>
    {data&&<p className="text-sm text-slate-400">Processing ledger: {data.metrics.states.map(row=>row.status+' '+row._count._all).join(' · ')||'No records'}<br/>Recent models: {data.metrics.models.map(row=>(row.modelVersion??'Unversioned')+' ('+row._count._all+')').join(' · ')||'No samples'}<br/>In-app outbox: {data.metrics.delivery.map(row=>row.status+' '+row._count._all).join(' · ')||'No events'}</p>}
    {data?.metrics.modelInferenceMs&&<p className="text-sm text-slate-400">Mean model inference: {Object.entries(data.metrics.modelInferenceMs).map(([name,value])=>name+" "+ms(value)).join(" · ")}</p>}
    {!!data?.metrics.processing?.length&&<details><summary className="cursor-pointer text-amber-300">Pending / failed processing events (latest25)</summary><ul className="space-y-2 p-3 text-sm">{data.metrics.processing.map(row=><li key={row.eventId}>{row.transactionRef}: {row.status}, {row.attempts} attempts {row.errorCode??""}</li>)}</ul></details>}
    {data&&<p className="text-sm text-slate-400">Recorded XAI statuses, last60seconds: available {data.metrics.explanationsAvailable??"—"}, unavailable {data.metrics.explanationsUnavailable??"—"}. Active simulations (up to25): {data.activeSimulations?.map(run=>run.org.name+" "+run.status+" at"+run.rate+"TPS").join(" · ")||"None observed"}</p>}
    <section aria-labelledby="live-feed-heading" className="space-y-4 rounded-xl border border-white/10 p-4">
      <h2 id="live-feed-heading" className="text-xl font-semibold">Live transaction monitoring</h2>
      <div className="flex flex-wrap gap-3">
        <label>Risk <select className={style} value={risk} onChange={e=>{setRisk(e.target.value);setPage(1);}}><option value="">All</option>{['LOW','MEDIUM','HIGH','CRITICAL'].map(v=><option key={v}>{v}</option>)}</select></label>
        <label>Review <select className={style} value={review} onChange={e=>{setReview(e.target.value);setPage(1);}}><option value="">All</option>{['OPEN','IN_PROGRESS','INVESTIGATED','ESCALATED','CLOSED'].map(v=><option key={v}>{v}</option>)}</select></label>
        <label>Merchant <select className={style} value={merchant} onChange={e=>{setMerchant(e.target.value);setPage(1);}}><option value="">All</option>{data?.merchants.map(v=><option key={v.id} value={v.id}>{v.name}</option>)}</select></label>
        <label>Provenance <select className={style} value={source} onChange={e=>{setSource(e.target.value);setPage(1);}}><option value="">All</option><option value="SYNTHETIC">Synthetic</option><option value="NON_SYNTHETIC">Explicit non-synthetic</option><option value="UNMARKED">Legacy/unmarked</option></select></label>
        <label>From <input className={style} type="datetime-local" value={from} onChange={e=>{setFrom(e.target.value);setPage(1);}}/></label><label>To <input className={style} type="datetime-local" value={to} onChange={e=>{setTo(e.target.value);setPage(1);}}/></label>
      </div>
      <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead><tr>{['Reference','Merchant','Amount','Risk','Review / payment','Provenance / synthetic labels','Timestamp','Evidence'].map(v=><th key={v} className="p-2">{v}</th>)}</tr></thead><tbody>{data?.data.map(row=><tr key={row.id} className="border-t border-white/10"><td className="p-2">{row.transactionRef}</td><td className="p-2">{row.merchant.name}</td><td className="p-2">{Number(row.amount).toLocaleString()} {row.currency}</td><td className="p-2">{row.riskLevel??'Unclassified'} {row.riskScore?.toFixed(2)}</td><td className="p-2">{row.reviewStatus} / {row.decision??'Pending'}</td><td className="p-2">{row.provenance}{row.syntheticScenario&&<span className="block text-xs">Scenario: {row.syntheticScenario}</span>}{row.syntheticGroundTruthFraud!==null&&row.syntheticGroundTruthFraud!==undefined&&<span className="block text-xs">Synthetic ground truth: {row.syntheticGroundTruthFraud?"fraud":"non-fraud"}</span>}</td><td className="p-2">{new Date(row.transactionTimestamp).toLocaleString()}</td><td className="p-2"><RiskExplanation id={row.id}/></td></tr>)}</tbody></table></div>
      {data?.data.length===0&&<p>No matching authorised transactions.</p>}
      <div className="flex gap-4"><button disabled={page===1} onClick={()=>setPage(v=>v-1)}>Previous</button><span>Page {page}</span><button disabled={!data||page*25>=data.pagination.total} onClick={()=>setPage(v=>v+1)}>Next</button></div>
    </section>
    </>}
    <section aria-labelledby="simulator-heading" className="space-y-4 rounded-xl border border-blue-400/20 bg-blue-500/5 p-5">
      <h2 id="simulator-heading" className="text-xl font-semibold">Continuous synthetic transaction simulator</h2>
      <p className="text-sm text-slate-300">Scenario proportions control generated behaviour, not predicted risk or validated fraud prevalence. All generated transactions are marked synthetic. Default1TPS; up to10TPS is configurable and must be measured locally.</p>
      {platform&&!org?<p>Select one organisation to enable simulator controls.</p>:<>
        <p>Status: {run?.status??'Not started'} · {simulation?.enabled?'Development simulation enabled':'Simulation disabled'}</p>
        {!simulation?.enabled&&<p role="status" className="text-sm text-amber-300">{simulation?.disabledReason??'Simulation status is unavailable.'} Existing simulated records remain read-only.</p>}
        <p className="text-xs text-slate-400">Synthetic traffic is generated locally for authorised administrators only; production environments and disabled flags block all controls.</p>
        <label className="block">Transactions per second <input aria-label="Transactions per second" className={style} type="number" min="0.1" max="10" step="0.1" value={rate} disabled={!!active} onChange={e=>setRate(Number(e.target.value))}/></label>
        <div className="flex flex-wrap gap-3">{(Object.keys(mix) as Array<keyof Mix>).map(key=><label key={key}>{key} scenario % <input className={style+' w-24'} type="number" min="0" max="100" value={mix[key]} disabled={!!active} onChange={e=>setMix(value=>({...value,[key]:Number(e.target.value)}))}/></label>)}</div>
        <p className="text-sm">Scenario total: {Object.values(mix).reduce((a,b)=>a+b,0)}% (must equal100%).</p>
        <section aria-labelledby="channel-config-heading" className="space-y-3 rounded-lg border border-white/10 p-4">
          <h3 id="channel-config-heading" className="text-lg font-semibold">Transaction Channel Distribution</h3>
          <p className="text-sm text-slate-300">Illustrative synthetic testing profiles only, not real-world market statistics. Channel percentages are independent of scenario percentages.</p>
          <label className="block">Preset <select aria-label="Channel preset" className={style} value={preset} disabled={!!active} onChange={e=>{const name=e.target.value;setPreset(name);const selected=CHANNEL_PRESETS[name];if(selected)setChannelMix({...selected});}}><option value="Custom">Custom</option>{Object.keys(CHANNEL_PRESETS).map(name=><option key={name} value={name}>{name}</option>)}</select></label>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{CHANNEL_KEYS.map(key=><label key={key}>{key} % <input aria-label={key+' channel percentage'} className={style+' w-full'} type="number" min="0" max="100" step="1" value={channelMix[key]} disabled={!!active} onChange={e=>{setPreset('Custom');setChannelMix(value=>({...value,[key]:Number(e.target.value)}));}}/></label>)}</div>
          <p className="text-sm">Channel total: {CHANNEL_KEYS.reduce((sum,key)=>sum+channelMix[key],0)}% (must equal100%). Single-channel runs use 100% for one channel and 0% for the others.</p>
          {!channelValid&&<p role="alert" className="text-sm text-amber-300">Channel percentages must be whole numbers from 0 to 100 and total exactly 100%.</p>}
        </section>
        <div className="flex flex-wrap gap-3"><button className={style+' disabled:opacity-40'} disabled={!canControl||!!active||!rateValid||!scenarioValid||!channelValid} onClick={()=>void control('start')}>Start Simulation</button><button className={style+' disabled:opacity-40'} disabled={!canControl||run?.status!=='RUNNING'} onClick={()=>void control('pause')}>Pause Simulation</button><button className={style+' disabled:opacity-40'} disabled={!canControl||run?.status!=='PAUSED'} onClick={()=>void control('resume')}>Resume Simulation</button><button className={style+' disabled:opacity-40'} disabled={!canControl||!active} onClick={()=>void control('stop')}>Stop Simulation</button></div>
        {run&&<p>Run {run.id}: generated {run.generated} · accepted {run.accepted} · published {run.published} · scored {run.scored} · pending {run.pending} · failed {run.failed}. {run.lastError&&'Status: '+run.lastError}</p>}
        <section aria-labelledby="channel-counters-heading" className="space-y-3 overflow-x-auto rounded-lg border border-white/10 p-4">
          <h3 id="channel-counters-heading" className="text-lg font-semibold">Live counters by channel</h3>
          <p className="text-xs text-slate-400">Observed values come from accepted simulation records; configured values come from the persisted run distribution.</p>
          <table className="w-full min-w-[900px] text-left text-sm"><thead><tr>{['Channel','Generated','Accepted','Published','Scored','Pending','Failed','Observed %','Configured %'].map(value=><th key={value} className="p-2">{value}</th>)}</tr></thead><tbody>
            {observedRows.map(row=>{const configured=run?.channelMix?.[row.channel as keyof ChannelMix]??(run?null:channelMix[row.channel as keyof ChannelMix]);return <tr key={row.channel} className="border-t border-white/10"><td className="p-2">{row.channel}</td><td className="p-2">{row.generated}</td><td className="p-2">{row.accepted}</td><td className="p-2">{row.published}</td><td className="p-2">{row.scored}</td><td className="p-2">{row.pending}</td><td className="p-2">{row.failed}</td><td className="p-2">{observedTotal?(row.generated/observedTotal*100).toFixed(1)+'%':'—'}</td><td className="p-2">{configured===undefined||configured===null?'Not recorded':configured+'%'}</td></tr>;})}
            <tr className="border-t border-white/25 font-semibold"><td className="p-2">Total</td><td className="p-2">{run?.generated??0}</td><td className="p-2">{run?.accepted??0}</td><td className="p-2">{run?.published??0}</td><td className="p-2">{run?.scored??0}</td><td className="p-2">{run?.pending??0}</td><td className="p-2">{run?.failed??0}</td><td className="p-2">{run?'100.0%':'—'}</td><td className="p-2">{run?.channelMix?CHANNEL_KEYS.reduce((sum,key)=>sum+(run.channelMix?.[key]??0),0)+'%':'Not recorded'}</td></tr>
          </tbody></table>
          {!run&&<p className="text-sm text-slate-400">No simulation records yet.</p>}
        </section>
        {run?.scenarios&&<p className="text-xs text-slate-400">Observed generated labels (not model predictions): {run.scenarios.map(row=>(row.syntheticScenario??'Unrecorded')+' / '+(row.syntheticGroundTruthFraud===null?'unrecorded':row.syntheticGroundTruthFraud?'synthetic fraud':'synthetic non-fraud')+': '+row._count._all).join(' · ')}</p>}
      </>}
    </section>
  </div>;
}
