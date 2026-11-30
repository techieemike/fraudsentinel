"use client";

import { Eye, EyeOff } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

type Contacts = { name: string; email: string; phone: string };
type Invitation = {
  organizationName: string; role: string; kind: string; expiresAt: string; administrator?: Contacts;
};
type Stage = "REGISTRATION" | "EMAIL_VERIFICATION" | "PHONE_VERIFICATION" | "MFA_SETUP" | "PENDING_APPROVAL" | "PENDING_PLATFORM_APPROVAL" | "ACTIVE" | "REJECTED";

const inputStyle = "mt-1 w-full rounded-lg border border-white/20 bg-slate-950 px-3 py-2 text-white";
const buttonStyle = "rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white disabled:opacity-50";

async function submit<T>(path: string, payload: object): Promise<T> {
  const response = await fetch(`/api/onboarding/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload), cache: "no-store",
  });
  const data = await response.json();
  if (!response.ok) throw new Error(Array.isArray(data.message) ? data.message.join(" ") :
    data.message || "Onboarding is temporarily unavailable.");
  return data;
}

export default function OnboardingPage() {
  const [token, setToken] = useState("");
  const [invitation, setInvitation] = useState<Invitation>();
  const [contacts, setContacts] = useState<Contacts>({ name: "", email: "", phone: "" });
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [session, setSession] = useState("");
  const [stage, setStage] = useState<Stage>("REGISTRATION");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [authenticator, setAuthenticator] = useState<{ manualKey: string; qrCode: string }>();
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [savedCodes, setSavedCodes] = useState(false);

  useEffect(() => {
    const linkToken = window.location.hash.slice(1);
    if (!/^[A-Za-z0-9_-]{43}$/.test(linkToken)) {
      setError("This invitation link is invalid.");
      return;
    }
    setToken(linkToken);
    void submit<Invitation>("inspect", { token: linkToken }).then((result) => {
      setInvitation(result);
      if (result.administrator) setContacts(result.administrator);
    }).catch((cause) => setError(cause.message));
  }, []);

  async function perform(action: () => Promise<void>) {
    setBusy(true);
    setError("");
    setMessage("");
    try { await action(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Onboarding request failed."); }
    finally { setBusy(false); }
  }

  function register(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmation) {
      setError("Passwords must match.");
      return;
    }
    void perform(async () => {
      const result = await submit<{ session: string; stage: Stage }>("register", { token, ...contacts, password });
      setSession(result.session);
      setStage(result.stage);
      setPassword("");
      setConfirmation("");
      window.history.replaceState(null, "", window.location.pathname);
      setToken("");
    });
  }

  const channel = stage === "EMAIL_VERIFICATION" ? "EMAIL" : "SMS";
  const initial = invitation?.kind === "INITIAL_ADMIN";
  const progress = ["Registration", "Email verification", "Phone verification", "Authenticator setup",
    "Administrator approval", "Account access"];
  const currentStep = ["REGISTRATION", "EMAIL_VERIFICATION", "PHONE_VERIFICATION", "MFA_SETUP"].indexOf(stage);

  return (
    <main className="min-h-screen bg-[#080d18] px-4 py-10 text-slate-100">
      <section className="mx-auto max-w-2xl rounded-2xl border border-white/10 bg-[#101b2e] p-5 sm:p-8">
        <div className="mb-5 flex items-center gap-2 font-semibold">
          <span aria-hidden="true" className="rounded bg-blue-600 px-2 py-1">F</span> FraudSentinel
        </div>
        <h1 className="text-2xl font-bold">
          {invitation ? `Welcome to ${invitation.organizationName} on FraudSentinel` : "FraudSentinel invitation"}
        </h1>
        {!invitation && !error && <p role="status">Checking invitation…</p>}
        {invitation && (
          <>
            <p className="mt-2 text-slate-300">
              {initial ? `Activate your administrator account for ${invitation.organizationName}. Verify both contacts and set up your authenticator to continue.`
                : `You’ve been invited to join ${invitation.organizationName} as ${invitation.role.replaceAll("_", " ")}. Verify your contacts and set up your authenticator before your administrator reviews your access.`}
            </p>
            <p className="mt-2 text-sm text-slate-400">Role {invitation.role}. Expires {new Date(invitation.expiresAt).toLocaleString()}.</p>
            <ol aria-label="Onboarding progress" className="my-5 flex flex-wrap gap-3 text-sm">
              {progress.map((step, index) => <li key={step} aria-current={index === currentStep ? "step" : undefined}
                className={index === currentStep ? "font-bold text-blue-300" : "text-slate-400"}>{step}</li>)}
            </ol>
          </>
        )}
        {error && <p id="onboarding-error" role="alert" className="my-3 text-sm text-red-300">{error}</p>}
        {message && <p role="status" className="my-3 text-sm text-blue-300">{message}</p>}
        {invitation && stage === "REGISTRATION" && (
          <form onSubmit={register} className="space-y-4">
            <p className="text-sm"><span className="text-red-400">*</span> Indicates a required field.</p>
            {(["name", "email", "phone"] as const).map((key) => (
              <label key={key} className="block text-sm">
                {{ name: "Full name", email: "Email address", phone: "Phone number (E.164)" }[key]} <span aria-hidden="true" className="text-red-400">*</span>
                <input required readOnly={!!invitation.administrator} className={inputStyle}
                  type={{ name: "text", email: "email", phone: "tel" }[key]}
                  pattern={key === "phone" ? "\\+[1-9][0-9]{1,14}" : undefined}
                  minLength={key === "name" ? 2 : undefined} maxLength={{ name: 100, email: 254, phone: 16 }[key]}
                  value={contacts[key]} onChange={(event) => setContacts({ ...contacts, [key]: event.target.value })} />
              </label>
            ))}
            <label className="block text-sm">
              Password <span aria-hidden="true" className="text-red-400">*</span>
              <input required type={visible ? "text" : "password"} minLength={16} maxLength={128}
                autoComplete="new-password" aria-describedby="password-help" className={inputStyle}
                value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <p id="password-help" className="text-sm text-slate-400">Use 16–128 characters. {password.length} entered.</p>
            <label className="block text-sm">
              Confirm password <span aria-hidden="true" className="text-red-400">*</span>
              <input required type={visible ? "text" : "password"} autoComplete="new-password" className={inputStyle}
                aria-invalid={confirmation.length > 0 && confirmation !== password}
                aria-describedby={confirmation.length > 0 && confirmation !== password ? "password-match" : undefined}
                value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
            </label>
            {confirmation.length > 0 && confirmation !== password && <p id="password-match" className="text-red-300">Passwords must match.</p>}
            <div className="flex flex-wrap gap-3">
              <button type="button" className="flex items-center gap-2 px-2" onClick={() => setVisible(!visible)}>
                {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                {visible ? "Hide passwords" : "Show passwords"}
              </button>
              <button disabled={busy} type="submit" className={buttonStyle}>Continue Registration</button>
            </div>
          </form>
        )}
        {session && (stage === "EMAIL_VERIFICATION" || stage === "PHONE_VERIFICATION") && (
          <form className="space-y-4" onSubmit={(event) => {
            event.preventDefault();
            void perform(async () => {
              const result = await submit<{ stage: Stage }>("contact/verify", { session, channel, code });
              setCode("");
              setStage(result.stage);
            });
          }}>
            <button type="button" disabled={busy} className={buttonStyle} onClick={() => void perform(async () => {
              await submit("contact/request", { session, channel });
              setMessage("Verification code queued. You can request another code after 60 seconds.");
            })}>Send {channel === "EMAIL" ? "email" : "SMS"} verification code</button>
            <label className="block text-sm">Six-digit verification code
              <input required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6}
                className={inputStyle} value={code} onChange={(event) => setCode(event.target.value)} />
            </label>
            <button type="submit" disabled={busy} className={buttonStyle}>Verify code</button>
          </form>
        )}
        {session && stage === 'MFA_SETUP' && <section className="space-y-4">
          <h2 className="font-semibold">Set up Google Authenticator</h2>
          {!authenticator && <button disabled={busy} className={buttonStyle} onClick={() => void perform(async () => setAuthenticator(await submit('mfa/setup', { session })))}>Generate authenticator setup</button>}
          {authenticator && <><p>Scan with Google Authenticator, or enter this manual key.</p><img src={authenticator.qrCode} width={240} height={240} alt="Authenticator enrollment QR code" /><p className="break-all font-mono">{authenticator.manualKey}</p>
            <form className="space-y-4" onSubmit={event => { event.preventDefault(); void perform(async () => {
              const result = await submit<{ stage: Stage; recoveryCodes: string[] }>('mfa/confirm', { session, code });
              setRecoveryCodes(result.recoveryCodes); setStage(result.stage); setAuthenticator(undefined); setCode('');
            }); }}><label className="block">Six-digit authenticator code<input required pattern="[0-9]{6}" maxLength={6} inputMode="numeric" autoComplete="one-time-code" className={inputStyle} value={code} onChange={event => setCode(event.target.value)} /></label><button disabled={busy} className={buttonStyle}>Confirm authenticator and submit application</button></form>
          </>}
        </section>}
        {recoveryCodes.length > 0 && <section className="space-y-3"><h2 className="font-semibold">Save your recovery codes privately</h2><p>These single-use codes are shown only once. Never share them.</p><ul className="break-all font-mono text-sm">{recoveryCodes.map(value => <li key={value}>{value}</li>)}</ul><label className="flex gap-2"><input type="checkbox" checked={savedCodes} onChange={event => setSavedCodes(event.target.checked)} />I saved these codes securely.</label><button disabled={!savedCodes} className={buttonStyle} onClick={() => setRecoveryCodes([])}>Hide saved recovery codes</button></section>}
        {['PENDING_APPROVAL', 'PENDING_PLATFORM_APPROVAL'].includes(stage) && <section className="mt-5 space-y-3"><p role="status">Your verified application is awaiting {stage === 'PENDING_PLATFORM_APPROVAL' ? 'platform administrator' : 'tenant administrator'} approval. Dashboard access is unavailable until approval.</p><button disabled={busy} className={buttonStyle} onClick={() => void perform(async () => { const result = await submit<{ stage: Stage }>('status', { session }); setStage(result.stage); })}>Refresh application status</button></section>}
        {stage === 'ACTIVE' && <p role="status">Your account has been approved. <a href="/" className="text-blue-300 underline">Sign in with your password and authenticator</a>.</p>}
        {stage === 'REJECTED' && <p role="status">Your application was rejected. Contact your inviting administrator for assistance.</p>}
      </section>
    </main>
  );
}
