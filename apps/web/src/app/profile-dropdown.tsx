"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronDown,
  LogOut,
  Settings,
  ShieldCheck,
} from "lucide-react";

interface ProfileDropdownProps {
  name?: string;
  email?: string;
  role?: string;
  phoneLoginEnabled?: boolean;
  loggingOut: boolean;
  onLogout: () => void;
}

export default function ProfileDropdown({
  name,
  email,
  role,
  phoneLoginEnabled,
  loggingOut,
  onLogout,
}: ProfileDropdownProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    function handleOutsideClick(event: MouseEvent) {
      if (
        menuRef.current &&
        !menuRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }

    function handleEscape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        aria-label="Open account menu"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((previous) => !previous)}
        className="flex items-center gap-3 rounded-xl border border-white/10 px-3 py-2 text-left transition hover:bg-white/5"
      >
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-blue-500/20 font-semibold text-blue-300">
          {name?.charAt(0).toUpperCase() ?? "U"}
        </div>

        <div className="hidden min-w-0 sm:block">
          <p className="max-w-36 truncate text-sm font-medium">
            {name ?? "My account"}
          </p>
          <p className="max-w-36 truncate text-xs text-slate-400">
            {role ?? "User"}
          </p>
        </div>

        <ChevronDown className="h-4 w-4 text-slate-400" />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-72 rounded-xl border border-white/10 bg-[#111c30] p-2 shadow-2xl"
        >
          <div className="border-b border-white/10 px-3 py-3">
            <p className="truncate text-sm font-semibold">
              {name ?? "My account"}
            </p>
            <p className="truncate text-xs text-slate-400">
              {email ?? ""}
            </p>
          </div>

          <div
            className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm text-slate-500"
            aria-disabled="true"
          >
            <Settings className="h-4 w-4" />
            Account settings
            <span className="ml-auto text-xs">Coming soon</span>
          </div>

          <div
            className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm text-slate-500"
            aria-disabled="true"
          >
            <ShieldCheck className="h-4 w-4" />
            Security & MFA
            <span className="ml-auto text-xs">Coming soon</span>
          </div>

          <div className="my-2 border-t border-white/10" />

          {phoneLoginEnabled === true ? (
            <div role="menuitem" aria-disabled="true" className="flex items-center gap-3 rounded-lg px-3 py-3 text-sm text-emerald-300">
              <ShieldCheck aria-hidden="true" className="h-4 w-4" />
              Phone number login enabled
            </div>
          ) : phoneLoginEnabled === false ? (
            <a href="/verify-phone" role="menuitem" className="block rounded-lg px-3 py-3 text-sm text-blue-300 hover:bg-white/5">
              Enable phone number login
            </a>
          ) : (
            <div role="menuitem" aria-disabled="true" className="rounded-lg px-3 py-3 text-sm text-slate-400">
              Phone number login status unavailable
            </div>
          )}

          <button
            type="button"
            role="menuitem"
            disabled={loggingOut}
            onClick={() => {
              setOpen(false);
              onLogout();
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left text-sm text-red-300 transition hover:bg-red-500/10 disabled:opacity-50"
          >
            <LogOut className="h-4 w-4" />
            {loggingOut ? "Signing out..." : "Sign out"}
          </button>
        </div>
      )}
    </div>
  );
}
