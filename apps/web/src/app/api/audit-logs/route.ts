import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
}

function getApiUrl() {
  const apiUrl = process.env.API_INTERNAL_URL;

  return apiUrl
    ? `${apiUrl.replace(/\/$/, "")}/api/v1/audit-logs`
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
      { message: "Audit logs service is not configured." },
      { status: 500 },
    );
  }

  const allowedParameters = new Set([
    "page",
    "pageSize",
    "category",
    "action",
    "entity",
    "actorId",
    "search",
    "from",
    "to",
    "orgId",
    "scope",
  ]);

  const query = new URLSearchParams();

  for (const [key, value] of request.nextUrl.searchParams.entries()) {
    if (!allowedParameters.has(key)) {
      return NextResponse.json(
        { message: `Unsupported query parameter: ${key}` },
        { status: 400 },
      );
    }

    query.append(key, value);
  }

  const requestUrl = query.size > 0
    ? `${apiUrl}?${query.toString()}`
    : apiUrl;

  try {
    const apiResponse = await fetch(requestUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
    });

    if (apiResponse.status === 401) {
      return clearSession(
        NextResponse.json(
          { message: "Your session is invalid or has expired." },
          { status: apiResponse.status },
        ),
      );
    }
    if (apiResponse.status === 403) {
      return NextResponse.json({ message: 'You are not authorised to view the requested audit records.' }, { status: 403 });
    }

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: errorMessage(result, "Unable to retrieve audit logs.") },
        { status: apiResponse.status },
      );
    }

    if (
      typeof result !== "object" ||
      result === null ||
      !("data" in result) ||
      !Array.isArray(result.data) ||
      !("pagination" in result)
    ) {
      return NextResponse.json(
        { message: "Invalid audit logs service response." },
        { status: 502 },
      );
    }

    return NextResponse.json(result, {
      headers: {
        "Cache-Control": "no-store, max-age=0",
      },
    });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the audit logs service." },
      { status: 502 },
    );
  }
}
