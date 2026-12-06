import { describe, it, expect } from 'vitest';
import { LoginRateLimiter } from '../auth.js';
import { RateLimiter } from '../rateLimit.js';

describe('RateLimiter (API/portal)', () => {
  it('permite até o máximo e depois retorna Retry-After em segundos', () => {
    const limiter = new RateLimiter(2, 60_000);
    expect(limiter.check('127.0.0.1', 1000)).toBe(0);
    expect(limiter.check('127.0.0.1', 1000)).toBe(0);
    const retryAfter = limiter.check('127.0.0.1', 1000);
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(60);
    // Outra chave não é afetada.
    expect(limiter.check('10.0.0.1', 1000)).toBe(0);
    // Após a janela, permite de novo.
    expect(limiter.check('127.0.0.1', 1000 + 60_000)).toBe(0);
  });
});

describe('LoginRateLimiter (bloqueio progressivo)', () => {
  it('5 falhas -> bloqueio de 15 min; reincidência na mesma hora -> 60 min', () => {
    const limiter = new LoginRateLimiter();
    const key = '127.0.0.1:alguem@exemplo.com';
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) {
      expect(limiter.check(key, t0)).toBe(true);
      limiter.recordFailure(key, t0);
    }
    expect(limiter.check(key, t0)).toBe(false);
    expect(limiter.retryAfterSeconds(key, t0)).toBe(15 * 60);
    // Após 15 min, liberado; nova sequência de 5 falhas dentro da hora -> 60 min.
    const t1 = t0 + 15 * 60 * 1000;
    expect(limiter.check(key, t1)).toBe(true);
    for (let i = 0; i < 5; i++) limiter.recordFailure(key, t1);
    expect(limiter.check(key, t1)).toBe(false);
    expect(limiter.retryAfterSeconds(key, t1)).toBe(60 * 60);
    // Sucesso limpa o contador.
    limiter.recordSuccess(key);
    expect(limiter.check(key, t1)).toBe(true);
  });
});
