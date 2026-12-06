import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatBRL, formatDate, statusLabel, type Cobranca, type Dashboard } from '../lib/api';

const STATUS_STYLE: Record<Cobranca['status'], string> = {
  a_receber: 'bg-sky-500/15 text-sky-300',
  atrasada: 'bg-[#ffb020]/15 text-[#ffb020]',
  recebida: 'bg-[#00d4b8]/15 text-[#00d4b8]',
  cancelada: 'bg-slate-500/15 text-slate-400',
  aguardando_confirmacao: 'bg-amber-500/15 text-amber-300',
};

export default function DashboardPage() {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [cobrancas, setCobrancas] = useState<Cobranca[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  async function load() {
    try {
      setDash(await api.dashboard());
      setCobrancas(await api.listCobrancas());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar');
    }
  }

  useEffect(() => {
    void load();
  }, []);

  async function confirm(id: string) {
    try {
      await api.confirmCobranca(id);
      setNotice('Pagamento confirmado como recebido.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao confirmar');
    }
  }

  async function cancel(id: string) {
    if (!window.confirm('Cancelar esta cobrança? Os lembretes param.')) return;
    try {
      await api.cancelCobranca(id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao cancelar');
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold">Painel</h1>
          <p className="text-sm text-slate-400">A receber, atrasado e recebido — sem perseguir ninguém no WhatsApp.</p>
        </div>
        <div className="flex gap-2">
          <a
            href="/v1/cobrancas.csv"
            className="rounded-lg border border-slate-600 px-4 py-2 text-sm font-semibold hover:border-[#00d4b8]"
          >
            Exportar CSV
          </a>
          <Link to="/cobrancas/nova" className="rounded-lg bg-[#00d4b8] px-4 py-2 text-sm font-bold text-[#0a1628] hover:brightness-110">
            Nova cobrança
          </Link>
        </div>
      </div>

      {error && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
      {notice && <p className="mt-4 rounded-lg bg-[#00d4b8]/10 px-3 py-2 text-sm text-[#00d4b8]">{notice}</p>}

      {dash && (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-2xl border border-slate-700 bg-[#12233d] p-5">
            <p className="text-sm text-slate-400">A receber</p>
            <p className="mt-1 text-2xl font-extrabold">{formatBRL(dash.aReceberCents)}</p>
            <p className="text-sm text-slate-400">{dash.aReceberCount} cobrança(s)</p>
          </div>
          <div className="rounded-2xl border border-[#ffb020]/40 bg-[#12233d] p-5">
            <p className="text-sm text-slate-400">Atrasado</p>
            <p className="mt-1 text-2xl font-extrabold text-[#ffb020]">{formatBRL(dash.atrasadoCents)}</p>
            <p className="text-sm text-slate-400">{dash.atrasadoCount} cobrança(s)</p>
          </div>
          <div className="rounded-2xl border border-[#00d4b8]/40 bg-[#12233d] p-5">
            <p className="text-sm text-slate-400">Recebido neste mês</p>
            <p className="mt-1 text-2xl font-extrabold text-[#00d4b8]">{formatBRL(dash.recebidoMesCents)}</p>
            <p className="text-sm text-slate-400">{dash.recebidoMesCount} cobrança(s)</p>
          </div>
        </div>
      )}

      <h2 className="mt-8 text-lg font-bold">Cobranças</h2>
      <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-700">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-[#12233d] text-slate-400">
            <tr>
              <th className="px-4 py-3">Descrição</th>
              <th className="px-4 py-3">Vencimento</th>
              <th className="px-4 py-3">Valor</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Ações</th>
            </tr>
          </thead>
          <tbody>
            {cobrancas.map((c) => (
              <tr key={c.id} className="border-t border-slate-800">
                <td className="px-4 py-3">{c.descricao}</td>
                <td className="px-4 py-3">{formatDate(c.vencimento)}</td>
                <td className="px-4 py-3 font-semibold">{formatBRL(c.amountCents)}</td>
                <td className="px-4 py-3">
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[c.status]}`}>
                    {statusLabel(c.status)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex gap-2">
                    {(c.status === 'aguardando_confirmacao' || c.status === 'a_receber' || c.status === 'atrasada') && (
                      <button
                        onClick={() => void confirm(c.id)}
                        className="rounded-lg bg-[#00d4b8] px-3 py-1.5 text-xs font-bold text-[#0a1628] hover:brightness-110"
                      >
                        Confirmar recebimento
                      </button>
                    )}
                    <a
                      href={`/p/${c.portalToken}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-600 px-3 py-1.5 text-xs font-semibold hover:border-[#00d4b8]"
                    >
                      Portal
                    </a>
                    {c.status !== 'recebida' && c.status !== 'cancelada' && (
                      <button
                        onClick={() => void cancel(c.id)}
                        className="rounded-lg border border-red-500/50 px-3 py-1.5 text-xs font-semibold text-red-300 hover:bg-red-500/10"
                      >
                        Cancelar
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {cobrancas.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-400">
                  Nenhuma cobrança ainda. Crie a primeira em “Nova cobrança”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
