import { z } from "zod";
import { CorHex } from "../../core/cor.js";
import { nomeExibivel } from "../../texto.js";
// 0032: limpeza na LEITURA do nome do consumidor que vai para o aviso ao estabelecimento.
export { limparTextoExibivel } from "../../texto.js";
// Limites do serviço: moram em `limites.ts` (0025), sem dependência do módulo, e são reexportados
// com os mesmos nomes. Ver o cabeçalho de lá.
import {
  MAX_BUFFER_MIN,
  MAX_DURACAO_MIN,
  MAX_VALOR_CENTAVOS,
  MIN_DURACAO_MIN
} from "./limites.js";
export * from "./limites.js";
// Tipos que complementam o serviço (0025). Mesmo cuidado: `tipos.ts` não importa este arquivo.
import {
  Escolha,
  ObservacoesDoItem,
  OpcoesIds,
  OpcoesQuery,
  TipoPublico,
  VinculoTipo
} from "./tipos.js";
export * from "./tipos.js";
// Pagamento online na reserva (0029). `pagamento.ts` é FOLHA (só zod): não importa este arquivo.
import {
  MeioPagamento,
  ModoPagamentoOnline,
  OfertaPagamento,
  PagamentoResumo,
  PRAZO_REEMBOLSO_HORAS,
  PrazoReembolsoHoras,
  PreviaCancelamento,
  urlCheckoutValida,
  urlInstrucoesPixValida
} from "./pagamento.js";
export * from "./pagamento.js";
// Primitivos de data e hora (0044): folha, reexportada com os mesmos nomes.
import { DataISO, DiaSemana, HoraMinuto } from "./primitivos.js";
export * from "./primitivos.js";
// Promoções (0044). `promocoes.ts` não importa este arquivo.
import { PrecoPromocional } from "./promocoes.js";
export * from "./promocoes.js";

/**
 * Contratos do MÓDULO de agendamento (feature 0001 — fundação/config).
 * Superfície privada (painel). Motor de slots, tela pública e demais features
 * declaram seus contratos nas suas próprias specs.
 */

// ---------------------------------------------------------------------------
// Serviços
// ---------------------------------------------------------------------------

/**
 * Entrada de criação/edição de serviço. `bufferMin` ausente = usa o padrão do módulo.
 *
 * 0021: `bufferMin` usa o MESMO teto da config. Sem ele, o intervalo do serviço contornava o
 * `MAX_BUFFER_MIN`, porque o motor usa `servico.bufferMin ?? config.bufferPadraoMin`.
 */
export const ServicoInput = z.object({
  nome: z.string().min(1).max(120),
  descricao: z.string().max(2000).optional(),
  valorCentavos: z
    .number()
    .int()
    .min(0)
    .max(MAX_VALOR_CENTAVOS, "O valor vai até R$ 1.000.000,00."),
  duracaoMin: z
    .number()
    .int()
    .min(MIN_DURACAO_MIN, `A duração mínima é de ${MIN_DURACAO_MIN} minutos.`)
    .max(MAX_DURACAO_MIN, `A duração máxima é de ${MAX_DURACAO_MIN} minutos.`),
  bufferMin: z
    .number()
    .int()
    .min(0)
    .max(MAX_BUFFER_MIN, `O intervalo depois do atendimento vai até ${MAX_BUFFER_MIN} minutos.`)
    .optional(),
  ativo: z.boolean().default(true)
});
export type ServicoInput = z.infer<typeof ServicoInput>;

/** Serviço como devolvido pela API. `midiaKey` chega na 0005 (R2); aqui é sempre null. */
export const Servico = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  descricao: z.string().nullable(),
  valorCentavos: z.number().int(),
  duracaoMin: z.number().int(),
  bufferMin: z.number().int().nullable(),
  midiaKey: z.string().nullable(),
  ativo: z.boolean(),
  /** Tipos vinculados (0025), na ordem do vínculo — no molde de `Profissional.servicoIds`. */
  tipos: z.array(VinculoTipo)
});
export type Servico = z.infer<typeof Servico>;

/** Alterna o status ativo/inativo de um serviço. */
export const AlternarAtivoInput = z.object({ ativo: z.boolean() });
export type AlternarAtivoInput = z.infer<typeof AlternarAtivoInput>;

// ---------------------------------------------------------------------------
// Profissionais (recurso genérico: pessoa, cadeira, sala…)
// ---------------------------------------------------------------------------

export const ProfissionalInput = z.object({
  nome: z.string().min(1).max(120),
  ativo: z.boolean().default(true)
});
export type ProfissionalInput = z.infer<typeof ProfissionalInput>;

export const Profissional = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  ativo: z.boolean(),
  /**
   * `true` = o profissional segue o expediente geral do estabelecimento (ao vivo);
   * `false` = tem expediente específico (faixas próprias). Ver feature 0007.
   */
  segueExpedienteGeral: z.boolean(),
  /** Serviços que este profissional executa. */
  servicoIds: z.array(z.string().uuid())
});
export type Profissional = z.infer<typeof Profissional>;

/** Define (substitui) o conjunto de serviços que o profissional executa. */
export const DefinirServicosInput = z.object({
  servicoIds: z.array(z.string().uuid())
});
export type DefinirServicosInput = z.infer<typeof DefinirServicosInput>;

/**
 * Alterna o modo de expediente do profissional (feature 0007).
 * `segueGeral: true` → volta a seguir o geral (descarta o específico);
 * `segueGeral: false` → passa a específico (semeado com uma cópia do geral).
 */
export const AlternarModoExpedienteInput = z.object({
  segueGeral: z.boolean()
});
export type AlternarModoExpedienteInput = z.infer<
  typeof AlternarModoExpedienteInput
>;

// ---------------------------------------------------------------------------
// Disponibilidade (expediente semanal recorrente)
// ---------------------------------------------------------------------------

/** Uma faixa de expediente num dia da semana. */
export const FaixaDisponibilidadeInput = z
  .object({
    diaSemana: DiaSemana,
    horaInicio: HoraMinuto,
    horaFim: HoraMinuto
  })
  .refine((f) => f.horaFim > f.horaInicio, {
    message: "horaFim deve ser maior que horaInicio.",
    path: ["horaFim"]
  });
export type FaixaDisponibilidadeInput = z.infer<typeof FaixaDisponibilidadeInput>;

/**
 * Teto de faixas num expediente semanal (0017). Sete dias vezes dez turnos é folgado para
 * qualquer expediente real (a UI do painel nem chega perto) — o limite existe para que um
 * corpo absurdo não vire gravação cara nem varredura cara no guard de agendamentos afetados.
 */
export const MAX_FAIXAS_EXPEDIENTE = 70;

/**
 * True se duas faixas do MESMO dia se sobrepõem (0021). Encostar (`fim === início`) não é sobrepor:
 * `08:00–12:00` e `12:00–18:00` são dois turnos legítimos. É a mesma regra do editor do painel.
 *
 * Depois de ordenar por início, basta comparar cada faixa com a anterior do dia. `HoraMinuto` é
 * `HH:mm` com zero à esquerda, então comparar as strings é comparar os horários.
 */
export function faixasSobrepostas(
  faixas: { diaSemana: DiaSemana; horaInicio: string; horaFim: string }[]
): boolean {
  const ordenadas = [...faixas].sort(
    (a, b) =>
      a.diaSemana.localeCompare(b.diaSemana) || a.horaInicio.localeCompare(b.horaInicio)
  );
  for (let i = 1; i < ordenadas.length; i++) {
    const atual = ordenadas[i]!;
    const anterior = ordenadas[i - 1]!;
    if (atual.diaSemana === anterior.diaSemana && atual.horaInicio < anterior.horaFim) return true;
  }
  return false;
}

/**
 * Substitui TODO o expediente do profissional pelas faixas informadas.
 *
 * 0021: recusa faixas sobrepostas no mesmo dia. O motor gera uma grade POR faixa, então faixas
 * sobrepostas somavam grades e duplicavam horários na resposta pública.
 *
 * ⚠️ A regra vale só aqui, na ESCRITA. O `ImpactoExpedienteInput` (a prévia do `409`) não a tem de
 * propósito: o painel reenvia por ele o expediente geral já gravado, e recusar ali só criaria um
 * beco sem saída.
 */
export const DefinirDisponibilidadeInput = z.object({
  faixas: z
    .array(FaixaDisponibilidadeInput)
    .max(MAX_FAIXAS_EXPEDIENTE)
    .refine((faixas) => !faixasSobrepostas(faixas), {
      message: "Há turnos que se sobrepõem no mesmo dia."
    })
});
export type DefinirDisponibilidadeInput = z.infer<
  typeof DefinirDisponibilidadeInput
>;

export const FaixaDisponibilidade = z.object({
  id: z.string().uuid(),
  diaSemana: DiaSemana,
  horaInicio: HoraMinuto,
  horaFim: HoraMinuto
});
export type FaixaDisponibilidade = z.infer<typeof FaixaDisponibilidade>;

// ---------------------------------------------------------------------------
// Bloqueios (fechamento pontual: data fixa ou período)
// ---------------------------------------------------------------------------

/** `profissionalId` nulo/ausente = bloqueio do estabelecimento inteiro. */
export const BloqueioInput = z
  .object({
    profissionalId: z.string().uuid().nullish(),
    inicio: z.coerce.date(),
    fim: z.coerce.date(),
    observacao: z.string().max(500).optional()
  })
  .refine((b) => b.fim > b.inicio, {
    message: "fim deve ser maior que início.",
    path: ["fim"]
  });
