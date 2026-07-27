/**
 * Minimal structured logger.
 *
 * Exists so that nothing else in `src/` needs `console.*` — the ESLint rule
 * forbids it everywhere but here. Deliberately small: the proof of concept
 * needs correlation and levels, not a logging framework.
 *
 * Swap the sink for a real transport later without touching call sites.
 */

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogFields {
  readonly [key: string]: unknown;
}

export interface LogRecord {
  readonly level: LogLevel;
  readonly message: string;
  readonly at: string;
  readonly fields?: LogFields;
}

export interface LogSink {
  write(record: LogRecord): void;
}

/* eslint-disable no-console -- this module is the sanctioned console boundary */
const consoleSink: LogSink = {
  write(record) {
    const line = record.fields ? [record.message, record.fields] : [record.message];
    switch (record.level) {
      case 'error':
        console.error(`[${record.at}] ERROR`, ...line);
        break;
      case 'warn':
        console.warn(`[${record.at}] WARN `, ...line);
        break;
      case 'debug':
        console.debug(`[${record.at}] DEBUG`, ...line);
        break;
      case 'info':
        console.info(`[${record.at}] INFO `, ...line);
        break;
    }
  },
};
/* eslint-enable no-console */

let sink: LogSink = consoleSink;

/** Redirects log output. Used by tests to assert on records instead of printing them. */
export function setLogSink(next: LogSink): void {
  sink = next;
}

export function resetLogSink(): void {
  sink = consoleSink;
}

function emit(level: LogLevel, message: string, fields?: LogFields): void {
  sink.write(
    fields === undefined
      ? { level, message, at: new Date().toISOString() }
      : { level, message, at: new Date().toISOString(), fields },
  );
}

export const logger = {
  debug: (message: string, fields?: LogFields) => emit('debug', message, fields),
  info: (message: string, fields?: LogFields) => emit('info', message, fields),
  warn: (message: string, fields?: LogFields) => emit('warn', message, fields),
  error: (message: string, fields?: LogFields) => emit('error', message, fields),
};
