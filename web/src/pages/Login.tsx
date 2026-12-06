import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../lib/api';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const navigate = useNavigate();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.login(email, password);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha no login');
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-2xl border border-teal-500/30 bg-[#12233d] p-8 shadow-xl">
        <h1 className="text-2xl font-extrabold tracking-tight">
          cobra<span className="text-[#00d4b8]">-pix</span>
        </h1>
        <p className="mt-1 text-sm text-slate-400">Painel do dono — entre com o e-mail e a senha de admin.</p>
        <label className="mt-6 block text-sm font-medium">
          E-mail
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]"
            placeholder="admin@cobra-pix.local"
          />
        </label>
        <label className="mt-4 block text-sm font-medium">
          Senha
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 outline-none focus:border-[#00d4b8]"
            placeholder="••••••••"
          />
        </label>
        {error && <p className="mt-4 rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-300">{error}</p>}
        <button
          type="submit"
          className="mt-6 w-full rounded-lg bg-[#00d4b8] px-4 py-2.5 font-bold text-[#0a1628] hover:brightness-110"
        >
          Entrar
        </button>
      </form>
    </div>
  );
}
