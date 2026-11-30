
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl(transactionId: string) {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/investigation-notes/transaction/${encodeURIComponent(transactionId)}`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

export async function GET(request: NextRequest) {
  const token = await getAccessToken();

  if (!token) {
    return NextResponse.json(
      { message: "Authentication required." },
      { status: 401 },
    );
  }

  const { searchParams } = new URL(request.url);
  const transactionId = searchParams.get("transactionId");

  if (!transactionId) {
    return NextResponse.json(
      { message: "Transaction identifier is required." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl(transactionId);

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Investigation note service is not configured." },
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
        { message: "Unable to retrieve investigation notes." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(result);
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the investigation note service." },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
  // Reject cross-origin requests.
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;

  if (!origin || origin !== requestOrigin) {
    return NextResponse.json(
      { message: "Invalid request origin." },
      { status: 403 },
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

  const apiUrl = process.env.API_INTERNAL_URL
    ? `${process.env.API_INTERNAL_URL.replace(/\/$/, "")}/api/v1/investigation-notes`
    : null;

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Investigation note service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(apiUrl, {
      method: "POST",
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
        { message: "Unable to create investigation note." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(
      { note: result },
      { status: apiResponse.status },
    );
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the investigation note service." },
      { status: 502 },
    );
  }
}
