import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_FILTERS = [
  'from',
  'to',
  'interval',
  'channel',
  'riskLevel',
  'merchantId',
  'currency',
  'provenance',
  'orgId',
];

export async function GET(request: NextRequest) {
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) {
    return NextResponse.json({ message: 'Authentication required.' }, { status: 401 });
  }

  const api = process.env.API_INTERNAL_URL;
  if (!api) {
    return NextResponse.json({ message: 'Transaction service is not configured.' }, { status: 503 });
  }

  const query = new URLSearchParams();
  for (const key of ALLOWED_FILTERS) {
    const value = request.nextUrl.searchParams.get(key);
    if (value) query.set(key, value);
  }

  try {
    const response = await fetch(
      `${api.replace(/\/$/, '')}/api/v1/transactions/analytics?${query}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      },
    );
    const result: unknown = await response.json();
    const output = NextResponse.json(result, {
      status: response.status,
      headers: { 'Cache-Control': 'no-store' },
    });
    if (response.status === 401) output.cookies.delete('fs_access_token');
    return output;
  } catch {
    return NextResponse.json(
      { message: 'Transaction analytics could not be completed.' },
      { status: 502 },
    );
  }
}
