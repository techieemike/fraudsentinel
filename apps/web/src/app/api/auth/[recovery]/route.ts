import { NextRequest, NextResponse } from "next/server";

export async function POST(request: NextRequest, context: { params: Promise<{ recovery: string }> }) {
  const { recovery } = await context.params;
  if (!["forgot-password", "reset-password"].includes(recovery)) {
    return NextResponse.json({ message: "Unknown authentication operation." }, { status: 404 });
  }
  if (request.headers.get("origin") !== request.nextUrl.origin) {
    return NextResponse.json({ message: "Invalid request origin." }, { status: 403 });
  }
  const api = process.env.API_INTERNAL_URL;
  if (!api) return NextResponse.json({ message: "Authentication service unavailable." }, { status: 503 });
  try {
    const body = await request.text();
    if (body.length > 4096) return NextResponse.json({ message: "Invalid recovery request." }, { status: 400 });
    const response = await fetch(api.replace(/\/$/, "") + "/api/v1/auth/" + recovery, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(15000),
    });
    const result = await response.json();
    const message = typeof result.message === "string" ? result.message :
      Array.isArray(result.message) ? result.message.filter((item: unknown) => typeof item === "string").join(" ") :
        "Recovery request failed.";
    const reply = NextResponse.json({ message }, { status: response.status, headers: { "Cache-Control": "no-store" } });
    if (response.ok && recovery === "reset-password") reply.cookies.delete("fs_access_token");
    return reply;
  } catch {
    return NextResponse.json({ message: "Unable to reach the authentication service." }, { status: 502 });
  }
}
