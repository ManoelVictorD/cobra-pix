import { describe, it, expect } from 'vitest';
import { formatBRL, parseBRLToCents, formatDateBR } from '../money.js';

describe('formatBRL', () => {
  const plain = (cents: number) => formatBRL(cents).replace(/\u00A0/g, ' ');

  it('formata centavos em reais pt-BR', () => {
    expect(plain(2599)).toBe('R$ 25,99');
    expect(plain(10000)).toBe('R$ 100,00');
    expect(plain(0)).toBe('R$ 0,00');
    expect(plain(5)).toBe('R$ 0,05');
  });

  it('rejeita valores não inteiros ou negativos', () => {
    expect(() => formatBRL(-1)).toThrow();
    expect(() => formatBRL(10.5)).toThrow();
  });
});

describe('parseBRLToCents', () => {
  it('converte texto pt-BR para centavos', () => {
    expect(parseBRLToCents('25,99')).toBe(2599);
    expect(parseBRLToCents('R$ 1.234,56')).toBe(123456);
    expect(parseBRLToCents('100')).toBe(10000);
  });

  it('rejeita texto inválido', () => {
    expect(() => parseBRLToCents('abc')).toThrow();
    expect(() => parseBRLToCents('-5')).toThrow();
  });
});

describe('formatDateBR', () => {
  it('converte YYYY-MM-DD para DD/MM/YYYY', () => {
    expect(formatDateBR('2026-12-06')).toBe('06/12/2026');
  });

  it('rejeita data inválida', () => {
    expect(() => formatDateBR('06/12/2026')).toThrow();
  });
});
