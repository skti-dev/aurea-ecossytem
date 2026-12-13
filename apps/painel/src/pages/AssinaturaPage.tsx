import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { AlertTriangle, ExternalLink, MessageCircle } from "lucide-react";
import { Button, Esqueleto } from "@aurea/ui";
import type {
  AssinaturaPainel,
  EstadoAssinatura,
  OrigemDoPrazo,
  PlanoKey
} from "@aurea/contracts";
import { Card, TituloSecao } from "../components/campos";
import { SeletorPlanos } from "../components/SeletorPlanos";
import {
  diasDeTesteRestantes,
  diasRestantes,
  useAssinaturaAguardandoPagamento
} from "../hooks/useAssinatura";
import { criarCheckout, criarPortal } from "../lib/api/assinatura";
import { useIrParaOStripe } from "../hooks/useIrParaOStripe";
import { linkWhatsapp } from "../lib/suporte";

/** Data por extenso, no fuso de quem está olhando. */
/**
 * A linha da vitrine durante o teste (core/0036, D3): assinar agora não joga fora os dias que faltam.
 *
 * A data só aparece com mais de 49 h de teste (A3): nas últimas 48 h o Stripe exige um trial mínimo, e a
 * primeira cobrança sai um pouco DEPOIS do fim do teste — escrever a data do teste ali seria impreciso.
 */
function textoCobrancaNoTeste(trialEndsAt: string | null): string {
  const LIMITE_MS = 49 * 60 * 60 * 1000;
  if (trialEndsAt && new Date(trialEndsAt).getTime() - Date.now() > LIMITE_MS) {
    return `A cobrança só começa quando o seu teste acabar, em ${dataLonga(trialEndsAt)}. Até lá, nada muda.`;
  }
  return "A cobrança só começa quando o seu teste acabar. Até lá, nada muda.";
}

function dataLonga(iso: string): string {
  return new Date(iso).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric"
  });
}

/** "faltam 3 dias" / "falta 1 dia" / "hoje é o último dia". */
function contagem(dias: number): string {
  if (dias <= 0) return "hoje é o último dia";
  return dias === 1 ? "falta 1 dia" : `faltam ${dias} dias`;
}

interface Aparencia {
  titulo: string;
  tom: string;
  descricao: (a: AssinaturaPainel) => string;
}

/**
 * A aparência de um estado: ou uma só, ou **uma por origem do prazo** (0013).
 *
 * ⚠️ O `Record<EstadoAssinatura, …>` é mantido como raiz de propósito. Ele é o que faz um 6º
 * `EstadoAssinatura` **não compilar** até alguém escrever o texto dele. Trocá-lo por um
 * `switch` sobre `(estado, origem)` compilaria com combinação faltando e cairia em `undefined`
 * ⇒ `aparencia.tom` estoura — justamente nesta tela, a única alcançável com o acesso vencido.
 * A casa já pagou essa lição na 0010 (`admin.ts` trocou `z.record` por `z.object`).
 */
type AparenciaDoEstado = Aparencia | Record<OrigemDoPrazo, Aparencia>;

/**
 * Cada estado conta uma história diferente para o lojista. Linguagem leiga de ponta a
 * ponta: ele não precisa saber o que é "entitlement", "trial" ou "graça" — precisa saber
 * até quando pode usar e o que acontece se não fizer nada.
 *
 * ⚠️ E a partir da 0013, `em_graca` e `vencida` contam histórias diferentes conforme **qual
 * prazo** acabou. A regra é a mesma nos dois casos (decisão da 0005: uma tolerância só), mas
 * dizer "seu teste terminou" a quem paga há meses é o painel desmentindo o extrato do lojista.
 */