export type BloqueioInput = z.infer<typeof BloqueioInput>;

/** Bloqueio como devolvido pela API (datas em ISO string no transporte). */
export const Bloqueio = z.object({
  id: z.string().uuid(),
  profissionalId: z.string().uuid().nullable(),
  inicio: z.string(),
  fim: z.string(),
  observacao: z.string().nullable()
});
export type Bloqueio = z.infer<typeof Bloqueio>;

// ---------------------------------------------------------------------------
// Config do módulo (1 por tenant)
// ---------------------------------------------------------------------------

/** Teto de lembretes por reserva (anti-abuso — feature 0014). Fonte única (api importa daqui). */
export const MAX_LEMBRETES = 3;

/**
 * Tetos da janela de agendamento (0019). Fonte única — a api recorta o motor por eles, e o painel
 * mostra e valida por eles.
 *
 * O de `antecedenciaMaxDias` é o **horizonte que o público anônimo pode varrer e reservar**
 * (invariante 3): sem ele a agenda ficava aberta por anos, e um valor que cabe no `Int` mas
 * estoura o Luxon (`1e8` dias) desligava o recorte em silêncio. Os outros dois fecham o estouro
 * do `Int` de 32 bits (que virava `500`) e o absurdo; não modelam negócio.
 */
export const MAX_ANTECEDENCIA_DIAS = 365;
export const MAX_ANTECEDENCIA_MIN_HORAS = 720; // 30 dias — o mesmo teto dos lembretes.
// O teto do intervalo (`MAX_BUFFER_MIN`) mora em `limites.ts` (0025).

/** Teto do identificador de fuso (0028). O mais longo do runtime tem 30 caracteres. */
export const MAX_FUSO = 64;

/**
 * Fuso IANA que o runtime reconhece (0028).
 *
 * É a MESMA pergunta que o motor faz na rota pública (`IANAZone.isValidZone` do Luxon é
 * `new Intl.DateTimeFormat("en-US", { timeZone })` em try/catch). Até a 0028 o contrato aceitava
 * qualquer texto, e um fuso desconhecido só aparecia ao servir o link — `422 FUSO_INVALIDO` e o
 * link público parado. Agora a recusa é no `PUT`, rodando no servidor, que é o runtime que conta:
 * o painel oferece as zonas do NAVEGADOR, e uma base de fusos mais nova que a do Node passaria.
 */
export function fusoValido(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * O "agora" no fuso do estabelecimento (core/0048): o dia civil (`YYYY-MM-DD`, comparável com o `slice(0, 10)` dos ISO
 * que a api devolve) e os minutos desde a meia-noite (0–1439). Usado pela linha do agora na agenda do painel e pelo
 * "hoje" da faixa de dias, que precisam da hora do ESTABELECIMENTO, não a do aparelho.
 *
 * Puro: o relógio entra por `agora`. Fuso que não é texto ou que o runtime não reconhece ⇒ `null` (a tela então não
 * desenha nada). Monta o dia pelas partes, sem depender da ordem do locale, e normaliza a hora "24" que ICUs antigos
 * devolvem à meia-noite com `h23`.
 */
export function agoraNoFuso(
  timezone: unknown,
  agora: Date = new Date()
): { dia: string; minutos: number } | null {
  if (typeof timezone !== "string" || !fusoValido(timezone)) return null;
  try {
    const partes = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }).formatToParts(agora);
    const parte = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value ?? "";
    const hora = Number(parte("hour")) % 24;
    const minuto = Number(parte("minute"));
    const dia = `${parte("year")}-${parte("month")}-${parte("day")}`;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !Number.isFinite(hora) || !Number.isFinite(minuto)) return null;
    return { dia, minutos: hora * 60 + minuto };
  } catch {
    return null;
  }
}

/** Cada segmento começa por maiúscula ou dígito, como todo id IANA ("Asia/Kolkata", "Etc/GMT+3"). */
const BEM_GRAFADO = /^[A-Z0-9][^/]*(?:\/[A-Z0-9][^/]*)*$/;

/**
 * Grafia canônica de um fuso já válido (agendamento/0051, #131). O motor aceita `america/sao_paulo`, mas o painel não
 * acha essa grafia na lista e a rotula pelo fallback. Regras, em ordem:
 * 1. a zona UTC, venha como vier (`Etc/UTC`, `etc/utc`, `GMT`, `Zulu`), vira `UTC`;
 * 2. só a caixa errada (`america/sao_paulo`): a grafia que o runtime resolve;
 * 3. a grafia da lista do runtime que casa sem caixa;
 * 4. um alias BEM grafado fica como veio: no Node 26 `Asia/Kolkata` resolve para `Asia/Calcutta`, e trocar o id que o
 *    lojista escolheu mudaria o rótulo que ele vê;
 * 5. um alias mal grafado (`asia/kolkata`, `us/eastern`) vira o id resolvido — minúsculas não ficam no banco.
 * Fuso inválido volta como veio (o `refine(fusoValido)` recusa antes; isto é só defesa).
 */
export function canonicalizarFuso(tz: string): string {
  let resolvido: string;
  try {
    resolvido = new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return tz;
  }
  if (resolvido === "UTC") return "UTC";
  const minusculo = tz.toLowerCase();
  if (resolvido.toLowerCase() === minusculo) return resolvido;
  const intl = Intl as typeof Intl & { supportedValuesOf?: (chave: "timeZone") => string[] };
  let lista: string[] = [];
  try {
    lista = intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    lista = [];
  }
  const daLista = lista.find((z) => z.toLowerCase() === minusculo);
  if (daLista) return daLista;
  return BEM_GRAFADO.test(tz) ? tz : resolvido;
}

/**
 * A janela de agendamento deixa algum horário? (core/0042, #80) — a MESMA conta do motor (`gerarSlots.ts`):
 * `minInstante = agora + min h` e `maxInstante = agora + max × 24 h`; com `min ≥ max × 24` nenhum horário cabe, e o link
 * público mostra a agenda vazia sem aviso. Fonte única para o contrato e para o painel (`erroDaConfig`).
 */
export function antecedenciaDeixaJanela(minHoras: number, maxDias: number): boolean {
  return minHoras < maxDias * 24;
}

/** Texto da recusa quando a antecedência mínima engole a máxima (core/0042). O painel mostra o MESMO texto. */
export const MENSAGEM_ANTECEDENCIA_ENGOLIDA =
  "A antecedência mínima precisa ser menor que a máxima — do jeito que está, nenhum horário fica disponível.";

/** Inteiro em `[min, max]` — o refine de objeto só cruza valores que já passaram na própria faixa. */
function inteiroEntre(n: unknown, min: number, max: number): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= min && n <= max;
}

/**
 * Os campos da config, SEM a regra que cruza campos. É daqui que a leitura (`AgendamentoConfig`) estende: uma config
 * gravada antes da core/0042 com a janela engolida continua carregando; só a escrita (`AgendamentoConfigInput`) recusa.
 */
const AgendamentoConfigCampos = z.object({
  timezone: z
    .string()
    .min(1)
    .max(MAX_FUSO)
    .refine(fusoValido, "Fuso horário desconhecido.")
    // 0051: grava a grafia canônica (só roda se o refine passou).
    .transform(canonicalizarFuso)
    .default("America/Sao_Paulo"),
  antecedenciaMinHoras: z
    .number()
    .int()
    .min(0)
    .max(MAX_ANTECEDENCIA_MIN_HORAS, `A antecedência mínima vai até ${MAX_ANTECEDENCIA_MIN_HORAS} horas.`)
    .default(0),
  antecedenciaMaxDias: z
    .number()
    .int()
    .positive()
    .max(MAX_ANTECEDENCIA_DIAS, `A antecedência máxima vai até ${MAX_ANTECEDENCIA_DIAS} dias.`)
    .default(60),
  bufferPadraoMin: z
    .number()
    .int()
    .min(0)
    .max(MAX_BUFFER_MIN, `O intervalo entre atendimentos vai até ${MAX_BUFFER_MIN} minutos.`)
    .default(0),
  atendeFeriadosNacionais: z.boolean().default(false),
  /**
   * Carrinho (0009): permite o mesmo serviço repetido no mesmo agendamento (ex.: sessão dupla).
   * `false` (padrão) rejeita `servicoId` repetido no hold. UI no painel (Config).
   */
  permiteServicosRepetidos: z.boolean().default(false),
  /**
   * Atendimento simultâneo (0049, #94): permite dois serviços do mesmo agendamento no mesmo horário, desde que com
   * profissionais DIFERENTES (manicure e pedicure juntas; o corte de dois filhos). `false` (padrão) é a regra da 0022:
   * qualquer sobreposição é recusada. O mesmo profissional nunca atende dois ao mesmo tempo, com ou sem a opção. Lida
   * na hora (hold, reagendar) — ver `atendimentosConflitam`. UI no painel (Config).
   */
  permiteAtendimentoSimultaneo: z.boolean().default(false),
  /**
   * Notificações (0006 → 0014): quantos **minutos** antes do atendimento enviar cada lembrete ao
   * consumidor. Lista de **até `MAX_LEMBRETES`** valores (`10..43200` minutos cada — de 10 min a
   * 720 h/30 dias), **sem duplicatas**. **Lista vazia (`[]`) desliga** os lembretes. Ancorado no
   * item mais cedo da reserva. Default `[1440]` (um lembrete 24 h/1 dia antes). O painel deixa o
   * lojista digitar em horas ou minutos; o transporte é sempre em minutos.
   */
  lembretesMinutosAntes: z
    .array(z.number().int().min(10).max(43200))
    .max(MAX_LEMBRETES, `No máximo ${MAX_LEMBRETES} lembretes.`)
    .refine((v) => new Set(v).size === v.length, "Lembretes duplicados.")
    .default([1440]),
  /**
   * Avisos por e-mail ao DONO do estabelecimento (0032). Padrão ligado. Quem decide enviar é o worker, que relê
   * este valor na hora (desligar vale até para o que já está na fila). Não mexem no que o cliente recebe.
   * - `avisoNovaReserva` (#151): a cada reserva confirmada, ~2 min depois;
   * - `avisoCancelamentoCliente` (#152): quando o CLIENTE cancela (token / "Minhas reservas"), nunca o painel.
   */
  avisoNovaReserva: z.boolean().default(true),
  avisoCancelamentoCliente: z.boolean().default(true)
});

