import { describe, it, expect } from 'vitest';
import { buildBrCode, crc16Ccitt, decodeBrCode, verifyBrCode } from '../brcode.js';

const BASE = {
  pixKey: 'meu-mei@email.com',
  receiverName: 'Maria Silva MEI',
  city: 'Belo Horizonte',
  amountCents: 2599,
  txid: 'CPX-abc123',
};

describe('crc16Ccitt', () => {
  it('passa no vetor conhecido "123456789" -> 29B1', () => {
    expect(crc16Ccitt('123456789')).toBe('29B1');
  });
  it('retorna 4 dígitos hex maiúsculos', () => {
    expect(crc16Ccitt('qualquer-coisa')).toMatch(/^[0-9A-F]{4}$/);
  });
});

describe('buildBrCode', () => {
  it('gera payload com os campos EMV do Pix', () => {
    const code = buildBrCode(BASE);
    const fields = decodeBrCode(code);
    expect(fields['00']).toBe('01');
    expect(fields['52']).toBe('0000');
    expect(fields['53']).toBe('986');
    expect(fields['54']).toBe('25.99');
    expect(fields['58']).toBe('BR');
    expect(fields['59']).toBe('Maria Silva MEI');
    expect(fields['60']).toBe('Belo Horizonte');
    expect(fields['26']).toContain('br.gov.bcb.pix');
    expect(fields['26']).toContain('meu-mei@email.com');
    expect(fields['62']).toContain('CPX-abc123');
  });

  it('o CRC16 do payload confere (QR legível)', () => {
    expect(verifyBrCode(buildBrCode(BASE))).toBe(true);
  });

  it('muda o CRC quando o valor muda', () => {
    const a = buildBrCode(BASE);
    const b = buildBrCode({ ...BASE, amountCents: 2600 });
    expect(a).not.toBe(b);
    expect(verifyBrCode(b)).toBe(true);
  });

  it('formata centavos com 2 casas (R$ 100,00 -> 100.00)', () => {
    expect(decodeBrCode(buildBrCode({ ...BASE, amountCents: 10000 }))['54']).toBe('100.00');
  });

  it('trunca nome com mais de 25 caracteres', () => {
    const code = buildBrCode({ ...BASE, receiverName: 'Nome Muito Longo De Empresa MEI Ltda' });
    expect(decodeBrCode(code)['59']!.length).toBe(25);
  });

  it('trunca cidade com mais de 15 caracteres', () => {
    const code = buildBrCode({ ...BASE, city: 'Sao Joao del Rei MG' });
    expect(decodeBrCode(code)['60']!.length).toBe(15);
    expect(verifyBrCode(code)).toBe(true);
  });

  it('trunca nome/cidade por bytes quando há acentos (campo EMV mede bytes)', () => {
    const code = buildBrCode({ ...BASE, city: 'São João del Rei' });
    expect(Buffer.byteLength(decodeBrCode(code)['60']!, 'utf8')).toBeLessThanOrEqual(15);
    expect(verifyBrCode(code)).toBe(true);
  });

  it('rejeita valor zero ou negativo', () => {
    expect(() => buildBrCode({ ...BASE, amountCents: 0 })).toThrow();
    expect(() => buildBrCode({ ...BASE, amountCents: -100 })).toThrow();
  });

  it('rejeita valor não inteiro', () => {
    expect(() => buildBrCode({ ...BASE, amountCents: 25.5 })).toThrow();
  });

  it('rejeita txid inválido', () => {
    expect(() => buildBrCode({ ...BASE, txid: 'com espaços!' })).toThrow();
    expect(() => buildBrCode({ ...BASE, txid: '' })).toThrow();
    expect(() => buildBrCode({ ...BASE, txid: 'a'.repeat(26) })).toThrow();
  });

  it('rejeita chave Pix vazia', () => {
    expect(() => buildBrCode({ ...BASE, pixKey: '' })).toThrow();
  });
});

describe('decodeBrCode — comprimento negativo não trava o parser', () => {
  it("campo com len '-9' encerra a leitura sem loop", () => {
    expect(decodeBrCode('00-9abcdef')).toEqual({});
    expect(decodeBrCode('00020126-9xyz')).toEqual({ '00': '01' });
  });
});