const APARENCIA: Record<EstadoAssinatura, AparenciaDoEstado> = {
  ativa: {
    titulo: "Assinatura ativa",
    tom: "border-green-200 bg-green-50 text-green-900",
    descricao: (a) => {
      const proxima = a.fimDoPeriodo
        ? ` Sua próxima cobrança é em ${dataLonga(a.fimDoPeriodo)}.`
        : "";
      return `Seu agendamento online está funcionando normalmente.${proxima}`;
    }
  },
  em_teste: {
    titulo: "Período de teste",
    tom: "border-primaria-100 bg-primaria-50 text-primaria-600",
    descricao: (a) => {
      const dias = diasDeTesteRestantes(a);
      const quando = a.trialEndsAt ? ` (até ${dataLonga(a.trialEndsAt)})` : "";
      return dias === null
        ? "Você está testando o Aurea gratuitamente."
        : `Você está testando o Aurea gratuitamente — ${contagem(dias)}${quando}.`;
    }
  },
  em_graca: {
    teste: {
      titulo: "Seu teste terminou",
      tom: "border-amber-200 bg-amber-50 text-amber-900",
      descricao: (a) => {
        const dias = diasRestantes(a);
        const quando = a.fimDoAcesso ? ` (até ${dataLonga(a.fimDoAcesso)})` : "";
        return dias === null
          ? "Seu agendamento online continua no ar por mais alguns dias."
          : `Seu agendamento online continua no ar por mais um tempo — ${contagem(dias)}${quando}. ` +
              "Depois disso, a página de agendamento sai do ar e você não recebe novos agendamentos.";
      }
    },
    /**
     * O lojista PAGA e a renovação não se confirmou. Até a 0013 ele lia "Seu teste terminou".
     *
     * A fala é deliberadamente sem acusação: pode ser cartão recusado, mas pode ser um evento
     * do Stripe que não chegou até nós — e nesse caso a culpa é nossa. "Não conseguimos
     * confirmar" é verdade nos dois casos; "sua cobrança falhou" só é verdade num deles, e
     * dizer isso a quem está em dia é pior do que não dizer nada.
     */
    periodo_pago: {
      titulo: "Sua assinatura não renovou",
      tom: "border-amber-200 bg-amber-50 text-amber-900",
      descricao: (a) => {
        const dias = diasRestantes(a);
        const quando = a.fimDoAcesso ? ` (até ${dataLonga(a.fimDoAcesso)})` : "";
        const prazo =
          dias === null
            ? "Seu agendamento online continua no ar por mais alguns dias."
            : `Seu agendamento online continua no ar por mais um tempo — ${contagem(dias)}${quando}.`;
        return (
          `Não conseguimos confirmar a renovação da sua assinatura. ${prazo} ` +
          "Depois disso, a página de agendamento sai do ar. Confira os dados de pagamento em " +
          "“Gerenciar assinatura”."
        );
      }
    }
  },
  vencida: {
    teste: {
      titulo: "Assine para continuar",
      tom: "border-red-200 bg-red-50 text-red-900",
      descricao: () =>
        "Seu período de teste terminou. Sua página de agendamento saiu do ar e você não está " +
        "recebendo novos agendamentos. Os horários já marcados continuam valendo, e seus " +
        "clientes seguem recebendo os avisos normalmente."
    },
    /**
     * Quem pagava e parou. Ele não "terminou um teste" — tinha uma assinatura.
     *
     * ⚠️ O texto manda para o PORTAL e **não** oferece escolher um plano, porque aqui a
     * vitrine não está na tela: este ramo só é alcançável com o nosso `status` em `ativa` (é o
     * teto do período pago que produz `vencida` com origem `periodo_pago`), e `mostrarPlanos`
     * esconde os planos exatamente nesse caso — o checkout responderia 409. Prometer um botão
     * que não existe logo abaixo seria a mesma falha que esta feature veio consertar, só que
     * na direção oposta.
     */
    periodo_pago: {
      titulo: "Sua assinatura não foi renovada",
      tom: "border-red-200 bg-red-50 text-red-900",
      descricao: () =>
        "Sua página de agendamento saiu do ar e você não está recebendo novos agendamentos. " +
        "Para voltar, confira os dados de pagamento em “Gerenciar assinatura”. Os horários já " +
        "marcados continuam valendo, e seus clientes seguem recebendo os avisos normalmente."
    }
  },
  encerrada: {
    titulo: "Assine para continuar",
    tom: "border-gray-200 bg-gray-50 text-gray-900",
    descricao: () =>
      "Sua assinatura foi encerrada e a página de agendamento não está mais no ar. " +
      "Os horários já marcados continuam valendo."
  }
};

