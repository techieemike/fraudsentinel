import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";

async function forward(method: "GET" | "PATCH", body?: string) {
  const token = (await cookies()).get("fs_access_token")?.value;
  if (!token) {
    return NextResponse.json({ message: "Authentication required." }, { status: 401 });
  }
  const api = process.env.API_INTERNAL_URL;
  if (!api) {
    return NextResponse.json({ message: "Settings service is not configured." }, { status: 503 });
  }
  try {
    const result = await fetch(`${api.replace(/\/$/, "")}/api/v1/transactions/risk-thresholds`, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    return NextResponse.json(await result.json(), {
      status: result.status,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ message: "Unable to reach the settings service." }, { status: 502 });
  }
}

export function GET() {
  return forward("GET");
}

export async function PATCH(request: NextRequest) {
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ message: "Invalid request origin." }, { status: 403 });
  }
  return forward("PATCH", await request.text());
}
