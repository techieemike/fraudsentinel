
import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = {
  params: Promise<{ id: string }>;
};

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

  const cookieStore = await cookies();
  const token = cookieStore.get("fs_access_token")?.value;

  if (!token) {
    return NextResponse.json(
      { message: "Authentication required." },
      { status: 401 },
    );
  }

  const apiBase = process.env.API_INTERNAL_URL;

  if (!apiBase) {
    return NextResponse.json(
      { message: "Tenant service is not configured." },
      { status: 500 },
    );
  }

  try {
    const { id } = await context.params;

    if (!id.trim()) {
      return NextResponse.json(
        { message: "Organisation ID is required." },
        { status: 400 },
      );
    }

    const apiResponse = await fetch(
      `${apiBase.replace(/\/$/, "")}/api/v1/tenants/${encodeURIComponent(id)}/reactivate`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      },
    );

    if (apiResponse.status === 401 || apiResponse.status === 403) {
      const response = NextResponse.json(
        { message: "Your session is invalid or has expired." },
        { status: apiResponse.status },
      );

      response.cookies.delete("fs_access_token");
      return response;
    }

    const result: unknown = await apiResponse.json();

    if (!apiResponse.ok) {
      const message =
        typeof result === "object" &&
        result !== null &&
        "message" in result &&
        typeof result.message === "string"
          ? result.message
          : "Unable to reactivate organisation.";

      return NextResponse.json(
        { message },
        { status: apiResponse.status },
      );
    }

    return NextResponse.json({ tenant: result });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the tenant service." },
      { status: 502 },
    );
  }
}
