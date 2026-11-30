import { NextRequest, NextResponse } from 'next/server';

// Authenticate before the streaming shell starts; the server layout rechecks as defence in depth.
export async function proxy(request: NextRequest) {
  const token = request.cookies.get('fs_access_token')?.value;
  if (!token) return NextResponse.redirect(new URL('/', request.url));
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: 'Authentication service unavailable.' }, { status: 503 });
  try {
    const response = await fetch(api.replace(/\/$/, '') + '/api/v1/auth/me', {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401 || response.status === 403) {
      const redirect = NextResponse.redirect(new URL('/api/auth/session-expired', request.url));
      redirect.cookies.set('fs_access_token', '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 0, expires: new Date(0) });
      return redirect;
    }
    if (!response.ok) return NextResponse.json({ message: 'Unable to verify your session. Try again shortly.' }, { status: 503 });
    const result = await response.json();
    if (!result?.user?.id || !['SUPER_ADMIN','ADMIN','ANALYST','MERCHANT_OWNER','VIEWER'].includes(result.user.role)) {
      const redirect = NextResponse.redirect(new URL('/api/auth/session-expired', request.url));
      redirect.cookies.set('fs_access_token', '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 0, expires: new Date(0) });
      return redirect;
    }
    return NextResponse.next();
  } catch { return NextResponse.json({ message: 'Unable to verify your session. Try again shortly.' }, { status: 503 }); }
}
export const config = { matcher: ['/verify-phone/:path*'] };
