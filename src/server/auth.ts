import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type { Request, Response, NextFunction } from 'express';
import { logStructured } from './logger.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '../..');
const AUTH_CONFIG_PATH = path.resolve(PROJECT_ROOT, 'data/auth-config.json');

interface StoredAuthConfig {
  salt: string;
  hash: string;
  claimedAt: string;
}

// Ephemeral fallback signing key in memory if STUDIOFIX_SESSION_SECRET is not set
const EPHEMERAL_SIGNING_KEY = crypto.randomBytes(32).toString('hex');

function getSigningSecret(): string {
  const envSecret = process.env.STUDIOFIX_SESSION_SECRET?.trim();
  return envSecret && envSecret.length >= 16 ? envSecret : EPHEMERAL_SIGNING_KEY;
}

function getEnvAdminPasscode(): string | null {
  const raw = process.env.STUDIOFIX_ADMIN_PASSCODE?.trim();
  if (!raw || raw === 'MY_ADMIN_PASSCODE') return null;
  return raw;
}

function readStoredAuthConfig(): StoredAuthConfig | null {
  try {
    if (!fs.existsSync(AUTH_CONFIG_PATH)) return null;
    const raw = fs.readFileSync(AUTH_CONFIG_PATH, 'utf-8');
    const parsed = JSON.parse(raw) as Partial<StoredAuthConfig>;
    if (parsed && typeof parsed.salt === 'string' && typeof parsed.hash === 'string') {
      return parsed as StoredAuthConfig;
    }
    return null;
  } catch {
    return null;
  }
}

function hashPasscode(passcode: string, saltHex: string): Buffer {
  return crypto.scryptSync(passcode, Buffer.from(saltHex, 'hex'), 64);
}

export function getAuthStatus(): {
  needsSetup: boolean;
  configuredViaEnv: boolean;
} {
  const envPasscode = getEnvAdminPasscode();
  if (envPasscode) {
    return { needsSetup: false, configuredViaEnv: true };
  }
  const stored = readStoredAuthConfig();
  return {
    needsSetup: !stored,
    configuredViaEnv: false,
  };
}

export function claimInitialAdminPasscode(passcode: string): { success: boolean; token?: string; error?: string } {
  const trimmed = passcode.trim();
  if (trimmed.length < 8) {
    return { success: false, error: 'Operator passcode must be at least 8 characters.' };
  }

  if (getEnvAdminPasscode() || readStoredAuthConfig()) {
    return { success: false, error: 'Operator access has already been configured.' };
  }

  const saltHex = crypto.randomBytes(16).toString('hex');
  const hashHex = hashPasscode(trimmed, saltHex).toString('hex');
  const record: StoredAuthConfig = {
    salt: saltHex,
    hash: hashHex,
    claimedAt: new Date().toISOString(),
  };

  const dir = path.dirname(AUTH_CONFIG_PATH);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(AUTH_CONFIG_PATH, JSON.stringify(record, null, 2), { encoding: 'utf-8', mode: 0o600 });

  logStructured('info', 'auth', 'initial_operator_passcode_claimed');
  return { success: true, token: issueOperatorToken() };
}

export function verifyPasscodeAndLogin(passcode: string): { success: boolean; token?: string; error?: string } {
  const trimmed = passcode.trim();
  if (!trimmed) {
    return { success: false, error: 'Passcode is required.' };
  }

  const envPasscode = getEnvAdminPasscode();
  if (envPasscode) {
    // Compare scrypt digests to normalize length cleanly before timingSafeEqual
    const fixedSalt = 'studiofix-env-auth-salt-v1';
    const expected = crypto.scryptSync(envPasscode, fixedSalt, 32);
    const actual = crypto.scryptSync(trimmed, fixedSalt, 32);
    if (crypto.timingSafeEqual(expected, actual)) {
      logStructured('info', 'auth', 'operator_login_success', { source: 'env' });
      return { success: true, token: issueOperatorToken() };
    }
    logStructured('warn', 'auth', 'operator_login_failed', { source: 'env' });
    return { success: false, error: 'Invalid operator passcode.' };
  }

  const stored = readStoredAuthConfig();
  if (!stored) {
    return { success: false, error: 'Operator passcode not yet set up.' };
  }

  const expectedBuf = Buffer.from(stored.hash, 'hex');
  const actualBuf = hashPasscode(trimmed, stored.salt);
  if (expectedBuf.length === actualBuf.length && crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    logStructured('info', 'auth', 'operator_login_success', { source: 'stored' });
    return { success: true, token: issueOperatorToken() };
  }

  logStructured('warn', 'auth', 'operator_login_failed', { source: 'stored' });
  return { success: false, error: 'Invalid operator passcode.' };
}

export function issueOperatorToken(ttlSeconds = 60 * 60 * 12): string {
  const payload = {
    role: 'operator',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + ttlSeconds,
    jti: crypto.randomBytes(8).toString('hex'),
  };
  const body = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

export function verifyOperatorToken(token: string | undefined): boolean {
  if (!token || typeof token !== 'string') return false;
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [body, sig] = parts;
  if (!body || !sig) return false;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(body)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return false;
  }

  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf-8')) as {
      role?: string;
      exp?: number;
    };
    if (parsed.role !== 'operator') return false;
    if (typeof parsed.exp !== 'number' || Math.floor(Date.now() / 1000) >= parsed.exp) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function extractBearerToken(req: Request): string | undefined {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }
  return undefined;
}

export function requireOperatorAuth(req: Request, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  if (!verifyOperatorToken(token)) {
    logStructured('warn', 'auth', 'unauthorized_api_request', {
      method: req.method,
      path: req.originalUrl || req.url,
    });
    res.status(401).json({
      success: false,
      code: 'UNAUTHORIZED',
      error: 'Authentication required. Sign in with your operator passcode.',
    });
    return;
  }
  next();
}
