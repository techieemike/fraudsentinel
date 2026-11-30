import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
async function proxy(request:NextRequest,context:{params:Promise<{path:string[]}>}){
  const {path}=await context.params;const value=path.join('/');let endpoint:string|undefined;
  if(request.method==='GET'&&value==='live')endpoint='transactions/live';
  if(request.method==='GET'&&/^explanation\/[A-Za-z0-9_-]+$/.test(value))endpoint='transactions/'+encodeURIComponent(path[1])+'/explanation';
  if(request.method==='GET'&&/^cases\/[A-Za-z0-9_-]+$/.test(value))endpoint='escalations/'+encodeURIComponent(path[1]);
  if((request.method==='GET'||request.method==='POST')&&value==='simulations')endpoint=value;
  if(request.method==='POST'&&/^simulations\/[A-Za-z0-9_-]+\/(pause|resume|stop)$/.test(value))endpoint=value;
  if(request.method==='GET'&&value==='notifications')endpoint=value;
  if(request.method==='PATCH'&&/^notifications\/(read-all|[A-Za-z0-9_-]+\/read)$/.test(value))endpoint=value;
  if(!endpoint)return NextResponse.json({message:'Unknown streaming operation.'},{status:404});
  if(request.method!=='GET'&&request.headers.get('origin')!==request.nextUrl.origin)return NextResponse.json({message:'Invalid request origin.'},{status:403});
  const token=(await cookies()).get('fs_access_token')?.value,api=process.env.API_INTERNAL_URL;
  if(!token)return NextResponse.json({message:'Authentication required.'},{status:401});
  if(!api)return NextResponse.json({message:'Streaming service unavailable.'},{status:503});
  try{
    const body=request.method==='POST'&&value==='simulations'?JSON.stringify(await request.json()):undefined;
    const response=await fetch(api.replace(/\/$/,'')+'/api/v1/'+endpoint+request.nextUrl.search,{method:request.method,headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},body,cache:'no-store',signal:AbortSignal.timeout(15000)});
    const result=await response.json();const output=NextResponse.json(result,{status:response.status,headers:{'Cache-Control':'no-store'}});
    if(response.status===401)output.cookies.delete('fs_access_token');return output;
  }catch{return NextResponse.json({message:'Streaming request could not be completed.'},{status:502});}
}
export const GET=proxy,POST=proxy,PATCH=proxy;
