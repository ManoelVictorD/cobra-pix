/**
 * Dinheiro em centavos inteiros — nunca float para R$.
 * Toda formatação de valor para o usuário passa por aqui.
 */

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

/** 2599 -> "R$ 25,99". Aceita apenas inteiro >= 0. */
export function formatBRL(cents: number): string {
  if (!Number.isInteger(cents) || cents < 0) {
    throw new Error('Valor em centavos deve ser um inteiro >= 0');
  }
  return BRL.format(cents / 100);
}

/** "25,99" / "R$ 25,99" / 25.99 -> 2599. Lança erro se inválido. */
export function parseBRLToCents(value: string | number): number {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) throw new Error('Valor inválido');
    return Math.round(value * 100);
  }
  const cleaned = value
    .replace(/[R$\s]/g, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) throw new Error(`Valor inválido: ${value}`);
  return Math.round(num * 100);
}

/** Data YYYY-MM-DD -> "06/12/2026". */
export function formatDateBR(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Data inválida: ${isoDate}`);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
