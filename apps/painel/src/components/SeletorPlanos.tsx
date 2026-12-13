import { Check } from "lucide-react";
import { Button } from "@aurea/ui";
import type { PlanoDisponivel, PlanoKey, PrecoPlano } from "@aurea/contracts";
import { Card } from "./campos";
import { usePlanos } from "../hooks/useAssinatura";
import { linkWhatsapp } from "../lib/suporte";

/** "R$ 89,90/mês". Centavos → texto, sem nunca passar por float. */
function precoLegivel(preco: PrecoPlano): string {
  const valor = (preco.centavos / 100).toLocaleString("pt-BR", {
    style: "currency",
    currency: preco.moeda.toUpperCase()
  });
  return `${valor}/${preco.intervalo === "ano" ? "ano" : "mês"}`;
}

interface Props {
  /** Plano em vigor — marcado como atual e não oferecido como compra. */
  planoAtual: PlanoKey;
  /** O lojista já tem assinatura paga? Aí a troca é no portal, não num checkout novo. */
  assinaturaPaga: boolean;
  ocupado: boolean;
  onEscolher: (plano: PlanoKey) => void;
}

/**
 * Vitrine dos planos (0005).
 *
 * Mostra o preço vindo do Stripe em vez de um número nosso: o valor mora no dashboard, e
 * repeti-lo aqui criaria um segundo lugar para ele ficar desatualizado — o lojista veria um
 * preço na tela e outro no checkout, que é o pior erro possível numa tela de cobrança.
 *
 * Plano sem preço configurado não chega até aqui: a API não oferece o que não conseguiria
 * cobrar.
 */
export function SeletorPlanos({ planoAtual, assinaturaPaga, ocupado, onEscolher }: Props) {
  const { data: planos, isLoading, isError } = usePlanos();

  if (isLoading) {
    return <div className="p-2 text-sm text-gray-500">Carregando planos…</div>;
  }

  /**
   * Sem planos configurados (nenhum `price_…` cadastrado ainda) a tela não pode fingir que
   * existe um caminho de compra. O atendimento continua sendo saída, e é o que a
   * `AssinaturaPage` diz logo abaixo.
   */
  if (isError || !planos || planos.length === 0) {
    return (
      <Card>
        <p className="text-sm text-gray-600">
          Não foi possível carregar os planos agora. Recarregue a página em instantes ou{" "}
          <a
            href={linkWhatsapp("Olá! Não estou conseguindo ver os planos do Aurea no painel.")}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-primaria-600 underline"
          >
            fale com a gente no WhatsApp
          </a>
          .
        </p>
      </Card>
    );
  }

  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {planos.map((plano) => (
        <CartaoPlano
          key={plano.key}
          plano={plano}
          atual={plano.key === planoAtual && assinaturaPaga}
          ocupado={ocupado}
          onEscolher={onEscolher}
        />
      ))}
    </div>
  );
}

function CartaoPlano({
  plano,
  atual,
  ocupado,
  onEscolher
}: {
  plano: PlanoDisponivel;
  atual: boolean;
  ocupado: boolean;
  onEscolher: (plano: PlanoKey) => void;
}) {
  return (
    <div
      className={`flex flex-col rounded-lg border p-4 ${
        plano.destaque ? "border-primaria-400 bg-primaria-50" : "border-gray-200 bg-white"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-base font-semibold text-gray-900">{plano.nome}</h3>
        {plano.destaque && !atual && (
          <span className="rounded-full bg-primaria-500 px-2 py-0.5 text-xs font-medium text-sobre-primaria">
            Mais escolhido
          </span>
        )}
      </div>

      <p className="mt-2 text-lg font-semibold text-gray-900">
        {plano.preco ? (
          precoLegivel(plano.preco)
        ) : (
          // Stripe fora do ar ou preço apagado: a opção continua, o valor aparece no checkout.
          <span className="text-sm font-normal text-gray-500">Valor no checkout</span>
        )}
      </p>

      {plano.descricao && <p className="mt-1 text-sm text-gray-600">{plano.descricao}</p>}

      <div className="mt-4">
        {atual ? (
          <p className="flex items-center gap-1.5 text-sm font-medium text-green-700">
            <Check className="h-4 w-4" aria-hidden="true" />
            Seu plano atual
          </p>
        ) : (
          <Button
            className="w-full"
            variant={plano.destaque ? "primary" : "outline"}
            disabled={ocupado}
            onClick={() => onEscolher(plano.key)}
          >
            {ocupado ? "Abrindo…" : `Assinar ${plano.nome}`}
          </Button>
        )}
      </div>
    </div>
  );
}
