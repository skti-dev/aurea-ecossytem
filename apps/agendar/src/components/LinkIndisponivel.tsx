import { Button } from "@aurea/ui";

/**
 * Tela de link de agendamento indisponível (0018).
 *
 * Aparece quando a api responde `404 TENANT_NOT_FOUND` — o que acontece tanto para um slug que
 * não existe quanto para um estabelecimento **suspenso** (`withTenant.ts:22-27`). Antes desta
 * spec o consumidor-final caía em "Carregando…" para sempre (o `retry: 3` do `QueryClient` cru
 * nunca terminava de re-tentar um veredito permanente) ou, na página de token, numa caixinha
 * vermelha dizendo `"Link de agendamento inválido."` — uma frase que **culpa quem tem o link
 * certo** e o manda procurar um erro que não existe.
 *
 * ⚠️ EXPOSIÇÃO MÍNIMA (invariante 3): o texto NÃO diz o motivo, e não teria como dizer. A api
 * devolve um `throw` único para os dois casos — mesmo status, mesmo `code`, mesma mensagem, os
 * dois ramos saindo do mesmo `findUnique` — de propósito. Separar "não existe" de "suspenso"
 * aqui abriria no cliente um oráculo que o servidor mantém fechado, e faria de um anônimo
 * espectador de uma decisão comercial que não é dele.
 *
 * ⚠️ Paleta NEUTRA (`gray-*`) e não a vermelha do `ErroBusca`: ninguém errou nada. E o "por
 * enquanto" é escolha, não acaso — é verdadeiro nas duas causas possíveis e não promete prazo.
 *
 * ⚠️ O botão sozinho não basta, e por isso vem acompanhado da saída de contato direto (mesmo
 * precedente do `AgendamentoIndisponivel.tsx:51-54`): quem quer **cancelar** uma reserva num
 * estabelecimento suspenso não vai conseguir enquanto durar a suspensão, e mandá-lo apertar um
 * botão que não pode funcionar é o beco sem saída que esta tela existe para acabar.
 */
export function LinkIndisponivel({
  onTentar,
  tentando
}: {
  onTentar: () => void;
  tentando: boolean;
}) {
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
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M9 17H7A5 5 0 0 1 7 7h2" />
        <path d="M15 7h2a5 5 0 0 1 3.9 8.1" />
        <path d="M8 12h3M14 12h2" />
        <path d="M3 3l18 18" />
      </svg>

      <h1 className="font-titulo text-xl font-bold text-gray-900">Link indisponível</h1>

      <p className="text-sm text-gray-600">
        Infelizmente esse link não está disponível por enquanto, tente novamente mais
        tarde.
      </p>

      <p className="text-sm text-gray-600">
        Se você já tem um horário marcado, entre em contato diretamente com o
        estabelecimento.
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
