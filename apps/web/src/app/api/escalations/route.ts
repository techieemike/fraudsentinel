import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl() {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/escalations`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

function validateOrigin(request: NextRequest) {
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;

  return Boolean(origin && origin === requestOrigin);
}

export async function GET(request: NextRequest) {
  const token = await getAccessToken();

  if (!token) {
    return NextResponse.json(
      { message: "Authentication required." },
      { status: 401 },
    );
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Escalation service is not configured." },
      { status: 500 },
    );
  }

  const { searchParams } = new URL(request.url);

  try {
    const apiResponse = await fetch(`${apiUrl}?${searchParams.toString()}`, {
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
        { message: "Unable to retrieve escalations." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(result);
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the escalation service." },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
  if (!validateOrigin(request)) {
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

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Escalation service is not configured." },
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
        { message: "Unable to create escalation." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(
      { escalation: result },
      { status: apiResponse.status },
    );
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the escalation service." },
      { status: 502 },
    );
  }
}

export async function PATCH(request: NextRequest) {
  if (!validateOrigin(request)) {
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

  if (
    typeof body !== "object" ||
    body === null ||
    !("id" in body) ||
    typeof body.id !== "string" ||
    !body.id.trim()
  ) {
    return NextResponse.json(
      { message: "A valid escalation ID is required." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Escalation service is not configured." },
      { status: 500 },
    );
  }

  const escalationId = encodeURIComponent(body.id.trim());

  try {
    const apiResponse = await fetch(
      `${apiUrl}/${escalationId}/decision`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          decision: "decision" in body ? body.decision : undefined,
          resolution: "resolution" in body ? body.resolution : undefined,
        }),
        cache: "no-store",
      },
    );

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
        { message: "Unable to process the escalation decision." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(
      { escalation: result },
      { status: apiResponse.status },
    );
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the escalation service." },
      { status: 502 },
    );
  }
}