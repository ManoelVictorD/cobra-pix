import { useEffect, useState } from 'react';
import { api, type Cliente } from '../lib/api';

function initials(nome: string) {
  const parts = nome.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? '?';
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : '';
  return (first + last).toUpperCase();
}

export default function ClientesPage() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [nome, setNome] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [carregando, setCarregando] = useState(true);

  async function load() {
    setCarregando(true);
    try {
      setClientes(await api.listClientes());
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void load().catch((err: unknown) => setError(err instanceof Error ? err.message : 'Erro ao carregar'));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.createCliente({ nome, whatsapp, email: email || undefined });
      setNome('');
      setWhatsapp('');
      setEmail('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao salvar');
    }
  }

  async function remove(id: string, nomeCliente: string) {
    if (!window.confirm(`Excluir ${nomeCliente}? As cobranças dele(a) serão apagadas junto.`)) return;
    await api.deleteCliente(id);
    await load();
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <p className="eyebrow">Quem paga você</p>
      <h1 className="mt-1 font-display text-3xl font-black text-ink">Clientes</h1>
      <p className="mt-1 text-sm font-medium text-muted">Nome + WhatsApp de quem paga. A exclusão apaga as cobranças associadas.</p>

      <form onSubmit={submit} className="card mt-6 p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="field-label">
            Nome
            <input required value={nome} onChange={(e) => setNome(e.target.value)} placeholder="João Silva"
              className="input-field" />
          </label>
          <label className="field-label">
            WhatsApp
            <input required value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="31999999999"
              className="input-field font-mono" />
          </label>
          <label className="field-label">
            E-mail (opcional)
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="joao@email.com"
              className="input-field" />
          </label>
        </div>
        {carregando && <p data-estado="carregando" role="status" aria-busy="true" className="mt-4 font-semibold text-muted">Carregando clientes…</p>}
        {error && <p className="notice-error mt-4" role="alert">{error}</p>}
        <button type="submit" className="btn btn-plum mt-5">
          Adicionar cliente
        </button>
      </form>

      <div className="card mt-6 overflow-x-auto rounded-3xl!">
        <table className="w-full text-left text-sm">
          <thead className="bg-lilac text-plum-800">
            <tr>
              <th className="px-4 py-3 font-display font-extrabold">Nome</th>
              <th className="px-4 py-3 font-display font-extrabold">WhatsApp</th>
              <th className="px-4 py-3 font-display font-extrabold">E-mail</th>
              <th className="px-4 py-3"></th>
            </tr>
          </thead>
          <tbody>
            {clientes.map((c) => (
              <tr key={c.id} className="border-t border-plum-100">
                <td className="px-4 py-3">
                  <span className="flex items-center gap-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-lilac font-display text-xs font-black text-plum-800" aria-hidden="true">
                      {initials(c.nome)}
                    </span>
                    <span className="font-bold text-ink">{c.nome}</span>
                  </span>
                </td>
                <td className="px-4 py-3 font-mono text-sm text-plum-800">{c.whatsapp}</td>
                <td className="px-4 py-3 text-muted">{c.email ?? '-'}</td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => void remove(c.id, c.nome)} className="text-sm font-bold text-coral-ink hover:underline">
                    Excluir
                  </button>
                </td>
              </tr>
            ))}
            {clientes.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-10 text-center font-medium text-muted">Nenhum cliente ainda.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
