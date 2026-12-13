import { AxiosError } from "axios";

/** Formata um instante ISO como "HH:mm" no fuso do estabelecimento. */
export function horaNoFuso(iso: string, timezone: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: timezone
  }).format(new Date(iso));
}

/**
 * Hora "HH:mm" a partir de um ISO que já carrega o offset do fuso do tenant (ex.:
 * "2026-07-10T09:00:00.000-03:00" → "09:00"). Lê o relógio de parede direto do ISO — não
 * depende de saber o timezone do tenant no cliente.
 */
export function horaLocalISO(iso: string): string {
  return iso.slice(11, 16);
}

/** Formata um dia civil "YYYY-MM-DD" como "seg, 10 de jul". */
export function diaLongo(diaISO: string): string {
  // Meio-dia UTC evita virar o dia por causa de offset ao formatar só a data.
  const d = new Date(`${diaISO}T12:00:00Z`);
  return new Intl.DateTimeFormat("pt-BR", {
    weekday: "short",
    day: "2-digit",
    month: "short"
  }).format(d);
}

/** Primeira letra maiúscula (para determinante em início de frase, ex.: "suas" → "Suas"). */
export function capitalizar(texto: string): string {
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : texto;
}

/** Formata valor em centavos como "R$ 00,00". */
export function reais(centavos: number): string {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL"
  }).format(centavos / 100);
}

/**
 * Texto de "reserva não encontrada" (0021). Exportado porque a página do token o mostra também
 * para um token MALFORMADO, sem ir ao servidor: os dois casos têm de dizer a mesma coisa.
 */
export const MENSAGEM_RESERVA_NAO_ENCONTRADA = "Reserva não encontrada.";

const MENSAGENS: Record<string, string> = {
  RATE_LIMITED: "Muitas tentativas. Aguarde um instante e tente de novo.",
  MUITOS_HOLDS: "Você tem reservas demais em andamento. Tente mais tarde.",
  SLOT_EM_HOLD: "Esse horário está sendo reservado por outra pessoa. Escolha outro.",
  SLOT_INDISPONIVEL: "Esse horário não está mais disponível. Escolha outro.",
  HOLD_EXPIRADO: "O tempo para confirmar expirou. Escolha o horário de novo.",
  ENTITLEMENT_REQUIRED: "Este estabelecimento não está com o agendamento ativo.",
  // 0018: era "Link de agendamento inválido." — uma frase que culpa quem tem o link CERTO de um
  // estabelecimento suspenso e o manda procurar um erro que não existe (reenviar, pedir o link
  // de novo, desconfiar do próprio WhatsApp).
  //
  // ⚠️ Depois do guard do `TemaTenant`, este mapa só sobra para o caminho de MUTATION: um
  // estabelecimento suspenso no meio da sessão faz o "Finalizar" responder `404`, e aí o texto
  // vira toast em vez de tela.
  TENANT_NOT_FOUND:
    "Infelizmente esse link não está disponível por enquanto, tente novamente mais tarde.",
  RESERVA_NOT_FOUND: MENSAGEM_RESERVA_NAO_ENCONTRADA,
  VALIDATION_ERROR: "Confira os dados informados.",
  // 0023: a api dá a MESMA resposta para código errado, vencido, já usado ou esgotado — a tela
  // também. Decidir pelo `code`, nunca pelo status: um `400 VALIDATION_ERROR` também é 400.
  CODIGO_INVALIDO: "Código inválido ou expirado. Peça um novo.",
  // 0024: a sessão acabou (saiu em outro aparelho, venceu) — a tela volta a pedir para entrar.
  CONSUMIDOR_SEM_SESSAO: "Entre para ver suas reservas.",
  CARRINHO_VAZIO: "Adicione ao menos um serviço para agendar.",
  CARRINHO_CHEIO: "Você atingiu o limite de serviços por agendamento.",
  SERVICO_REPETIDO: "Esse serviço já está no seu agendamento.",
  // 0022: por padrão o carrinho é de uma pessoa só (qualquer profissional); com a opção da 0049, só o mesmo
  // profissional conflita. O texto vale nos dois casos.
  CARRINHO_CONFLITANTE:
    "Dois serviços do seu agendamento ficariam no mesmo horário. Ajuste um deles.",
  // 0025: a escolha de opções deixou de valer — em geral o estabelecimento mudou os tipos no meio
  // do caminho. A tela oferece "Escolher de novo".
  OPCAO_INVALIDA: "As opções deste serviço mudaram. Escolha de novo.",
  OPCAO_UNICA: "As opções deste serviço mudaram. Escolha de novo.",
  OPCAO_OBRIGATORIA: "As opções deste serviço mudaram. Escolha de novo.",
  OBSERVACAO_INVALIDA: "As opções deste serviço mudaram. Escolha de novo.",
  OBSERVACAO_OBRIGATORIA: "As opções deste serviço mudaram. Escolha de novo.",
  OPCOES_EXCEDEM_LIMITE:
    "Com essas opções o serviço passa do tempo ou do valor máximo. Escolha menos opções.",
  // 0029 — pagamento online na reserva. Linguagem leiga: nada de "sessão", "Checkout" ou "Stripe".
  // `PAGAMENTO_INDISPONIVEL` tem dois status (409 = o estabelecimento não está cobrando online agora;
  // 503 = o pagamento não respondeu): o texto aqui serve aos dois, e `lib/pagamento.ts` completa pela
  // situação ("tente de novo" só no 503).
  PAGAMENTO_OBRIGATORIO: "Este estabelecimento pede o pagamento na hora de reservar.",
  PAGAMENTO_INDISPONIVEL: "O pagamento online está indisponível agora.",
  MEIO_INDISPONIVEL: "Essa forma de pagamento não está disponível agora. Escolha outra.",
  MUITOS_PAGAMENTOS: "Muitas tentativas de pagamento agora. Aguarde alguns minutos e tente de novo.",
  PAGAMENTO_JA_CONFIRMADO: "Esta reserva já foi paga.",
  PAGAMENTO_EM_PROCESSAMENTO: "Seu pagamento está sendo confirmado. Aguarde um instante.",
  PAGAMENTO_EM_ANDAMENTO: "Seu pagamento já está sendo preparado. Aguarde um instante.",
  PAGAMENTO_ENCERRADO: "Este pagamento foi encerrado. Faça a reserva de novo.",
  PAGAMENTO_INEXISTENTE: "Não encontramos um pagamento para esta reserva. Confirme pela etapa de dados.",
  LIMITE_DE_TENTATIVAS: "O tempo para pagar esta reserva acabou. Faça a reserva de novo.",
  DADOS_RECUSADOS_PELO_PAGAMENTO:
    "O pagamento não aceitou o e-mail informado. Confira o e-mail e tente de novo.",
  RESERVA_PAGA:
    "Esta reserva foi paga online. Para cancelar, fale com o estabelecimento.",
  // 0030 — cancelamento de reserva paga: a página relê a prévia e pede nova confirmação.
  CONDICAO_DE_REEMBOLSO_MUDOU: "As condições de devolução mudaram. Confira de novo antes de cancelar.",
  REEMBOLSO_NAO_CONFIRMADO: "Confira o valor que volta antes de cancelar.",
  // 0039 — a reserva começou enquanto a página estava aberta.
  RESERVA_JA_COMECOU: "Esta reserva já começou. Para qualquer ajuste, fale com o estabelecimento."
};

