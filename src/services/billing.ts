/**
 * Cobranças e recorrência.
 *
 * - Frequências: avulsa (sem repetição), semanal (+7 dias), mensal (mesmo dia
 *   do mês seguinte, travado no último dia do mês quando o dia não existe:
 *   31/01 -> 28/02).
 * - A régua tem 4 momentos: 3 dias antes, no vencimento, 3 e 7 dias de atraso.
 *   Todos os disparos acontecem às 08:00 BRT (UTC-3, sem horário de verão
 *   no Brasil desde 2019 => 11:00 UTC).
 */

export type Frequencia = 'avulsa' | 'semanal' | 'mensal';
export type ReminderType = 'antes3d' | 'vencimento' | 'atraso3d' | 'atraso7d';

export const REMINDER_TYPES: ReminderType[] = ['antes3d', 'vencimento', 'atraso3d', 'atraso7d'];

/** "2026-12-06" -> Date em UTC (meia-noite). */
export function parseISODate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** Date -> "YYYY-MM-DD" (UTC). */
export function toISODate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(date: Date, days: number): Date {
  const copy = new Date(date);
  copy.setUTCDate(copy.getUTCDate() + days);
  return copy;
}

/** Próximo vencimento a partir de um vencimento, conforme a frequência. null = avulsa. */
export function nextDueDate(fromISODate: string, frequencia: Frequencia): string | null {
  const from = parseISODate(fromISODate);
  if (frequencia === 'avulsa') return null;
  if (frequencia === 'semanal') return toISODate(addDays(from, 7));
  // Mensal: mesmo dia no mês seguinte; se o mês não tem o dia, usa o último dia.
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth();
  const day = from.getUTCDate();
  const targetMonth = new Date(Date.UTC(year, month + 1, 1));
  const lastDay = new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth() + 1, 0)).getUTCDate();
  return toISODate(new Date(Date.UTC(targetMonth.getUTCFullYear(), targetMonth.getUTCMonth(), Math.min(day, lastDay))));
}

/** 08:00 BRT de um dia (11:00 UTC). Retorna ISO com horário. */
export function at0800BRT(isoDate: string): string {
  const d = parseISODate(isoDate);
  d.setUTCHours(11, 0, 0, 0);
  return d.toISOString();
}

/** Agenda da régua para um vencimento: tipo -> data/hora do disparo (ISO). */
export function reminderSchedule(dueISODate: string): Record<ReminderType, string> {
  const due = parseISODate(dueISODate);
  return {
    antes3d: at0800BRT(toISODate(addDays(due, -3))),
    vencimento: at0800BRT(dueISODate),
    atraso3d: at0800BRT(toISODate(addDays(due, 3))),
    atraso7d: at0800BRT(toISODate(addDays(due, 7))),
  };
}

/** Referência fixa da cobrança usada como txid do BR Code (estático, sem PSP). */
export function chargeTxid(chargeId: string): string {
  return `CPX-${chargeId.replace(/-/g, '').slice(0, 12)}`;
}
