import { describe, it, expect } from 'vitest';
import { nextDueDate, reminderSchedule, at0800BRT, chargeTxid } from '../services/billing.js';

describe('nextDueDate', () => {
  it('mensal mantém o dia do mês', () => {
    expect(nextDueDate('2026-12-06', 'mensal')).toBe('2027-01-06');
  });

  it('mensal trava no último dia quando o mês não tem o dia (31/01 -> 28/02)', () => {
    expect(nextDueDate('2026-01-31', 'mensal')).toBe('2026-02-28');
  });

  it('mensal de 31/03 vai para 30/04', () => {
    expect(nextDueDate('2026-03-31', 'mensal')).toBe('2026-04-30');
  });

  it('mensal de dezembro vai para janeiro do ano seguinte', () => {
    expect(nextDueDate('2026-12-15', 'mensal')).toBe('2027-01-15');
  });

  it('semanal soma 7 dias', () => {
    expect(nextDueDate('2026-12-06', 'semanal')).toBe('2026-12-13');
  });

  it('avulsa não tem próximo vencimento', () => {
    expect(nextDueDate('2026-12-06', 'avulsa')).toBeNull();
  });
});

describe('reminderSchedule', () => {
  it('agenda os 4 momentos da régua', () => {
    const schedule = reminderSchedule('2026-12-10');
    expect(Object.keys(schedule).sort()).toEqual(['antes3d', 'atraso3d', 'atraso7d', 'vencimento']);
    expect(schedule.antes3d.startsWith('2026-12-07')).toBe(true);
    expect(schedule.vencimento.startsWith('2026-12-10')).toBe(true);
    expect(schedule.atraso3d.startsWith('2026-12-13')).toBe(true);
    expect(schedule.atraso7d.startsWith('2026-12-17')).toBe(true);
  });

  it('todos os disparos são às 08:00 BRT (11:00 UTC)', () => {
    const schedule = reminderSchedule('2026-12-10');
    for (const iso of Object.values(schedule)) {
      expect(iso.endsWith('T11:00:00.000Z')).toBe(true);
    }
  });

  it('at0800BRT devolve 11:00 UTC do dia', () => {
    expect(at0800BRT('2026-12-10')).toBe('2026-12-10T11:00:00.000Z');
  });
});

describe('chargeTxid', () => {
  it('gera txid com prefixo CPX e só caracteres válidos', () => {
    const txid = chargeTxid('550e8400-e29b-41d4-a716-446655440000');
    expect(txid).toMatch(/^CPX-[a-z0-9]{1,12}$/);
    expect(txid.length).toBeLessThanOrEqual(25);
  });
});
