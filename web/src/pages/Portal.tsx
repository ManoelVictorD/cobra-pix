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
        <p className="notice-error max-w-sm p-6! text-center">{error}</p>
      </div>
    );
  }
  if (!data) {
    return (
      <div className="flex min-h-screen items-center justify-center px-4">
        <p className="font-medium text-muted">Carregando sua cobrança…</p>
      </div>
    );
  }

  const paid = data.status === 'recebida' || data.status === 'aguardando_confirmacao';

  return (
    <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-4 py-8">
      <div className="card w-full overflow-hidden rounded-[2rem]! border-2! border-plum-800!">
        <div className="h-2 bg-gradient-to-r from-plum-800 via-plum-600 to-coral" aria-hidden="true" />
        <div className="p-6 sm:p-7">
          <p className="text-center font-display text-xs font-black tracking-[0.22em] text-plum-700">COBRANÇA PIX</p>
          <h1 className="mt-2 text-center font-display text-2xl font-black text-ink">{data.descricao}</h1>
          <p className="mt-1 text-center text-sm font-medium text-muted">
            Olá, {data.clienteNome} — vencimento {formatDate(data.vencimento)}
          </p>
          <p className="mt-4 text-center font-mono text-4xl font-bold tracking-tight text-plum-800">{formatBRL(data.amountCents)}</p>

          {!paid && (
            <>
              <div className="mx-auto mt-6 w-fit rounded-3xl border-2 border-plum-800 bg-white p-3 shadow-[0_8px_24px_rgba(59,7,100,0.12)]">
                <img
                  src={`/p/${token}/qr`}
                  alt="QR Code Pix da cobrança"
                  className="w-56 rounded-xl bg-white"
                />
              </div>
              <p className="mt-3 text-center text-xs font-bold text-plum-700">
                Aponte a câmera do app do banco para o QR
              </p>
              <button
                onClick={() => void copyCode()}
                className="btn btn-outline mt-4 w-full py-2.5!"
              >
                {copied ? 'Código Pix copiado!' : 'Copiar código Pix'}
              </button>
              <p className="mt-3 break-all rounded-xl bg-lilac p-3 font-mono text-[11px] leading-relaxed text-plum-900">{data.brcode}</p>

              <div className="mt-5">
                <label className="field-label">
                  Comprovante (opcional — texto ou link)
                  <input
                    value={receipt}
                    onChange={(e) => setReceipt(e.target.value)}
                    placeholder="Ex.: link do comprovante"
                    className="input-field text-sm!"
                  />
                </label>
                <button
                  onClick={() => void claim()}
                  className="btn btn-coral mt-3 w-full py-3.5! text-base!"
                >
                  Já paguei
                </button>
              </div>
            </>
          )}

          {(claimed || data.status === 'aguardando_confirmacao') && (
            <p className="mt-5 rounded-xl bg-coral-mist px-3 py-3 text-center text-sm font-bold text-coral-ink">
              Pagamento avisado! O recebedor vai confirmar o recebimento — obrigado.
            </p>
          )}
          {data.status === 'recebida' && (
            <p className="mt-5 rounded-xl bg-lilac px-3 py-3 text-center text-sm font-bold text-plum-800">
              Pagamento confirmado como recebido. Obrigado!
            </p>
          )}
          <p className="mt-5 text-center text-xs font-medium text-muted">
            A confirmação do recebimento é manual: após pagar, toque em “Já paguei” e o recebedor confirma.
          </p>
        </div>
      </div>
      <p className="mt-4 text-xs font-medium text-muted">cobra-pix — cobrança Pix para MEI</p>
    </div>
  );
}
