// A46 — fuzzing do parser de BR Code (fast-check) (baseline v2.9).
//
// O alvo é `decodeBrCode`/`verifyBrCode` (src/brcode.ts): decodificam o
// payload Pix (BR Code, padrão EMV) que chega de fora — QR escaneado ou
// código colado, entrada não confiável. O fuzzer exige que nenhum dos dois
// NUNCA lance exceção: `decodeBrCode` sempre devolve um registro de
// strings e `verifyBrCode` sempre um booleano. O round-trip é verificado:
// um BR Code gerado por `buildBrCode` com entrada válida sempre verifica.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  buildBrCode,
  decodeBrCode,
  verifyBrCode,
  type BrCodeInput,
} from '../src/brcode';

const RUNS = Number(process.env.FUZZ_RUNS ?? 1000);

const txidArb = fc
  .tuple(
    fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'), minLength: 1,
      maxLength: 1, }),
    fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-'), minLength: 0, maxLength: 24 }),
  )
  .map(([first, rest]) => `${first}${rest}`);

// `validateBrCodeInput` rejeita nome/cidade só com espaços em branco
// (trim().length === 0) — o arbitrário só gera caracteres não-brancos.
const nonBlank = (min: number, max: number) =>
  fc.string({
    unit: fc.constantFrom(
      ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    ),
    minLength: min,
    maxLength: max,
  });

const brCodeInputArb: fc.Arbitrary<BrCodeInput> = fc.record({
  pixKey: fc.string({ unit: fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz0123456789@.-'), minLength: 1,
    maxLength: 77, }),
  receiverName: nonBlank(1, 25),
  city: nonBlank(1, 15),
  amountCents: fc.integer({ min: 1, max: 1_000_000_000 }),
  txid: txidArb,
});

describe('fuzz: BR Code', () => {
  it('decodeBrCode/verifyBrCode nunca lançam em string arbitrária', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 500 }), (raw) => {
        const fields = decodeBrCode(raw);
        expect(typeof fields).toBe('object');
        for (const v of Object.values(fields)) expect(typeof v).toBe('string');
        expect(typeof verifyBrCode(raw)).toBe('boolean');
      }),
      { numRuns: RUNS },
    );
  });

  it('round-trip: buildBrCode gera payload que verifica', () => {
    fc.assert(
      fc.property(brCodeInputArb, (input) => {
        const code = buildBrCode(input);
        expect(typeof code).toBe('string');
        expect(verifyBrCode(code)).toBe(true);
        const fields = decodeBrCode(code);
        expect(fields['00']).toBe('01');
        expect(fields['58']).toBe('BR');
      }),
      { numRuns: RUNS },
    );
  });
});
