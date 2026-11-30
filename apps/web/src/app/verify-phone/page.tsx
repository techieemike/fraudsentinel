'use client';
import { useEffect, useRef, useState, type FormEvent } from 'react';

export default function VerifyPhone() {
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('Sign in with email before verifying a phone number.');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const initialized = useRef(false);
  useEffect(() => {
    if (initialized.current) return;
    initialized.current = true;
    const value = window.location.hash.slice(1);
    if (/^\d{6}$/.test(value)) setCode(value);
    window.history.replaceState(null, '', window.location.pathname);
    void fetch('/api/auth/me', { cache: 'no-store' }).then(response => {
      if (response.status === 401) {
        setNeedsSignIn(true); setCode('');
        window.location.replace('/api/auth/session-expired');
        setMessage('Your session is missing or expired. Sign in with email in this browser, then request a new code.');
      }
    }).catch(() => setMessage('Unable to check your session. Check the connection before verifying.'));
  }, []);
  async function submit(event: FormEvent, action: 'request' | 'confirm') {
    event.preventDefault(); setBusy(true);
    try {
      const response = await fetch('/api/auth/phone/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'request' ? { phone: phone.trim(), password } : { code }) });
      const result = await response.json(); setMessage(result.message || 'Unable to verify phone.');
      if (response.status === 401) {
        setPassword('');
        // A wrong reauthentication password does not mean the JWT session expired.
        if (action === 'confirm' || result.message !== 'Unable to verify this request.') {
          setNeedsSignIn(true); setCode('');
          window.location.replace('/api/auth/session-expired');
        }
      }
      if (response.ok) { setPassword(''); if (action === 'confirm') { setCode(''); setDone(true); } }
    } catch { setMessage('Unable to reach authentication service.'); }
    finally { setBusy(false); }
  }
  return <main className="min-h-screen bg-[#080d18] p-6 text-white flex items-center justify-center">
    <section className="max-w-md w-full space-y-5 rounded-2xl bg-[#101b2e] p-7">
      <h1 className="text-2xl font-bold">Enable phone number login</h1>
      <p className="text-sm text-slate-300">Confirm your password and phone ownership. This does not change your password or account permissions.</p>
      {!done && <>
        <form onSubmit={(event) => submit(event, 'request')} className="space-y-4">
          <label className="block">Phone number (E.164)
            <input required type="tel" autoComplete="tel" pattern="\+[1-9][0-9]{1,14}" maxLength={16} placeholder="+2348012345678" value={phone} onChange={(event) => setPhone(event.target.value)} className="mt-2 w-full rounded border border-white/20 bg-slate-950 p-3" />
          </label>
          <label className="block">Current password
            <input required type="password" autoComplete="current-password" maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} className="mt-2 w-full rounded border border-white/20 bg-slate-950 p-3" />
          </label>
          <button disabled={busy || needsSignIn} className="rounded bg-blue-600 px-4 py-2 disabled:opacity-50">Send verification code</button>
        </form>
        <form onSubmit={(event) => submit(event, 'confirm')} className="space-y-4">
          <label className="block">Verification code
            <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} value={code} onChange={(event) => setCode(event.target.value)} className="mt-2 w-full rounded border border-white/20 bg-slate-950 p-3" />
          </label>
          <button disabled={busy || needsSignIn} className="rounded bg-blue-600 px-4 py-2 disabled:opacity-50">Verify phone</button>
        </form>
      </>}
      <p role="status" className="text-sm">{message}</p>
      <a href="/" className="block text-blue-300">Sign in</a>
    </section>
  </main>;
}
