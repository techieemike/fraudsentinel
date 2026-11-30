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
      { message: "Transaction service is not configured." },
      { status: 500 },
    );
  }

  try {
    const response = await fetch(
      `${apiUrl.replace(/\/$/, "")}/api/v1/transactions/stats`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      },
    );

    if (response.status === 401) {
      const expired = NextResponse.json(
        { message: "Your session has expired." },
        { status: 401 },
      );

      expired.cookies.delete("fs_access_token");

      return expired;
    }

    if (!response.ok) {
      return NextResponse.json(
        { message: "Unable to retrieve transaction statistics." },
        { status: response.status },
      );
    }

    const result: unknown = await response.json();

    return NextResponse.json(result);
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the transaction service." },
      { status: 502 },
    );
  }
}