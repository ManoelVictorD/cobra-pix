/**
 * Autenticação do admin (dono único — multi-tenant mínimo: 1 dono por instalação).
 *
 * - Senha: hash Argon2 (env ADMIN_PASSWORD_HASH). Nunca em texto claro.
 * - Sessão: token aleatório de 256 bits em cookie HttpOnly, SameSite=Lax,
 *   Secure em produção, expiração de 12 h. Revogada ao trocar a senha
 *   (aqui: ao reiniciar com outro hash — as sessões vivem em memória).
 * - CSRF: token por sessão, exigido em todo POST/PUT/DELETE autenticado.
 * - Rate limit no login: 5 tentativas por e-mail+IP -> bloqueio progressivo
 *   de 15 min (60 min em reincidência na última hora).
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

/**
 * Rate limit de login em memória, com bloqueio PROGRESSIVO:
 * 5 tentativas falhas (e-mail+IP) em 15 min -> bloqueio de 15 min;
 * se houver outro bloqueio na última hora, o bloqueio seguinte é de 60 min.
 * O sucesso limpa o contador. CAPTCHA não foi adotado (sem provedor externo
 * e sem segredo de terceiros neste projeto auto-hospedado — ver THREAT-MODEL).
 */
export class LoginRateLimiter {
  private attempts = new Map<
    string,
    { failures: number[]; blockedUntil: number; lastBlockAt: number; blocks: number }
  >();
  readonly maxAttempts = 5;
  readonly windowMs = 15 * 60 * 1000;
  readonly firstBlockMs = 15 * 60 * 1000;
  readonly repeatBlockMs = 60 * 60 * 1000;

  /** Retorna true se a tentativa é permitida; false se bloqueada. */
  check(key: string, now = Date.now()): boolean {
    const entry = this.attempts.get(key);
    if (!entry) return true;
    return now >= entry.blockedUntil;
  }

  /** Segundos até o fim do bloqueio (0 se não bloqueado) — para `Retry-After`. */
  retryAfterSeconds(key: string, now = Date.now()): number {
    const entry = this.blockedEntry(key, now);
    if (!entry) return 0;
    return Math.max(0, Math.ceil((entry.blockedUntil - now) / 1000));
  }

  private blockedEntry(key: string, now: number) {
    const entry = this.attempts.get(key);
    if (!entry || now >= entry.blockedUntil) return undefined;
    return entry;
  }

  recordFailure(key: string, now = Date.now()): void {
    let entry = this.attempts.get(key);
    if (!entry) {
      entry = { failures: [], blockedUntil: 0, lastBlockAt: 0, blocks: 0 };
      this.attempts.set(key, entry);
    }
    if (now < entry.blockedUntil) return; // já bloqueado: não estende por tentativa
    entry.failures = entry.failures.filter((t) => now - t < this.windowMs);
    entry.failures.push(now);
    if (entry.failures.length >= this.maxAttempts) {
      const repeat = entry.blocks > 0 && now - entry.lastBlockAt < 60 * 60 * 1000;
      entry.blocks += 1;
      entry.lastBlockAt = now;
      entry.blockedUntil = now + (repeat ? this.repeatBlockMs : this.firstBlockMs);
      entry.failures = [];
    }
  }

  recordSuccess(key: string): void {
    this.attempts.delete(key);
  }
}
