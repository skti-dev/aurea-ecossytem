import { useState } from "react";
import { MINUTOS_DESAFIO_ADMIN, type AdminDesafio, type AdminSessao } from "@aurea/contracts";
import { ProgressoPassos } from "@aurea/ui";
import { useSessaoAdmin } from "../contexts/SessaoAdminContext.js";
import { TEXTO_MOTIVO_SAIDA } from "../lib/sessao401.js";
import { Aviso, Card } from "../components/campos.js";
import { PassoSenha } from "./login/PassoSenha.js";
import { PassoTotp } from "./login/PassoTotp.js";
import { PassoRecuperacao } from "./login/PassoRecuperacao.js";
import { PassoCodigos } from "./login/PassoCodigos.js";

/**
 * O login da área administrativa, como uma máquina de quatro estados.
 *
 * ```
 * senha ──▶ totp ──────────────▶ (sessão)
 *   │         └─▶ recuperacao ─▶ (sessão)
 *   └──▶ totp_cadastro ────────▶ codigos ──▶ (sessão)
 * ```
 *
 * ⚠️ **O `desafioToken` vive aqui, num `useState`, e em nenhum outro lugar.** Não vai para o
 * contexto de sessão (ele não é sessão — é uma credencial de 5 minutos que autoriza *tentar* o
 * segundo fator), não vai para a URL e não vai para storage.
 *
 * ⚠️ **A sessão só é estabelecida no fim.** No ramo do cadastro, `estabelecerSessao` é chamado
 * depois de a pessoa confirmar que guardou os códigos — se fosse chamado ao receber a resposta,
 * a guarda de rota navegaria para o resumo e os dez códigos sumiriam da tela sem nunca terem
 * sido lidos.
 */

type Passo =
  | { nome: "senha" }
  | { nome: "totp"; desafioToken: string; recebidoEm: number }
  | { nome: "cadastro"; desafioToken: string; recebidoEm: number; qrCodeDataUrl?: string; otpauthUri?: string }
  | { nome: "recuperacao"; desafioToken: string; recebidoEm: number }
  | { nome: "codigos"; sessao: AdminSessao; codigos: string[] };