/**
 * Entrada do `PUT /config`: os campos + a janela que não pode ficar vazia (core/0042, #80).
 *
 * ⚠️ O zod 3 roda o `superRefine` MESMO quando um campo já falhou no `min`/`max`. Por isso a regra só age com os dois
 * valores dentro das próprias faixas: fora delas, a issue de faixa é a única (sem mensagem duplicada no campo).
 */
export const AgendamentoConfigInput = AgendamentoConfigCampos.superRefine((v, ctx) => {
  if (
    inteiroEntre(v.antecedenciaMinHoras, 0, MAX_ANTECEDENCIA_MIN_HORAS) &&
    inteiroEntre(v.antecedenciaMaxDias, 1, MAX_ANTECEDENCIA_DIAS) &&
    !antecedenciaDeixaJanela(v.antecedenciaMinHoras, v.antecedenciaMaxDias)
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["antecedenciaMinHoras"],
      message: MENSAGEM_ANTECEDENCIA_ENGOLIDA
    });
  }
});
export type AgendamentoConfigInput = z.infer<typeof AgendamentoConfigInput>;

/** Um atendimento do MESMO cliente (item do carrinho ou da reserva), em instantes reais (ms). */
export interface AtendimentoNoTempo {
  inicioMs: number;
  fimMs: number;
  profissionalId: string;
}

/**
 * Dois atendimentos do MESMO cliente conflitam? (0022 + 0049) — a regra única do hold, do reagendar, do agendar e do
 * painel.
 *
 * - Intervalo semiaberto: encostar (fim === início) nunca conflita.
 * - Sem a opção (`permiteSimultaneo = false`, 0022): qualquer sobreposição conflita — o cliente é uma pessoa só.
 * - Com a opção (0049): sobrepor só conflita com o MESMO profissional.
 *
 * O id do profissional é comparado sem caixa (A1 do guard da 0049): `ABC…` e `abc…` são o mesmo profissional e não
 * podem passar como "outro". O hold também canoniza; aqui é defesa em profundidade.
 */
export function atendimentosConflitam(
  a: AtendimentoNoTempo,
  b: AtendimentoNoTempo,
  permiteSimultaneo: boolean
): boolean {
  const sobrepoem = a.inicioMs < b.fimMs && b.inicioMs < a.fimMs;
  if (!sobrepoem) return false;
  if (!permiteSimultaneo) return true;
  return a.profissionalId.toLowerCase() === b.profissionalId.toLowerCase();
}

/**
 * Config como devolvida pela API: a entrada, já resolvida, + o modo de cobrança (0029). O modo NÃO está
 * na entrada de propósito: o `PUT /config` (qualquer papel) descarta o campo (strip do `z.object`), e só o
 * `PUT /config/pagamento-online` (só o dono, com `podeCobrar`) o muda.
 */
export const AgendamentoConfig = AgendamentoConfigCampos.extend({
  pagamentoOnline: ModoPagamentoOnline.default("desligado"),
  /** 0030 (H1): prazo de devolução quando o cliente cancela. Como o modo, fora da entrada do PUT /config. */
  prazoReembolsoHoras: PrazoReembolsoHoras.default(PRAZO_REEMBOLSO_HORAS.padrao)
});
export type AgendamentoConfig = z.infer<typeof AgendamentoConfig>;

// ---------------------------------------------------------------------------
// Notificações (feature 0006)
// ---------------------------------------------------------------------------

/** Evento que dispara uma notificação ao consumidor-final. */
export const TipoEventoNotificacao = z.enum([
  "confirmacao",
  "lembrete",
  "cancelamento",
  "reagendamento",
  // 0030 (#136): "pagamento devolvido" — sai quando a devolução se CONCLUI, uma vez por sessão.
  "reembolso"
]);
export type TipoEventoNotificacao = z.infer<typeof TipoEventoNotificacao>;

/**
 * Evento que avisa o ESTABELECIMENTO (o dono da conta), não o cliente (0032). Renderizador, destino, tetos e
 * portão de assinatura próprios — ver `ProcessarNotificacaoService`.
 */
export const TipoAvisoEstabelecimento = z.enum(["aviso_nova_reserva", "aviso_cancelamento_cliente"]);
export type TipoAvisoEstabelecimento = z.infer<typeof TipoAvisoEstabelecimento>;

/** Canal de entrega. v1 só e-mail; "whatsapp" pluga no futuro (mesmo adapter). */
export const CanalNotificacao = z.enum(["email"]);
export type CanalNotificacao = z.infer<typeof CanalNotificacao>;

// ---------------------------------------------------------------------------
// Motor de slots (feature 0002) — leitura de horários livres
// ---------------------------------------------------------------------------

/**
 * Formato exato de um token opaco da api (0021): `randomBytes(24).toString("base64url")`, ou seja,
 * 32 caracteres de `[A-Za-z0-9_-]`, sem padding. É o `token` do self-service da reserva e o
 * `segredoHold`. A api trava o gerador contra este schema (`tokens.spec.ts`).
 *
 * Validar o formato na borda recusa lixo antes de qualquer consulta, e fecha a família de vetores
 * de path (`..%2F`) sem depender só do escape do cliente.
 */
export const TOKEN_OPACO_TAMANHO = 32;
export const TokenOpaco = z
  .string()
  .regex(new RegExp(`^[A-Za-z0-9_-]{${TOKEN_OPACO_TAMANHO}}$`), "Link inválido.");
export type TokenOpaco = z.infer<typeof TokenOpaco>;

/**
 * Consulta de horários livres. Superfície privada (prévia no painel) nesta feature; a
 * leitura pública nasce na 0003. `de`/`ate` são dias civis no fuso do tenant; o servidor
 * recorta ao horizonte de antecedência máxima e limita a largura da janela.
 */
export const ConsultarSlotsQuery = z
  .object({
    profissionalId: z.string().uuid(),
    servicoId: z.string().uuid(),
    de: DataISO,
    ate: DataISO,
    /**
     * Opções escolhidas (0025), como `"id1,id2"` na query. A duração dos horários é a do serviço
     * com os acréscimos delas. Ausente = nenhuma escolha (e o servidor confere o obrigatório).
     */
    opcoes: OpcoesQuery
  })
  .refine((q) => q.ate >= q.de, {
    message: "ate deve ser maior ou igual a de.",
    path: ["ate"]
  });
export type ConsultarSlotsQuery = z.infer<typeof ConsultarSlotsQuery>;

/** Um horário livre: instantes reais em ISO-8601 COM offset do fuso do tenant (ex.: -03:00). */
export const Slot = z.object({
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  /**
   * Preço do horário em promoção (agendamento/0044). Só na rota PÚBLICA e só nos horários com desconto; o motor e o
   * `/slots` do painel seguem sem. Só valores — nada da promoção.
   */
  promocao: PrecoPromocional.optional()
});
export type Slot = z.infer<typeof Slot>;

/** Horários livres de um dia civil. */
export const SlotsDoDia = z.object({
  dia: DataISO,
  slots: z.array(Slot)
});
export type SlotsDoDia = z.infer<typeof SlotsDoDia>;

/** Resposta do motor: o fuso usado + os dias com seus slots. */
export const ConsultarSlotsResponse = z.object({
  timezone: z.string(),
  dias: z.array(SlotsDoDia)
});
export type ConsultarSlotsResponse = z.infer<typeof ConsultarSlotsResponse>;

// ---------------------------------------------------------------------------
// Agendamento público (feature 0003) — tela do consumidor-final + hold + token
// ---------------------------------------------------------------------------
//
// Superfície PÚBLICA e anônima (apps/agendar). O tenant vem SEMPRE do slug do link;
// nenhum DTO público carrega tenantId nem dado interno do estabelecimento (exposição
// mínima — invariante 3). A leitura de slots reusa ConsultarSlotsQuery/Slot acima.

