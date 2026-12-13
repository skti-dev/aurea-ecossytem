import { useState, type FormEvent } from "react";
import { Button } from "@aurea/ui";
import type { AdminSessao } from "@aurea/contracts";
import { ativarTotp, concluirComTotp } from "../../lib/api/auth.js";
import { pedeRecomecar, textoDoErro, travaTentativas } from "../../lib/textosErro.js";
import { Aviso } from "../../components/campos.js";
import { CodigoEmCaixas } from "../../components/CodigoEmCaixas.js";
import { CODIGO_VAZIO, codigoCompleto, codigoParaEnvio } from "../../lib/visual.js";
import { TempoDoDesafio } from "./TempoDoDesafio.js";

interface Props {
  desafioToken: string;
  /** Quando a resposta da senha chegou (core/0049): o anel conta o prazo a partir daqui. */
  recebidoEm: number;
  /** `true` no primeiro acesso: a conta ainda vai **ativar** o TOTP. */
  cadastro: boolean;
  /** Só no cadastro: o QR (PNG data-URL) e a URI em texto, para quem não pode escanear. */
  qrCodeDataUrl?: string;
  otpauthUri?: string;
  aoConcluir: (sessao: AdminSessao) => void;
  aoExpirarDesafio: () => void;
  aoPedirRecuperacao: () => void;
}

/**
 * Passo 2 do login: o código de 6 dígitos.
 *
 * Dois ramos, saídos do **mesmo** `AdminDesafio`:
 * - `totp` — a conta já ativou o segundo fator; o código conclui o login;
 * - `totp_cadastro` — primeiro acesso; o código **ativa** o TOTP e a resposta traz os 10
 *   códigos de recuperação, uma única vez.
 */
export function PassoTotp({
  desafioToken,
  recebidoEm,
  cadastro,
  qrCodeDataUrl,
  otpauthUri,
  aoConcluir,
  aoExpirarDesafio,
  aoPedirRecuperacao
}: Props) {
  const [codigo, setCodigo] = useState(CODIGO_VAZIO);
  const [erro, setErro] = useState<string | null>(null);
  const [travado, setTravado] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      const chamada = cadastro ? ativarTotp : concluirComTotp;
      aoConcluir(await chamada({ desafioToken, codigo: codigoParaEnvio(codigo) }));
    } catch (erroApi) {
      // O desafio dura 5 minutos. Expirou ⇒ volta ao passo 1 — e lá, no cadastro, aparece o
      // aviso de que o QR anterior deixou de valer.
      if (pedeRecomecar(erroApi)) {
        aoExpirarDesafio();
        return;
      }
      // Bloqueio de conta (5 códigos errados) ou cota de IP: não adianta continuar digitando.
      if (travaTentativas(erroApi)) {
        setTravado(true);
      }
      setErro(textoDoErro(erroApi));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="space-y-4">
      {cadastro && (
        <div className="space-y-3">
          <p className="text-sm text-gray-600">
            Primeiro acesso: escaneie o código abaixo no seu app autenticador e digite os 6
            dígitos que ele mostrar.
          </p>

          {/*
            ⚠️ O aviso mais importante desta tela, e ele não é óbvio nem para quem escreveu a
            api. `AutenticarAdminService` REGERA o segredo a cada tentativa de login enquanto o
            TOTP não estiver ativado — de propósito, para que um cadastro abandonado no meio não
            deixe um segredo pendurado que alguém possa ter fotografado da tela. Como o rótulo
            no autenticador é sempre "Aurea (SeabraTech): <e-mail>", uma segunda tentativa
            produz duas entradas VISUALMENTE IDÊNTICAS, e a antiga nunca mais confere.
          */}
          <Aviso tom="alerta">
            Se você já tinha escaneado um código desta tela antes, <strong>apague aquela entrada
            do autenticador</strong> — só a deste código vale.
          </Aviso>

          {qrCodeDataUrl && (
            <img
              src={qrCodeDataUrl}
              alt="Código QR para configurar o app autenticador"
              className="mx-auto h-48 w-48 rounded-lg border bg-white p-2"
            />
          )}

          {otpauthUri && (
            <details className="text-sm">
              <summary className="cursor-pointer text-gray-600">
                Não consigo escanear
              </summary>
              <p className="mt-2 text-xs text-gray-500">
                Cole este endereço no seu app autenticador:
              </p>
              <code className="mt-1 block break-all rounded bg-gray-100 p-2 text-xs">
                {otpauthUri}
              </code>
            </details>
          )}
        </div>
      )}

      <form onSubmit={enviar} className="space-y-4" noValidate>
        {/* core/0049 (C19): seis caixas; colar ou o preenchimento automático distribuem os dígitos. */}
        <div className="space-y-1.5">
          <label htmlFor="codigo-totp-0" className="text-sm font-medium text-gray-700">
            Código do app autenticador
          </label>
          <CodigoEmCaixas idBase="codigo-totp" valor={codigo} aoMudar={setCodigo} desabilitado={travado} autoFoco />
        </div>

        <TempoDoDesafio recebidoEm={recebidoEm} />

        {erro && <Aviso tom="erro">{erro}</Aviso>}

        <Button type="submit" className="w-full" disabled={enviando || travado || !codigoCompleto(codigo)}>
          {enviando ? "Verificando…" : cadastro ? "Ativar e entrar" : "Entrar"}
        </Button>
      </form>

      {!cadastro && (
        <button
          type="button"
          onClick={aoPedirRecuperacao}
          className="w-full text-center text-sm text-primaria-600 hover:underline"
        >
          Não tenho o telefone
        </button>
      )}
    </div>
  );
}
