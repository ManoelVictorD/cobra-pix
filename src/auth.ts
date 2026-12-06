/**
 * Autenticação do admin (dono único — multi-tenant mínimo: 1 dono por instalação).
 *
 * - Senha: hash Argon2 (env ADMIN_PASSWORD_HASH). Nunca em texto claro.
 * - Sessão: token aleatório de 256 bits em cookie HttpOnly, SameSite=Lax,
 *   Secure em produção, expiração de 12 h. Revogada ao trocar a senha
 *   (aqui: ao reiniciar com outro hash — as sessões vivem em memória).
 * - CSRF: token por sessão, exigido em todo POST/PUT/DELETE autenticado.
 * - Rate limit no login: 5 tentativas por e-mail+IP -> bloqueio de 5 min.
 */
import * as argon2 from 'argon2';
import { randomBytes } from 'node:crypto';

export interface Session {
  email: string;
  csrfToken: string;
  expiresAt: number;
}

export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const SESSION_COOKIE = 'cobra_session';

export class SessionStore {
  private sessions = new Map<string, Session>();

  create(email: string): { token: string; session: Session } {
    const token = randomBytes(32).toString('hex');
    const session: Session = {
      email,
      csrfToken: randomBytes(16).toString('hex'),
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    this.sessions.set(token, session);
    return { token, session };
  }

  get(token: string | undefined): Session | null {
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (session.expiresAt < Date.now()) {
      this.sessions.delete(token);
      return null;
    }
    return session;
  }

  revoke(token: string): void {
    this.sessions.delete(token);
  }
}

export async function verifyAdminPassword(hash: string, password: string): Promise<boolean> {
  if (!hash) return false;
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password);
}

/** Rate limit de login em memória: 5 tentativas -> bloqueio de 5 minutos. */
export class LoginRateLimiter {
  private attempts = new Map<string, { count: number; resetAt: number }>();
  readonly maxAttempts = 5;
  readonly windowMs = 5 * 60 * 1000;

  /** Retorna true se a tentativa é permitida; false se bloqueada. */
  check(key: string): boolean {
    const now = Date.now();
    const entry = this.attempts.get(key);
    if (entry && entry.resetAt > now && entry.count >= this.maxAttempts) return false;
    return true;
  }

  recordFailure(key: string): void {
    const now = Date.now();
    const entry = this.attempts.get(key);
    if (!entry || entry.resetAt <= now) {
      this.attempts.set(key, { count: 1, resetAt: now + this.windowMs });
    } else {
      entry.count += 1;
    }
  }

  recordSuccess(key: string): void {
    this.attempts.delete(key);
  }
}