/** Serviço visível ao consumidor-final. Sem bufferMin/midiaKey/ativo/tenantId (exposição mínima). */
export const ServicoPublico = z.object({
  id: z.string().uuid(),
  nome: z.string(),
  descricao: z.string().nullable(),
  duracaoMin: z.number().int().positive(),
  valorCentavos: z.number().int().nonnegative(),
  /**
   * Tipos que o consumidor escolhe (0025), na ordem do vínculo. Vazio = o serviço não pergunta
   * nada. Duração e valor acima são os BASE; os acréscimos das opções somam por cima.
   */
  tipos: z.array(TipoPublico),
  /**
   * Selo "Promoção" (agendamento/0044): alguma promoção vale para o serviço de hoje até o fim da janela de agendamento.
   * Aproximação de vitrine — o preço de verdade é o do horário. Opcional na leitura (api anterior à 0044).
   */
  emPromocao: z.boolean().optional(),
  /**
   * O menor preço promocional do serviço na janela de agendamento (agendamento/0044), sobre o valor BASE (sem opções):
   * a vitrine mostra "a partir de" já na lista. `null` sem promoção. Os mesmos valores que os horários mostram — nada da
   * promoção além disso.
   */
  precoPromocionalCentavos: z.number().int().nonnegative().nullable().optional()
});
export type ServicoPublico = z.infer<typeof ServicoPublico>;

/** Profissional visível ao consumidor-final. Só id + nome. */
export const ProfissionalPublico = z.object({
  id: z.string().uuid(),
  nome: z.string()
});
export type ProfissionalPublico = z.infer<typeof ProfissionalPublico>;

/** Estado de uma reserva. `hold` = segurando durante o checkout; expira pelo TTL. */
export const StatusReserva = z.enum(["hold", "confirmada", "cancelada"]);
export type StatusReserva = z.infer<typeof StatusReserva>;

/** Teto de itens por carrinho (anti-abuso da superfície pública — feature 0009). */
export const MAX_ITENS_CARRINHO = 5;

/**
 * Um item do carrinho (0009): serviço + profissional + instante escolhidos pelo consumidor.
 * `inicio` é um instante ISO-8601 com offset; o servidor o canoniza (por instante, não por
 * string) e REVALIDA que é um slot livre para aquele par (prof, serviço).
 */
export const ItemHoldInput = z.object({
  profissionalId: z.string().uuid(),
  servicoId: z.string().uuid(),
  inicio: z.string().datetime({ offset: true }),
  /**
   * Ids das opções escolhidas (0025). SÓ ids: preço e duração são calculados no servidor. Default
   * `[]` para um cliente antigo seguir válido — o servidor confere o obrigatório mesmo assim.
   */
  opcoes: OpcoesIds.default([]),
  /**
   * O que o cliente escreveu nas opções que liberam observação (0025, C14). O servidor confere que
   * cada uma é de uma opção escolhida, com o modo ligado, e cobra a obrigatória.
   */
  observacoes: ObservacoesDoItem.default([])
});
export type ItemHoldInput = z.infer<typeof ItemHoldInput>;

/**
 * Segura (hold) um CARRINHO de 1 a 5 serviços durante o checkout, numa única reserva (0009).
 * Cada item tem seu profissional e horário; o servidor revalida CADA item e trava N locks
 * (tudo-ou-nada). `website` é honeypot anti-bot: deve chegar vazio (preenchido = rejeitado).
 */
export const CriarHoldInput = z.object({
  itens: z.array(ItemHoldInput).min(1).max(MAX_ITENS_CARRINHO),
  website: z.string().max(0).optional()
});
export type CriarHoldInput = z.infer<typeof CriarHoldInput>;
/** O que o cliente monta (0025): `opcoes` é opcional na ENTRADA — o default `[]` vem do parse. */
export type CriarHoldInputEntrada = z.input<typeof CriarHoldInput>;

/**
 * 0052 (#125): o `detalhes` do erro de opção do hold (`OPCAO_*`, `OBSERVACAO_*`) — a POSIÇÃO do item recusado no
 * `itens` do pedido. Nada do servidor: é o índice que o próprio cliente mandou. O agendar lê com `safeParse` e, sem ele
 * (api anterior) ou fora do carrinho, fica na mensagem geral.
 */
export const DetalhesErroItem = z.object({
  item: z.number().int().nonnegative().max(MAX_ITENS_CARRINHO - 1)
});
export type DetalhesErroItem = z.infer<typeof DetalhesErroItem>;

/** Resultado do hold: a reserva (carrinho) criada + quando expira + o segredo para confirmar. */
export const HoldCriado = z.object({
  reservaId: z.string().uuid(),
  expiraEm: z.string().datetime({ offset: true }),
  segredoHold: TokenOpaco,
  /**
   * Oferta de pagamento online (0029), calculada no servidor. `null` = fluxo de hoje. Só para EXIBIR: o
   * servidor recalcula em toda ação, e o cliente nunca manda valor.
   */
  pagamento: OfertaPagamento.nullable(),
  /**
   * O preço GRAVADO de cada item (agendamento/0044), na ordem do pedido, e o total. É o que o resumo mostra antes de
   * confirmar: se a promoção mudou entre ver o horário e reservar, vale este. `valorCheioCentavos` não nulo = o item
   * entrou numa promoção.
   */
  itens: z.array(
    z.object({
      inicio: z.string().datetime({ offset: true }),
      valorCentavos: z.number().int().nonnegative(),
      valorCheioCentavos: z.number().int().nonnegative().nullable()
    })
  ),
  valorTotalCentavos: z.number().int().nonnegative()
});
export type HoldCriado = z.infer<typeof HoldCriado>;

/**
 * Telefone em formato E.164 (`+` seguido de 8 a 15 dígitos, sem zeros à esquerda no país).
 * Canaliza a seleção internacional (padrão Brasil) da tela pública; é o canal primário
 * de confirmação/lembrete (WhatsApp na 0006).
 */
export const TelefoneE164 = z
  .string()
  .regex(/^\+[1-9]\d{7,14}$/, "Telefone inválido. Use o formato internacional.");
export type TelefoneE164 = z.infer<typeof TelefoneE164>;

/**
 * Dados mínimos do consumidor-final (sem conta): nome + telefone + e-mail, **os três
 * obrigatórios**. O telefone chega já normalizado em E.164.
 *
 * O e-mail era opcional até a 0016. Virou obrigatório porque é o **destino do único canal
 * automático de notificação** (`EmailCanal`, 0006): sem ele o worker devolvia `"sem_destino"`
 * e descartava em silêncio, de modo que a reserva não recebia nem confirmação nem lembrete —
 * mesmo com o lojista tendo configurado os lembretes. O motor de WhatsApp, que cobriria o
 * telefone, foi adiado no spike do #17 (`specs/system/spikes/0017-motor-whatsapp/decisao.md`).
 *
 * ⚠️ ASSIMETRIA PROPOSITAL — **escrita estrita, leitura tolerante**: aqui (escrita) o e-mail é
 * obrigatório, mas `ReservaPublica`/`ReservaPainel` (leitura) seguem com `email` NULLABLE, e a
 * coluna `Reserva.consumidorEmail` segue `String?`. Reservas anteriores à 0016 existem com
 * `null` e não há o que backfillar. **Não "uniformize" os dois lados** — apertar a leitura
 * quebra o parse do histórico nas telas.
 */
export const ConfirmarReservaInput = z.object({
  /**
   * 0020: a MESMA regra do nome do estabelecimento (`nomeExibivel`, em `texto.ts`). Rota anônima
   * e o nome vai para o corpo do e-mail em texto puro, cujo destino o mesmo anônimo escolhe:
   * uma quebra de linha aqui forjava linhas "do sistema" num e-mail nosso.
   */
  nome: nomeExibivel(2, 120),
  telefone: TelefoneE164,
  // 0020: aparado — `" a@b.com "` é o mesmo destino, e não um 400.
  // 0024 (#112a): e em minúsculas, como o `EmailConsumidor` da sessão — é a chave que liga a
  // reserva a "Minhas reservas" (igualdade no índice `(tenantId, consumidorEmail)`).
  email: z.string().trim().toLowerCase().email().max(160),
  // 0021: o formato exato do gerador (antes, `min(1)` sem teto).
  segredoHold: TokenOpaco
});
export type ConfirmarReservaInput = z.infer<typeof ConfirmarReservaInput>;

/**
 * Um item da reserva na visão pública (0009). `duracaoMin`/`valorCentavos` vêm do SNAPSHOT
 * feito no hold (registro histórico); `inicio`/`fim` são instantes ISO com offset do fuso.
 */
export const ItemReservaPublica = z.object({
  servico: z.object({
    nome: z.string(),
    duracaoMin: z.number().int().positive(),
    valorCentavos: z.number().int().nonnegative(),
    /** Preço cheio quando o item entrou numa promoção (agendamento/0044); `null` sem promoção. O nome dela é interno. */
    valorCheioCentavos: z.number().int().nonnegative().nullable().optional()
  }),
  profissional: z.object({ nome: z.string() }),
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  /** Escolhas congeladas no hold (0025). Duração e valor acima já incluem os acréscimos. */
  escolhas: z.array(Escolha)
});
export type ItemReservaPublica = z.infer<typeof ItemReservaPublica>;

/**
 * Visão pública de uma reserva/carrinho (self-service por token). NUNCA expõe tenantId nem o
 * segredo do hold. `itens` traz os serviços do carrinho; `duracaoTotalMin`/`valorTotalCentavos`
 * são as somas (do snapshot). `consumidor` só aparece após o confirmar.
 */
