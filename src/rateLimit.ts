/**
 * Rate limiting em memória (janela fixa por chave).
 *
 * Sem dependência externa: o limite é por processo (1 instância por
 * instalação, conforme o modelo do projeto). Em deploy multi-instância,
 * trocar por um limitador distribuído (ex.: Redis) — ver THREAT-MODEL.
 *
 * `check()` retorna 0 quando a requisição é permitida, ou o número de
 * segundos até a janela reabrir (para o header `Retry-After`) quando
 * o limite foi atingido.
 *
 * Auditoria 12/12 (gap 6.1): entradas expiradas são podadas e o mapa tem
 * teto — muitos IPs distintos (IPv6 facilita) não fazem a memória crescer
 * sem limite. Ao estourar o teto, a entrada mais antiga sai.
 */
export class RateLimiter {
  private hits = new Map<string, { count: number; windowStart: number }>();
  private static readonly MAX_ENTRIES = 10_000;

  constructor(
    private readonly max: number,
    private readonly windowMs: number,
  ) {}

  /** Quantidade de chaves rastreadas (testes/observabilidade). */
  get size(): number {
    return this.hits.size;
  }

  private prune(now: number): void {
    for (const [key, entry] of this.hits) {
      if (now - entry.windowStart >= this.windowMs) this.hits.delete(key);
    }
    while (this.hits.size >= RateLimiter.MAX_ENTRIES) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }

  check(key: string, now = Date.now()): number {
    const entry = this.hits.get(key);
    if (!entry || now - entry.windowStart >= this.windowMs) {
      this.prune(now);
      this.hits.set(key, { count: 1, windowStart: now });
      return 0;
    }
    entry.count += 1;
    if (entry.count <= this.max) return 0;
    return Math.max(1, Math.ceil((entry.windowStart + this.windowMs - now) / 1000));
  }
}
