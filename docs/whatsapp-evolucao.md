# WhatsApp — evolução: Baileys (v1) → Cloud API (oficial)

## A decisão

Na v1 o cobra-pix usa a **API não oficial do WhatsApp** (Baileys 7.2.0),
porque ela não exige conta Meta, número verificado nem aprovação de
template — o MEI sobe o sistema e pareia o número com um QR.

O preço é o **risco de banimento do número**: a Meta pode bloquear números
que usam clientes não oficiais. Esse risco é real, está fora do controle do
código e é mitigado — nunca eliminado — na v1.

## Mitigações na v1 (obrigatórias)

1. **Número DEDICADO** — use um chip/número só para as cobranças. Nunca o
   número pessoal do MEI.
2. **Volume baixo e humano** — só os 4 lembretes da régua por cobrança
   (3 dias antes, no vencimento, 3 e 7 dias de atraso). Nada de disparo em
   massa, nada fora da régua.
3. **Intervalo entre mensagens** — o job espera 2 s entre envios.
4. **QR/pairing feito pelo dono** — na primeira subida, o QR aparece no log
   do servidor; escaneie com o WhatsApp do número dedicado.
5. **Sessão em volume Docker** — `BAILEYS_AUTH_DIR` vive em volume
   (`baileys-auth`), nunca no repositório.

## A abstração (como trocar de provedor)

Toda a régua fala com a interface:

```ts
interface WhatsAppProvider {
  send(to: string, text: string): Promise<void>;
}
```

Implementações em `src/services/whatsapp/provider.ts`:

| Provedor | `WHATSAPP_PROVIDER` | Status |
|---|---|---|
| `BaileysProvider` | `baileys` (padrão) | v1, funcional |
| `CloudApiProvider` | `cloud` | Esqueleto funcional — exige conta Meta |
| `LogProvider` | `log` | Desenvolvimento — só escreve no log |

Trocar é só mudar a variável de ambiente. Nenhuma outra parte do código
menciona Baileys ou Meta.

## O caminho para a Cloud API (oficial)

1. Criar um app no [Meta for Developers](https://developers.facebook.com/)
   e ativar o produto **WhatsApp**.
2. Verificar um número de telefone comercial (o número dedicado).
3. Criar um **template de mensagem** para o lembrete e aguardar aprovação
   da Meta (mensagens fora da janela de 24 h exigem template aprovado).
4. Gerar o token de acesso permanente e o Phone Number ID.
5. Configurar no `.env`:
   ```env
   WHATSAPP_PROVIDER=cloud
   WHATSAPP_CLOUD_TOKEN=...
   WHATSAPP_PHONE_NUMBER_ID=...
   ```
6. Reiniciar o container. A régua passa a enviar pela API oficial, sem
   mudar nenhuma outra linha.

> Limitação honesta: a v1 não foi testada contra a Cloud API real, porque
> isso exige a conta Meta do dono. O `CloudApiProvider` implementa a chamada
> `POST /{phone-number-id}/messages` conforme a documentação da Meta
> (Graph API v21.0) e falha fechada sem as credenciais.

## Perguntas frequentes

**Posso usar meu número pessoal?** Não. Se a Meta banir o número, você
perde o WhatsApp pessoal. Use um número dedicado.

**E se o número for banido?** As cobranças, o painel e o portal continuam
funcionando — só os lembretes automáticos param. O QR continua no portal e
você pode enviar o link manualmente. Depois, migre para a Cloud API com
outro número.

**Por que Baileys 7.2.0 e não a 6.7.24?** A 6.7.24 trazia `libsignal` por
URL git crua (proibido pela baseline A36 v2.6); a 7.2.0 é stable e usa
`libsignal` ^7.0.1 do registro npm. Nunca use `latest` e nunca
`@adiwajshing/baileys` (abandonado).
