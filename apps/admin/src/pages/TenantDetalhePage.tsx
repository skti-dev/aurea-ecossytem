import { useRef, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { AlertTriangle, ChevronRight, RefreshCw } from "lucide-react";
import { Button, Esqueleto } from "@aurea/ui";
import type {
  CategoriaSuspensao,
  ResultadoRessincronizacaoAdmin,
  TenantStatus
} from "@aurea/contracts";
import { useTenantDetalhe } from "../hooks/useTenantDetalhe.js";
import { useAlterarStatus } from "../hooks/useAlterarStatus.js";
import { useRessincronizar } from "../hooks/useRessincronizar.js";
import { useAuditoria } from "../hooks/useAuditoria.js";
import { useToast } from "../contexts/ToastContext.js";
import { Aviso, Card } from "../components/campos.js";
import { MotivoModal } from "../components/MotivoModal.js";
import { ListaAuditoria } from "../components/ListaAuditoria.js";
import { Paginacao } from "../components/Paginacao.js";
import {
  SeloAssinatura,
  SeloRecebimento,
  SeloSemAssinatura,
  SeloStatusTenant
} from "../components/Selos.js";
import { textoDoErro } from "../lib/textosErro.js";
import { codigoErro } from "../lib/erros.js";
import { FRASE_COBRANCA, cobrancaForaDoStatus, fraseDaRepeticao } from "../lib/visual.js";
import { estiloDoMarcador, useMarcadorDeslizante } from "../hooks/useMarcadorDeslizante.js";
import { Avatar } from "../components/Avatar.js";
import { BotaoCopiar } from "../components/BotaoCopiar.js";

const data = (d: Date | null) => (d ? d.toLocaleDateString("pt-BR") : "—");
const dataHora = (d: Date | null) =>
  d ? d.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—";

/**
 * O que dizer depois de ressincronizar (core/0043, #72). Exaustivo pelo tipo: um resultado novo no contrato
 * não compila sem a frase. ⚠️ `aplicado` sai mesmo quando nada mudou — o aplicador grava o que o Stripe
 * disse —, então a frase é "conferida", não "atualizada" (CR15).
 */
const FRASE_RESSINCRONIZACAO: Record<
  ResultadoRessincronizacaoAdmin,
  { tom: "sucesso" | "info" | "erro"; texto: string }
> = {
  aplicado: { tom: "sucesso", texto: "Assinatura conferida com o Stripe." },
  fora_de_ordem: { tom: "info", texto: "Já tínhamos uma informação mais nova do Stripe; nada mudou." },
  sem_linha: { tom: "info", texto: "Este estabelecimento não tem assinatura do módulo; nada a conferir." },
  sem_cobranca: {
    tom: "info",
    texto: "Este estabelecimento nunca passou pela cobrança; nada a conferir no Stripe."
  },
  sem_assinatura: { tom: "info", texto: "O Stripe não tem assinatura deste estabelecimento; nada mudou." },
  tenant_suspenso: { tom: "info", texto: "Estabelecimento suspenso: a assinatura não é mexida." },
  customer_divergente: {
    tom: "erro",
    texto: "A assinatura no Stripe é de outro cliente — fale com o suporte técnico."
  },
  sub_de_outra_linha: {
    tom: "erro",
    texto: "A assinatura no Stripe já está ligada a outro registro — fale com o suporte técnico."
  }
};

/** Origem da conta de recebimento (core/0041), na língua do operador. */
const ORIGEM_CONTA = { criada: "Criada pelo Aurea", vinculada: "Vinculada (o lojista já tinha)" } as const;

function Linha({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-2 py-2 text-sm">
      <dt className="w-56 shrink-0 text-gray-500">{rotulo}</dt>
      <dd className="flex min-w-0 items-center gap-1 text-gray-800">{children}</dd>
    </div>
  );
}

/** Um Sim/Não da cobrança como caixa (core/0049, C14). `atencao` pinta de âmbar; `nota` explica por quê. */
function Sinal({
  rotulo,
  valor,
  atencao,
  nota,
  children
}: {
  rotulo: string;
  valor: boolean;
  atencao: boolean;
  nota?: string;
  /** core/0050: a ação que conserta o que a caixa acusa (o botão da repetição). */
  children?: ReactNode;
}) {
  return (
    <div
      className={`rounded-forma-sm border px-3 py-2.5 ${
        atencao ? "border-amber-300 bg-amber-50 text-amber-900" : "border-gray-200 text-gray-900"
      }`}
    >
      <p className={`text-xs ${atencao ? "text-amber-800" : "text-gray-500"}`}>{rotulo}</p>
      <p className="mt-0.5 flex items-center gap-1.5 text-sm font-semibold">
        {atencao && <AlertTriangle aria-hidden="true" className="h-3.5 w-3.5" />}
        {valor ? "Sim" : "Não"}
      </p>
      {nota && <p className="mt-1 text-xs leading-snug">{nota}</p>}
      {children}
    </div>
  );
}

/**
 * Um valor que a tela já mostra, com o botão de copiar ao lado (core/0049, C15). O `span` é o alvo da seleção quando o
 * navegador recusa a área de transferência.
 */
function Copiavel({ valor, rotulo, mono, href }: { valor: string; rotulo: string; mono?: boolean; href?: string }) {
  const alvo = useRef<HTMLSpanElement>(null);
  const classe = `break-all ${mono ? "font-mono text-xs" : ""}`;
  return (
    <>
      {href ? (
        <a href={href} className="text-primaria-600 hover:underline">
          <span ref={alvo} className={classe}>
            {valor}
          </span>
        </a>
      ) : (
        <span ref={alvo} className={classe}>
          {valor}
        </span>
      )}
      <BotaoCopiar valor={valor} rotulo={rotulo} alvo={alvo} />
    </>
  );
}

type AcaoAberta = { status: TenantStatus; repeticao: boolean };

/** O título do diálogo da alavanca — e, na repetição (core/0050, D2), também o texto do botão de confirmar. */
function tituloDaAcao(acao: AcaoAberta | null): string {
  if (acao?.repeticao) return acao.status === "suspenso" ? "Suspender de novo" : "Reativar de novo";
  return acao?.status === "suspenso" ? "Suspender estabelecimento" : "Reativar estabelecimento";
}

/**
 * O que a pessoa precisa ler antes de confirmar (CR3). A repetição (core/0050, C3) tem o próprio aviso: o da ação
 * primeira ("o dono recebe um e-mail") seria falso — a api não avisa no `semEfeito` e recusa se o status mudou.
 */
function avisoDaAcao(acao: AcaoAberta): ReactNode {
  if (acao.repeticao) {
    return (
      <>
        O status não muda e o dono <strong>não</strong> recebe e-mail. Conferimos a cobrança no Stripe e acertamos para
        acompanhar o status. A tentativa fica na trilha.
        {acao.status === "suspenso" ? (
          <> As sessões do link público são apagadas de novo, como em toda suspensão.</>
        ) : (
          <>
            {" "}
            <strong>Se o ciclo atual ficou sem cobrança durante a pausa, o Stripe cobra um ciclo novo a partir de
            hoje.</strong>
          </>
        )}
      </>
    );
  }
  return acao.status === "suspenso" ? (
    <>
      <strong>A cobrança no Stripe é pausada</strong> enquanto durar a suspensão, e o
      dono recebe um e-mail com a categoria escolhida. O motivo fica só na trilha.
    </>
  ) : (
    <>
      A cobrança é retomada e o dono recebe um e-mail avisando que o estabelecimento
      voltou ao ar.
    </>
  );
}

/**
 * **L2** — um estabelecimento, e a alavanca.
 *
 * ⚠️ **Esta tela mostra exatamente o que `TenantAdminDetalhe` traz — nem um campo a mais.**
 * Faltou dado? A resposta **não** é acrescentar campo ao `select` da api: o schema de saída
 * **é** a projeção da exceção à invariante 1, e alargá-lo alarga a exceção. O
 * `core/admin/routes.gate.spec.ts` da api quebra se alguém tentar, e quebra de propósito.
 */
export function TenantDetalhePage() {
  const { tenantId = "" } = useParams();
  const toast = useToast();
  const [aba, setAba] = useState<"dados" | "trilha">("dados");
  // core/0050: `repeticao` = a ação no status ATUAL, para acertar a cobrança (o botão da caixa âmbar). Sem ela, a ação
  // oposta (os botões de cima). Um diálogo só, o mesmo `MotivoModal`.
  const [acaoAberta, setAcaoAberta] = useState<AcaoAberta | null>(null);
  const [ressincronizarAberto, setRessincronizarAberto] = useState(false);
  const [paginaTrilha, setPaginaTrilha] = useState(1);

  const { data: tenant, isPending, error } = useTenantDetalhe(tenantId);
  const alterarStatus = useAlterarStatus(tenantId);
  const ressincronizar = useRessincronizar(tenantId);
  const trilha = useAuditoria({ pagina: paginaTrilha, porPagina: 20, tenantId });
  // O traço das abas (core/0049): os hooks vêm antes dos retornos antecipados.
  const abasRef = useRef<HTMLDivElement>(null);
  const traco = useMarcadorDeslizante(abasRef, '[aria-selected="true"]', [aba, isPending]);

  if (isPending) {
    return (
      <div className="space-y-4">
        <Link to="/estabelecimentos" className="text-sm text-gray-500 hover:text-primaria-700 hover:underline">
          Estabelecimentos
        </Link>
        <Esqueleto linhas={1} altura={92} />
        {/* Um só `role="status"` por tela: o resto é só forma. */}
        <div aria-hidden="true" className="grid gap-4 lg:grid-cols-2">
          <Esqueleto linhas={4} altura={22} rotulo="" />
          <Esqueleto linhas={4} altura={22} rotulo="" />
        </div>
      </div>
    );
  }
  if (error) return <Aviso tom="erro">{textoDoErro(error)}</Aviso>;
  if (!tenant) return null;

  const suspenso = tenant.status === "suspenso";

  function confirmarRessincronizar({ motivo }: { motivo: string }) {
    ressincronizar.mutate(motivo, {
      onSuccess: (saida) => {
        setRessincronizarAberto(false);
        const { tom, texto } = FRASE_RESSINCRONIZACAO[saida.resultado];
        toast[tom](texto);
      },
      onError: (e) => toast.erro(textoDoErro(e))
    });
  }

  function confirmar({ motivo, categoria }: { motivo: string; categoria?: CategoriaSuspensao }) {
    if (!acaoAberta) return;
    const { status: novoStatus, repeticao } = acaoAberta;

    alterarStatus.mutate(
      { novoStatus, motivo, categoria, repeticao },
      {
        onSuccess: (saida) => {
          setAcaoAberta(null);
          // core/0050 (C4): na repetição o status não muda, então o toast é o desfecho da cobrança. Só com
          // `semEfeito`: a api recusa a repetição com o status mudado (409), mas se um dia chegar `semEfeito: false`
          // aqui, o caminho de baixo diz a verdade ("Estabelecimento suspenso.").
          if (repeticao && saida.semEfeito) {
            const { tom, texto } = fraseDaRepeticao(saida.cobranca);
            toast[tom](texto);
            return;
          }
          const cobranca = FRASE_COBRANCA[saida.cobranca];
          // `pendente`: a ação valeu, mas o Stripe não respondeu — aviso, não sucesso (core/0035).
          if (saida.cobranca === "pendente") {
            toast.info(
              `${saida.semEfeito ? "Nada mudou no status." : novoStatus === "suspenso" ? "Estabelecimento suspenso." : "Estabelecimento reativado."} ${cobranca}`
            );
            return;
          }
          // ⚠️ `semEfeito` não é erro: a api responde 200 e ainda grava auditoria, porque a
          // tentativa repetida é um fato que a trilha guarda. Dizer "suspenso com sucesso" aqui
          // seria contar uma história que não aconteceu.
          // No `semEfeito`, a api ainda converge a cobrança: é como se repara um suspenso de antes da
          // 0035. Se ela mudou, a frase diz.
          if (saida.semEfeito) {
            toast.info(
              (novoStatus === "suspenso"
                ? "Este estabelecimento já estava suspenso."
                : "Este estabelecimento já estava ativo.") +
                (cobranca ? ` ${cobranca}` : " Nada mudou.")
            );
            return;
          }
          toast.sucesso(
            (novoStatus === "suspenso" ? "Estabelecimento suspenso." : "Estabelecimento reativado.") +
              (cobranca ? ` ${cobranca}` : "")
          );
        },
        onError: (e) => {
          // core/0050 (C5): `STATUS_MUDOU` fecha o diálogo — o hook relê o detalhe, e o botão pode nem existir mais.
          // Os outros erros mantêm o diálogo aberto, com o motivo digitado, como na ação primeira.
          if (codigoErro(e) === "STATUS_MUDOU") setAcaoAberta(null);
          toast.erro(textoDoErro(e));
        }
      }
    );
  }

  const abas = (
    <div
      ref={abasRef}
      role="tablist"
      aria-label="Seções do estabelecimento"
      className="relative flex gap-1 border-b"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const proxima = aba === "dados" ? "trilha" : "dados";
        setAba(proxima);
        document.getElementById(`aba-${proxima}`)?.focus();
      }}
    >
      <span
        aria-hidden="true"
        className="absolute left-0 top-0 !h-0.5 rounded-full bg-primaria-600 duration-base ease-saida"
        style={{ ...estiloDoMarcador(traco), top: undefined, bottom: -1 }}
      />
      {(["dados", "trilha"] as const).map((nome) => (
        <button
          key={nome}
          id={`aba-${nome}`}
          type="button"
          role="tab"
          aria-selected={aba === nome}
          aria-controls={`painel-${nome}`}
          tabIndex={aba === nome ? 0 : -1}
          onClick={() => setAba(nome)}
          className={`px-3 py-2 text-sm font-medium transition-colors duration-rapida focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primaria-400 ${
            aba === nome ? "text-gray-900" : "text-gray-500 hover:text-gray-800"
          }`}
        >
          {nome === "dados" ? "Dados" : "Trilha"}
        </button>
      ))}
    </div>
  );

  const c = tenant.cobranca;
  const foraDoStatus = cobrancaForaDoStatus(tenant);

  return (
    <div className="space-y-4">
      <nav aria-label="Caminho" className="flex items-center gap-1.5 text-sm text-gray-500">
        <Link to="/estabelecimentos" className="hover:text-primaria-700 hover:underline">
          Estabelecimentos
        </Link>
        <ChevronRight aria-hidden="true" className="h-3.5 w-3.5" />
        <span className="truncate text-gray-700">{tenant.nome}</span>
      </nav>

      <Card className="flex flex-wrap items-center gap-4 p-5">
        <Avatar nome={tenant.nome} tamanho="grande" />
        <div className="min-w-0 flex-1">
          <h1 className="font-titulo text-2xl font-semibold tracking-tight text-gray-900">{tenant.nome}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span className="text-sm text-gray-500">/{tenant.slug}</span>
            <SeloStatusTenant status={tenant.status} />
            {tenant.assinatura ? <SeloAssinatura estado={tenant.assinatura.estado} /> : <SeloSemAssinatura />}
          </div>
        </div>

        {/*
          Até a core/0035 o rótulo era "Suspender por abuso ou fraude" (CR3): a alavanca cortava o
          acesso e seguia cobrando. Agora ela pausa a cobrança junto, e serve também ao pedido do
          próprio lojista — o rótulo voltou a ser o nome da ação.
        */}
        <div className="flex flex-wrap justify-end gap-2">
          {/* core/0043 (#72): o `ressincronizar <slug>` do terminal, aqui. Travado enquanto corre. */}
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            disabled={ressincronizar.isPending}
            onClick={() => setRessincronizarAberto(true)}
          >
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Ressincronizar com o Stripe
          </Button>
          {suspenso ? (
            <Button type="button" onClick={() => setAcaoAberta({ status: "ativo", repeticao: false })}>
              Reativar estabelecimento
            </Button>
          ) : (
            <Button
              type="button"
              className="bg-red-600 text-white hover:bg-red-700"
              onClick={() => setAcaoAberta({ status: "suspenso", repeticao: false })}
            >
              Suspender estabelecimento
            </Button>
          )}
        </div>
      </Card>

      {abas}

      {aba === "dados" && (
        <div id="painel-dados" role="tabpanel" aria-labelledby="aba-dados" className="grid gap-4 lg:grid-cols-2">
          <Card>
            <h2 className="mb-2 font-titulo font-semibold text-gray-900">Estabelecimento</h2>
            <dl className="divide-y">
              <Linha rotulo="Status">
                <SeloStatusTenant status={tenant.status} />
              </Linha>
              <Linha rotulo="Cliente desde">{data(tenant.criadoEm)}</Linha>
              <Linha rotulo="Contas de usuário">{tenant.usuarios}</Linha>
              <Linha rotulo="Identificador">
                <Copiavel valor={tenant.id} rotulo="o identificador" mono />
              </Linha>
            </dl>
          </Card>

          <Card>
            <h2 className="mb-2 font-titulo font-semibold text-gray-900">Com quem falar</h2>
            {tenant.owner ? (
              <dl className="divide-y">
                <Linha rotulo="Responsável">{tenant.owner.nome}</Linha>
                <Linha rotulo="E-mail">
                  <Copiavel valor={tenant.owner.email} rotulo="o e-mail" href={`mailto:${tenant.owner.email}`} />
                </Linha>
              </dl>
            ) : (
              <p className="text-sm text-gray-500">Nenhum responsável cadastrado.</p>
            )}
          </Card>

          <Card className="lg:col-span-2">
            <h2 className="mb-3 font-titulo font-semibold text-gray-900">Assinatura e cobrança</h2>
            {/*
              core/0049 (C14): os quatro Sim/Não viraram caixas; âmbar é o que pede atenção. A da cobrança pausada
              acusa pelo critério da varredura da reconciliação (core/0050: `cobravelNoStripe`, não mais "só Ativa").
            */}
            {c && tenant.assinatura && (
              <div className="mb-3 grid grid-cols-2 gap-2 lg:grid-cols-4">
                <Sinal rotulo="Acesso liberado" valor={tenant.assinatura.liberado} atencao={!tenant.assinatura.liberado} />
                <Sinal rotulo="Pagamento pendente" valor={c.pagamentoPendente} atencao={c.pagamentoPendente} />
                <Sinal rotulo="Cancela no fim do período" valor={c.cancelaNoFimDoPeriodo} atencao={c.cancelaNoFimDoPeriodo} />
                {/*
                  Espelho da pausa no Stripe (core/0035). Suspenso com "Não" (ou ativo com "Sim") é a divergência que a
                  reconciliação conserta na próxima rodada — ou que a repetição da alavanca conserta agora (core/0050):
                  "Suspender de novo" num suspenso, "Reativar de novo" num ativo. Nunca a ação oposta.
                */}
                <Sinal
                  rotulo="Cobrança pausada"
                  valor={c.cobrancaPausada}
                  atencao={foraDoStatus}
                  nota={
                    foraDoStatus
                      ? "Não acompanha o status. A conferência automática, de hora em hora, tenta acertar; se não conseguir, a SeabraTech é avisada. Para acertar agora, aplique de novo."
                      : undefined
                  }
                >
                  {foraDoStatus && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-2 border-amber-400 text-amber-900 hover:bg-amber-100"
                      disabled={alterarStatus.isPending}
                      onClick={() => setAcaoAberta({ status: tenant.status, repeticao: true })}
                    >
                      {suspenso ? "Suspender de novo" : "Reativar de novo"}
                    </Button>
                  )}
                </Sinal>
              </div>
            )}
            <dl className="divide-y">
              <Linha rotulo="Situação">
                {tenant.assinatura ? (
                  <SeloAssinatura estado={tenant.assinatura.estado} />
                ) : (
                  <SeloSemAssinatura />
                )}
              </Linha>
              <Linha rotulo="Plano">
                <span className="capitalize">{tenant.assinatura?.plano ?? "—"}</span>
              </Linha>
              {!tenant.assinatura && <Linha rotulo="Acesso liberado">—</Linha>}
              <Linha rotulo="Fim do teste">{data(c?.trialEndsAt ?? null)}</Linha>
              {/*
                "Fim do período" sozinho não diz QUAL período. A coluna é o `current_period_end`
                do Stripe (`schema.prisma:364-367`): o fim do que já está **pago**, que o
                `derivarEstadoAssinatura` usa como TETO do acesso pago. Rotular como "pago até"
                é o que a data significa para quem está olhando a conta de um cliente.
              */}
              <Linha rotulo="Pago até">{data(c?.fimDoPeriodo ?? null)}</Linha>
              {!c && (
                <>
                  <Linha rotulo="Cancela no fim do período">Não</Linha>
                  <Linha rotulo="Pagamento pendente">Não</Linha>
                  <Linha rotulo="Cobrança pausada">Não</Linha>
                </>
              )}
              {/*
                core/0043 (#72). Nenhum dos dois diz "o webhook está mudo": a reconciliação mantém o primeiro
                fresco mesmo sem webhook. Esse sinal continua no `ressincronizar diagnostico`.
              */}
              <Linha rotulo="Atualizada a partir do Stripe em">{dataHora(c?.sincronizadoEm ?? null)}</Linha>
              <Linha rotulo="Última conferência">{dataHora(c?.reconciliadoEm ?? null)}</Linha>
              <Linha rotulo="Cliente no Stripe">
                {tenant.stripeCustomerId ? (
                  <Copiavel valor={tenant.stripeCustomerId} rotulo="o cliente do Stripe" mono />
                ) : (
                  "—"
                )}
              </Linha>
            </dl>
          </Card>

          {/*
            core/0043 (#133). ⚠️ "Pronta para cobrar" é da CONTA do Stripe — não diz que o estabelecimento
            cobra hoje: isso depende também do status e da assinatura, no cartão de cima (CR4).
          */}
          <Card className="lg:col-span-2">
            <h2 className="mb-2 font-titulo font-semibold text-gray-900">Recebimentos</h2>
            <dl className="divide-y">
              <Linha rotulo="Conta de recebimento">
                <SeloRecebimento estado={tenant.recebimento.estado} />
              </Linha>
              <Linha rotulo="Conta do Stripe pronta para cobrar">
                {tenant.recebimento.podeCobrar ? "Sim" : "Não"}
              </Linha>
              <Linha rotulo="Origem">
                {tenant.recebimento.origem ? ORIGEM_CONTA[tenant.recebimento.origem] : "—"}
              </Linha>
              <Linha rotulo="Conta no Stripe">
                {tenant.recebimento.stripeContaId ? (
                  <Copiavel valor={tenant.recebimento.stripeContaId} rotulo="a conta do Stripe" mono />
                ) : (
                  "—"
                )}
              </Linha>
              <Linha rotulo="Última sincronização">
                {dataHora(tenant.recebimento.sincronizadoEm)}
              </Linha>
            </dl>
          </Card>
        </div>
      )}

      {aba === "trilha" && (
        <div id="painel-trilha" role="tabpanel" aria-labelledby="aba-trilha">
          <Card className="space-y-3">
            {trilha.error && <Aviso tom="erro">{textoDoErro(trilha.error)}</Aviso>}
            {trilha.isPending ? (
              <Esqueleto linhas={5} altura={36} />
            ) : (
              trilha.data && (
                <>
                  {/* Dentro do estabelecimento o nome já é conhecido — a coluna sai. */}
                  <ListaAuditoria itens={trilha.data.itens} ocultarTenant />
                  <Paginacao
                    pagina={trilha.data.pagina}
                    porPagina={trilha.data.porPagina}
                    total={trilha.data.total}
                    aoMudar={setPaginaTrilha}
                    rotulo="registros"
                  />
                </>
              )
            )}
          </Card>
        </div>
      )}

      <MotivoModal
        aberto={acaoAberta !== null}
        titulo={tituloDaAcao(acaoAberta)}
        aviso={acaoAberta ? avisoDaAcao(acaoAberta) : null}
        pedirCategoria={acaoAberta?.status === "suspenso"}
        categoriaSoNaTrilha={acaoAberta?.repeticao}
        textoConfirmar={
          acaoAberta?.repeticao ? tituloDaAcao(acaoAberta) : acaoAberta?.status === "suspenso" ? "Suspender" : "Reativar"
        }
        // core/0050 (D4): a repetição não corta acesso nem manda e-mail (a api recusa se o status mudou).
        perigo={acaoAberta?.status === "suspenso" && !acaoAberta.repeticao}
        carregando={alterarStatus.isPending}
        aoConfirmar={confirmar}
        aoFechar={() => setAcaoAberta(null)}
      />

      <MotivoModal
        aberto={ressincronizarAberto}
        titulo="Ressincronizar com o Stripe"
        aviso={
          <>
            Puxa do Stripe o estado atual da assinatura e o grava aqui.{" "}
            <strong>Não muda nada no Stripe.</strong> O motivo fica na trilha.
          </>
        }
        textoConfirmar="Ressincronizar"
        carregando={ressincronizar.isPending}
        aoConfirmar={confirmarRessincronizar}
        aoFechar={() => setRessincronizarAberto(false)}
      />
    </div>
  );
}
