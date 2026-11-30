import DashboardShell from '../dashboard-shell';
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export const instant = false;

export default async function ViewerLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const token = cookieStore.get("fs_access_token")?.value;

  if (!token) {
    redirect("/");
  }

  const apiUrl = process.env.API_INTERNAL_URL;

  if (!apiUrl) {
    throw new Error("Authentication service is not configured.");
  }

  let response: Response;

  try {
    response = await fetch(
      `${apiUrl.replace(/\/$/, "")}/api/v1/auth/me`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        cache: "no-store",
      },
    );
  } catch {
    throw new Error("Unable to reach the authentication service.");
  }

  if (response.status === 401 || response.status === 403) {
    redirect("/api/auth/session-expired");
  }

  if (!response.ok) {
    throw new Error("Unable to verify the viewer session.");
  }

  let result: unknown;

  try {
    result = await response.json();
  } catch {
    throw new Error("Invalid authentication service response.");
  }

  if (
    typeof result !== "object" ||
    result === null ||
    !("user" in result) ||
    typeof result.user !== "object" ||
    result.user === null ||
    !("role" in result.user) ||
    typeof result.user.role !== "string" ||
    !("orgId" in result.user)
  ) {
    redirect("/api/auth/session-expired");
  }

  const user = result.user;

  if (user.role === "SUPER_ADMIN" && user.orgId === null) {
    redirect("/dashboard");
  }

  if (user.role === "ADMIN" && typeof user.orgId === "string") {
    redirect("/tenant");
  }

  if (user.role === "ANALYST" && typeof user.orgId === "string") {
    redirect("/analyst");
  }

  if (
    user.role === "MERCHANT_OWNER" &&
    typeof user.orgId === "string"
  ) {
    redirect("/merchant");
  }

  if (
    user.role !== "VIEWER" ||
    typeof user.orgId !== "string"
  ) {
    redirect("/");
  }

  return <DashboardShell role="VIEWER">{children}</DashboardShell>;
}

