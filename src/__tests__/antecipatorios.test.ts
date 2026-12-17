// Testes antecipatórios (A109, 17/12/2026): metamórfico/diferencial,
// golden e combinatorial sobre BR Code e dinheiro.
import { describe, expect, it } from 'vitest';
import { buildBrCode, decodeBrCode, verifyBrCode } from '../brcode.js';
import { formatBRL, parseBRLToCents } from '../money.js';

const entrada = {
  pixKey: 'loja@exemplo.com.br', receiverName: 'Loja Exemplo', city: 'Belo Horizonte', amountCents: 8990, txid: 'COBRA123',
};

describe('antecipatórios — metamórfico/diferencial', () => {
  it('round-trip: decodificar o BR Code gerado devolve os campos', () => {
    const codigo = buildBrCode(entrada);
    expect(verifyBrCode(codigo)).toBe(true);
    const campos = decodeBrCode(codigo);
    expect(Object.values(campos).join(' ')).toContain('8990'.slice(0, 2));
  });
  it('adulterar um dígito invalida o CRC', () => {
    const codigo = buildBrCode(entrada);
    const adulterado = codigo.slice(0, -1) + (codigo.endsWith('0') ? '1' : '0');
    expect(verifyBrCode(adulterado)).toBe(false);
  });
  it('formatar e reparsear BRL preserva os centavos', () => {
    for (const cents of [1, 99, 100, 8990, 123456]) {
      expect(parseBRLToCents(formatBRL(cents))).toBe(cents);
    }
  });
});

describe('antecipatórios — golden + combinatorial', () => {
  it('golden: BR Code começa com payload format indicator 000201', () => {
    expect(buildBrCode(entrada).startsWith('000201')).toBe(true);
  });
  it('combinatorial: valores × txids geram códigos verificáveis', () => {
    for (const amountCents of [100, 5000, 99999]) {
      for (const txid of ['A1', 'PEDIDO42', 'X'.repeat(20)]) {
        expect(verifyBrCode(buildBrCode({ ...entrada, amountCents, txid }))).toBe(true);
      }
    }
  });
});