export const ReservaPublica = z.object({
  id: z.string().uuid(),
  status: StatusReserva,
  itens: z.array(ItemReservaPublica).min(1),
  duracaoTotalMin: z.number().int().nonnegative(),
  valorTotalCentavos: z.number().int().nonnegative(),
  // `email` NULLABLE de propósito (0016): a ESCRITA (`ConfirmarReservaInput`) exige e-mail, mas
  // a LEITURA precisa continuar aceitando as reservas anteriores à 0016, que têm `null`.
  consumidor: z
    .object({
      nome: z.string(),
      telefone: z.string(),
      email: z.string().nullable()
    })
    .nullable(),
  token: z.string(),
  /** Pagamento online (0029). `null` = não pago online (leitura tolerante: reservas antigas). */
  pagamento: PagamentoResumo.nullable(),
  /**
   * 0030 (H5): prévia do cancelamento de uma reserva PAGA e confirmada, calculada no servidor. `null` sem
   * pagamento online. Opcional na leitura (api anterior à 0030).
   */
  cancelamento: PreviaCancelamento.nullable().optional(),
  /**
   * O atendimento já começou (agendamento/0039): `agora >= ` o menor `inicio` dos itens, pelo relógio do SERVIDOR.
   * A partir daí a reserva não pode ser cancelada (`409 RESERVA_JA_COMECOU`) — a tela esconde o botão por aqui, e
   * não pelo relógio do aparelho.
   */
  jaComecou: z.boolean(),
});
export type ReservaPublica = z.infer<typeof ReservaPublica>;

/** Resposta do confirmar: o token self-service + a reserva confirmada. */
export const ConfirmarReservaResponse = z.object({
  token: TokenOpaco,
  reserva: ReservaPublica
});
export type ConfirmarReservaResponse = z.infer<typeof ConfirmarReservaResponse>;

// ---------------------------------------------------------------------------
// Pagamento online (0029). Moram AQUI, e não em `pagamento.ts`, porque dependem de `TokenOpaco` e de
// `ConfirmarReservaInput` (o ciclo do fim deste arquivo). Entradas ESTRITAS e sem nenhum campo de valor;
// respostas NÃO estritas (uma api com um campo a mais não quebra o agendar publicado antes).

/** Os dados do consumidor, sem o segredo — os mesmos do `/confirmar`. */
export const DadosConsumidor = ConfirmarReservaInput.omit({ segredoHold: true }).strict();
export type DadosConsumidor = z.infer<typeof DadosConsumidor>;

/**
 * `POST public/:slug/reservas/:reservaId/pagamento`. `dados` é obrigatório na PRIMEIRA ida e aceito
 * enquanto não houver sessão aberta; o agendar não guarda dado pessoal para as tentativas seguintes.
 */
export const IniciarPagamentoInput = z
  .object({
    segredoHold: TokenOpaco,
    meio: MeioPagamento,
    dados: DadosConsumidor.optional()
  })
  .strict();
export type IniciarPagamentoInput = z.infer<typeof IniciarPagamentoInput>;

/** Só a URL do Checkout, e só se for `https://checkout.stripe.com` (redirecionamento aberto). */
export const PagamentoIniciado = z.object({
  url: z.string().url().refine(urlCheckoutValida, "URL de pagamento inválida.")
});
export type PagamentoIniciado = z.infer<typeof PagamentoIniciado>;

export const SituacaoPagamentoInput = z.object({ segredoHold: TokenOpaco }).strict();
export type SituacaoPagamentoInput = z.infer<typeof SituacaoPagamentoInput>;

/** "Pagar no local" depois de ter tentado pagar: os dados já estão gravados no servidor. */
export const PagarNoLocalInput = z.object({ segredoHold: TokenOpaco }).strict();
export type PagarNoLocalInput = z.infer<typeof PagarNoLocalInput>;

export const EstadoSituacaoPagamento = z.enum([
  "aguardando_pagamento",
  "aguardando_pix",
  "confirmada",
  "nao_concluido",
  "devolvido",
  "cancelada"
]);
export type EstadoSituacaoPagamento = z.infer<typeof EstadoSituacaoPagamento>;

/**
 * `POST …/pagamento/situacao`. `token` SÓ em `confirmada` (a mesma revelação do `/confirmar`);
 * `modo`/`oferta` enquanto o pagamento está em andamento sem Pix pendente (a tela de retorno oferece
 * tentar/trocar/no local); `meio`/`totalCentavos` nulos quando não há sessão.
 */
export const SituacaoPagamento = z.object({
  situacao: EstadoSituacaoPagamento,
  modo: z.enum(["opcional", "obrigatorio"]).nullable(),
  meio: MeioPagamento.nullable(),
  totalCentavos: z.number().int().nonnegative().nullable(),
  token: TokenOpaco.optional(),
  oferta: OfertaPagamento.nullable().optional(),
  pixInstrucoesUrl: z.string().url().refine(urlInstrucoesPixValida).optional()
});
export type SituacaoPagamento = z.infer<typeof SituacaoPagamento>;

// ---------------------------------------------------------------------------
// Personalização do estabelecimento — white-label (feature 0008)
// ---------------------------------------------------------------------------
//
// Config de APRESENTAÇÃO por tenant (1 linha/tenant). Tudo tem PADRÃO (a identidade
// aurea): sem configurar nada, a tela pública continua igual. As CHAVES e os DEFAULTS do
// dicionário de termos vivem AQUI (fonte única): o banco guarda só os overrides e a
// leitura resolve PADRÃO ⊕ overrides. Nenhum tipo público carrega `tenantId` nem dado
// interno (exposição mínima — invariante 3).

// O primitivo de cor (`CorHex`, `COR_PRIMARIA_PADRAO`, `corTextoSobre`, `contrasteEntre`)
// mora em `../../core/cor.ts` desde a 0003: ganhou um segundo consumidor de plataforma
// (`@aurea/ui`) e deixou de ser de agendamento. A raiz do pacote reexporta os dois eixos,
// então quem importa de `@aurea/contracts` não muda nada.

/**
 * Presets de FUNDO da tela pública (conjunto FECHADO na v1). Cada um é um padrão
 * decorativo leve, tingido pela cor principal. `aurea` = limpo (sem padrão, visual atual).
 */
export const IconePreset = z.enum(["aurea", "ondas", "grade", "bolhas"]);
export type IconePreset = z.infer<typeof IconePreset>;

/** Preset de fundo padrão. */
export const ICONE_PRESET_PADRAO = "aurea" satisfies z.infer<typeof IconePreset>;

/**
 * FORMA da interface do estabelecimento (core/0047): a "personalidade" dos cantos — cartões, campos e botões. Conjunto
 * FECHADO: o cliente traduz por um mapa fixo (`varsDaForma`, `@aurea/ui`), nunca interpola o valor em CSS.
 */
export const Forma = z.enum(["reta", "suave", "redonda"]);
export type Forma = z.infer<typeof Forma>;

/** Forma padrão (a do laboratório da 0047). */
export const FORMA_PADRAO = "suave" satisfies z.infer<typeof Forma>;

/** Gênero gramatical de um termo do dicionário — decide o artigo (o/a, os/as). */
export const GeneroTermo = z.enum(["m", "f"]);
export type GeneroTermo = z.infer<typeof GeneroTermo>;

/** Artigo definido que concorda com o gênero (e número) do termo. */
export function artigoDefinido(genero: GeneroTermo, plural = false): string {
  if (genero === "f") return plural ? "as" : "a";
  return plural ? "os" : "o";
}

// --- Concordância de gênero/número (0013) --------------------------------
// Determinantes PT-BR que concordam com o GÊNERO declarado do rótulo (não com a grafia),
// para os textos do `agendar` acertarem qualquer recurso — masculino/feminino, singular/
// plural. A flag `m|f` do tenant decide; assim funciona até com rótulos irregulares.

/** Possessivo de 2ª pessoa concordando em gênero e número: seu/sua/seus/suas. */
export function possessivo(genero: GeneroTermo, plural = false): string {
  if (genero === "f") return plural ? "suas" : "sua";
  return plural ? "seus" : "seu";
}

/** "outro" concordando em gênero e número: outro/outra/outros/outras. */
export function outro(genero: GeneroTermo, plural = false): string {
  if (genero === "f") return plural ? "outras" : "outra";
  return plural ? "outros" : "outro";
}

/** "nenhum" concordando em gênero: nenhum/nenhuma. */
export function nenhum(genero: GeneroTermo): string {
  return genero === "f" ? "nenhuma" : "nenhum";
}

/** Escolhe o rótulo pela quantidade: |n| === 1 → singular, senão → plural. */
export function porQuantidade(n: number, singular: string, plural: string): string {
  return Math.abs(n) === 1 ? singular : plural;
}

/**
 * Dicionário de termos: conjunto FECHADO de chaves canônicas com VALORES PADRÃO.
 * Fonte única — mexer aqui é o único lugar que muda os defaults do domínio visível ao
 * consumidor-final. Adicionar chave = mudança consciente de contrato (não config aberta).
 */
export const ROTULOS_PADRAO = {
  servico: "serviço",
  servicoPlural: "serviços",
  profissional: "profissional",
  profissionalPlural: "profissionais",
  agendarAcao: "Agendar"
} as const;
export type ChaveRotulo = keyof typeof ROTULOS_PADRAO;

/**
 * Overrides do dicionário (só as chaves conhecidas; todas opcionais). `.strict()` rejeita
 * chave fora do set — set fechado + anti-abuso.
 */
export const RotulosInput = z
  .object({
    servico: z.string().min(1).max(40).optional(),
    servicoPlural: z.string().min(1).max(40).optional(),
    profissional: z.string().min(1).max(40).optional(),
    profissionalPlural: z.string().min(1).max(40).optional(),
    agendarAcao: z.string().min(1).max(40).optional()
  })
  .strict();
export type RotulosInput = z.infer<typeof RotulosInput>;

