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
  // Regex estrita pt-BR (gap 6.5): "" e "R$" valiam 0 (Number("") === 0),
  // "1e3" e "0x10" eram aceitos como dinheiro. Formato: [R$] 1.234,56.
  const match = /^\s*(?:R\$\s*)?(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?\s*$/.exec(value);
  if (!match) throw new Error(`Valor inválido: ${value}`);
  const reais = Number(match[1]!.replace(/\./g, ''));
  const centavos = Number((match[2] ?? '0').padEnd(2, '0'));
  return reais * 100 + centavos;
}

/** Data YYYY-MM-DD -> "06/12/2026". */
export function formatDateBR(isoDate: string): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!y || !m || !d) throw new Error(`Data inválida: ${isoDate}`);
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`;
}
