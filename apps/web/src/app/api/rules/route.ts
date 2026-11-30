import { cookies } from 'next/headers';
import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_FILTERS = ['orgId', 'enabled'];
const ALLOWED_BODY_FIELDS = [
  'name',
  'description',
  'priority',
  'action',
  'enabled',
  'orgId',
  'match',
  'conditions',
];

async function upstream(request: NextRequest, method: 'GET' | 'POST') {
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) {
    return NextResponse.json({ message: 'Authentication required.' }, { status: 401 });
  }
  const api = process.env.API_INTERNAL_URL;
  if (!api) {
    return NextResponse.json({ message: 'Rule service is not configured.' }, { status: 503 });
  }

  const query = new URLSearchParams();
  for (const key of ALLOWED_FILTERS) {
    const value = request.nextUrl.searchParams.get(key);
    if (value !== null && value !== '') query.set(key, value);
  }

  let body: Record<string, unknown> | undefined;
  if (method === 'POST') {
    const input: unknown = await request.json().catch(() => null);
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      return NextResponse.json({ message: 'A rule object is required.' }, { status: 400 });
    }
    body = {};
    for (const key of ALLOWED_BODY_FIELDS) {
      if (key in input) body[key] = (input as Record<string, unknown>)[key];
    }
  }

  try {
    const response = await fetch(`${api.replace(/\/$/, '')}/api/v1/rules?${query}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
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
    return NextResponse.json({ message: 'Rule request could not be completed.' }, { status: 502 });
  }
}

export async function GET(request: NextRequest) {
  return upstream(request, 'GET');
}

export async function POST(request: NextRequest) {
  return upstream(request, 'POST');
}
