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

function clearSession(response: NextResponse) {
  response.cookies.delete("fs_access_token");
  return response;
}

function getErrorMessage(result: unknown) {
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

  return "Unable to deactivate user.";
}

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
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

  const apiUrl = process.env.API_INTERNAL_URL;

  if (!apiUrl) {
    return NextResponse.json(
      { message: "User service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(
      `${apiUrl.replace(/\/$/, "")}/api/v1/users/${encodeURIComponent(id)}/deactivate`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
        },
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

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: getErrorMessage(result) },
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