export function LoginPage() {
  const { estabelecerSessao, motivoSaida, limparMotivoSaida } = useSessaoAdmin();
  const [passo, setPasso] = useState<Passo>({ nome: "senha" });
  /** O desafio expirou no meio? A mensagem some assim que a pessoa tenta de novo. */
  const [desafioExpirou, setDesafioExpirou] = useState(false);
  /** Estávamos no ramo de cadastro quando o desafio morreu? Muda o aviso do passo 1. */
  const [expirouNoCadastro, setExpirouNoCadastro] = useState(false);

  function receberDesafio(desafio: AdminDesafio) {
    setDesafioExpirou(false);
    limparMotivoSaida();
    // core/0049 (C20): quando a resposta chegou, para o anel contar o prazo. Fica neste estado, ao lado do token.
    const recebidoEm = Date.now();
    setPasso(
      desafio.desafio === "totp_cadastro"
        ? {
            nome: "cadastro",
            desafioToken: desafio.desafioToken,
            recebidoEm,
            qrCodeDataUrl: desafio.qrCodeDataUrl,
            otpauthUri: desafio.otpauthUri
          }
        : { nome: "totp", desafioToken: desafio.desafioToken, recebidoEm }
    );
  }

  function concluir(sessao: AdminSessao) {
    // Só a ativação do TOTP devolve os códigos, e só nesta resposta. Ver `PassoCodigos`.
    if (sessao.codigosRecuperacao?.length) {
      setPasso({ nome: "codigos", sessao, codigos: sessao.codigosRecuperacao });
      return;
    }
    estabelecerSessao(sessao);
  }

  function voltarAoInicio(vindoDoCadastro: boolean) {
    setDesafioExpirou(true);
    setExpirouNoCadastro(vindoDoCadastro);
    setPasso({ nome: "senha" });
  }

  // core/0049 (C18): os passos à vista. O ramo do primeiro acesso tem três (o passo `codigos` só existe nele).
  const primeiroAcesso = passo.nome === "cadastro" || passo.nome === "codigos";
  const passos = primeiroAcesso ? ["Senha", "Autenticador", "Códigos de recuperação"] : ["Senha", "Código"];
  const atual = passo.nome === "senha" ? 0 : passo.nome === "codigos" ? 2 : 1;

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 bg-[radial-gradient(1000px_420px_at_50%_-10%,#eef0fe,transparent_70%)] p-4">
      <div className="w-full max-w-md space-y-4">
        <div className="flex flex-col items-center gap-2 text-center">
          <span
            aria-hidden="true"
            className="grid h-10 w-10 place-items-center rounded-xl bg-primaria-600 font-titulo text-lg font-bold text-white"
          >
            A
          </span>
          <h1 className="font-titulo text-xl font-semibold tracking-tight text-gray-900">Aurea · Administração</h1>
          <p className="text-sm text-gray-500">SeabraTech</p>
        </div>

        <Card className="space-y-4 p-6">
          <ProgressoPassos passos={passos} atual={atual} />

          {/*
            O motivo da última saída, quando ela aconteceu com a aba aberta. ⚠️ Depois de um F5
            ele não existe — o motivo mora no mesmo estado que o reload destrói —, e é por isso
            que recarregar cai num login limpo. É a consequência aceita da decisão D1, não uma
            lacuna.
          */}
          {motivoSaida && passo.nome === "senha" && (
            <Aviso tom="info">{TEXTO_MOTIVO_SAIDA[motivoSaida]}</Aviso>
          )}

          {desafioExpirou && passo.nome === "senha" && (
            <Aviso tom="alerta">
              O desafio expirou — ele vale {MINUTOS_DESAFIO_ADMIN} minutos. Entre de novo.
              {expirouNoCadastro && (
                <>
                  {" "}
                  <strong>
                    O código QR anterior deixou de valer: apague aquela entrada do autenticador.
                  </strong>
                </>
              )}
            </Aviso>
          )}

          {passo.nome === "senha" && <PassoSenha aoReceberDesafio={receberDesafio} />}

          {(passo.nome === "totp" || passo.nome === "cadastro") && (
            <PassoTotp
              desafioToken={passo.desafioToken}
              recebidoEm={passo.recebidoEm}
              cadastro={passo.nome === "cadastro"}
              qrCodeDataUrl={passo.nome === "cadastro" ? passo.qrCodeDataUrl : undefined}
              otpauthUri={passo.nome === "cadastro" ? passo.otpauthUri : undefined}
              aoConcluir={concluir}
              aoExpirarDesafio={() => voltarAoInicio(passo.nome === "cadastro")}
              aoPedirRecuperacao={() =>
                // O mesmo desafio: o prazo NÃO renova.
                setPasso({ nome: "recuperacao", desafioToken: passo.desafioToken, recebidoEm: passo.recebidoEm })
              }
            />
          )}

          {passo.nome === "recuperacao" && (
            <PassoRecuperacao
              desafioToken={passo.desafioToken}
              recebidoEm={passo.recebidoEm}
              aoConcluir={concluir}
              aoExpirarDesafio={() => voltarAoInicio(false)}
              aoVoltar={() =>
                setPasso({ nome: "totp", desafioToken: passo.desafioToken, recebidoEm: passo.recebidoEm })
              }
            />
          )}

          {passo.nome === "codigos" && (
            <PassoCodigos
              codigos={passo.codigos}
              aoConfirmar={() => estabelecerSessao(passo.sessao)}
            />
          )}
        </Card>

        {/*
          A linha que a decisão D1 manda pôr na tela. Não é aviso de bug: é o custo aceito de a
          credencial não ser alcançável por script de outra origem.
        */}
        <p className="text-center text-xs text-gray-400">
          Por segurança, esta área não guarda sua sessão no navegador: recarregar a página pede
          um novo login.
        </p>
      </div>
    </div>
  );
}
