import pino, { type Logger as PinoLogger, type LoggerOptions } from "pino";
import type { Config } from "./config.js";

export function createLoggerOptions(config: Config): LoggerOptions {
  const isDev = config.nodeEnv === "development";
  return {
    level: config.logLevel,
    ...(isDev
      ? {
          transport: {
            target: "pino-pretty",
            options: { colorize: true, translateTime: "HH:MM:ss" },
          },
        }
      : {}),
  };
}

export function createLogger(config: Config): PinoLogger {
  return pino(createLoggerOptions(config));
}

export type Logger = PinoLogger;