/** Dicionário RESOLVIDO (todas as chaves presentes) — o que o `agendar` consome. */
export const Rotulos = z.object({
  servico: z.string(),
  servicoPlural: z.string(),
  profissional: z.string(),
  profissionalPlural: z.string(),
  agendarAcao: z.string()
});
export type Rotulos = z.infer<typeof Rotulos>;

/** Resolve o dicionário: PADRÃO ⊕ overrides (chave ausente cai no padrão). */
export function resolverRotulos(overrides?: RotulosInput | null): Rotulos {
  return { ...ROTULOS_PADRAO, ...(overrides ?? {}) };
}

/**
 * Entrada de edição da personalização (privado, painel). `.strict()` rejeita chave extra
 * (ex.: um `tenantId` injetado no corpo — o tenant vem SEMPRE da sessão). Imagens NÃO
 * entram aqui: upload/remoção têm endpoints dedicados e a chave do objeto é gerada pelo
 * servidor (não se confia no nome do cliente).
 */
export const PersonalizacaoInput = z
  .object({
    corPrimaria: CorHex,
    iconePreset: IconePreset,
    servicoGenero: GeneroTermo.default("m"),
    profissionalGenero: GeneroTermo.default("m"),
    rotulos: RotulosInput,
    // core/0047: OPCIONAL e sem `.default` — ausente, a api não mexe na forma gravada (um painel antigo em cache que
    // salva só a cor não volta a forma para suave).
    forma: Forma.optional()
  })
  .strict();
export type PersonalizacaoInput = z.infer<typeof PersonalizacaoInput>;

/** Personalização como devolvida à edição (privado): rótulos resolvidos + URLs das imagens. */
export const Personalizacao = z.object({
  corPrimaria: CorHex,
  iconePreset: IconePreset,
  servicoGenero: GeneroTermo,
  profissionalGenero: GeneroTermo,
  rotulos: Rotulos,
  logoUrl: z.string().url().nullable(),
  iconeFundoUrl: z.string().url().nullable(),
  forma: Forma
});
export type Personalizacao = z.infer<typeof Personalizacao>;

/**
 * Visão PÚBLICA da personalização (tela `agendar`, exposição mínima). Apresentacional
 * puro: cor, preset, rótulos resolvidos, URLs de imagem e o `nome` do estabelecimento
 * (identidade textual — o `agendar` é feito para exibi-lo). NUNCA `tenantId`, overrides
 * crus ou chave/credencial de R2.
 *
 * Exceção deliberada (0049): `permiteAtendimentoSimultaneo` é a ÚNICA regra de funcionamento exposta aqui — a grade
 * do agendar precisa dela para não apagar horários que o servidor aceitaria. Um booleano sem dado de ninguém, que já
 * era descobrível pelo hold sem efeito colateral. Nada mais da config sai para o público.
 */
export const PersonalizacaoPublica = Personalizacao.extend({
  nome: z.string(),
  permiteAtendimentoSimultaneo: z.boolean()
});
export type PersonalizacaoPublica = z.infer<typeof PersonalizacaoPublica>;

/** Alvo do upload/remoção de imagem de marca (feature 0008 — passo final). */
export const TipoImagemPersonalizacao = z.enum(["logo", "iconeFundo"]);
export type TipoImagemPersonalizacao = z.infer<typeof TipoImagemPersonalizacao>;

/** Resposta do upload: a personalização privada já atualizada (com a URL nova). */
export const UploadImagemResponse = Personalizacao;
export type UploadImagemResponse = z.infer<typeof UploadImagemResponse>;

// ---------------------------------------------------------------------------
// Gestão da agenda no painel (feature 0004) — visão do ASSINANTE
// ---------------------------------------------------------------------------
//
// Superfície PRIVADA (apps/painel): o assinante vê/edita/cancela as reservas do PRÓPRIO
// tenant (resolvido do usuário autenticado). Diferente da visão pública (self-service por
// token): aqui o `consumidor` aparece sempre (é dado do próprio estabelecimento). Ainda
// assim NUNCA expõe `tenantId` nem o segredo do hold (exposição escopada).

/**
 * Um item (atendimento) de uma reserva na visão do painel. `duracaoMin`/`valorCentavos` vêm
 * do SNAPSHOT do hold; `inicio`/`fim` são instantes ISO com offset do fuso do tenant.
 */
export const ItemReservaPainel = z.object({
  id: z.string().uuid(),
  servico: z.object({
    id: z.string().uuid(),
    nome: z.string(),
    duracaoMin: z.number().int().positive(),
    valorCentavos: z.number().int().nonnegative(),
    /** Preço cheio quando o item entrou numa promoção (agendamento/0044, snapshot do hold); `null` sem promoção. */
    valorCheioCentavos: z.number().int().nonnegative().nullable()
  }),
  /** Nome da promoção no momento do hold (snapshot, agendamento/0044); `null` sem promoção. */
  promocaoNome: z.string().nullable(),
  profissional: z.object({ id: z.string().uuid(), nome: z.string() }),
  inicio: z.string().datetime({ offset: true }),
  fim: z.string().datetime({ offset: true }),
  ordem: z.number().int().nonnegative(),
  /** Escolhas congeladas no hold (0025). Duração e valor acima já incluem os acréscimos. */
  escolhas: z.array(Escolha)
});
export type ItemReservaPainel = z.infer<typeof ItemReservaPainel>;

/**
 * Visão de uma reserva/carrinho para o assinante (painel). `consumidor` é NULLABLE porque as
 * colunas são opcionais no banco (uma reserva em `hold` ainda não tem consumidor) — embora a
 * listagem do painel só traga `confirmada`/`cancelada`. NUNCA carrega `tenantId`.
 */
export const ReservaPainel = z.object({
  id: z.string().uuid(),
  status: StatusReserva,
  // `email` NULLABLE de propósito (0016) — mesma razão de `ReservaPublica`: escrita estrita,
  // leitura tolerante. Reservas anteriores à 0016 não têm e-mail e precisam abrir no painel.
  consumidor: z
    .object({
      nome: z.string(),
      telefone: z.string(),
      email: z.string().nullable()
    })
    .nullable(),
  itens: z.array(ItemReservaPainel).min(1),
  duracaoTotalMin: z.number().int().nonnegative(),
  valorTotalCentavos: z.number().int().nonnegative(),
  /** Soma do desconto de promoção dos itens (agendamento/0044): `valorCheio − valor`. `0` sem promoção. */
  descontoCentavos: z.number().int().nonnegative(),
  /** Pagamento online (0029). `null` = não pago online. */
  pagamento: PagamentoResumo.nullable(),
  /**
   * O atendimento já começou (agendamento/0039): `agora >= ` o menor `inicio` dos itens, pelo relógio do SERVIDOR.
   * A partir daí a reserva não pode ser cancelada (`409 RESERVA_JA_COMECOU`) — a tela esconde o botão por aqui, e
   * não pelo relógio do aparelho.
   */
  jaComecou: z.boolean(),
  /**
   * Falta (agendamento/0043): o cliente não veio. `true` quando a reserva é `confirmada` e foi marcada como falta DEPOIS
   * do início atual (uma marca que sobrou de antes de um reagendar não conta). Só no painel: o `agendar` nunca vê.
   */
  falta: z.boolean(),
  /**
   * Eliminação dos dados do cliente (agendamento/0046): `true` quando o dono eliminou os dados do cliente a pedido dele
   * — `consumidor` vem `null` para sempre e a tela mostra "Cliente removido". Opcional: tolera uma api anterior (o
   * painel lê `=== true`).
   */
  clienteRemovido: z.boolean().optional(),
});
export type ReservaPainel = z.infer<typeof ReservaPainel>;

/** `PUT /modules/agendamento/reservas/:reservaId/falta` (0043): marca (`true`) ou desfaz (`false`) a falta. */
export const MarcarFaltaInput = z.object({ falta: z.boolean() }).strict();
export type MarcarFaltaInput = z.infer<typeof MarcarFaltaInput>;

/**
 * Status consultáveis na agenda do painel: só reservas efetivas. `hold` (transitório, sem
 * consumidor) fica de fora de propósito.
 */
export const StatusReservaPainel = z.enum(["confirmada", "cancelada"]);
export type StatusReservaPainel = z.infer<typeof StatusReservaPainel>;

/**
 * Filtro da agenda do painel. `de`/`ate` aqui são INSTANTES (ISO com offset) — a janela é
 * comparada contra `inicio`/`fim` dos itens no banco. (Não confundir com `ConsultarSlotsQuery`,
 * cujos `de`/`ate` são dias civis `YYYY-MM-DD`.)
 */
export const ListarReservasPainelQuery = z
  .object({
    de: z.string().datetime({ offset: true }),
    ate: z.string().datetime({ offset: true }),
    profissionalId: z.string().uuid().optional(),
    status: StatusReservaPainel.optional()
  })
  .refine((q) => q.ate >= q.de, {
    message: "ate deve ser maior ou igual a de.",
    path: ["ate"]
  });
export type ListarReservasPainelQuery = z.infer<typeof ListarReservasPainelQuery>;

/**
 * Reagenda/adianta UM item de uma reserva confirmada, mantendo profissional e serviço (a
 * duração snapshot é preservada; `fim = novoInicio + duracaoMin`). `novoInicio` é um instante
 * ISO com offset; o servidor o canoniza (por instante) e REVALIDA que é um slot livre agora,
 * excluindo o próprio item da ocupação.
 */
