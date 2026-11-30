import Link from 'next/link';
import { Activity } from 'lucide-react';
export default function AdminAuditLink({ tenant = false }: { tenant?: boolean }) {
  return <Link href={tenant ? '/tenant/activity' : '/dashboard/activity'}
    className="flex items-center gap-3 rounded-xl px-4 py-3 text-sm text-slate-400 transition-colors hover:bg-white/5 hover:text-white">
    <Activity className="h-5 w-5" aria-hidden="true" />Audit Logs
  </Link>;
}
