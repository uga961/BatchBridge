import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  APP_VERSION: z.string().default('0.1.0'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  API_PREFIX: z.string().default('/api/v1'),
  CORS_ORIGINS: z.string().default('http://localhost:3000'),
  TURSO_DATABASE_URL: z.string().min(1).default('file:./local.db'),
  TURSO_AUTH_TOKEN: z.string().optional(),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32)
    .default('dev-only-insecure-secret-replace-in-production-32chars'),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  EMAIL_VERIFY_TTL_HOURS: z.coerce.number().int().positive().default(24),
  PASSWORD_RESET_TTL_MINUTES: z.coerce.number().int().positive().default(30),
  APP_PUBLIC_BASE_URL: z.string().url().default('http://localhost:3000'),
  BOOTSTRAP_SUPER_ADMIN_EMAIL: z.string().email().optional().or(z.literal('')),
  BOOTSTRAP_SUPER_ADMIN_EMPLOYEE_ID: z.string().optional(),
  BOOTSTRAP_SUPER_ADMIN_NAME: z.string().optional(),
  BOOTSTRAP_SUPER_ADMIN_PASSWORD: z.string().optional(),
  EMAIL_PROVIDER: z.enum(['console', 'smtp', 'resend']).default('console'),
  EMAIL_FROM: z.string().default('noreply@batchbridge.local'),
  EMAIL_RESEND_API_KEY: z.string().optional(),
  FIREBASE_PROJECT_ID: z.string().optional(),
  FIREBASE_SERVICE_ACCOUNT_JSON: z.string().optional(),
  SCHEDULER_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  SCHEDULER_POLL_INTERVAL_MS: z.coerce.number().int().min(1000).default(30000),
});

export type AppEnv = z.infer<typeof envSchema>;

export function loadEnv(overrides?: Partial<Record<string, string>>): AppEnv {
  const merged = { ...process.env, ...overrides };
  const parsed = envSchema.safeParse(merged);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  if (
    parsed.data.NODE_ENV === 'production' &&
    parsed.data.JWT_ACCESS_SECRET.startsWith('dev-only-')
  ) {
    throw new Error('Production environment requires a secure JWT_ACCESS_SECRET');
  }
  return parsed.data;
}
