
"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Bell,
  CheckCircle2,
  ClipboardList,
  Save,
  Server,
  Settings,
  ShieldCheck,
  Users,
} from "lucide-react";

interface PlatformSetting {
  key: string;
  category: string;
  description: string;
  value: string;
  updatedAt: string | null;
}

interface SettingsResponse {
  settings?: PlatformSetting[];
  message?: string;
}

const settingDefinitions = [
  {
    key: "platform.name",
    label: "Platform name",
    description: "The registered name of the FraudSentinel platform.",
    placeholder: "FraudSentinel",
    type: "text",
  },
  {
    key: "platform.description",
    label: "Platform description",
    description: "A short description of the platform.",
    placeholder: "Intelligent fraud detection and risk management.",
    type: "textarea",
  },
  {
    key: "platform.supportEmail",
    label: "Support email",
    description: "The contact email address for platform support.",
    placeholder: "support@example.com",
    type: "email",
  },
] as const;

const informationSections = [
  {
    title: "Security",
    description:
      "Security credentials and environment-level security controls are managed through deployment configuration.",
    icon: ShieldCheck,
  },
  {
    title: "Access control",
    description:
      "Platform access is enforced through the existing administrator roles and permission guards.",
    icon: Users,
  },
  {
    title: "Notifications",
    description:
      "Notification delivery configuration is not yet exposed through this settings interface.",
    icon: Bell,
  },
  {
    title: "Audit and compliance",
    description:
      "Platform setting updates generate audit log records. Audit log browsing and compliance configuration are not yet exposed here.",
    icon: ClipboardList,
  },
  {
    title: "System configuration",
    description:
      "Infrastructure settings and runtime configuration remain managed through environment and deployment settings.",
    icon: Server,
  },
];

