import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

export async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }) {
  const { action } = await context.params;
  if (!['request', 'confirm'].includes(action)) return NextResponse.json({ message: 'Unknown operation.' }, { status: 404 });
  if (request.headers.get('origin') !== request.nextUrl.origin) return NextResponse.json({ message: 'Invalid origin.' }, { status: 403 });
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) return NextResponse.json({ message: 'Sign in with your email first.' }, { status: 401 });
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: 'Authentication unavailable.' }, { status: 503 });
  try {
    const body = await request.text();
    if (body.length > 2048) return NextResponse.json({ message: 'Invalid request.' }, { status: 400 });
    const response = await fetch(api.replace(/\/$/, '') + '/api/v1/auth/phone/' + action, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    const text = await response.text();
    let result: { message?: unknown };
    try { result = JSON.parse(text); }
    catch {
      return NextResponse.json({ message: 'The authentication service returned an invalid response. Sign in again to check your phone status before requesting another code.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } });
    }
    if (!result || typeof result !== 'object') {
      return NextResponse.json({ message: 'The authentication service returned an invalid response.' }, { status: 502 });
    }
    const reply = NextResponse.json({ message: typeof result.message === 'string' ? result.message :
      response.ok ? 'Verification code queued. It expires in five minutes.' : 'Phone verification failed.' },
      { status: response.status, headers: { 'Cache-Control': 'no-store' } });
    if (response.ok && action === 'confirm') reply.cookies.set('fs_access_token', '', {
      httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax',
      path: '/', maxAge: 0, expires: new Date(0),
    });
    return reply;
  } catch { return NextResponse.json({ message: 'Unable to reach the authentication service. Sign in again before requesting another verification code.' },
    { status: 502, headers: { 'Cache-Control': 'no-store' } }); }
}
