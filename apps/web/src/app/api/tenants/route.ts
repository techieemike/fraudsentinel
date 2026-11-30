import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl() {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl ? `${apiUrl.replace(/\/$/, "")}/api/v1/tenants` : null;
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
      { message: "Tenant service is not configured." },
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
        { message: "Unable to retrieve organisations." },
        { status: apiResponse.status },
      );
    }

    if (!Array.isArray(result)) {
      return NextResponse.json(
        { message: "Invalid tenant service response." },
        { status: 502 },
      );
    }

    return NextResponse.json({ tenants: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the tenant service." },
      { status: 502 },
    );
  }
}

export async function POST(request: NextRequest) {
  // Reject cross-origin organisation creation requests.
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
    !("slug" in body) ||
    !("adminName" in body) ||
    !("adminEmail" in body) ||
    !("organizationEmail" in body) ||
    !("organizationPhone" in body) ||
    !("adminPhone" in body) ||
    typeof body.name !== "string" ||
    typeof body.slug !== "string" ||
    typeof body.adminName !== "string" ||
    typeof body.adminEmail !== "string" ||
    typeof body.organizationEmail !== "string" ||
    typeof body.organizationPhone !== "string" ||
    typeof body.adminPhone !== "string"
  ) {
    return NextResponse.json(
      { message: "Organisation and administrator details are required." },
      { status: 400 },
    );
  }

  if (
    body.name.trim().length < 2 ||
    body.name.trim().length > 100 ||
    !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(body.slug.trim()) ||
    body.slug.trim().length > 50 ||
    body.slug.trim().length < 2 ||
    body.adminName.trim().length < 2 ||
    body.adminName.trim().length > 100 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.adminEmail.trim()) ||
    body.adminEmail.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.organizationEmail.trim()) ||
    body.organizationEmail.trim().length > 254 ||
    !/^\+[1-9]\d{1,14}$/.test(body.organizationPhone.trim()) ||
    !/^\+[1-9]\d{1,14}$/.test(body.adminPhone.trim())
  ) {
    return NextResponse.json(
      { message: "Provide valid organisation and administrator contact details, including E.164 phone numbers." },
      { status: 400 },
    );
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Tenant service is not configured." },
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
        slug: body.slug.trim(),
        adminName: body.adminName.trim(),
        adminEmail: body.adminEmail.trim().toLowerCase(),
        organizationEmail: body.organizationEmail.trim().toLowerCase(),
        organizationPhone: body.organizationPhone.trim(),
        adminPhone: body.adminPhone.trim(),
      }),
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
      const message =
        typeof result === "object" &&
        result !== null &&
        "message" in result &&
        typeof result.message === "string"
          ? result.message
          : "Unable to create organisation.";

      return NextResponse.json(
        { message },
        { status: apiResponse.status },
      );
    }

    return NextResponse.json(
      { tenant: result },
      { status: apiResponse.status },
    );
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the tenant service." },
      { status: 502 },
    );
  }
}