export const ReagendarItemInput = z.object({
  novoInicio: z.string().datetime({ offset: true })
});
export type ReagendarItemInput = z.infer<typeof ReagendarItemInput>;

// ---------------------------------------------------------------------------
// Impacto de uma mudança de expediente (feature 0017) — visão do ASSINANTE
// ---------------------------------------------------------------------------
//
// A "prévia do 409": antes de gravar um expediente novo, o painel pergunta ao servidor QUAIS
// agendamentos ficariam fora dele. Mesma resposta que o guard já dá ao gravar
// (`AGENDAMENTO_AFETADO`), só que enumerada em vez de lançada — para o lojista poder resolver
// um por um (cancelar ou reagendar) antes de confirmar a mudança.

/** Expediente PROPOSTO cujo impacto se quer conhecer. `profissionalId: null` = expediente geral. */
export const ImpactoExpedienteInput = z.object({
  profissionalId: z.string().uuid().nullable(),
  faixas: z.array(FaixaDisponibilidadeInput).max(MAX_FAIXAS_EXPEDIENTE)
});
export type ImpactoExpedienteInput = z.infer<typeof ImpactoExpedienteInput>;

/**
 * Um atendimento que o expediente proposto invalidaria. O registro é por ITEM (é o item que
 * fica fora da faixa), mas a reserva vem INTEIRA porque o painel precisa dela para reagendar
 * (serviço/profissional/duração) e para avisar que cancelar derruba a reserva toda.
 */
export const AgendamentoAfetado = z.object({
  reserva: ReservaPainel,
  itemId: z.string().uuid()
});
export type AgendamentoAfetado = z.infer<typeof AgendamentoAfetado>;

/** Lista dos afetados, em ordem cronológica do item. Vazia = pode gravar direto. */
export const ImpactoExpedienteResponse = z.object({
  afetados: z.array(AgendamentoAfetado)
});
export type ImpactoExpedienteResponse = z.infer<typeof ImpactoExpedienteResponse>;

/** Índice do dia da semana (0 = domingo, como `Date.getUTCDay()`) para a chave canônica. */
const DIA_POR_INDICE: DiaSemana[] = [
  "domingo",
  "segunda",
  "terca",
  "quarta",
  "quinta",
  "sexta",
  "sabado"
];

const minutosDoDia = (hhmm: string): number => {
  const [h = "", m = ""] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
};

/**
 * Predicado PURO (0017): as faixas propostas cobrem INTEIRAMENTE o atendimento que começa em
 * `inicioISO` e dura `duracaoMin`?
 *
 * É o mesmo teste que o guard faz no servidor (`VerificarAgendamentosAfetadosService`), só que
 * do lado do cliente e sobre a hora LOCAL do tenant já embutida no ISO
 * ("2026-07-10T09:00:00-03:00" → dia civil 2026-07-10, minuto 540). Não depende do fuso do
 * navegador nem de `Date.now()`. O dia da semana sai do dia civil com âncora ao meio-dia UTC
 * (determinístico, imune a DST).
 *
 * Uso: filtrar os horários oferecidos ao reagendar para a INTERSEÇÃO entre o expediente atual
 * (que o motor já respeitou) e o proposto. É conveniência de UX — a autoridade continua sendo
 * o servidor, que revalida ao reagendar e ao gravar o expediente.
 *
 * Atendimento que cruzaria a meia-noite nunca é coberto: faixa exige `horaFim > horaInicio` e
 * o máximo de `HoraMinuto` é 23:59.
 */
export function faixasCobrem(
  faixas: { diaSemana: DiaSemana; horaInicio: string; horaFim: string }[],
  inicioISO: string,
  duracaoMin: number
): boolean {
  if (!faixas.length || !Number.isFinite(duracaoMin) || duracaoMin <= 0) return false;

  const diaCivil = inicioISO.slice(0, 10);
  const inicioMin = minutosDoDia(inicioISO.slice(11, 16));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(diaCivil) || !Number.isFinite(inicioMin)) return false;

  const ancora = new Date(`${diaCivil}T12:00:00Z`);
  if (Number.isNaN(ancora.getTime())) return false;
  const dia = DIA_POR_INDICE[ancora.getUTCDay()];

  const fimMin = inicioMin + duracaoMin;
  return faixas.some(
    (f) =>
      f.diaSemana === dia &&
      minutosDoDia(f.horaInicio) <= inicioMin &&
      fimMin <= minutosDoDia(f.horaFim)
  );
}

// Acesso do consumidor por código (0023).
export * from "./consumidor.js";

/**
 * Resposta de `GET /consumidor/reservas/:reservaId` (0024): troca o `id` de um item de "Minhas
 * reservas" pelo token do self-service, só para o dono da sessão. Mora AQUI e não em
 * `consumidor.ts`: aquele arquivo é reexportado por este, e importar `TokenOpaco` de volta criaria
 * um ciclo avaliado antes da definição no bundle.
 */
export const AbrirMinhaReservaResponse = z.object({ token: TokenOpaco });
export type AbrirMinhaReservaResponse = z.infer<typeof AbrirMinhaReservaResponse>;

// ---------------------------------------------------------------------------
// ÁREA DE CLIENTES (agendamento/0042, 1ª fatia do #155) — superfície PRIVADA (painel)
// ---------------------------------------------------------------------------
//
// Um cliente é um e-mail no estabelecimento (P1); as reservas antigas SEM e-mail (anteriores à 0016) viram
// cliente pelo telefone, só entre si. Tudo é derivado das RESERVAS, nunca do cadastro `Consumidor` (D1): o que
// a exclusão da conta (0041) apaga não aparece aqui; o que ela mantém (as reservas) continua aparecendo.

export const ITENS_POR_PAGINA_CLIENTES = 20;
/** Teto da página da lista: um `OFFSET` sem fim não é pedido legítimo. */
export const MAX_PAGINA_CLIENTES = 500;
/** Teto de reservas lidas por cliente no detalhe (ordenadas em memória, como na 0024 — R4). */
export const MAX_RESERVAS_LIDAS_CLIENTE = 500;
/** Busca de clientes (0043): termo aparado, entre estes tamanhos. */
export const MIN_BUSCA_CLIENTES = 2;
export const MAX_BUSCA_CLIENTES = 100;

/**
 * Chave do cliente. **Leitura tolerante** (ajuste A2 da crítica): é o texto que a lista devolveu, vindo do
 * banco, e não revalida e-mail nem E.164 — uma reserva antiga fora do formato atual não pode derrubar a lista
 * inteira. A entrada do detalhe aceita o mesmo texto, aparado e com teto; o e-mail em minúsculas, como é gravado
 * desde a 0024. Só RESTRINGE a consulta dentro do tenant do usuário: nunca escolhe o tenant.
 */
export const ChaveCliente = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("email"), email: z.string().trim().toLowerCase().min(1).max(320) }).strict(),
  z.object({ tipo: z.literal("telefone"), telefone: z.string().trim().min(1).max(40) }).strict()
]);
export type ChaveCliente = z.infer<typeof ChaveCliente>;

/**
 * Uma linha da lista (e o cabeçalho do detalhe). `nome` e `telefone` são os da reserva mais recente; `email` é o da
 * reserva mais recente COM e-mail do grupo (0048) — `null` só quando nenhuma reserva do cliente tem e-mail. `chave` é a
 * PRINCIPAL do grupo. "Realizada" = confirmada que já começou (a regra do `jaComecou`, 0039) e não é
 * falta; "falta" = confirmada marcada como falta depois do início (0043); "próxima" = confirmada que ainda não começou. Instantes ISO com o offset do fuso do estabelecimento.
 */
export const ClienteResumo = z
  .object({
    chave: ChaveCliente,
    nome: z.string(),
    email: z.string().nullable(),
    telefone: z.string(),
    realizadas: z.number().int().nonnegative(),
    proximas: z.number().int().nonnegative(),
    canceladas: z.number().int().nonnegative(),
    faltas: z.number().int().nonnegative(),
    ultimaVisita: z.string().datetime({ offset: true }).nullable(),
    proximaReserva: z.string().datetime({ offset: true }).nullable(),
    /** 0047 (P5): quantas anotações da equipe o cliente tem. Só a contagem; o texto nunca vem na lista. */
    anotacoes: z.number().int().nonnegative()
  })
  .strict();
export type ClienteResumo = z.infer<typeof ClienteResumo>;

/**
 * 0047 (P6): a busca também procura no texto das anotações. Teto de clientes achados POR NOTA num termo (os primeiros
 * que o banco achar — R5); o nome, o e-mail e o telefone continuam sem esse teto.
 */
export const MAX_CLIENTES_BUSCA_ANOTACOES = 200;

/**
 * `POST /modules/agendamento/clientes/exportar` (0047, P4) — SÓ o dono. A lista inteira, em CSV, na ordem da lista, até
 * `MAX_CLIENTES_EXPORTACAO` clientes (o mesmo que a lista navega). Corpo vazio e estrito: é `POST` para passar pelo
 * filtro de CSRF da core/0034, não para carregar parâmetro. Nunca leva anotação nem id.
 */
export const MAX_CLIENTES_EXPORTACAO = MAX_PAGINA_CLIENTES * ITENS_POR_PAGINA_CLIENTES;
export const ExportarClientesInput = z.object({}).strict();
export type ExportarClientesInput = z.infer<typeof ExportarClientesInput>;
/** O cabeçalho do CSV, na ordem das colunas (api e testes leem a mesma lista). */
export const COLUNAS_CSV_CLIENTES = [
  "Nome",
  "E-mail",
  "Telefone",
  "Realizadas",
  "Próximas",
  "Canceladas",
  "Faltas",
  "Última visita",
  "Próxima reserva"
] as const;

