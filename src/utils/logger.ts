export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  module: string;
  operation: string;
  message: string;
  context?: Record<string, unknown>;
}

const MAX_LOG_ENTRIES = 100;
const SENSITIVE_KEYS = new Set(['token', 'password', 'secret', 'authorization', 'photo', 'avatar']);
const history: LogEntry[] = [];

const sanitizeContext = (context?: Record<string, unknown>): Record<string, unknown> | undefined => {
  if (!context) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      clean[key] = '[REDACTED]';
    } else if (value instanceof Error) {
      clean[key] = value.message;
    } else {
      clean[key] = value;
    }
  }
  return clean;
};

export const logEvent = (
  level: LogLevel,
  module: string,
  operation: string,
  message: string,
  context?: Record<string, unknown>
): void => {
  const entry: LogEntry = {
    timestamp: new Date().toISOString(),
    level,
    module,
    operation,
    message,
    context: sanitizeContext(context),
  };

  history.push(entry);
  if (history.length > MAX_LOG_ENTRIES) history.shift();

  const payload = entry.context ? [entry.timestamp, `[${module}:${operation}]`, message, entry.context] : [entry.timestamp, `[${module}:${operation}]`, message];
  if (level === 'error') console.error(...payload);
  else if (level === 'warn') console.warn(...payload);
  else if (level === 'info') console.info(...payload);
};

export const getRecentLogs = (): readonly LogEntry[] => [...history];
