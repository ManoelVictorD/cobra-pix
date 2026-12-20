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
    <main id="conteudo" tabIndex={-1} className="flex min-h-screen items-center justify-center px-4 py-8">
      <div className="w-full max-w-sm">
        <form onSubmit={submit} className="card overflow-hidden rounded-[2rem]!">
          <div className="h-2 bg-gradient-to-r from-plum-800 via-plum-600 to-coral" aria-hidden="true" />
          <div className="p-8">
            <p className="eyebrow">Para MEI e pequenos negócios</p>
            <h1 className="mt-2 font-display text-3xl font-black tracking-tight text-ink">
              cobra<span className="text-coral-deep">-pix</span>
            </h1>
            <p className="mt-1 text-sm font-medium text-muted">Painel do dono — entre com o e-mail e a senha de admin.</p>
            <label className="field-label mt-6">
              E-mail
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-field"
                placeholder="admin@cobra-pix.local"
              />
            </label>
            <label className="field-label mt-4">
              Senha
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field"
                placeholder="••••••••"
              />
            </label>
            {error && <p className="notice-error mt-4">{error}</p>}
            <button type="submit" className="btn btn-coral mt-6 w-full py-3! text-base!">
              Entrar no balcão
            </button>
            <p className="mt-4 text-center text-xs font-medium text-muted">
              Cobrança sem constrangimento: o lembrete vai sozinho, você só confirma o recebimento.
            </p>
          </div>
        </form>
      </div>
    </main>
  );
}
