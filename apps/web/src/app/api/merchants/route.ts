import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
export async function GET() {
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) return NextResponse.json({ message: 'Authentication required.' }, { status: 401 });
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: 'Merchant service unavailable.' }, { status: 503 });
  try {
    const response = await fetch(api.replace(/\/$/, '') + '/api/v1/merchants', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(10000) });
    return NextResponse.json(await response.json(), { status: response.status, headers: { 'Cache-Control': 'no-store' } });
  } catch { return NextResponse.json({ message: 'Merchant service unavailable.' }, { status: 502 }); }
}
