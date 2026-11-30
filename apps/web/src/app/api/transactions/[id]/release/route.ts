import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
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

  const { id } = await context.params;

  if (!id || id.length > 128 || !/^[A-Za-z0-9_-]+$/.test(id)) {
    return NextResponse.json(
      { message: "Invalid transaction identifier." },
      { status: 400 },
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

  const apiUrl = process.env.API_INTERNAL_URL;

  if (!apiUrl) {
    return NextResponse.json(
      { message: "Transaction service is not configured." },
      { status: 500 },
    );
  }

  try {
    const apiResponse = await fetch(
      `${apiUrl.replace(/\/$/, "")}/api/v1/transactions/${encodeURIComponent(id)}/release`,
      {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      },
    );

    if (apiResponse.status === 401) {
      const expired = NextResponse.json(
        { message: "Your session has expired." },
        { status: 401 },
      );

      expired.cookies.delete("fs_access_token");

      return expired;
    }

    if (!apiResponse.ok) {
      let message = "Unable to release transaction.";

      switch (apiResponse.status) {
        case 400:
          message = "Invalid transaction request.";
          break;
        case 403:
          message = "You are not authorized to release this transaction.";
          break;
        case 404:
          message = "Transaction not found.";
          break;
        case 409:
          message = "Transaction ownership or review status has changed. Refresh and try again.";
          break;
      }

      return NextResponse.json(
        { message },
        {
          status: apiResponse.status,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    const result: unknown = await apiResponse.json();

    return NextResponse.json(
      { transaction: result },
      {
        status: apiResponse.status,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the transaction service." },
      { status: 502 },
    );
  }
}
