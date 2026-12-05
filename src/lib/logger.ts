import pino, { type Logger } from "pino";

declare global {
  var __devsyncLogger: Logger | undefined;
}

function createLogger(): Logger {
  const level =
    process.env.LOG_LEVEL?.trim() ||
    (process.env.NODE_ENV === "production" ? "info" : "info");

  return pino({
    name: "devsync",
    level,
    base: { service: "devsync" },
    redact: {
      paths: [
        "password",
        "passwordHash",
        "token",
        "authorization",
        "*.NVIDIA_API_KEY",
        "*.AUTH_SECRET",
        "*.COLLAB_INTERNAL_SECRET",
      ],
      censor: "[REDACTED]",
    },
  });
}

export const logger: Logger =
  globalThis.__devsyncLogger ?? (globalThis.__devsyncLogger = createLogger());

export function getServiceLogger(service: string): Logger {
  return logger.child({ service });
}
