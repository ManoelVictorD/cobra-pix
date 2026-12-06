import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatBRL, type Cliente } from '../lib/api';

const REGUA = [
  { quando: '3 dias antes', oQue: 'Um lembrete gentil, para ninguém ser pego de surpresa.' },
  { quando: 'No vencimento', oQue: 'O lembrete do dia, com o link de pagamento.' },
  { quando: '3 dias de atraso', oQue: 'Um toque educado, sem constrangimento.' },
  { quando: '7 dias de atraso', oQue: 'O último lembrete — firme, mas sempre respeitoso.', ultimo: true },
];

export default function NovaCobrancaPage() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteId, setClienteId] = useState('');
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [vencimento, setVencimento] = useState(new Date().toISOString().slice(0, 10));
  const [frequencia, setFrequencia] = useState('mensal');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    void api.listClientes().then(setClientes).catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro'));
  }, []);

  function valorCentavos(): number {
    const cleaned = valor.replace(/[R$\s]/g, '').replace(/\./g, '').replace(',', '.');
    return Math.round(Number(cleaned) * 100);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setError('');
    const cents = valorCentavos();
    if (!Number.isFinite(cents) || cents <= 0) {
      setError('Informe um valor válido, ex.: 99,90');
      return;
    }
    setSubmitting(true);
    try {
      await api.createCobranca({ clienteId, descricao, amountCents: cents, vencimento, frequencia });
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar cobrança');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <p className="eyebrow">Cobrar sem constranger</p>
      <h1 className="mt-1 font-display text-3xl font-black text-ink">Nova cobrança</h1>
      <p className="mt-1 text-sm font-medium text-muted">
        O QR Pix é gerado na hora e a régua de lembretes no WhatsApp é agendada automaticamente.
      </p>

      <form onSubmit={submit} className="card mt-6 p-6">
        <label className="field-label">
          Cliente
          <select required value={clienteId} onChange={(e) => setClienteId(e.target.value)}
            className="input-field">
            <option value="">Selecione…</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>{c.nome} — {c.whatsapp}</option>
            ))}
          </select>
        </label>
        <label className="field-label mt-4">
          Descrição
          <input required value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Mensalidade dezembro"
            className="input-field" />
        </label>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="field-label">
            Valor (R$)
            <input required value={valor} onChange={(e) => setValor(e.target.value)} placeholder="99,90"
              className="input-field font-mono" />
          </label>
          <label className="field-label">
            Vencimento
            <input type="date" required value={vencimento} onChange={(e) => setVencimento(e.target.value)}
              className="input-field" />
          </label>
          <label className="field-label">
            Frequência
            <select value={frequencia} onChange={(e) => setFrequencia(e.target.value)}
              className="input-field">
              <option value="avulsa">Avulsa</option>
              <option value="semanal">Semanal</option>
              <option value="mensal">Mensal</option>
            </select>
          </label>
        </div>
        {valor && Number.isFinite(valorCentavos()) && valorCentavos() > 0 && (
          <p className="mt-4 rounded-xl bg-lilac px-3 py-2 text-sm font-bold text-plum-800">
            Valor: <span className="font-mono">{formatBRL(valorCentavos())}</span>
            {frequencia !== 'avulsa' ? ` • repete ${frequencia === 'mensal' ? 'todo mês' : 'toda semana'} após a confirmação` : ''}
          </p>
        )}
        {error && <p className="notice-error mt-4">{error}</p>}
        <button type="submit" disabled={submitting} className="btn btn-coral mt-6 w-full py-3! text-base!">
          {submitting ? 'Criando cobrança…' : 'Criar cobrança e agendar lembretes'}
        </button>
      </form>

      <section className="card-lilac mt-6 p-6" aria-label="Régua de lembretes no WhatsApp">
        <h2 className="font-display text-lg font-black text-ink">A régua de lembretes</h2>
        <p className="mt-1 text-sm font-medium text-plum-700/90">
          Quatro toques automáticos no WhatsApp — você não precisa lembrar de cobrar ninguém.
        </p>
        <ol className="timeline mt-5">
          {REGUA.map((passo) => (
            <li key={passo.quando} className={passo.ultimo ? 'timeline-coral' : undefined}>
              <p className="font-display text-sm font-extrabold text-ink">{passo.quando}</p>
              <p className="text-sm font-medium text-plum-700/90">{passo.oQue}</p>
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
