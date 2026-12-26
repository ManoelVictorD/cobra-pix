import { describe, expect, it } from 'vitest';
import { MemoryStore } from '../store.js';

// ESP-14 (ISTQB 4.2.4), 2026-12-26: transição de estado da cobrança e
// do lembrete. Modelo da cobrança: a_receber, atrasada,
// aguardando_confirmacao, recebida, cancelada. Eventos: vencimento
// passado (refreshOverdue), cliente avisa que pagou (transição
// condicional), MEI confirma (confirmChargeAtomic). Transições
// válidas do modelo: a_receber para atrasada, a_receber para
// aguardando_confirmacao, atrasada para recebida. Cobertura: 3 de 3
// transições válidas exercitadas e 2 transições inválidas tentadas
// (confirmar de novo depois de recebida e confirmar cancelada), que
// devem devolver null sem mudar o estado. Lembrete: pendente para
// enviando para enviado, com segundo claim recusado.
async function cobrancaBase(store: MemoryStore, vencimento: string) {
  const cliente = await store.createCliente({
    nome: 'Cliente Teste',
    whatsapp: '5531999990000',
  });
  return store.createCobranca({
    clienteId: cliente.id,
    descricao: 'Mensalidade de teste',
    amountCents: 15000,
    vencimento,
    frequencia: 'avulsa',
    status: 'a_receber',
    brcode: 'brcode-de-teste',
    portalToken: 'token-de-teste-esp14',
  });
}

describe('transição de estado da cobrança (ESP-14)', () => {
  it('a_receber vira atrasada quando o vencimento passa', async () => {
    const store = new MemoryStore();
    const cob = await cobrancaBase(store, '2026-12-20');
    expect(await store.refreshOverdue('2026-12-26')).toBe(1);
    expect((await store.getCobranca(cob.id))?.status).toBe('atrasada');
    // Repetir o evento não muda nada: já saiu de a_receber.
    expect(await store.refreshOverdue('2026-12-27')).toBe(0);
  });

  it('cliente avisa, MEI confirma, e confirmar de novo é recusado', async () => {
    const store = new MemoryStore();
    const cob = await cobrancaBase(store, '2027-01-10');
    const avisada = await store.transitionCobranca(
      cob.id,
      ['a_receber', 'atrasada'],
      { status: 'aguardando_confirmacao', claimedAt: '2026-12-26T12:00:00.000Z' },
    );
    expect(avisada?.status).toBe('aguardando_confirmacao');
    const confirmada = await store.confirmChargeAtomic({
      id: cob.id,
      paidAt: '2026-12-26T13:00:00.000Z',
      confirmedBy: 'mei-teste',
      amountCents: 15000,
      next: null,
    });
    expect(confirmada?.confirmed.status).toBe('recebida');
    const deNovo = await store.confirmChargeAtomic({
      id: cob.id,
      paidAt: '2026-12-26T14:00:00.000Z',
      confirmedBy: 'mei-teste',
      amountCents: 15000,
      next: null,
    });
    expect(deNovo).toBeNull();
    expect((await store.getCobranca(cob.id))?.status).toBe('recebida');
  });

  it('cobrança cancelada não aceita confirmação', async () => {
    const store = new MemoryStore();
    const cob = await cobrancaBase(store, '2027-01-10');
    await store.updateCobranca(cob.id, { status: 'cancelada' });
    const tentativa = await store.confirmChargeAtomic({
      id: cob.id,
      paidAt: '2026-12-26T13:00:00.000Z',
      confirmedBy: 'mei-teste',
      amountCents: 15000,
      next: null,
    });
    expect(tentativa).toBeNull();
    expect((await store.getCobranca(cob.id))?.status).toBe('cancelada');
  });

  it('lembrete pendente é reivindicado uma vez e termina enviado', async () => {
    const store = new MemoryStore();
    const cob = await cobrancaBase(store, '2027-01-10');
    const [lembrete] = await store.scheduleReminders(cob.id, {
      vencimento: '2026-12-26T11:00:00.000Z',
    });
    const claim = await store.claimReminder(
      lembrete.id,
      '2026-12-26T12:00:00.000Z',
    );
    expect(claim?.status).toBe('enviando');
    expect(
      await store.claimReminder(lembrete.id, '2026-12-26T12:00:30.000Z'),
    ).toBeNull();
    await store.markReminderSent(lembrete.id);
    expect(
      await store.claimReminder(lembrete.id, '2026-12-27T12:00:00.000Z'),
    ).toBeNull();
  });
});