/**
 * Cancelou, mas o período pago ainda corre.
 *
 * Não é um estado de `EstadoAssinatura` — para a regra de acesso continua sendo `ativa`, e
 * assim tem de ser: o lojista pagou até o fim do ciclo e usa até lá. Mas contar isso com o
 * título "Assinatura ativa" e "funcionando normalmente" é o painel discordando do que o
 * lojista acabou de fazer no portal: ele cancelou, voltou para cá e leu que está tudo como
 * antes. A informação que falta é justamente a data em que acaba.
 *
 * Âmbar e não verde pelo mesmo motivo da faixa de graça: há prazo correndo e uma decisão a
 * tomar (voltar atrás, se quiser), mesmo com tudo funcionando agora.
 */
const APARENCIA_CANCELANDO: Aparencia = {
  titulo: "Assinatura cancelada",
  tom: "border-amber-200 bg-amber-50 text-amber-900",
  descricao: (a) =>
    a.fimDoPeriodo
      ? `Você cancelou sua assinatura. Seu agendamento online continua no ar até ` +
        `${dataLonga(a.fimDoPeriodo)} — depois dessa data a sua página sai do ar e você deixa ` +
        "de receber novos agendamentos. Mudou de ideia? Dá para reativar em " +
        "“Gerenciar assinatura”."
      : "Você cancelou sua assinatura. Seu agendamento online continua no ar até o fim do " +
        "período já pago. Mudou de ideia? Dá para reativar em “Gerenciar assinatura”."
};

/**
 * Escolhe a aparência do estado, desdobrando por origem quando o estado tem duas histórias.
 *
 * O `null` de `origemDoPrazo` não chega aqui nos estados desdobrados — `em_graca` e `vencida`
 * só nascem dentro de `graca()`, que sempre tem um prazo, e o contrato trava isso por teste.
 * O fallback existe para o dia em que alguém quebrar essa invariante do outro lado: melhor a
 * tela contar a história do teste do que explodir na única página alcançável sem acesso.
 */
function aparenciaDe(
  estado: EstadoAssinatura,
  origem: OrigemDoPrazo | null
): Aparencia {
  const entrada = APARENCIA[estado];
  if ("titulo" in entrada) {
    return entrada;
  }
  return entrada[origem ?? "teste"];
}

/** Estados em que o lojista não tem acesso ao módulo — a tela vira paywall. */
const BLOQUEADO: EstadoAssinatura[] = ["vencida", "encerrada"];

/**
 * Situação da assinatura (0004) e a porta de saída do paywall (0005).
 *
 * É a única tela do painel que continua alcançável com o acesso vencido — se ela também
 * caísse, o lojista receberia um erro ao tentar descobrir por que está recebendo erros.
 *
 * O que a 0005 mudou: até aqui a tela terminava em "fale com o atendimento", porque não havia
 * como pagar. Agora há um botão por plano, com o preço, e o atendimento virou plano B — com
 * link direto de WhatsApp, em vez de "o canal que você já conhece".
 *
 * O preço aparece, mas continua **não morando aqui**: é lido do Stripe a cada consulta
 * (`SeletorPlanos`). Copiá-lo para o nosso lado criaria um segundo lugar para o número
 * envelhecer — o lojista veria um valor na tela e outro no checkout.
 */
