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
  private static readonly MAX_SESSIONS = 1_000;

  /** Quantidade de sessões vivas (testes/observabilidade). */
  get size(): number {
    return this.sessions.size;
  }

  private prune(now: number): void {
    // Gap 6.1: sessão expirada sai mesmo sem ser apresentada de novo;
    // teto de sessões com remoção da mais antiga.
    for (const [token, session] of this.sessions) {
      if (session.expiresAt < now) this.sessions.delete(token);
    }
    while (this.sessions.size >= SessionStore.MAX_SESSIONS) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
  }

  create(email: string): { token: string; session: Session } {
    this.prune(Date.now());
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

/**
 * Hash Argon2id descartável (sal/hash zerados, parâmetros padrão) usado
 * para gastar o MESMO tempo de verificação quando o e-mail não é o do
 * admin ou não há hash configurado — sem ele, o tempo de resposta
 * denunciava se o e-mail existia (gap 6.4, enumeração por timing).
 */
export const DUMMY_PASSWORD_HASH =
  '$argon2id$v=19$m=65536,t=3,p=4$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

export async function verifyAdminPassword(hash: string, password: string): Promise<boolean> {
  try {
    const ok = await argon2.verify(hash || DUMMY_PASSWORD_HASH, password);
    return Boolean(hash) && ok;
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

  /** Quantidade de chaves rastreadas (testes/observabilidade). */
  get size(): number {
    return this.attempts.size;
  }

  /**
   * Poda oportunista (gap 6.1): entrada sem bloqueio vigente, sem falha
   * na janela e sem bloqueio na última hora é esquecida — 1 falha por
   * e-mail inventado não fica para sempre. Teto com remoção da mais antiga.
   */
  private prune(now: number, evict = true): void {
    for (const [key, entry] of this.attempts) {
      const idle =
        now >= entry.blockedUntil &&
        entry.failures.every((t) => now - t >= this.windowMs) &&
        now - entry.lastBlockAt >= 60 * 60 * 1000;
      if (idle) this.attempts.delete(key);
    }
    // Teto: NUNCA evictar entrada com bloqueio vigente (flood de chaves
    // inventadas desbloqueava o atacante — auditoria 13/12). Entre as
    // demais, sai a de menos falhas (a mais antiga no empate), para uma
    // entrada a 1 falha do bloqueio não cair antes de chaves de flood.
    while (evict && this.attempts.size >= 10_000) {
      let victim: string | undefined;
      let victimFailures = Number.POSITIVE_INFINITY;
      for (const [key, entry] of this.attempts) {
        if (now < entry.blockedUntil) continue;
        if (entry.failures.length < victimFailures) {
          victim = key;
          victimFailures = entry.failures.length;
          if (victimFailures === 0) break;
        }
      }
      if (victim === undefined) break; // tudo bloqueado: fail-closed no check()
      this.attempts.delete(victim);
    }
  }

  /** Retorna true se a tentativa é permitida; false se bloqueada. */
  check(key: string, now = Date.now()): boolean {
    const entry = this.attempts.get(key);
    if (!entry) {
      // Fail-closed: mapa cheio de entradas não-podáveis recusa chave nova
      // em vez de evictar um bloqueio vigente para abrir espaço.
      this.prune(now, false); // só poda ociosas; não evicta para abrir vaga
      return this.attempts.size < 10_000;
    }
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
    this.prune(now);
    let entry = this.attempts.get(key);
    if (!entry) {
      if (this.attempts.size >= 10_000) return; // cheio de bloqueios: check() já recusa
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
