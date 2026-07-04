import winston from 'winston';

import { env } from './env';

const { combine, timestamp, errors, json, colorize, printf } = winston.format;

const developmentFormat = combine(
  colorize(),
  timestamp({ format: 'HH:mm:ss.SSS' }),
  errors({ stack: true }),
  printf(({ timestamp: ts, level, message, stack, ...meta }) => {
    const rest = Object.keys(meta).length > 0 ? ` ${JSON.stringify(meta)}` : '';
    const trace = stack ? `\n${stack as string}` : '';
    return `${ts as string} ${level} ${message as string}${rest}${trace}`;
  }),
);

const productionFormat = combine(timestamp(), errors({ stack: true }), json());

export const logger = winston.createLogger({
  level: env.LOG_LEVEL,
  format: env.isProduction ? productionFormat : developmentFormat,
  defaultMeta: { service: 'payforge' },
  transports: [new winston.transports.Console()],
  silent: env.isTest,
});

export type Logger = typeof logger;
