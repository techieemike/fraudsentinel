
import { NextResponse } from "next/server";

const ROLE_DESTINATIONS: Record<string, string> = {
  SUPER_ADMIN: "/dashboard",
  ADMIN: "/tenant",
  ANALYST: "/analyst",
  MERCHANT_OWNER: "/merchant",
  VIEWER: "/viewer",
};

export async function POST(request: Request) {
  // Reject cross-origin login requests.
  const origin = request.headers.get("origin");
  const requestOrigin = new URL(request.url).origin;

  if (!origin || origin !== requestOrigin) {
    return NextResponse.json(
      { message: "Invalid request origin." },
      { status: 403 },
    );
  }

  // Validate the submitted credentials.
  let body: unknown;

  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { message: "Invalid request body." },
      { status: 400 },
    );
  }

  if (
    typeof body !== "object" ||
    body === null ||
    !("password" in body) ||
    (!("identifier" in body) && !("email" in body)) ||
    ("identifier" in body && "email" in body) ||
    typeof body.password !== "string" ||
    body.password.length < 1 ||
    body.password.length > 128
  ) {
    return NextResponse.json(
        { message: "Please provide an email address or E.164 phone number and password." },
      { status: 400 },
    );
  }

  const identifier = "identifier" in body ? body.identifier : "email" in body ? body.email : undefined;
  if (typeof identifier !== "string" || !identifier.trim() || identifier.length > 254) {
    return NextResponse.json({ message: "Please provide an email address or E.164 phone number and password." }, { status: 400 });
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
      `${apiUrl.replace(/\/$/, "")}/api/v1/auth/login`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          identifier,
          password: body.password,
        }),
        cache: "no-store",
      },
    );

    if (!apiResponse.ok) {
      return NextResponse.json(
        { message: "Login failed. Please check your credentials." },
        { status: apiResponse.status },
      );
    }

    const result: unknown = await apiResponse.json();

    if (typeof result === "object" && result !== null && "mfaRequired" in result && result.mfaRequired === true && "challenge" in result && typeof result.challenge === "string" && /^[A-Za-z0-9_-]{43}$/.test(result.challenge) && "mode" in result && (result.mode === "ENROLL" || result.mode === "LOGIN")) {
      const response = NextResponse.json({ mfaRequired: true, mode: result.mode, expiresIn: 300 }, { headers: { "Cache-Control": "no-store" } });
      response.cookies.set("fs_mfa", result.challenge, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: "/api/auth/mfa", maxAge: 300 });
      response.cookies.set("fs_access_token", "", { path: "/", maxAge: 0 });
      return response;
    }

    if (
      typeof result !== "object" ||
      result === null ||
      !("accessToken" in result) ||
      typeof result.accessToken !== "string" ||
      result.accessToken.length === 0 ||
      !("user" in result) ||
      typeof result.user !== "object" ||
      result.user === null
    ) {
      return NextResponse.json(
        { message: "Invalid authentication response." },
        { status: 502 },
      );
    }

    const user = result.user;

    if (
      !("role" in user) ||
      typeof user.role !== "string" ||
      !("orgId" in user) ||
      !(
        typeof user.orgId === "string" ||
        user.orgId === null
      )
    ) {
      return NextResponse.json(
        { message: "Invalid user authentication data." },
        { status: 502 },
      );
    }

    const destination = ROLE_DESTINATIONS[user.role];

    if (!destination) {
      return NextResponse.json(
        { message: "This account does not have application access." },
        { status: 403 },
      );
    }

    // Platform administrators must not belong to a tenant.
    if (
      user.role === "SUPER_ADMIN" &&
      user.orgId !== null
    ) {
      return NextResponse.json(
        { message: "Invalid platform administrator account." },
        { status: 403 },
      );
    }

    // Every tenant role must belong to an organisation.
    if (
      user.role !== "SUPER_ADMIN" &&
      user.orgId === null
    ) {
      return NextResponse.json(
        { message: "Invalid tenant account." },
        { status: 403 },
      );
    }

    const response = NextResponse.json({
      user,
      destination,
      expiresIn:
        "expiresIn" in result && typeof result.expiresIn === "string"
          ? result.expiresIn
          : "15m",
    });

    response.cookies.set("fs_access_token", result.accessToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 900,
    });

    return response;
  } catch {
    return NextResponse.json(
      { message: "Unable to reach the authentication service." },
      { status: 502 },
    );
  }
}
