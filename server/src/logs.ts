// The server's log: one line per event, problems to standard error. LOG_LEVEL sets the least kept.
export const LEVELS = ['debug', 'info', 'warn', 'error'] as const

const least = Math.max(
  0,
  LEVELS.indexOf(
    LEVELS.find(level => level === process.env['LOG_LEVEL']) ?? 'info',
  ),
)

const at =
  (level: number, write: (...parts: unknown[]) => void) =>
  (...parts: unknown[]) => {
    if (level >= least) write(...parts)
  }

export const logs = {
  debug: at(0, (...parts) => console.log(...parts)),
  info: at(1, (...parts) => console.log(...parts)),
  warn: at(2, (...parts) => console.warn(...parts)),
  error: at(3, (...parts) => console.error(...parts)),
}
