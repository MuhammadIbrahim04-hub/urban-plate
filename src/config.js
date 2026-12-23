import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const envFile = path.join(ROOT, '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const bool = (v, fallback) => (v === undefined || v === '' ? fallback : /^(1|true|yes|on)$/i.test(v));

export function loadConfig(env = process.env) {
  const timezone = env.RESTAURANT_TZ || Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  new Intl.DateTimeFormat('en-US', { timeZone: timezone }); // throws early on a bad zone name
  const production = env.NODE_ENV === 'production';
  return {
    port: Number(env.PORT || 3000),
    host: env.HOST || '127.0.0.1',
    dataDir: path.resolve(ROOT, env.DATA_DIR || 'data'),
    production,
    cookieSecure: bool(env.COOKIE_SECURE, production),
    trustProxy: Number(env.TRUST_PROXY || 0),
    timezone,
    currency: env.CURRENCY || 'USD',
    locale: env.LOCALE || 'en-US',
    demoSeed: bool(env.DEMO_SEED, true),
    adminUsername: env.ADMIN_USERNAME || 'admin',
    adminPassword: env.ADMIN_PASSWORD || '',
    sessionHours: 8,
    whatsapp: {
      // Level 1: a click-to-chat link the customer opens and sends themselves.
      chatNumber: (env.WHATSAPP_CHAT_NUMBER || '').replace(/\D/g, ''),
      // Level 2: server-side sending through Meta's WhatsApp Cloud API.
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID || '',
      accessToken: env.WHATSAPP_ACCESS_TOKEN || '',
      recipient: (env.WHATSAPP_NOTIFY_TO || '').replace(/\D/g, ''),
      template: env.WHATSAPP_TEMPLATE_NAME || '',
      templateLang: env.WHATSAPP_TEMPLATE_LANG || 'en',
      apiVersion: env.WHATSAPP_API_VERSION || 'v24.0',
      apiBase: env.WHATSAPP_API_BASE || 'https://graph.facebook.com',
      // Optional: delivery receipts through Meta webhooks.
      appSecret: env.WHATSAPP_APP_SECRET || '',
      verifyToken: env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '',
    },
  };
}
