import { Button } from "@aurea/ui";
import { usePersonalizacaoTenant } from "../contexts/PersonalizacaoContext";

/**
 * Tela de agendamento online indisponível (0004).
 *
 * Aparece quando o estabelecimento está sem acesso ao módulo. Antes desta spec o
 * consumidor-final recebia um toast com `"Este estabelecimento não está com o agendamento
 * ativo."` — uma frase que não explica nada, não oferece saída e ainda insinua que ele fez
 * algo errado.
 *
 * ⚠️ EXPOSIÇÃO MÍNIMA (invariante 3): o texto NÃO diz o motivo real. Situação de assinatura,
 * pagamento ou inadimplência é informação comercial do lojista, e quem está aqui é um
 * anônimo que só queria marcar um horário — expor isso o transformaria em espectador de uma
 * cobrança que não é dele, e exporia o lojista a qualquer um com o link. O caminho oferecido
 * é o único que resolve de verdade: falar com o estabelecimento.
 *
 * ## O botão de tentar de novo (0018)
 *
 * ⚠️ Ele **não é enfeite**. O `402` é recalculado a cada requisição, contra o relógio e contra o
 * banco (`EntitlementsService.ts:96-103`, `situacaoDaLinha(sub, new Date())`): o webhook do
 * Stripe vira o status, ou o lojista regulariza, e a **próxima** chamada responde `200`. Até a
 * 0018 esta tela se curava sozinha, mas só por efeito colateral do `QueryClient` cru —
 * `staleTime: 0` mais o refetch no foco refaziam a query errada quando a pessoa voltava à aba
 * depois de pagar. Com o `retry` desligado para veredito do servidor, deixá-la sem botão
 * trocaria um spinner eterno por uma tela morta da qual só se sai com F5.
 *
 * (O refetch no foco continua ligado — ele é a outra metade da auto-cura, e é justamente por
 * isso que a 0018 não o congelou. O botão torna explícito o que era efeito de configuração
 * padrão.)
 */
export function AgendamentoIndisponivel({
  onTentar,
  tentando
}: {
  onTentar: () => void;
  tentando: boolean;
}) {
  const { nome, rotulos } = usePersonalizacaoTenant();

  return (
    <main
      className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-3 p-6 text-center"
      role="alert"
    >
      {/* SVG inline: o `agendar` é o app público e não depende de biblioteca de ícones —
          não vale puxar uma para o bundle de quem só quer marcar um horário. */}
      <svg
        className="h-10 w-10 text-gray-400"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <path d="M8 2v4M16 2v4M3 10h18" />
        <path d="M21 13V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8" />
        <path d="M17 17l4 4M21 17l-4 4" />
      </svg>

      <h1 className="font-titulo text-xl font-bold text-gray-900">
        Agendamento online indisponível
      </h1>

      <p className="text-sm text-gray-600">
        {nome
          ? `${nome} não está recebendo agendamentos por aqui no momento.`
          : "Este estabelecimento não está recebendo agendamentos por aqui no momento."}
      </p>

      <p className="text-sm text-gray-600">
        Para marcar {rotulos.servico ? `${rotulos.servico}` : "um horário"}, entre em contato
        diretamente com o estabelecimento.
      </p>

      <Button
        variant="outline"
        size="lg"
        className="mt-1 bg-white"
        disabled={tentando}
        onClick={onTentar}
      >
        {tentando ? "Tentando…" : "Tentar novamente"}
      </Button>
    </main>
  );
}
