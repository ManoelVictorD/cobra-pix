import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, formatBRL, type Cliente } from '../lib/api';

export default function NovaCobrancaPage() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [clienteId, setClienteId] = useState('');
  const [descricao, setDescricao] = useState('');
  const [valor, setValor] = useState('');
  const [vencimento, setVencimento] = useState(new Date().toISOString().slice(0, 10));
  const [frequencia, setFrequencia] = useState('mensal');
  const [error, setError] = useState('');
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
    setError('');
    const cents = valorCentavos();
    if (!Number.isFinite(cents) || cents <= 0) {
      setError('Informe um valor válido, ex.: 99,90');
      return;
    }
    try {
      await api.createCobranca({ clienteId, descricao, amountCents: cents, vencimento, frequencia });
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao criar cobrança');
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <h1 className="text-2xl font-extrabold">Nova cobrança</h1>
      <p className="text-sm text-slate-400">
        O QR Pix é gerado na hora e a régua de lembretes no WhatsApp é agendada automaticamente
        (3 dias antes, no vencimento, 3 e 7 dias de atraso).
      </p>

      <form onSubmit={submit} className="mt-6 rounded-2xl border border-slate-700 bg-[#12233d] p-6">
        <label className="block text-sm font-medium">
          Cliente
          <select required value={clienteId} onChange={(e) => setClienteId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]">
            <option value="">Selecione…</option>
            {clientes.map((c) => (
              <option key={c.id} value={c.id}>{c.nome} — {c.whatsapp}</option>
            ))}
          </select>
        </label>
        <label className="mt-4 block text-sm font-medium">
          Descrição
          <input required value={descricao} onChange={(e) => setDescricao(e.target.value)} placeholder="Mensalidade dezembro"
            className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]" />
        </label>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="text-sm font-medium">
            Valor (R$)
            <input required value={valor} onChange={(e) => setValor(e.target.value)} placeholder="99,90"
              className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]" />
          </label>
          <label className="text-sm font-medium">
            Vencimento
            <input type="date" required value={vencimento} onChange={(e) => setVencimento(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]" />
          </label>
          <label className="text-sm font-medium">
            Frequência
            <select value={frequencia} onChange={(e) => setFrequencia(e.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]">
              <option value="avulsa">Avulsa</option>
              <option value="semanal">Semanal</option>
              <option value="mensal">Mensal</option>
            </select>
          </label>
        </div>
        {valor && Number.isFinite(valorCentavos()) && valorCentavos() > 0 && (
          <p className="mt-3 text-sm text-[#00d4b8]">Valor: {formatBRL(valorCentavos())} {frequencia !== 'avulsa' ? `• repete ${frequencia === 'mensal' ? 'todo mês' : 'toda semana'} após a confirmação` : ''}</p>
        )}
        {error && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <button type="submit" className="mt-6 w-full rounded-lg bg-[#00d4b8] px-4 py-2.5 font-bold text-[#0a1628] hover:brightness-110">
          Criar cobrança e agendar lembretes
        </button>
      </form>
    </div>
  );
}
