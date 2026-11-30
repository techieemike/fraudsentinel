import type { ComponentPropsWithoutRef } from "react";

export function validateOrganisationFields(values: {
  name: string;
  slug: string;
  organizationEmail: string;
  organizationPhone: string;
  adminName: string;
  adminEmail: string;
  adminPhone: string;
}): Record<string, string> {
  const errors: Record<string, string> = {};
  const validName = (value: string) => value.trim().length >= 2 && value.trim().length <= 100;
  const validEmail = (value: string) =>
    value.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
  const validPhone = (value: string) => /^\+[1-9]\d{1,14}$/.test(value.trim());
  const slug = values.slug.trim();

  if (!validName(values.name)) errors["tenant-name"] = "Enter an organisation name of 2–100 characters.";
  if (slug.length < 2 || slug.length > 50 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) {
    errors["tenant-slug"] = "Enter a slug of 2–50 letters and numbers with single hyphens between words.";
  }
  if (!validEmail(values.organizationEmail)) errors["tenant-email"] = "Enter a valid organisation email address.";
  if (!validPhone(values.organizationPhone)) errors["tenant-phone"] = "Enter an international phone number such as +2348012345678.";
  if (!validName(values.adminName)) errors["admin-name"] = "Enter an administrator name of 2–100 characters.";
  if (!validEmail(values.adminEmail)) errors["admin-email"] = "Enter a valid administrator email address.";
  if (!validPhone(values.adminPhone)) errors["admin-phone"] = "Enter an international phone number such as +2348012345678.";
  return errors;
}

type FieldProps = Pick<ComponentPropsWithoutRef<"input">, "type" | "minLength" | "maxLength" | "placeholder"> & {
  id: string;
  label: string;
  value: string;
  onValueChange: (value: string) => void;
  error?: string;
  hint?: string;
};

export function RequiredOrganisationField({ id, label, value, onValueChange, error, hint, ...input }: FieldProps) {
  const description = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(" ");
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium text-slate-300">
        {label} <span aria-hidden="true" className="text-red-400">*</span>
      </label>
      <input
        {...input}
        id={id}
        required
        value={value}
        onChange={(event) => onValueChange(event.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={description || undefined}
        className="w-full rounded-xl border border-white/10 bg-[#080d18] px-4 py-3 text-sm outline-none transition placeholder:text-slate-600 focus:border-blue-500 aria-invalid:border-red-400"
      />
      {hint && <p id={`${id}-hint`} className="mt-2 text-xs text-slate-500">{hint}</p>}
      {error && <p id={`${id}-error`} role="alert" className="mt-2 text-sm text-red-300">{error}</p>}
    </div>
  );
}
