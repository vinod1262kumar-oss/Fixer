const SECRET_PATTERNS: Array<{ pattern: RegExp; hasGroup?: boolean }> = [
  { pattern: /AIza[0-9A-Za-z\-_]{20,}/g },
  { pattern: /__AIST[0-9A-Za-z\-_]{10,}/g },
  { pattern: /sk-[0-9A-Za-z]{20,}/g },
  { pattern: /ghp_[0-9A-Za-z]{20,}/g },
  { pattern: /Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi },
  { pattern: /((?:passcode|password|secret|apiKey|api_key|token)["']?\s*[:=]\s*["']?)([^\s"',}]+)(["']?)/gi, hasGroup: true },
];

export function redactSensitiveText(input: string): string {
  let sanitized = input;
  for (const rule of SECRET_PATTERNS) {
    if (rule.hasGroup) {
      sanitized = sanitized.replace(rule.pattern, (_match, prefix: string, _val: string, suffix: string) => {
        return `${prefix}[REDACTED]${suffix || ''}`;
      });
    } else {
      sanitized = sanitized.replace(rule.pattern, '[REDACTED]');
    }
  }
  return sanitized;
}

function sanitizeValue(val: unknown): unknown {
  if (typeof val === 'string') {
    return redactSensitiveText(val);
  }
  if (Array.isArray(val)) {
    return val.map(sanitizeValue);
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (/^(password|passcode|secret|token|authorization|apikey|api_key)$/i.test(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v);
      }
    }
    return out;
  }
  return val;
}

export type LogLevel = 'info' | 'warn' | 'error';

export function logStructured(
  level: LogLevel,
  component: string,
  event: string,
  details?: Record<string, unknown>
): void {
  const payload = {
    timestamp: new Date().toISOString(),
    level,
    component,
    event,
    ...(details ? { details: sanitizeValue(details) } : {}),
  };

  const line = JSON.stringify(payload);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}
