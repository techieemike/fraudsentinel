import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_BODY_FIELDS = [
  'name',
  'description',
  'priority',
  'action',
  'enabled',
  'match',
  'conditions',
];

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) {
    return NextResponse.json({ message: 'Authentication required.' }, { status: 401 });
  }
  const api = process.env.API_INTERNAL_URL;
  if (!api) {
    return NextResponse.json({ message: 'Rule service is not configured.' }, { status: 503 });
  }

  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) {
    return NextResponse.json({ message: 'Invalid rule identifier.' }, { status: 400 });
  }

  const input: unknown = await request.json().catch(() => null);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return NextResponse.json({ message: 'A rule update is required.' }, { status: 400 });
  }
  const body: Record<string, unknown> = {};
  for (const key of ALLOWED_BODY_FIELDS) {
    if (key in input) body[key] = (input as Record<string, unknown>)[key];
  }

  try {
    const response = await fetch(`${api.replace(/\/$/, '')}/api/v1/rules/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
    });
    const result: unknown = await response.json();
    const output = NextResponse.json(result, {
      status: response.status,
      headers: { 'Cache-Control': 'no-store' },
    });
    if (response.status === 401) output.cookies.delete('fs_access_token');
    return output;
  } catch {
    return NextResponse.json({ message: 'Rule update could not be completed.' }, { status: 502 });
  }
}
