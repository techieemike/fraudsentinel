import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';
const destinations: Record<string, string> = { SUPER_ADMIN: '/dashboard', ADMIN: '/tenant', ANALYST: '/analyst', MERCHANT_OWNER: '/merchant', VIEWER: '/viewer' };
export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (!['setup', 'enroll', 'verify', 'reset-request'].includes(action)) return NextResponse.json({ message: 'Unknown operation.' }, { status: 404 });
  if (request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ message: 'Invalid origin.' }, { status: 403 });
  const challenge = (await cookies()).get('fs_mfa')?.value;
  if (!challenge) return NextResponse.json({ message: 'Sign in again. Authenticator session expired.' }, { status: 401 });
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: 'Authentication unavailable.' }, { status: 503 });
  try {
    const text = await request.text();
    if (text.length > 1024) return NextResponse.json({ message: 'Invalid request.' }, { status: 400 });
    const input = JSON.parse(text || '{}');
    if (!input || typeof input !== 'object' || Object.keys(input).some(key => !['code', 'recovery', 'reason'].includes(key))) return NextResponse.json({ message: 'Invalid request.' }, { status: 400 });
    const upstream = await fetch(api.replace(/\/$/, '') + '/api/v1/auth/mfa/' + (action === 'reset-request' ? 'reset/request' : action), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, challenge }), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000) });
    const result = await upstream.json();
    if (!upstream.ok) return NextResponse.json({ message: typeof result.message === 'string' ? result.message : 'Authenticator verification failed.' }, { status: upstream.status });
    if (action !== 'verify') {
      const response = NextResponse.json(result, { headers: { 'Cache-Control': 'no-store' } });
      if (action === 'enroll') response.cookies.set('fs_mfa', '', { path: '/api/auth/mfa', maxAge: 0 });
      return response;
    }
    const user = result.user;
    const destination = user && destinations[user.role];
    if (!destination || typeof result.accessToken !== 'string' || (user.role === 'SUPER_ADMIN' ? user.orgId !== null : typeof user.orgId !== 'string' || !user.orgId)) return NextResponse.json({ message: 'Invalid authentication response.' }, { status: 502 });
    const response = NextResponse.json({ user, destination, expiresIn: '15m' }, { headers: { 'Cache-Control': 'no-store' } });
    response.cookies.set('fs_access_token', result.accessToken, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 900 });
    response.cookies.set('fs_mfa', '', { path: '/api/auth/mfa', maxAge: 0 });
    return response;
  } catch { return NextResponse.json({ message: 'Unable to reach the authentication service. Please try again.' }, { status: 502 }); }
}

