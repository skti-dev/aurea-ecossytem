import { useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  ChartLine,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  ExternalLink,
  Landmark,
  ShieldCheck,
  TriangleAlert,
  type LucideIcon
} from "lucide-react";
import { Button, Esqueleto, useConfirm } from "@aurea/ui";
import { Card } from "../components/campos";
import { CabecalhoPagina } from "../components/CabecalhoPagina";
import { useAuth } from "../contexts/AuthContext";
import { useToast } from "../contexts/ToastContext";
import { KEY_RECEBIMENTOS, useRecebimentos } from "../hooks/useRecebimentos";
import { iniciarCadastroRecebimento, iniciarVinculoRecebimento } from "../lib/api/recebimentos";
import { codigoErro, mensagemErro } from "../lib/erros";
import {
  TEXTO_CONFIRMAR_TROCA,
  apresentarConta,
  avisoPagamentoOnlineSuspenso,
  lerRetornoCadastro,
  textoAtualizadoEm,
  type RetornoCadastro,
  type TomRecebimento
} from "../lib/recebimentos";

/** O painel do Stripe do próprio lojista. Ele entra com o login DELE; nada nosso vai na URL. */
const PAINEL_STRIPE = "https://dashboard.stripe.com";

/**
 * O tom do estado (core/0053): só ícone e cor, sem selo de texto — o `neutro` cobre "Conecte sua conta" e "Cadastro
 * em análise", e um rótulo do tom diria a mesma coisa para os dois.
 */
const TOM: Record<TomRecebimento, { bolinha: string; Icone: LucideIcon }> = {
  neutro: { bolinha: "bg-gray-100 text-gray-600", Icone: CircleDashed },
  sucesso: { bolinha: "bg-emerald-50 text-emerald-600", Icone: CircleCheck },
  aviso: { bolinha: "bg-amber-50 text-amber-600", Icone: TriangleAlert },
  erro: { bolinha: "bg-red-50 text-red-600", Icone: CircleAlert }
};

const COMO_FUNCIONA: { Icone: LucideIcon; texto: string }[] = [
  { Icone: ShieldCheck, texto: "O cadastro é feito no Stripe, a empresa que processa os pagamentos." },
  { Icone: Landmark, texto: "O dinheiro cai na conta do seu estabelecimento; a SeabraTech não guarda o valor." },
  { Icone: ChartLine, texto: "Você acompanha pagamentos e repasses pelo seu próprio painel do Stripe." }
];

/**
 * RECEBIMENTOS (core/0020) — a conta Stripe em que o estabelecimento vai receber dos clientes.
 *
 * Fica FORA do paywall, como `/assinatura`: dá para conectar e acompanhar a conta com a assinatura
 * vencida (o cadastro do Stripe pode levar dias, e quem vai reativar não deve perdê-lo).
 *
 * Só o DONO conecta e vê os detalhes; os outros papéis veem o estado e quem pode resolver. A api
 * decide (`ensurePapel` e a projeção por papel); a tela só não oferece o que seria recusado.
 *
 * Pagamento online (agendamento/0029): o modo de cobrança mora em Configurações do agendamento. Esta
 * tela NÃO consulta a config do módulo — ela fica fora do paywall, e um 402 da config mandaria o
 * lojista para `/assinatura`. Por isso o aviso de suspensão (E4) é CONDICIONAL ("se estiver ligado").
 *
 * Vínculo (core/0041, #132): com `podeVincular`, o dono escolhe entre criar uma conta no Stripe (o cadastro hospedado)
 * e "Já tenho conta no Stripe" (o OAuth; a volta é a `RecebimentosVinculoPage`). A conta que ele já tinha resolve
 * pendências no Stripe dele: a ação vira um link, sem POST.
 */
