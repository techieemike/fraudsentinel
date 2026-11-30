
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

const ALLOWED_TENANT_ROLES = [
  "ANALYST",
  "MERCHANT_OWNER",
  "VIEWER",
];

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
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/users/${encodeURIComponent(id)}`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

function getErrorMessage(result: unknown, fallback: string) {
  if (
    typeof result === "object" &&
    result !== null &&
    "message" in result
  ) {
    if (typeof result.message === "string") {
      return result.message;
    }

    if (
      Array.isArray(result.message) &&
      result.message.every((item) => typeof item === "string")
    ) {
      return result.message.join("; ");
    }
  }

  return fallback;
}

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  const { id } = await context.params;

  if (!id || id.length > 128) {
    return NextResponse.json(
      { message: "Invalid user identifier." },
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
      { message: "User service is not configured." },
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

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      return NextResponse.json(
        {
          message: getErrorMessage(
            result,
            "Unable to retrieve user.",
          ),
        },
        { status: apiResponse.status },
      );
    }

    return NextResponse.json({ user: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the user service." },
      { status: 502 },
    );
  }
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  // Reject cross-origin user updates.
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
      { message: "Invalid user identifier." },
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

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body)
  ) {
    return NextResponse.json(
      { message: "Invalid user update." },
      { status: 400 },
    );
  }

  const allowedFields = ["name", "email", "phone", "role"];

  const fields = Object.keys(body);

  if (
    fields.length === 0 ||
    fields.some((field) => !allowedFields.includes(field))
  ) {
    return NextResponse.json(
      { message: "Provide valid user fields to update." },
      { status: 400 },
    );
  }

  const update = body as Record<string, unknown>;

  if (
    ("name" in update &&
      (typeof update.name !== "string" ||
        update.name.trim().length < 2 ||
        update.name.length > 100)) ||
    ("email" in update &&
      (typeof update.email !== "string" ||
        update.email.length > 254)) ||
    ("phone" in update &&
      update.phone !== null &&
      typeof update.phone !== "string") ||
    ("role" in update &&
      (typeof update.role !== "string" ||
        !ALLOWED_TENANT_ROLES.includes(update.role)))
  ) {
    return NextResponse.json(
      { message: "One or more user fields are invalid." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl(id);

  if (!apiUrl) {
    return NextResponse.json(
      { message: "User service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(apiUrl, {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(update),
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

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      return NextResponse.json(
        {
          message: getErrorMessage(
            result,
            "Unable to update user.",
          ),
        },
        { status: apiResponse.status },
      );
    }

    return NextResponse.json({ user: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the user service." },
      { status: 502 },
    );
  }
}
