import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
export const instant = false;
export default async function VerifyPhoneLayout({ children }: { children: React.ReactNode }) {
  const token = (await cookies()).get('fs_access_token')?.value;
  if (!token) redirect('/');
  const api = process.env.API_INTERNAL_URL;
  if (!api) throw new Error('Authentication service is not configured.');
  const response = await fetch(api.replace(/\/$/, '') + '/api/v1/auth/me', {
    headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: AbortSignal.timeout(10000),
  });
  if (response.status === 401 || response.status === 403) redirect('/api/auth/session-expired');
  if (!response.ok) throw new Error('Unable to verify your session. Try again when the service is available.');
  const result = await response.json();
  if (!result?.user?.id || !['SUPER_ADMIN', 'ADMIN', 'ANALYST', 'MERCHANT_OWNER', 'VIEWER'].includes(result.user.role)) redirect('/api/auth/session-expired');
  return children;
}