export function AssinaturaPage() {
  const [params, setParams] = useSearchParams();
  const retorno = params.get("checkout");

  const [aguardando, setAguardando] = useState(retorno === "sucesso");
  const { data: assinatura, isLoading, isError } =
    useAssinaturaAguardandoPagamento(aguardando);

  const { indoParaOStripe, irParaOStripe } = useIrParaOStripe();

  // Confirmou: some o aviso de espera e limpa a URL, para um F5 não reabrir o estado.
  useEffect(() => {
    if (aguardando && assinatura?.estado === "ativa") {
      setAguardando(false);
      setParams({}, { replace: true });
    }
  }, [aguardando, assinatura?.estado, setParams]);

  if (isLoading) {
    return <Esqueleto linhas={2} altura={140} className="p-2" />;
  }

  if (isError || !assinatura) {
    return (
      <Card>
        <p className="text-sm text-gray-600">
          Não foi possível carregar a situação da sua assinatura. Recarregue a página em
          instantes.
        </p>
      </Card>
    );
  }

  const cancelando = assinatura.estado === "ativa" && assinatura.cancelaNoFimDoPeriodo;
  const aparencia = cancelando
    ? APARENCIA_CANCELANDO
    : aparenciaDe(assinatura.estado, assinatura.origemDoPrazo);
  const bloqueado = BLOQUEADO.includes(assinatura.estado);
  /**
   * A vitrine aparece enquanto não há assinatura paga. Com assinatura paga, trocar de plano
   * (subir ou descer) acontece no PORTAL do Stripe — decisão do Augusto, 2026-08-18: ele já
   * faz o cálculo proporcional dos dias e todos os casos de borda, que replicar aqui custaria
   * semanas para chegar ao mesmo lugar.
   *
   * ⚠️ **`status`, não `estado`** (0013). Até aqui os dois coincidiam na prática; deixaram de
   * coincidir quando o teto do período pago passou a produzir `em_graca`/`vencida` com o nosso
   * `status` ainda em `ativa`. E é `status` que responde a pergunta certa — *"o checkout
   * recusaria?"* —, porque ele é `ativa` exatamente quando o Stripe disse
   * `active|trialing|past_due`, que é o conjunto que faz `reusarCustomer` lançar **409
   * `JA_ASSINADO`** (a guarda contra cobrança duplicada). Mostrar a vitrine ali é oferecer a
   * saída que a própria API recusa; a saída real é o portal.
   *
   * ⚠️ E o erro simétrico, que é pior: **não** usar `origemDoPrazo` aqui. `encerrada` também é
   * "período pago", e para ela o checkout **funciona** — assinatura `canceled` no Stripe não
   * impede um novo checkout (há teste em `cobranca.http.spec.ts` afirmando isso). Esconder a
   * vitrine de quem pagou, cancelou e quer voltar trocaria um 409 por um beco sem saída, numa
   * tela intitulada "Assine para continuar". Com `status`, esse lojista (que é `cancelada`)
   * continua vendo os planos.
   */
  const mostrarPlanos = assinatura.status !== "ativa";

  return (
    <div className="space-y-4">
      <TituloSecao>Assinatura</TituloSecao>

      {/*
        Retorno do checkout. NÃO afirma que deu certo: quem confirma o pagamento é o webhook,
        e ele pode chegar segundos depois. Dizer "assinatura ativa!" antes disso e a tela
        continuar bloqueada seria pior do que não dizer nada.

        "Assinatura recebida", e não "Pagamento recebido" (core/0036): quem assina durante o teste
        só deixa o cartão — a primeira cobrança sai quando o teste acaba.
      */}
      {aguardando && (
        <div
          role="status"
          className="rounded-lg border border-primaria-100 bg-primaria-50 p-4 text-sm text-primaria-600"
        >
          <strong className="font-semibold">Assinatura recebida.</strong> Estamos confirmando
          com a operadora — isso costuma levar alguns segundos. Você não precisa fazer mais
          nada; se demorar, recarregue a página em instantes.
        </div>
      )}

      {/*
        Falha de cobrança. Aparece com o acesso AINDA funcionando, que é exatamente quando o
        lojista consegue resolver sem perder nada.
      */}
      {assinatura.pagamentoPendente && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p>
              Não conseguimos fazer a cobrança no seu cartão. Vamos tentar de novo nos
              próximos dias, mas o mais rápido é atualizar os dados de pagamento.
            </p>
            {assinatura.podeGerenciarCobranca && (
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                disabled={indoParaOStripe}
                onClick={() => irParaOStripe(() => criarPortal())}
              >
                Atualizar forma de pagamento
              </Button>
            )}
          </div>
        </div>
      )}

      <div className={`rounded-lg border p-4 ${aparencia.tom}`}>
        <h2 className="text-base font-semibold">{aparencia.titulo}</h2>
        <p className="mt-1 text-sm">{aparencia.descricao(assinatura)}</p>
      </div>

      {mostrarPlanos && (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-gray-800">
            {bloqueado ? "Escolha um plano para voltar ao ar" : "Escolha seu plano"}
          </h3>
          {assinatura.estado === "em_teste" && (
            <p className="text-sm text-gray-600">{textoCobrancaNoTeste(assinatura.trialEndsAt)}</p>
          )}
          <SeletorPlanos
            planoAtual={assinatura.planoKey}
            assinaturaPaga={assinatura.estado === "ativa"}
            ocupado={indoParaOStripe}
            onEscolher={(plano: PlanoKey) =>
              irParaOStripe(() => criarCheckout(plano))
            }
          />
          <p className="text-xs text-gray-500">
            O pagamento é processado com segurança pelo Stripe. Você confirma o valor antes de
            pagar, e pode trocar de plano ou cancelar quando quiser.
          </p>
        </div>
      )}

      <Card>
        <div className="flex flex-col gap-3">
          {assinatura.podeGerenciarCobranca && (
            <div>
              <Button
                variant="outline"
                disabled={indoParaOStripe}
                onClick={() => irParaOStripe(() => criarPortal())}
              >
                Gerenciar assinatura
                <ExternalLink className="ml-2 h-4 w-4" aria-hidden="true" />
              </Button>
              <p className="mt-2 text-xs text-gray-500">
                Trocar de plano, atualizar o cartão, ver suas faturas ou cancelar.
              </p>
            </div>
          )}

          {/*
            Atendimento humano. Era o texto que FECHAVA esta tela antes da 0005 ("use o canal
            que você já conhece") — sem link e sem número, ou seja, uma saída que dependia de o
            lojista já saber o caminho. Agora é um link direto, e o assunto já vai escrito.
          */}
          <div>
            <p className="text-sm text-gray-600">Prefere falar com uma pessoa?</p>
            <a
              href={linkWhatsapp(
                "Olá! Tenho dúvidas sobre os planos do Aurea e queria entender qual é o melhor para mim."
              )}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-2 rounded-md border border-gray-300 px-3 py-2 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50"
            >
              <MessageCircle className="h-4 w-4" aria-hidden="true" />
              Tirar dúvidas no WhatsApp
            </a>
          </div>
        </div>
      </Card>

      {/*
        Porta para a conta de RECEBIMENTO (core/0020). Discreta de propósito: esta tela é sobre
        pagar a SeabraTech, e aquela é sobre receber dos clientes — produtos diferentes. Mas com o
        módulo bloqueado esta é a única tela alcançável, e a conta pode ser preparada mesmo assim.
      */}
      <p className="text-center text-xs text-gray-500">
        Quer receber pagamentos online dos seus clientes?{" "}
        <Link to="/recebimentos" className="font-medium text-primaria-600 underline">
          Veja sua conta de recebimento
        </Link>
        .
      </p>

      {bloqueado && (
        <Card>
          <h3 className="text-sm font-semibold text-gray-800">O que continua funcionando</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-gray-600">
            <li>Os agendamentos que já estavam marcados seguem valendo.</li>
            <li>Seus clientes continuam recebendo confirmação e lembrete por e-mail.</li>
            <li>Eles ainda conseguem consultar ou cancelar pelo link que receberam.</li>
          </ul>
        </Card>
      )}
    </div>
  );
}
