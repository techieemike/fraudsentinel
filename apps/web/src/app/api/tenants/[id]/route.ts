
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl() {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/tenants`
    : null;
}

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

function errorResponse(message: string, status: number) {
  return NextResponse.json({ message }, { status });
}

async function forwardRequest(
  method: "GET" | "PATCH",
  url: string,
  token: string,
  body?: Record<string, string>,
) {
  const apiResponse = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    cache: "no-store",
  });

  if (apiResponse.status === 401 || apiResponse.status === 403) {
    return clearSession(
      errorResponse(
        "Your session is invalid or has expired.",
        apiResponse.status,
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
        : "Unable to process organisation request.";

    return errorResponse(message, apiResponse.status);
  }

  return NextResponse.json({ tenant: result });
}

export async function GET(
  _request: NextRequest,
  context: RouteContext,
) {
  const token = await getAccessToken();

  if (!token) {
    return errorResponse("Authentication required.", 401);
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return errorResponse("Tenant service is not configured.", 500);
  }

  try {
    const { id } = await context.params;

    if (!id.trim()) {
      return errorResponse("Organisation ID is required.", 400);
    }

    return await forwardRequest(
      "GET",
      `${apiUrl}/${encodeURIComponent(id)}`,
      token,
    );
  } catch {
    return errorResponse("Unable to reach the tenant service.", 502);
  }
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;

  if (!origin || origin !== requestOrigin) {
    return errorResponse("Invalid request origin.", 403);
  }

  const token = await getAccessToken();

  if (!token) {
    return errorResponse("Authentication required.", 401);
  }

  const apiUrl = getApiUrl();

  if (!apiUrl) {
    return errorResponse("Tenant service is not configured.", 500);
  }

  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return errorResponse("Invalid request body.", 400);
  }

  if (
    typeof body !== "object" ||
    body === null ||
    Array.isArray(body)
  ) {
    return errorResponse("Invalid organisation details.", 400);
  }

  const update: Record<string, string> = {};

  if ("name" in body) {
    if (typeof body.name !== "string") {
      return errorResponse("Organisation name must be a string.", 400);
    }
    update.name = body.name;
  }

  if ("slug" in body) {
    if (typeof body.slug !== "string") {
      return errorResponse("Organisation slug must be a string.", 400);
    }
    update.slug = body.slug;
  }

  if (Object.keys(update).length === 0) {
    return errorResponse(
      "Provide an organisation name or slug to update.",
      400,
    );
  }

  try {
    const { id } = await context.params;

    if (!id.trim()) {
      return errorResponse("Organisation ID is required.", 400);
    }

    return await forwardRequest(
      "PATCH",
      `${apiUrl}/${encodeURIComponent(id)}`,
      token,
      update,
    );
  } catch {
    return errorResponse("Unable to reach the tenant service.", 502);
  }
}
