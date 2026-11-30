
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl(id: string) {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/transactions/${encodeURIComponent(id)}`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  const { id } = await context.params;

  if (!id || id.length > 128) {
    return NextResponse.json(
      { message: "Invalid transaction identifier." },
      { status: 400 },
    );
  }

  const token = await getAccessToken();

  if (!token) {
    return NextResponse.json(
      { message: "Authentication required." },
      { status: 401 },
    );
  }

  const apiUrl = getApiUrl(id);

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Transaction service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(apiUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });

    if (apiResponse.status === 401) {
      return clearSession(
        NextResponse.json(
          { message: "Your session has expired." },
          { status: 401 },
        ),
      );
    }

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: "Unable to retrieve transaction." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json({ transaction: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the transaction service." },
      { status: 502 },
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  // Reject cross-origin requests.
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;

  if (!origin || origin !== requestOrigin) {
    return NextResponse.json(
      { message: "Invalid request origin." },
      { status: 403 },
    );
  }

  const { id } = await context.params;

  if (!id || id.length > 128) {
    return NextResponse.json(
      { message: "Invalid transaction identifier." },
      { status: 400 },
    );
  }

  const token = await getAccessToken();

  if (!token) {
    return NextResponse.json(
      { message: "Authentication required." },
      { status: 401 },
    );
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { message: "Invalid request body." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl(id);

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Transaction service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(`${apiUrl}/review`, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      cache: "no-store",
    });

    if (apiResponse.status === 401) {
      return clearSession(
        NextResponse.json(
          { message: "Your session has expired." },
          { status: 401 },
        ),
      );
    }

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: "Unable to review transaction." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(
      { transaction: result },
      { status: apiResponse.status },
    );
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the transaction service." },
      { status: 502 },
    );
  }
}
