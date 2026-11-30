'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import RiskExplanation from './risk-explanation';
interface Case {id:string;status:string;reason:string|null;resolution:string|null;transactionId:string;originalRiskLevel:string;createdBy:{name:string};transaction:{transactionRef:string;reviewStatus:string}}
export default function NotificationDetail({id,kind,root}:{id:string;kind:'transaction'|'case';root:string}){
  const [data,setData]=useState<Case>(),[error,setError]=useState('');
  useEffect(()=>{if(kind!=='case')return;const abort=new AbortController();void fetch('/api/stream/cases/'+encodeURIComponent(id),{cache:'no-store',signal:abort.signal}).then(async response=>{if(!response.ok)throw new Error('Escalation unavailable or not authorised.');return response.json();}).then(result=>setData(result.escalation??result)).catch(error=>{if(!abort.signal.aborted)setError(error.message);});return()=>abort.abort();},[id,kind]);
  return <main className="min-h-screen space-y-5 bg-[#080d18] p-6 text-white"><Link href={root+(kind==='case'?'#escalations':'#transaction-records')} className="text-blue-300">Back to authorised dashboard</Link><h1 className="text-2xl font-bold">{kind==='case'?'Escalation detail':'Transaction evidence'}</h1>{error&&<p role="alert">{error}</p>}{kind==='transaction'?<RiskExplanation id={id} initiallyOpen/>:data?<><p>{data.transaction.transactionRef} · {data.status} · Review {data.transaction.reviewStatus}</p><p>Requested by {data.createdBy.name}. Original risk {data.originalRiskLevel}.</p><p>Investigation: {data.reason??'No note'}</p><p>Resolution: {data.resolution??'Pending decision'}</p><RiskExplanation id={data.transactionId} initiallyOpen/>{root==='/tenant'&&data.status==='PENDING'&&<Link href="/tenant#escalations" className="text-blue-300">Review and decide in the escalation queue</Link>}</>:!error&&<p role="status">Loading authorised escalation…</p>}</main>;
}
