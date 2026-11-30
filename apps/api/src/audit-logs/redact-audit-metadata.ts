// Display-only sanitization: never rewrite the immutable source audit record.
export function redactAuditMetadata(value: unknown, depth = 0): unknown {
  if (depth > 8) return '[REDACTED]';
  if (Array.isArray(value)) return value.slice(0, 100).map(item => redactAuditMetadata(item, depth + 1));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      /password|passwd|token|secret|otp|authorization|cookie|credential|encrypted|challenge|code|key|jwt|session|salt|hash/i.test(key)
        ? '[REDACTED]' : redactAuditMetadata(item, depth + 1)]));
  }
  if (typeof value === 'string') return value
    .replace(/(postgres(?:ql)?|redis|https?):\/\/[^\s/@:]+:[^\s/@]+@/gi, '$1://[REDACTED]@')
    .replace(/Bearer\s+\S+/gi, '[REDACTED]')
    .replace(/[A-Za-z0-9_-]{40,}(?:\.[A-Za-z0-9_-]+)*/g, '[REDACTED]')
    .replace(/\b\d{6}\b/g, '[REDACTED]')
    .replace(/((?:password|otp|secret|token)\s*[:=]\s*)\S+/gi, '$1[REDACTED]').slice(0, 4000);
  return value;
}
