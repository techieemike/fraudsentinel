
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

const ALLOWED_KEYS = new Set([
  "platform.name",
  "platform.description",
  "platform.supportEmail",
]);

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl() {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/platform-settings`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

function errorMessage(result: unknown, fallback: string) {
  return (
    typeof result === "object" &&
    result !== null &&
    "message" in result &&
    typeof result.message === "string"
  )
    ? result.message
    : fallback;
}

export async function GET() {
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
      { message: "Platform settings service is not configured." },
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

    if (apiResponse.status === 401 || apiResponse.status === 403) {
      return clearSession(
        NextResponse.json(
          { message: "Your session is invalid or has expired." },
          { status: apiResponse.status },
        ),
      );
    }

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: errorMessage(result, "Unable to retrieve platform settings.") },
        { status: apiResponse.status },
      );
    }

    if (!Array.isArray(result)) {
      return NextResponse.json(
        { message: "Invalid platform settings service response." },
        { status: 502 },
      );
    }

    return NextResponse.json({ settings: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the platform settings service." },
      { status: 502 },
    );
  }
}

export async function PATCH(request: NextRequest) {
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

  if (
    typeof body !== "object" ||
    body === null ||
    !("key" in body) ||
    !("value" in body) ||
    typeof body.key !== "string" ||
    typeof body.value !== "string" ||
    !ALLOWED_KEYS.has(body.key)
  ) {
    return NextResponse.json(
      { message: "A supported setting key and string value are required." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Platform settings service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(
      `${apiUrl}/${encodeURIComponent(body.key)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ value: body.value }),
        cache: "no-store",
      },
    );

    if (apiResponse.status === 401 || apiResponse.status === 403) {
      return clearSession(
        NextResponse.json(
          { message: "Your session is invalid or has expired." },
          { status: apiResponse.status },
        ),
      );
    }

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: errorMessage(result, "Unable to update platform setting.") },
        { status: apiResponse.status },
      );
    }

    return NextResponse.json({ setting: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the platform settings service." },
      { status: 502 },
    );
  }
}
