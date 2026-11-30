import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_FILTERS = [
  'from',
  'to',
  'currency',
  'riskLevel',
  'channel',
  'merchantId',
  'orgId',
  'limit',
];

export async function GET(request: NextRequest) {
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) {
    return NextResponse.json({ message: 'Authentication required.' }, { status: 401 });
  }
  const api = process.env.API_INTERNAL_URL;
  if (!api) {
    return NextResponse.json({ message: 'Report service is not configured.' }, { status: 503 });
  }

  const query = new URLSearchParams();
  for (const key of ALLOWED_FILTERS) {
    const value = request.nextUrl.searchParams.get(key);
    if (value !== null && value !== '') query.set(key, value);
  }

  try {
    const response = await fetch(
      `${api.replace(/\/$/, '')}/api/v1/reports/export?${query}`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(15000),
      },
    );
    const csv = await response.text();
    const contentType = response.headers.get('content-type') ?? 'text/csv; charset=utf-8';
    const disposition = response.headers.get('content-disposition');
    const headers = new Headers({ 'Content-Type': contentType, 'Cache-Control': 'no-store' });
    if (disposition) headers.set('Content-Disposition', disposition);
    const output = new NextResponse(csv, { status: response.status, headers });
    if (response.status === 401) output.cookies.delete('fs_access_token');
    return output;
  } catch {
    return NextResponse.json({ message: 'Report export could not be completed.' }, { status: 502 });
  }
}
