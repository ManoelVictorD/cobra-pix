import { describe, it, expect } from 'vitest';
import { MemoryStore } from '../store.js';
import { reminderSchedule } from '../services/billing.js';
import { buildReminderMessage } from '../services/reminders.js';
import { runReminderSweep } from '../jobs/reminderJob.js';
import type { WhatsAppProvider } from '../services/whatsapp/provider.js';

class FakeProvider implements WhatsAppProvider {
  readonly kind = 'fake';
  sent: { to: string; text: string }[] = [];
  fail = false;

  async send(to: string, text: string): Promise<void> {
    if (this.fail) throw new Error('provedor fora do ar (simulado)');
    this.sent.push({ to, text });
  }
}

async function seedCharge(store: MemoryStore, vencimento: string) {
  const cliente = await store.createCliente({ nome: 'João Cliente', whatsapp: '31999999999' });
  const cobranca = await store.createCobranca({
    clienteId: cliente.id,
    descricao: 'Mensalidade dezembro',
    amountCents: 9990,
    vencimento,
    frequencia: 'mensal',
    status: 'a_receber',
    brcode: '000201010212...',
    portalToken: 'token-secreto-123',
  });
  await store.scheduleReminders(cobranca.id, reminderSchedule(vencimento));
  return { cliente, cobranca };
}

describe('buildReminderMessage', () => {
  it('monta a mensagem com valor, vencimento e link do portal', () => {
    const text = buildReminderMessage({
      clienteNome: 'João',
      descricao: 'Mensalidade dezembro',
      amountCents: 9990,
      dueISODate: '2026-12-10',
      portalUrl: 'http://localhost:3000/p/abc123',
      tipo: 'antes3d',
    });
    expect(text).toContain('João');
    expect(text.replace(/\u00A0/g, ' ')).toContain('R$ 99,90');
    expect(text).toContain('10/12/2026');
    expect(text).toContain('http://localhost:3000/p/abc123');
    expect(text).toContain('3 dias');
  });

  it('muda o cabeçalho conforme o momento da régua', () => {
    const base = {
      clienteNome: 'João', descricao: 'X', amountCents: 100,
      dueISODate: '2026-12-10', portalUrl: 'http://x/p/1',
    };
    expect(buildReminderMessage({ ...base, tipo: 'vencimento' })).toContain('Hoje é o vencimento');
    expect(buildReminderMessage({ ...base, tipo: 'atraso7d' })).toContain('7 dias');
  });
});

describe('régua — runReminderSweep', () => {
  it('envia só os lembretes devidos (antes3d + vencimento) e não os futuros', async () => {
    const store = new MemoryStore();
    const provider = new FakeProvider();
    await seedCharge(store, '2026-12-06');
    const now = new Date('2026-12-06T11:00:00.000Z'); // 08:00 BRT do vencimento
    const result = await runReminderSweep(store, provider, now, 'http://localhost:3000');
    expect(result.due).toBe(2);
    expect(result.sent).toBe(2);
    expect(provider.sent).toHaveLength(2);
    expect(provider.sent[0]!.to).toBe('31999999999');
  });

  it('não duplica: segundo sweep não reenvia os já enviados', async () => {
    const store = new MemoryStore();
    const provider = new FakeProvider();
    await seedCharge(store, '2026-12-06');
    const now = new Date('2026-12-06T11:00:00.000Z');
    await runReminderSweep(store, provider, now, 'http://localhost:3000');
    const second = await runReminderSweep(store, provider, now, 'http://localhost:3000');
    expect(second.sent).toBe(0);
    expect(second.due).toBe(0);
    expect(provider.sent).toHaveLength(2);
  });

  it('dispara os 4 momentos quando o tempo passa (simulação dia a dia)', async () => {
    const store = new MemoryStore();
    const provider = new FakeProvider();
    await seedCharge(store, '2026-12-10');
    const days = ['2026-12-07T11:00:00.000Z', '2026-12-10T11:00:00.000Z', '2026-12-13T11:00:00.000Z', '2026-12-17T11:00:00.000Z'];
    let total = 0;
    for (const day of days) {
      const r = await runReminderSweep(store, provider, new Date(day), 'http://localhost:3000');
      total += r.sent;
    }
    expect(total).toBe(4);
    expect(provider.sent).toHaveLength(4);
  });

  it('não envia lembrete de cobrança já recebida (pula e descarta)', async () => {
    const store = new MemoryStore();
    const provider = new FakeProvider();
    const { cobranca } = await seedCharge(store, '2026-12-06');
    await store.updateCobranca(cobranca.id, { status: 'recebida', paidAt: new Date().toISOString() });
    const result = await runReminderSweep(store, provider, new Date('2026-12-06T11:00:00.000Z'), 'http://localhost:3000');
    expect(result.sent).toBe(0);
    expect(result.skipped).toBe(2);
  });

  it('falha não perde o disparo: tenta de novo no próximo sweep', async () => {
    const store = new MemoryStore();
    const provider = new FakeProvider();
    provider.fail = true;
    await seedCharge(store, '2026-12-06');
    const now = new Date('2026-12-06T11:00:00.000Z');
    const first = await runReminderSweep(store, provider, now, 'http://localhost:3000');
    expect(first.failed).toBe(2);
    expect(first.sent).toBe(0);
    provider.fail = false;
    // Backoff (14/12): retry só depois da espera — avança 10 minutos.
    const second = await runReminderSweep(
      store, provider, new Date(now.getTime() + 10 * 60_000), 'http://localhost:3000',
    );
    expect(second.sent).toBe(2);
    expect(provider.sent).toHaveLength(2);
  });

  it('agendar a régua duas vezes não duplica lembretes', async () => {
    const store = new MemoryStore();
    const { cobranca } = await seedCharge(store, '2026-12-06');
    const again = await store.scheduleReminders(cobranca.id, reminderSchedule('2026-12-06'));
    expect(again).toHaveLength(0);
  });

  it('marca cobrança vencida como atrasada antes de disparar', async () => {
    const store = new MemoryStore();
    const provider = new FakeProvider();
    const { cobranca } = await seedCharge(store, '2026-12-05');
    await runReminderSweep(store, provider, new Date('2026-12-06T11:00:00.000Z'), 'http://localhost:3000');
    const updated = await store.getCobranca(cobranca.id);
    expect(updated!.status).toBe('atrasada');
  });
});