export default function PlatformSettingsPage() {
  const [settings, setSettings] = useState<PlatformSetting[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const loadSettings = useCallback(async () => {
    try {
      setError("");

      const sessionResponse = await fetch("/api/auth/me", {
        cache: "no-store",
      });

      if (
        sessionResponse.status === 401 ||
        sessionResponse.status === 403
      ) {
        window.location.replace("/");
        return;
      }

      if (!sessionResponse.ok) {
        throw new Error("Unable to verify your administrator session.");
      }

      const sessionData = await sessionResponse.json();
      const currentUser = sessionData.user;

      if (
        currentUser?.role !== "SUPER_ADMIN" ||
        currentUser?.orgId !== null
      ) {
        window.location.replace("/");
        return;
      }

      const response = await fetch("/api/platform-settings", {
        cache: "no-store",
      });

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : "Unable to load platform settings.",
        );
      }

      const data: SettingsResponse = await response.json();

      if (!Array.isArray(data.settings)) {
        throw new Error("Invalid platform settings response.");
      }

      const validSettings = data.settings.filter(
        (setting): setting is PlatformSetting =>
          typeof setting?.key === "string" &&
          typeof setting?.value === "string",
      );

      setSettings(validSettings);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong while loading platform settings.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const startLoading = async () => {
      await Promise.resolve();

      if (!cancelled) {
        await loadSettings();
      }
    };

    void startLoading();

    return () => {
      cancelled = true;
    };
  }, [loadSettings]);

  function updateLocalValue(key: string, value: string) {
    setSettings((current) =>
      current.map((setting) =>
        setting.key === key ? { ...setting, value } : setting,
      ),
    );

    setSuccess("");
    setError("");
  }

  async function saveSetting(key: string) {
    const setting = settings.find((item) => item.key === key);

    if (!setting || saving) return;

    setSaving(key);
    setError("");
    setSuccess("");

    try {
      const response = await fetch("/api/platform-settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          key: setting.key,
          value: setting.value,
        }),
      });

      if (response.status === 401 || response.status === 403) {
        window.location.replace("/");
        return;
      }

      const result = await response.json().catch(() => null);

      if (!response.ok) {
        throw new Error(
          typeof result?.message === "string"
            ? result.message
            : "Unable to save this setting.",
        );
      }

      if (
        typeof result?.setting?.key !== "string" ||
        typeof result?.setting?.value !== "string"
      ) {
        throw new Error("The settings service returned an invalid response.");
      }

      setSettings((current) =>
        current.map((item) =>
          item.key === result.setting.key
            ? {
                ...item,
                value: result.setting.value,
                updatedAt: result.setting.updatedAt ?? null,
              }
            : item,
        ),
      );

      setSuccess(`${settingDefinitions.find((item) => item.key === key)?.label ?? "Setting"} saved successfully.`);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to save this setting. Please try again.",
      );
    } finally {
      setSaving(null);
    }
  }

  function getValue(key: string) {
    return settings.find((setting) => setting.key === key)?.value ?? "";
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#070d18] text-slate-300">
        <div className="flex items-center gap-3">
          <span className="h-5 w-5 animate-spin rounded-full border-2 border-blue-400 border-t-transparent" />
          Loading platform settings...
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-[#070d18] px-4 py-8 text-slate-100 sm:px-6 lg:px-10">
      <div className="mx-auto max-w-5xl space-y-8">
        <header className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <Link
              href="/dashboard"
              className="mb-5 inline-flex items-center gap-2 text-sm text-slate-400 transition-colors hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to dashboard
            </Link>

            <div className="flex items-center gap-3">
              <div className="rounded-xl border border-blue-400/20 bg-blue-400/10 p-3">
                <Settings
                  className="h-6 w-6 text-blue-400"
                  aria-hidden="true"
                />
              </div>
              <div>
                <h1 className="text-2xl font-semibold tracking-tight">
                  Platform settings
                </h1>
                <p className="mt-1 text-sm text-slate-400">
                  Manage global FraudSentinel platform configuration.
                </p>
              </div>
            </div>
          </div>

          <span className="w-fit rounded-full border border-blue-400/20 bg-blue-400/10 px-3 py-1.5 text-xs font-medium text-blue-300">
            Super administrator
          </span>
        </header>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300"
          >
            {error}
          </div>
        )}

        {success && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300"
          >
            <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            {success}
          </div>
        )}

        <section className="overflow-hidden rounded-2xl border border-white/10 bg-[#0c1424]">
          <div className="border-b border-white/10 px-6 py-5">
            <h2 className="font-semibold">General settings</h2>
            <p className="mt-1 text-sm text-slate-400">
              Manage the basic platform profile information.
            </p>
          </div>

          <div className="space-y-6 p-6">
            {settingDefinitions.map((definition) => (
              <div
                key={definition.key}
                className="grid gap-3 md:grid-cols-[1fr_2fr]"
              >
                <div>
                  <label
                    htmlFor={definition.key}
                    className="text-sm font-medium text-slate-200"
                  >
                    {definition.label}
                  </label>
                  <p className="mt-1 text-xs leading-5 text-slate-500">
                    {definition.description}
                  </p>
                </div>

                <div className="space-y-3">
                  {definition.type === "textarea" ? (
                    <textarea
                      id={definition.key}
                      value={getValue(definition.key)}
                      onChange={(event) =>
                        updateLocalValue(
                          definition.key,
                          event.target.value,
                        )
                      }
                      placeholder={definition.placeholder}
                      rows={3}
                      maxLength={500}
                      className="w-full rounded-xl border border-white/10 bg-[#070d18] px-4 py-3 text-sm text-white outline-none transition-colors placeholder:text-slate-600 focus:border-blue-400/50"
                    />
                  ) : (
                    <input
                      id={definition.key}
                      type={definition.type}
                      value={getValue(definition.key)}
                      onChange={(event) =>
                        updateLocalValue(
                          definition.key,
                          event.target.value,
                        )
                      }
                      placeholder={definition.placeholder}
                      className="w-full rounded-xl border border-white/10 bg-[#070d18] px-4 py-3 text-sm text-white outline-none transition-colors placeholder:text-slate-600 focus:border-blue-400/50"
                    />
                  )}

                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => void saveSetting(definition.key)}
                      disabled={saving !== null}
                      className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Save className="h-4 w-4" aria-hidden="true" />
                      {saving === definition.key ? "Saving..." : "Save changes"}
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4">
          <div>
            <h2 className="font-semibold">Other configuration areas</h2>
            <p className="mt-1 text-sm text-slate-400">
              These areas are informational and are not editable from this page.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {informationSections.map((section) => {
              const Icon = section.icon;

              return (
                <div
                  key={section.title}
                  className="rounded-2xl border border-white/10 bg-[#0c1424] p-5"
                >
                  <div className="mb-3 flex items-center gap-3">
                    <div className="rounded-lg bg-white/5 p-2">
                      <Icon
                        className="h-5 w-5 text-slate-300"
                        aria-hidden="true"
                      />
                    </div>
                    <h3 className="text-sm font-semibold">
                      {section.title}
                    </h3>
                  </div>
                  <p className="text-sm leading-6 text-slate-400">
                    {section.description}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        <p className="pb-4 text-center text-xs text-slate-600">
          FraudSentinel platform administration
        </p>
      </div>
    </main>
  );
}
