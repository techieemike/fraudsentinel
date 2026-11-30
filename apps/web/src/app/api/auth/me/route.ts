import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export async function GET() {
  const cookieStore = await cookies();
  const token = cookieStore.get("fs_access_token")?.value;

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

    if (!apiResponse.ok) {
      const response = NextResponse.json(
        { message: "Your session is invalid or has expired." },
        { status: 401 },
      );

      response.cookies.delete("fs_access_token");
      return response;
    }

    const result: unknown = await apiResponse.json();

    if (
      typeof result !== "object" ||
      result === null ||
      !("user" in result) ||
      typeof result.user !== "object" ||
      result.user === null
    ) {
      const response = NextResponse.json(
        { message: "Invalid authentication response." },
        { status: 502 },
      );

      response.cookies.delete("fs_access_token");
      return response;
    }

    if (
      !("role" in result.user) ||
      typeof result.user.role !== "string" ||
      !("orgId" in result.user)
    ) {
      const response = NextResponse.json(
        { message: "Invalid user authentication data." },
        { status: 502 },
      );

      response.cookies.delete("fs_access_token");
      return response;
    }

    return NextResponse.json({
      user: result.user,
    });
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the authentication service." },
      { status: 502 },
    );
  }
}