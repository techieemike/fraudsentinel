
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

const ALLOWED_TENANT_ROLES = [
  "ANALYST",
  "MERCHANT_OWNER",
  "VIEWER",
];

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl() {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/users`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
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
      const message =
        typeof result === "object" &&
        result !== null &&
        "message" in result &&
        typeof result.message === "string"
          ? result.message
          : "Unable to retrieve users.";

      return NextResponse.json(
        { message },
        { status: apiResponse.status },
      );
    }

    if (!Array.isArray(result)) {
      return NextResponse.json(
        { message: "Invalid user service response." },
        { status: 502 },
      );
    }

    return NextResponse.json({ users: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the user service." },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
  // Reject cross-origin user creation requests.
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
    !("name" in body) ||
    !("email" in body) ||
    !("phone" in body) ||
    !("role" in body) ||
    typeof body.name !== "string" ||
    typeof body.email !== "string" ||
    typeof body.phone !== "string" ||
    typeof body.role !== "string" ||
    !ALLOWED_TENANT_ROLES.includes(body.role) ||
    Object.keys(body).some((key) => !["name", "email", "phone", "role"].includes(key)) ||
    body.name.trim().length < 2 ||
    body.name.trim().length > 100 ||
    body.email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email.trim()) ||
    !/^\+[1-9]\d{1,14}$/.test(body.phone.trim())
  ) {
    return NextResponse.json(
      { message: "Provide a name, valid email, international E.164 phone number and supported role." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return NextResponse.json(
      { message: "User service is not configured." },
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
      body: JSON.stringify({
        name: body.name.trim(),
        email: body.email.trim().toLowerCase(),
        role: body.role,
        phone: body.phone.trim(),
      }),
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
      const message =
        typeof result === "object" &&
        result !== null &&
        "message" in result &&
        (typeof result.message === "string" || Array.isArray(result.message))
          ? [result.message].flat().filter((entry) => typeof entry === "string").join(" ")
          : "Unable to queue the invitation.";

      return NextResponse.json(
        { message },
        { status: apiResponse.status },
      );
    }

    if (
      typeof result !== "object" || result === null || !("invitation" in result) ||
      typeof result.invitation !== "object" || result.invitation === null ||
      !("id" in result.invitation) || typeof result.invitation.id !== "string" ||
      !("expiresAt" in result.invitation) || typeof result.invitation.expiresAt !== "string" ||
      !Number.isFinite(Date.parse(result.invitation.expiresAt)) ||
      !("deliveryStatus" in result.invitation) || result.invitation.deliveryStatus !== "QUEUED"
    ) {
      return NextResponse.json({ message: "Invalid invitation service response." }, { status: 502 });
    }
    return NextResponse.json({
      invitation: {
        id: result.invitation.id,
        expiresAt: result.invitation.expiresAt,
        deliveryStatus: result.invitation.deliveryStatus,
      },
    }, { status: apiResponse.status, headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the user service." },
      { status: 502 },
    );
  }
}