export function RecebimentosPage() {
  const { user } = useAuth();
  const dono = user?.role === "owner";
  const toast = useToast();
  const queryClient = useQueryClient();

  /**
   * O `?cadastro=` vai para o estado ANTES de a URL ser limpa — senão o aviso sumiria no mesmo
   * instante (a URL limpa é o que impede um F5 de reabrir o aviso).
   */
  const [params, setParams] = useSearchParams();
  const [retorno] = useState<RetornoCadastro>(() => lerRetornoCadastro(params.get("cadastro")));
  const [voltouEm] = useState<number | null>(() => (retorno === "retorno" ? Date.now() : null));

  useEffect(() => {
    if (params.has("cadastro")) {
      setParams({}, { replace: true });
    }
  }, [params, setParams]);

  const { data: conta, isLoading, isError } = useRecebimentos(voltouEm);
  const [indoParaOStripe, setIndoParaOStripe] = useState(false);
  const confirmar = useConfirm();

  /** core/0041: "Já tenho conta no Stripe". Com uma conta criada na linha, confirma antes (ela fica parada). */
  async function irParaOVinculo(confirmarTroca: boolean) {
    if (confirmarTroca) {
      const ok = await confirmar({
        titulo: "Usar a conta que você já tem?",
        mensagem: TEXTO_CONFIRMAR_TROCA,
        textoConfirmar: "Usar a que já tenho",
        textoCancelar: "Voltar"
      });
      if (!ok) return;
    }
    setIndoParaOStripe(true);
    try {
      const { url } = await iniciarVinculoRecebimento();
      window.location.assign(url);
    } catch (e) {
      setIndoParaOStripe(false);
      toast.erro(mensagemErro(e));
      void queryClient.invalidateQueries({ queryKey: KEY_RECEBIMENTOS });
    }
  }

  async function irParaOCadastro() {
    setIndoParaOStripe(true);
    try {
      const { url } = await iniciarCadastroRecebimento();
      window.location.assign(url);
    } catch (e) {
      // Sem `finally`: no caminho feliz a página já está saindo (mesmo padrão da Assinatura).
      setIndoParaOStripe(false);
      if (codigoErro(e) === "CONTA_JA_ATIVA") {
        // O servidor releu e a conta já está pronta: atualiza a tela em vez de mostrar erro.
        toast.info(mensagemErro(e));
        void queryClient.invalidateQueries({ queryKey: KEY_RECEBIMENTOS });
        return;
      }
      toast.erro(mensagemErro(e));
    }
  }

  if (isLoading) {
    return <Esqueleto linhas={2} altura={120} className="p-2" />;
  }

  if (isError || !conta) {
    return (
      <Card>
        <p className="text-sm text-gray-600">
          Não foi possível carregar a sua conta de recebimento. Recarregue a página em instantes.
        </p>
      </Card>
    );
  }

  const a = apresentarConta(conta, dono);
  const { bolinha, Icone } = TOM[a.tom];
  const atualizado = textoAtualizadoEm(conta.detalhes?.sincronizadoEm ?? null);
  const avisoSuspenso = avisoPagamentoOnlineSuspenso(conta);

  return (
    <div className="space-y-4">
      <CabecalhoPagina
        titulo="Recebimentos"
        subtitulo="A conta em que você recebe os pagamentos online dos seus clientes. Com ela pronta, você liga a cobrança na hora do agendamento em Agendamento › Configurações."
      />

      {/*
        Volta do Stripe. NÃO afirma "está atualizado": a leitura do Stripe é fail-open, então a
        tela diz QUANDO foi a última leitura, e deixa o estado abaixo falar.
      */}
      {retorno === "retorno" && (
        <div
          role="status"
          className="rounded-forma-md border border-primaria-100 bg-primaria-50 p-4 text-sm text-primaria-600"
        >
          <strong className="font-semibold">Voltamos do Stripe.</strong>{" "}
          {atualizado ? `${atualizado}.` : "Estamos conferindo o seu cadastro."}
        </div>
      )}
      {retorno === "expirado" && (
        <div role="status" className="rounded-forma-md border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          O link do cadastro expirou. Toque em <strong>Continuar cadastro</strong> para gerar outro.
        </div>
      )}

      {/*
        core/0053 (C8): o estado da conta, os avisos e as ações num card só. Antes eram três blocos soltos, e sem conta
        conectada o card de ação ficava vazio à esquerda com um botão perdido à direita.
      */}
      <Card className="space-y-4">
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${bolinha}`}
            aria-hidden="true"
          >
            <Icone className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-gray-900">{a.titulo}</h2>
            <p className="mt-1 text-sm text-gray-600">{a.texto}</p>
            {a.rotuloOrigem && <p className="mt-1 text-xs text-gray-500">{a.rotuloOrigem}</p>}
            {a.notaPapel && <p className="mt-2 text-sm font-medium text-gray-800">{a.notaPapel}</p>}
          </div>
        </div>

        {(avisoSuspenso || a.avisos.length > 0) && (
          <ul className="space-y-2">
            {[...(avisoSuspenso ? [avisoSuspenso] : []), ...a.avisos].map((aviso) => (
              <li
                key={aviso}
                className="flex items-start gap-2 rounded-forma-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"
              >
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{aviso}</span>
              </li>
            ))}
          </ul>
        )}

        {(a.rotuloAcao || a.rotuloVincular || a.mostrarLinkStripe || atualizado) && (
          <div className="flex flex-col gap-3 border-t border-gray-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {/* Só com leitura feita: sem ela, nada de texto vazio ocupando a esquerda. */}
            {atualizado ? (
              <p className="min-w-0 text-xs text-gray-500">{atualizado}</p>
            ) : (
              <span className="hidden sm:block" />
            )}
            {/*
              `shrink-0` no wrapper: senão o `justify-end` empurra os botões por cima do texto. No celular, botões
              empilhados em largura total com o principal EMBAIXO; a partir do `sm`, à direita com o principal por
              último (core/0041, E18).
            */}
            <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
              {a.mostrarLinkStripe && (
                <a
                  href={PAINEL_STRIPE}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-forma-botao border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
                >
                  Abrir meu Stripe
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
              {a.rotuloVincular && (
                <Button
                  type="button"
                  variant="outline"
                  className="w-full sm:w-auto"
                  disabled={indoParaOStripe}
                  onClick={() => void irParaOVinculo(a.confirmarTrocaAoVincular)}
                >
                  {a.rotuloVincular}
                </Button>
              )}
              {a.rotuloAcao && a.acao === "abrir_stripe" && (
                // core/0041 (C14): a conta que o lojista já tinha resolve pendências no Stripe dele — link, sem POST.
                <a
                  href={PAINEL_STRIPE}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-forma-botao bg-primaria-500 px-4 py-2 text-sm font-medium text-sobre-primaria transition-colors hover:bg-primaria-600 hover:text-sobre-primaria-600"
                >
                  {a.rotuloAcao}
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                </a>
              )}
              {a.rotuloAcao && a.acao !== "abrir_stripe" && (
                <Button type="button" className="w-full sm:w-auto" disabled={indoParaOStripe} onClick={irParaOCadastro}>
                  {indoParaOStripe ? "Abrindo o Stripe…" : a.rotuloAcao}
                </Button>
              )}
            </div>
          </div>
        )}
      </Card>

      {/* core/0053 (C9): o "Como funciona" em três itens com ícone, o mesmo texto de antes. */}
      <section aria-labelledby="como-funciona-recebimentos">
        <h2 id="como-funciona-recebimentos" className="mb-2 text-sm font-semibold text-gray-800">
          Como funciona
        </h2>
        <ul className="grid gap-3 sm:grid-cols-3">
          {COMO_FUNCIONA.map(({ Icone: IconeItem, texto }) => (
            <li key={texto} className="flex items-start gap-3 rounded-xl border bg-white p-4 shadow-sm sm:flex-col">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primaria-50 text-primaria-600"
                aria-hidden="true"
              >
                <IconeItem className="h-4 w-4" />
              </span>
              <p className="text-sm text-gray-600">{texto}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
