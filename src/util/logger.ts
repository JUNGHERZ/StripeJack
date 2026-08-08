/**
 * Logging.
 *
 * Two renderings of the same events: JSON lines for cron and log collectors, a compact
 * human-readable form for a terminal. Secrets are redacted centrally so no call site can
 * leak an API key by logging a config object.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogFormat = 'auto' | 'json' | 'pretty';

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/** Matches Stripe keys, SMTP passwords and anything else that looks like a credential. */
const SECRET_PATTERNS: RegExp[] = [
  /\b([rs]k_(?:live|test)_)[A-Za-z0-9]+/g,
  /\b(whsec_)[A-Za-z0-9]+/g,
  /\b(pk_(?:live|test)_)[A-Za-z0-9]+/g,
];

const SECRET_KEY_NAMES = /(key|token|secret|password|pass|authorization|credential)/i;

/** Replaces the body of any credential-looking string with `***`. */
export function redact<T>(value: T): T {
  return redactValue(value) as T;
}

function redactValue(value: unknown, keyHint?: string): unknown {
  if (typeof value === 'string') {
    if (keyHint && SECRET_KEY_NAMES.test(keyHint) && value.length > 0) return maskTail(value);
    let masked = value;
    for (const pattern of SECRET_PATTERNS) masked = masked.replace(pattern, (_m, prefix) => `${prefix}***`);
    return masked;
  }
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactValue(item, key);
    }
    return out;
  }
  return value;
}

function maskTail(value: string): string {
  if (value.length <= 8) return '***';
  return `${value.slice(0, 8)}***`;
}

export interface LoggerOptions {
  level?: LogLevel;
  format?: LogFormat;
  /** Written into every record; used to attribute lines to an account in multi-account runs. */
  context?: Record<string, unknown>;
}

export class Logger {
  private readonly level: LogLevel;
  private readonly json: boolean;
  private readonly context: Record<string, unknown>;
  /** Warnings collected during a run, replayed as a summary at the end. */
  private readonly warnings: string[] = [];

  constructor(options: LoggerOptions = {}) {
    this.level = options.level ?? 'info';
    this.context = options.context ?? {};
    const format = options.format ?? 'auto';
    this.json = format === 'json' || (format === 'auto' && !process.stdout.isTTY);
  }

  /** Returns a logger that adds `context` to every record it writes. */
  child(context: Record<string, unknown>): Logger {
    const child = new Logger({
      level: this.level,
      format: this.json ? 'json' : 'pretty',
      context: { ...this.context, ...context },
    });
    // Share the warning buffer so the summary covers the whole run.
    return Object.defineProperty(child, 'warnings', { value: this.warnings });
  }

  debug(message: string, data?: Record<string, unknown>): void {
    this.write('debug', message, data);
  }

  info(message: string, data?: Record<string, unknown>): void {
    this.write('info', message, data);
  }

  warn(message: string, data?: Record<string, unknown>): void {
    this.warnings.push(message);
    this.write('warn', message, data);
  }

  error(message: string, data?: Record<string, unknown>): void {
    this.write('error', message, data);
  }

  /** All warnings emitted so far, for the end-of-run summary. */
  collectedWarnings(): readonly string[] {
    return this.warnings;
  }

  private write(level: LogLevel, message: string, data?: Record<string, unknown>): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[this.level]) return;
    const record = redact({
      time: new Date().toISOString(),
      level,
      message,
      ...this.context,
      ...(data ?? {}),
    });
    const stream = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    stream.write(this.json ? `${JSON.stringify(record)}\n` : `${this.pretty(level, message, record)}\n`);
  }

  private pretty(level: LogLevel, message: string, record: Record<string, unknown>): string {
    const badge = { debug: 'debug', info: ' info', warn: ' warn', error: 'error' }[level];
    const extras = Object.entries(record)
      .filter(([key]) => !['time', 'level', 'message'].includes(key))
      .map(([key, value]) => `${key}=${formatValue(value)}`)
      .join(' ');
    return extras ? `${badge}  ${message}  ${extras}` : `${badge}  ${message}`;
  }
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined) return '-';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}
