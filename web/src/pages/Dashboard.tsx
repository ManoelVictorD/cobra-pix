import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, formatBRL, formatDate, statusLabel, type Cobranca, type Dashboard } from '../lib/api';

const STATUS_STYLE: Record<Cobranca['status'], string> = {
  a_receber: 'badge badge-receber',
  atrasada: 'badge badge-atrasada',
  recebida: 'badge badge-recebida',
  cancelada: 'badge badge-cancelada',
  aguardando_confirmacao: 'badge badge-aguardando',
};

export default function DashboardPage() {
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [cobrancas, setCobrancas] = useState<Cobranca[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [carregando, setCarregando] = useState(true);

  async function load() {
    setCarregando(true);
    try {
      setDash(await api.dashboard());
      setCobrancas(await api.listCobrancas());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao carregar');
    } finally {
      setCarregando(false);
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

  async function openPortal(id: string) {
    // O token não fica guardado em claro: abrir o portal rotaciona o link
    // (o anterior deixa de funcionar) e abre o novo.
    try {
      const { portalUrl } = await api.rotatePortalToken(id);
      window.open(portalUrl, '_blank', 'noopener,noreferrer');
      setNotice('Link do portal gerado (o link anterior foi revogado).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao gerar link do portal');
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
          <p className="eyebrow">Seu balcão de cobranças</p>
          <h1 className="mt-1 font-display text-3xl font-black text-ink">Painel</h1>
          <p className="mt-1 text-sm font-medium text-muted">A receber, atrasado e recebido — sem perseguir ninguém no WhatsApp.</p>
        </div>
        <div className="flex gap-2">
          <a href="/v1/cobrancas.csv" className="btn btn-outline">
            Exportar CSV
          </a>
          <Link to="/cobrancas/nova" className="btn btn-coral">
            + Nova cobrança
          </Link>
        </div>
      </div>

      {carregando && (
        <div data-estado="carregando" role="status" aria-busy="true" className="card mt-6 p-6 text-center font-semibold text-muted">
          Carregando o balcão de cobranças…
        </div>
      )}
      {error && <p className="notice-error mt-4" role="alert">{error}</p>}
      {notice && <p className="notice-ok mt-4">{notice}</p>}

      {dash && (
        <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="card p-5">
            <p className="text-sm font-bold text-muted">A receber</p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-tight text-plum-800">{formatBRL(dash.aReceberCents)}</p>
            <p className="mt-1 text-sm font-medium text-muted">{dash.aReceberCount} cobrança(s)</p>
          </div>
          <div className="card border-coral/60! p-5">
            <p className="text-sm font-bold text-muted">Atrasado</p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-tight text-coral-ink">{formatBRL(dash.atrasadoCents)}</p>
            <p className="mt-1 text-sm font-medium text-muted">{dash.atrasadoCount} cobrança(s)</p>
          </div>
          <div className="card-lilac p-5">
            <p className="text-sm font-bold text-plum-700">Recebido neste mês</p>
            <p className="mt-1 font-mono text-3xl font-bold tracking-tight text-plum-800">{formatBRL(dash.recebidoMesCents)}</p>
            <p className="mt-1 text-sm font-medium text-plum-700">{dash.recebidoMesCount} cobrança(s)</p>
          </div>
        </div>
      )}

      <h2 className="mt-10 font-display text-xl font-black text-ink">Cobranças</h2>
      <div className="card mt-3 overflow-x-auto rounded-3xl!">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-lilac text-plum-800">
            <tr>
              <th className="px-4 py-3 font-display font-extrabold">Descrição</th>
              <th className="px-4 py-3 font-display font-extrabold">Vencimento</th>
              <th className="px-4 py-3 font-display font-extrabold">Valor</th>
              <th className="px-4 py-3 font-display font-extrabold">Status</th>
              <th className="px-4 py-3 font-display font-extrabold">Ações</th>
            </tr>
          </thead>
          <tbody>
            {cobrancas.map((c) => (
              <tr key={c.id} className="border-t border-plum-100">
                <td className="px-4 py-3 font-semibold text-ink">{c.descricao}</td>
                <td className="px-4 py-3 text-muted">{formatDate(c.vencimento)}</td>
                <td className="px-4 py-3 font-mono font-bold text-plum-800">{formatBRL(c.amountCents)}</td>
                <td className="px-4 py-3">
                  <span className={STATUS_STYLE[c.status]}>
                    {statusLabel(c.status)}
                  </span>
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-2">
                    {(c.status === 'aguardando_confirmacao' || c.status === 'a_receber' || c.status === 'atrasada') && (
                      <button
                        onClick={() => void confirm(c.id)}
                        className="btn btn-coral px-3! py-1.5! text-xs!"
                      >
                        Confirmar recebimento
                      </button>
                    )}
                    <button
                      onClick={() => void openPortal(c.id)}
                      className="btn btn-outline px-3! py-1.5! text-xs!"
                      title="Gera um link novo do portal e revoga o anterior"
                    >
                      Portal
                    </button>
                    {c.status !== 'recebida' && c.status !== 'cancelada' && (
                      <button
                        onClick={() => void cancel(c.id)}
                        className="btn btn-ghost-danger px-3! py-1.5! text-xs!"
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
                <td colSpan={5} className="px-4 py-10 text-center font-medium text-muted">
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
