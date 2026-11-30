import { NextRequest, NextResponse } from "next/server";

const paths = new Set(["inspect", "register", "contact/request", "contact/verify", "mfa/setup", "mfa/confirm", "status"]);

export async function POST(request: NextRequest, context: { params: Promise<{ step: string[] }> }) {
  const path = (await context.params).step.join("/");
  if (!paths.has(path)) return NextResponse.json({ message: "Unknown onboarding step." }, { status: 404 });
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ message: "Invalid request origin." }, { status: 403 });
  }
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: "Onboarding is unavailable." }, { status: 503 });
  try {
    const body = await request.text();
    if (body.length > 8192) return NextResponse.json({ message: "Request too large." }, { status: 413 });
    const response = await fetch(`${api.replace(/\/$/, "")}/api/v1/onboarding/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body,
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10000),
    });
    return NextResponse.json(await response.json(), {
      status: response.status, headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ message: "Onboarding is temporarily unavailable." }, { status: 502 });
  }
}
