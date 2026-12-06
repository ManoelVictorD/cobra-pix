import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { portalApi, formatBRL, formatDate } from '../lib/api';

export default function PortalPage() {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<Awaited<ReturnType<typeof portalApi.get>> | null>(null);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const [claimed, setClaimed] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!token) return;
    void portalApi
      .get(token)
      .then(setData)
      .catch(() => setError('Cobrança não encontrada. Confira o link recebido no WhatsApp.'));
  }, [token]);

  async function claim() {
    if (!token) return;
    try {
      await portalApi.claimPaid(token, receipt || undefined);
      setClaimed(true);
      const fresh = await portalApi.get(token);
      setData(fresh);
    } catch {
      setError('Não foi possível avisar o pagamento. Tente novamente.');
    }
  }

  async function copyCode() {
    if (!data) return;
    await navigator.clipboard.writeText(data.brcode);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="max-w-sm rounded-2xl border border-red-500/40 bg-[#12233d] p-6 text-center text-red-200">{error}</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="text-slate-400">Carregando sua cobrança…</p>
      </div>
    );
  }

  const paid = data.status === 'recebida' || data.status === 'aguardando_confirmacao';

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-4 py-8">
      <div className="w-full rounded-2xl border border-teal-500/30 bg-[#12233d] p-6 shadow-xl">
        <p className="text-center text-sm font-semibold tracking-widest text-[#00d4b8]">COBRANÇA PIX</p>
        <h1 className="mt-2 text-center text-xl font-extrabold">{data.descricao}</h1>
        <p className="mt-1 text-center text-sm text-slate-400">
          Olá, {data.clienteNome} — vencimento {formatDate(data.vencimento)}
        </p>
        <p className="mt-4 text-center text-3xl font-extrabold">{formatBRL(data.amountCents)}</p>

        {!paid && (
          <>
            <img
              src={`/p/${token}/qr`}
              alt="QR Code Pix da cobrança"
              className="mx-auto mt-5 w-56 rounded-xl bg-white p-2"
            />
            <button
              onClick={() => void copyCode()}
              className="mt-4 w-full rounded-lg border border-slate-600 px-4 py-2.5 text-sm font-semibold hover:border-[#00d4b8]"
            >
              {copied ? 'Código Pix copiado!' : 'Copiar código Pix'}
            </button>
            <p className="mt-3 break-all rounded-lg bg-[#0a1628] p-3 font-mono text-[11px] text-slate-400">{data.brcode}</p>

            <div className="mt-5">
              <label className="text-sm font-medium">
                Comprovante (opcional — texto ou link)
                <input
                  value={receipt}
                  onChange={(e) => setReceipt(e.target.value)}
                  placeholder="Ex.: link do comprovante"
                  className="mt-1 w-full rounded-lg border border-slate-600 bg-[#0a1628] px-3 py-2 text-sm outline-none focus:border-[#00d4b8]"
                />
              </label>
              <button
                onClick={() => void claim()}
                className="mt-3 w-full rounded-lg bg-[#00d4b8] px-4 py-3 font-bold text-[#0a1628] hover:brightness-110"
              >
                Já paguei
              </button>
            </div>
          </>
        )}

        {(claimed || data.status === 'aguardando_confirmacao') && (
          <p className="mt-5 rounded-lg bg-[#ffb020]/10 px-3 py-3 text-center text-sm text-[#ffb020]">
            Pagamento avisado! O recebedor vai confirmar o recebimento — obrigado.
          </p>
        )}
        {data.status === 'recebida' && (
          <p className="mt-5 rounded-lg bg-[#00d4b8]/10 px-3 py-3 text-center text-sm text-[#00d4b8]">
            Pagamento confirmado como recebido. Obrigado!
          </p>
        )}
        <p className="mt-5 text-center text-xs text-slate-500">
          A confirmação do recebimento é manual: após pagar, toque em “Já paguei” e o recebedor confirma.
        </p>
      </div>
      <p className="mt-4 text-xs text-slate-500">cobra-pix — cobrança Pix para MEI</p>
    </div>
  );
}