/** `GET /modules/agendamento/clientes?pagina=N`. */
export const ListarClientesQuery = z
  .object({
    pagina: z.coerce.number().int().min(1).max(MAX_PAGINA_CLIENTES).default(1)
  })
  .strict();
export type ListarClientesQuery = z.infer<typeof ListarClientesQuery>;

/**
 * `POST /modules/agendamento/clientes/buscar` (0043) — a lista filtrada por nome, e-mail ou telefone. É `POST` para o
 * termo (dado pessoal) não ir para a URL, o histórico do navegador e os logs de acesso (D4).
 */
export const BuscarClientesInput = z
  .object({
    busca: z.string().trim().min(MIN_BUSCA_CLIENTES).max(MAX_BUSCA_CLIENTES),
    pagina: z.number().int().min(1).max(MAX_PAGINA_CLIENTES).default(1)
  })
  .strict();
export type BuscarClientesInput = z.input<typeof BuscarClientesInput>;

export const PaginaClientes = z
  .object({
    itens: z.array(ClienteResumo),
    /** Quantos clientes o estabelecimento tem (não quantos há nesta página). */
    total: z.number().int().nonnegative(),
    temMais: z.boolean()
  })
  .strict();
export type PaginaClientes = z.infer<typeof PaginaClientes>;

/**
 * `POST /modules/agendamento/clientes/consultar` — uma CONSULTA (não grava). É `POST` para a chave (e-mail ou
 * telefone) não ir para a URL, o histórico do navegador e os logs de acesso (D2). Precedente:
 * `POST /expediente/impacto`.
 */
export const ConsultarClienteInput = z
  .object({
    chave: ChaveCliente,
    pagina: z
      .number()
      .int()
      .min(1)
      .max(MAX_RESERVAS_LIDAS_CLIENTE / ITENS_POR_PAGINA_CLIENTES)
      .default(1)
  })
  .strict();
export type ConsultarClienteInput = z.input<typeof ConsultarClienteInput>;

// ---------------------------------------------------------------------------
// JUNTAR E SEPARAR CLIENTES (agendamento/0048, 6ª fatia do #155) — superfície PRIVADA (painel), só o DONO
// ---------------------------------------------------------------------------
//
// Juntar é um VÍNCULO do estabelecimento ("a chave B aparece como o cliente A"), nunca uma reescrita das reservas: as
// reservas, os pagamentos e as notas continuam com a chave com que nasceram; a área de clientes mostra o GRUPO como um
// cliente, pela chave PRINCIPAL. Separar desfaz o vínculo e devolve o contato a cliente próprio.

/** Quantos contatos um cliente pode ter: a principal + 4 juntados (P5). */
export const MAX_CONTATOS_POR_CLIENTE = 5;

/** `POST /modules/agendamento/clientes/juntar` — `chave` fica (a principal), `outra` entra no grupo dela. */
export const JuntarClientesInput = z.object({ chave: ChaveCliente, outra: ChaveCliente }).strict();
export type JuntarClientesInput = z.infer<typeof JuntarClientesInput>;

/** `POST /modules/agendamento/clientes/separar` — devolve o `contato` (juntado à `chave`) a cliente próprio. */
export const SepararContatoInput = z.object({ chave: ChaveCliente, contato: ChaveCliente }).strict();
export type SepararContatoInput = z.infer<typeof SepararContatoInput>;

/**
 * As reservas do cliente, da mais tarde para a mais cedo, `ITENS_POR_PAGINA_CLIENTES` por vez. 0048: o cliente é o
 * GRUPO (a principal + os contatos juntados); `contatosJuntados` são as chaves juntadas, sem a principal.
 */
export const ClienteDetalhe = z
  .object({
    cliente: ClienteResumo,
    reservas: z.array(ReservaPainel),
    temMais: z.boolean(),
    contatosJuntados: z.array(ChaveCliente).max(MAX_CONTATOS_POR_CLIENTE - 1)
  })
  .strict();
export type ClienteDetalhe = z.infer<typeof ClienteDetalhe>;

// ---------------------------------------------------------------------------
// ANOTAÇÕES DO CLIENTE (agendamento/0045, 3ª fatia do #155) — superfície PRIVADA (painel)
// ---------------------------------------------------------------------------
//
// Notas da equipe sobre um cliente, presas à `ChaveCliente` (nunca ao `Consumidor` nem a uma reserva). Toda a equipe
// cria, edita e apaga. Nunca saem do painel: nada no agendar, em notificação ou no admin.

export const MAX_TEXTO_ANOTACAO = 500;
export const MAX_ANOTACOES_POR_CLIENTE = 50;

const TextoAnotacao = z.string().trim().min(1).max(MAX_TEXTO_ANOTACAO);

/** Uma nota. Nunca carrega `tenantId`, o id do autor nem a chave do cliente. Instantes com o offset do fuso do tenant. */
export const AnotacaoCliente = z
  .object({
    id: z.string().uuid(),
    texto: z.string(),
    autorNome: z.string(),
    criadaEm: z.string().datetime({ offset: true }),
    editadaEm: z.string().datetime({ offset: true }).nullable()
  })
  .strict();
export type AnotacaoCliente = z.infer<typeof AnotacaoCliente>;

/** `POST /modules/agendamento/clientes/anotacoes/listar` — POST para a chave não ir para a URL (D6). */
export const ListarAnotacoesInput = z.object({ chave: ChaveCliente }).strict();
export type ListarAnotacoesInput = z.input<typeof ListarAnotacoesInput>;

/** As notas do cliente, da mais nova para a mais antiga (no máximo `MAX_ANOTACOES_POR_CLIENTE`). */
export const ListaAnotacoesCliente = z.object({ itens: z.array(AnotacaoCliente) }).strict();
export type ListaAnotacoesCliente = z.infer<typeof ListaAnotacoesCliente>;

/** `POST /modules/agendamento/clientes/anotacoes`. */
export const CriarAnotacaoInput = z.object({ chave: ChaveCliente, texto: TextoAnotacao }).strict();
export type CriarAnotacaoInput = z.input<typeof CriarAnotacaoInput>;

/** `PUT /modules/agendamento/clientes/anotacoes/:id`. */
export const EditarAnotacaoInput = z.object({ texto: TextoAnotacao }).strict();
export type EditarAnotacaoInput = z.input<typeof EditarAnotacaoInput>;

/** `GET /modules/agendamento/reservas/:id/anotacoes` — o quadro do detalhe da reserva na agenda (D5). */
export const ResumoAnotacoesReserva = z
  .object({
    total: z.number().int().nonnegative(),
    ultima: AnotacaoCliente.nullable()
  })
  .strict();
export type ResumoAnotacoesReserva = z.infer<typeof ResumoAnotacoesReserva>;

// ---------------------------------------------------------------------------
// ELIMINAÇÃO DOS DADOS DO CLIENTE (agendamento/0046, 4ª fatia do #155; R1 da 0041) — superfície PRIVADA (painel)
// ---------------------------------------------------------------------------
//
// O DONO elimina, a pedido do cliente (LGPD, art. 18, VI), os dados dele no estabelecimento: as reservas e os pagamentos
// ficam ANONIMIZADOS (sem nome, telefone, e-mail e observações), as anotações e o cadastro do consumidor são apagados.
// Pendência (reserva futura, pagamento em andamento, devolução pendente, contestação aberta) bloqueia.

/** O texto que o dono digita no modal para confirmar (P4). */
export const CONFIRMACAO_ELIMINAR_CLIENTE = "ELIMINAR" as const;

/** `POST /modules/agendamento/clientes/eliminar` — a chave no corpo (nunca na URL), a confirmação literal. */
export const EliminarClienteInput = z
  .object({
    chave: ChaveCliente,
    confirmacao: z.literal(CONFIRMACAO_ELIMINAR_CLIENTE),
    /**
     * 0048 (A5 da crítica): os contatos juntados que o modal MOSTROU ("Inclui também: …"). Se o grupo mudou desde então,
     * a api recusa (`409 CLIENTE_EM_ALTERACAO`) em vez de eliminar um contato que o dono não viu.
     */
    contatos: z.array(ChaveCliente).max(MAX_CONTATOS_POR_CLIENTE - 1).default([])
  })
  .strict();
export type EliminarClienteInput = z.input<typeof EliminarClienteInput>;

/** Por que a eliminação foi recusada (P2). Lista fechada — a tela traduz cada um. */
export const MotivoBloqueioEliminacao = z.enum([
  "reserva_futura",
  "pagamento_em_andamento",
  "devolucao_pendente",
  "contestacao_aberta"
]);
export type MotivoBloqueioEliminacao = z.infer<typeof MotivoBloqueioEliminacao>;

/** Corpo do `409 ELIMINACAO_COM_PENDENCIAS`: o envelope de erro da api + os motivos. Nada da pessoa. */
export const EliminacaoBloqueada = z.object({
  status: z.literal("error"),
  message: z.string(),
  code: z.literal("ELIMINACAO_COM_PENDENCIAS"),
  motivos: z.array(MotivoBloqueioEliminacao).min(1)
});
export type EliminacaoBloqueada = z.infer<typeof EliminacaoBloqueada>;
