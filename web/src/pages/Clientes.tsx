import { useEffect, useState } from 'react';
import { api, type Cliente } from '../lib/api';

export default function ClientesPage() {
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [nome, setNome] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');

  async function load() {
    setClientes(await api.listClientes());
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
      <h1 className="text-2xl font-extrabold">Clientes</h1>
      <p className="text-sm text-slate-400">Nome + WhatsApp de quem paga. A exclusão apaga as cobranças associadas.</p>

      <form onSubmit={submit} className="mt-6 rounded-2xl border border-slate-700 bg-[#12233d] p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <label className="text-sm font-medium">
            Nome
            <input required value={nome} onChange={(e) => setNome(e.target.value)} placeholder="João Silva"
              className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]" />
          </label>
          <label className="text-sm font-medium">
            WhatsApp
            <input required value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="31999999999"
              className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]" />
          </label>
          <label className="text-sm font-medium">
            E-mail (opcional)
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="joao@email.com"
              className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]" />
          </label>
        </div>
        {error && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <button type="submit" className="mt-4 rounded-lg bg-[#00d4b8] px-4 py-2 font-bold text-[#0a1628] hover:brightness-110">
          Adicionar cliente
        </button>
      </form>

      <div className="mt-6 overflow-x-auto rounded-2xl border border-slate-700">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#12233d] text-slate-400">
            <tr><th className="px-4 py-3">Nome</th><th className="px-4 py-3">WhatsApp</th><th className="px-4 py-3">E-mail</th><th className="px-4 py-3"></th></tr>
          </thead>
          <tbody>
            {clientes.map((c) => (
              <tr key={c.id} className="border-t border-slate-800">
                <td className="px-4 py-3 font-semibold">{c.nome}</td>
                <td className="px-4 py-3">{c.whatsapp}</td>
                <td className="px-4 py-3 text-slate-400">{c.email ?? '—'}</td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => void remove(c.id, c.nome)} className="text-sm font-semibold text-red-300 hover:underline">
                    Excluir
                  </button>
                </td>
              </tr>
            ))}
            {clientes.length === 0 && (
              <tr><td colSpan={4} className="px-4 py-8 text-center text-slate-400">Nenhum cliente ainda.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
