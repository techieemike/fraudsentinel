import { cookies } from "next/headers";
import { NextResponse } from "next/server";

export async function GET() {
  const token = (await cookies()).get("fs_access_token")?.value;
  const api = process.env.API_INTERNAL_URL;
  if (!token) return NextResponse.json({ message: "Authentication required." }, { status: 401 });
  if (!api) return NextResponse.json({ message: "API unavailable." }, { status: 503 });
  try {
    const response = await fetch(`${api.replace(/\/$/, "")}/api/v1/transactions/stream-operations`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000),
      cache: "no-store",
    });
    if (!response.ok) return NextResponse.json({ message: "Streaming metrics unavailable." }, { status: response.status });
    return NextResponse.json(await response.json(), { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ message: "Streaming metrics unavailable." }, { status: 502 });
  }
}
