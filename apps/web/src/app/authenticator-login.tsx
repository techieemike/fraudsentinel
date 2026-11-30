"use client";
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

export default function AuthenticatorLogin({ mode, onRestart }: { mode: 'ENROLL' | 'LOGIN'; onRestart: () => void }) {
  const router = useRouter();
  const [setup, setSetup] = useState<{ manualKey: string; qrCode: string } | null>(null);
  const [codes, setCodes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [recovery, setRecovery] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [resetReason, setResetReason] = useState('');
  const [resetMessage, setResetMessage] = useState('');
  async function send(action: string, body: object) {
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/auth/mfa/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const result = await response.json();
      if (!response.ok) throw new Error(typeof result.message === 'string' ? result.message : 'Authenticator verification failed.');
      if (action === 'reset-request') setResetMessage('Recovery request recorded. Your administrator must independently verify your identity. No access has been granted.');
      else if (action === 'setup') setSetup(result);
      else if (action === 'enroll') { setCodes(result.recoveryCodes); setSetup(null); setCode(''); }
      else if (['/dashboard', '/tenant', '/analyst', '/merchant', '/viewer'].includes(result.destination)) router.replace(result.destination);
      else throw new Error('Invalid authentication response.');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Unable to verify authenticator.'); }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); void send(mode === 'ENROLL' ? 'enroll' : 'verify', { code, ...(mode === 'LOGIN' ? { recovery } : {}) }); }
  const button = 'rounded-lg bg-blue-500 px-4 py-3 font-medium disabled:opacity-50';
  return <section className="space-y-5" aria-label="Authenticator verification">
    <h2 className="text-xl font-semibold">{codes.length ? 'Save your recovery codes' : mode === 'ENROLL' ? 'Set up Google Authenticator' : 'Verify your authenticator'}</h2>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {codes.length > 0 ? <>
      <p>Store these single-use codes privately. They are shown only once. Never share them.</p>
      <ul className="rounded-lg bg-black/30 p-3 font-mono text-sm">{codes.map(value => <li key={value}>{value}</li>)}</ul>
      <label className="flex gap-2"><input type="checkbox" checked={saved} onChange={event => setSaved(event.target.checked)} />I saved my recovery codes securely.</label>
      <p>Enrollment invalidated older sessions. Sign in again and use a fresh authenticator code.</p>
      <button className={button} disabled={!saved} onClick={onRestart}>Return to sign in</button>
    </> : <>
      {mode === 'ENROLL' && !setup && <><p>Your account requires authenticator enrollment before dashboard access.</p><button className={button} disabled={busy} onClick={() => void send('setup', {})}>Generate authenticator setup</button></>}
      {setup && <><p>Scan this QR code with Google Authenticator, or enter the manual key.</p><img src={setup.qrCode} alt="Authenticator enrollment QR code" width={240} height={240} /><p className="break-all rounded bg-black/30 p-3 font-mono">{setup.manualKey}</p></>}
      {(mode === 'LOGIN' || setup) && <form onSubmit={submit} className="space-y-4">
        <label className="block">{recovery ? 'Single-use recovery code' : 'Six-digit authenticator code'}<input required autoComplete="one-time-code" inputMode={recovery ? 'text' : 'numeric'} pattern={recovery ? '[a-fA-F0-9-]{32,39}' : '[0-9]{6}'} maxLength={recovery ? 39 : 6} value={code} onChange={event => setCode(event.target.value)} className="mt-2 block w-full rounded-lg border border-white/20 bg-slate-900 px-3 py-3" /></label>
        {mode === 'LOGIN' && <label className="flex gap-2"><input type="checkbox" checked={recovery} onChange={event => { setRecovery(event.target.checked); setCode(''); }} />Use a recovery code</label>}
        <button className={button} disabled={busy}>{busy ? 'Verifying…' : mode === 'ENROLL' ? 'Confirm enrollment' : 'Sign in securely'}</button>
      </form>}
      <button className="block text-sm text-blue-300" onClick={onRestart}>Start again</button>
      {mode === 'LOGIN' && <details className="text-sm"><summary>Lost authenticator and recovery codes?</summary><p className="mt-3">Request independently verified administrator recovery. Platform administrator recovery requires two other platform approvers.</p><label className="block">Recovery reason<textarea minLength={20} maxLength={1000} value={resetReason} onChange={event => setResetReason(event.target.value)} className="mt-2 w-full rounded bg-slate-900 p-3" /></label><button disabled={busy || resetReason.trim().length < 20} className={button} onClick={() => void send('reset-request', { reason: resetReason })}>Request reviewed recovery</button>{resetMessage && <p role="status">{resetMessage}</p>}</details>}
    </>}
  </section>;
}