/**
 * Código do erro da API (`AppError.code`), quando existe — para a tela poder REAGIR a um erro
 * específico em vez de só mostrar texto. Ex.: `ENTITLEMENT_REQUIRED` troca a página inteira
 * pela tela de indisponibilidade (0004), em vez de virar um toast sem saída.
 */
export function codigoErro(erro: unknown): string | undefined {
  return (erro as { response?: { data?: { code?: string } } })?.response?.data?.code;
}

/**
 * HTTP da resposta, quando houve resposta.
 *
 * ⚠️ Devolve `undefined` **de verdade** quando não houve resposta nenhuma — offline, DNS fora,
 * túnel caído. Essa distinção é o motivo do helper existir: quem decide re-tentar
 * (`lib/retry.ts`) precisa separar "o servidor respondeu e o veredito é este" de "a resposta
 * nem chegou".
 */
export function statusErro(erro: unknown): number | undefined {
  return (erro as { response?: { status?: number } })?.response?.status;
}

/**
 * O erro é a recusa do SCHEMA no cliente (0020) — o `XInput.parse(input)` da camada `lib/api`,
 * que joga antes de a requisição sair?
 *
 * Reconhecido pela FORMA (`name` + `issues`), e não por `instanceof ZodError`: com duas cópias
 * do zod no bundle (a do app e a de `@aurea/contracts`), o `instanceof` falharia em silêncio e a
 * tela voltaria a dizer "Algo deu errado".
 */
export function ehErroDeValidacao(erro: unknown): boolean {
  const e = erro as { name?: unknown; issues?: unknown } | null;
  return !!e && e.name === "ZodError" && Array.isArray(e.issues);
}

/** Mensagem amigável (PT-BR) a partir de um erro de request (trata 429/4xx). */
export function mensagemDeErro(erro: unknown): string {
  // 0020: o corpo foi recusado pelo contrato antes de sair — mesmo texto do 400 do servidor.
  if (ehErroDeValidacao(erro)) return MENSAGENS.VALIDATION_ERROR!;
  if (erro instanceof AxiosError) {
    const code = erro.response?.data?.code as string | undefined;
    if (code && MENSAGENS[code]) return MENSAGENS[code];
    const msg = erro.response?.data?.message as string | undefined;
    if (msg) return msg;
  }
  return "Algo deu errado. Tente novamente.";
}
