import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
async function proxy(request: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  const path = (await context.params).path.join('/');
  const allowed = request.method === 'GET' ? /^(invitations|applications|mfa-reset-requests)$/ : /^(invitations|invitations\/[A-Za-z0-9_-]+\/revoke|applications\/[A-Za-z0-9_-]+\/decision|mfa-reset-requests\/[A-Za-z0-9_-]+\/decision)$/;
  if (!allowed.test(path)) return NextResponse.json({ message: 'Unknown operation.' }, { status: 404 });
  if ([...request.nextUrl.searchParams.keys()].some(key => request.method !== 'GET' || !['page', 'state'].includes(key))) return NextResponse.json({ message: 'Invalid query parameters.' }, { status: 400 });
  if (request.method !== 'GET' && request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ message: 'Invalid origin.' }, { status: 403 });
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) return NextResponse.json({ message: 'Sign in again.' }, { status: 401 });
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: 'Onboarding unavailable.' }, { status: 503 });
  try {
    const body = request.method === 'GET' ? undefined : await request.text();
    if (body && body.length > 8192) return NextResponse.json({ message: 'Request too large.' }, { status: 413 });
    const target = path === 'mfa-reset-requests' ? 'auth/mfa/reset/requests' : path.startsWith('mfa-reset-requests/') ? 'auth/mfa/reset/' + path.slice('mfa-reset-requests/'.length) : 'onboarding/' + path;
    const query = new URLSearchParams();
    for (const key of ['page', 'state']) { const value = request.nextUrl.searchParams.get(key); if (value) query.set(key, value); }
    const response = await fetch(api.replace(/\/$/, '') + '/api/v1/' + target + '?' + query, { method: request.method, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000) });
    if (response.status === 204) return new NextResponse(null, { status: 204 });
    return NextResponse.json(await response.json(), { status: response.status, headers: { 'Cache-Control': 'no-store' } });
  } catch { return NextResponse.json({ message: 'Onboarding temporarily unavailable.' }, { status: 502 }); }
}
export const GET = proxy;
export const POST = proxy;
