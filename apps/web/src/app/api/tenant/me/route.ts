import { cookies } from "next/headers";
import { NextResponse } from "next/server";

async function getAccessToken() {
  const cookieStore = await cookies();
  return cookieStore.get("fs_access_token")?.value;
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

  const apiUrl = process.env.API_INTERNAL_URL;

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Authentication service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(
      `${apiUrl.replace(/\/$/, "")}/api/v1/auth/me`,
      {
        method: "GET",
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

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: "Unable to verify your session." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    if (
      typeof result !== "object" ||
      result === null ||
      !("user" in result) ||
      typeof result.user !== "object" ||
      result.user === null ||
      !("role" in result.user) ||
      !("orgId" in result.user)
    ) {
      return NextResponse.json(
        { message: "Invalid authentication response." },
        { status: 502 },
      );
    }

    const user = result.user;

    if (
      user.role !== "ADMIN" ||
      typeof user.orgId !== "string" ||
      user.orgId.length === 0
    ) {
      return NextResponse.json(
        { message: "Tenant administrator access required." },
        { status: 403 },
      );
    }

    return NextResponse.json({ user });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the authentication service." },
      { status: 502 },
    );
  }
}