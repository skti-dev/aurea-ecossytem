import { z } from "zod";
// 0029: `pagamento.ts` é folha (só zod), então importar daqui não cria ciclo.
import { PagamentoResumo } from "./pagamento.js";

/**
 * Acesso do consumidor-final por código (agendamento/0023).
 *
 * O consumidor continua podendo agendar anônimo; entrar é opcional. A identidade é **por
 * estabelecimento** (decisão P1 da spec): um cadastro por `(tenant, e-mail)`, e nada aqui cruza
 * tenants. A prova de posse é um código de 6 dígitos enviado por e-mail e digitado na mesma aba
 * (P2), e não um magic-link: no celular o link abriria no navegador embutido do app de e-mail, e
 * scanners corporativos queimariam um token de uso único.
 *
 * ⚠️ Os nomes das constantes não podem colidir com o barril raiz (`export *` do core e do módulo,
 * `src/index.ts`): `SEGUNDOS_ENTRE_ENVIOS` já existe em `core/cadastro.ts`. Por isso
 * `SEGUNDOS_ENTRE_CODIGOS`.
 */

/** Dígitos do código de acesso. */
export const CODIGO_ACESSO_DIGITOS = 6;
/** Validade de um código, a partir do envio. */
export const MINUTOS_VALIDADE_CODIGO = 10;
/** Intervalo mínimo entre dois envios para o mesmo (estabelecimento, e-mail). */
export const SEGUNDOS_ENTRE_CODIGOS = 60;
/** Tentativas por código: na última errada, o código morre. */
export const MAX_TENTATIVAS_CODIGO = 5;
/**
 * Tentativas ERRADAS por e-mail em 24 h, somando todos os estabelecimentos. É o teto que segura a
 * adivinhação distribuída (a mesma vítima atacada em vários estabelecimentos). Entradas certas
 * devolvem a tentativa e não contam.
 */
export const MAX_ENTRADAS_POR_EMAIL_DIA = 10;
/** Duração da sessão do consumidor, renovada no uso. */
export const DIAS_SESSAO_CONSUMIDOR = 30;

/**
 * E-mail do consumidor, **normalizado** (aparado e em minúsculas): é a chave do cadastro por
 * estabelecimento, e `A@x.com` e `a@x.com` não podem virar duas contas nem dois orçamentos de envio.
 */
export const EmailConsumidor = z
  .string()
  .trim()
  .toLowerCase()
  .email("Informe um e-mail válido.")
  .max(160, "E-mail muito longo.");

/**
 * O código como a pessoa digita: exatamente `CODIGO_ACESSO_DIGITOS` dígitos (a tela limpa espaços
 * antes). O `6` do regex acompanha a constante; `consumidor.spec.ts` trava os dois juntos.
 */
export const CodigoAcesso = z.string().regex(/^\d{6}$/, "O código tem 6 números.");

/** `POST /consumidor/codigo`. `website` é honeypot anti-bot, como no hold (deve chegar vazio). */
export const SolicitarCodigoInput = z.object({
  email: EmailConsumidor,
  website: z.string().max(0).optional()
});
export type SolicitarCodigoInput = z.infer<typeof SolicitarCodigoInput>;

/** `POST /consumidor/entrar`. */
export const EntrarConsumidorInput = z.object({
  email: EmailConsumidor,
  codigo: CodigoAcesso
});
export type EntrarConsumidorInput = z.infer<typeof EntrarConsumidorInput>;

/**
 * O consumidor visto por ele mesmo. Só sai para o dono da sessão daquele estabelecimento
 * (`GET /consumidor/sessao` e a resposta do `entrar`), nunca em rota anônima. `nome` e `telefone`
 * são os da última reserva confirmada com sessão; `null` enquanto não houver uma.
 */
export const ConsumidorPublico = z.object({
  email: z.string(),
  nome: z.string().nullable(),
  telefone: z.string().nullable()
});
export type ConsumidorPublico = z.infer<typeof ConsumidorPublico>;

/** Resposta de `GET /consumidor/sessao` e de `POST /consumidor/entrar`. Nunca carrega o token. */
export const SessaoConsumidorPublica = z.object({
  consumidor: ConsumidorPublico.nullable()
});
export type SessaoConsumidorPublica = z.infer<typeof SessaoConsumidorPublica>;

/**
 * `POST /consumidor/excluir` (agendamento/0041, #109, C7). Só a confirmação explícita, e estrito:
 * nenhum campo de identidade — quem apagar sai SÓ da sessão (`req.consumidor`), nunca do corpo. Um
 * corpo diferente (inclusive `{}`) dá `400` sem apagar nada.
 */
export const ExcluirContaConsumidorInput = z.object({ confirmacao: z.literal(true) }).strict();
export type ExcluirContaConsumidorInput = z.infer<typeof ExcluirContaConsumidorInput>;

// ---------------------------------------------------------------------------
// Minhas reservas (agendamento/0024)
// ---------------------------------------------------------------------------

/**
 * Teto absoluto da sessão do consumidor, desde a entrada (0024, #106). A renovação no uso nunca
 * passa dele: um aparelho esquecido não fica com acesso ao histórico para sempre.
 */
export const DIAS_MAXIMOS_SESSAO_CONSUMIDOR = 180;
/** Quanto do passado "Minhas reservas" mostra (seção Anteriores). */
export const MESES_HISTORICO_CONSUMIDOR = 12;
/** Tamanho padrão de uma página de "Minhas reservas". */
export const MINHAS_RESERVAS_POR_PAGINA = 20;
/** Teto do tamanho de página pedido pelo cliente. */
export const MAX_MINHAS_RESERVAS_POR_PAGINA = 50;
/**
 * Teto de reservas LIDAS do banco por seção, por pedido. A lista é montada em memória (ordenada
 * pelo primeiro item do carrinho), então este teto é o que limita o custo de cada requisição.
 */
export const MAX_RESERVAS_LIDAS_CONSUMIDOR = 200;
/**
 * Página máxima aceita — derivada do teto de leitura, para que `pagina` nunca vire um `skip` sem
 * limite (a lição do #97). Com `porPagina` maior, as páginas além do lido só voltam vazias.
 */
export const MAX_PAGINA_MINHAS_RESERVAS = Math.ceil(
  MAX_RESERVAS_LIDAS_CONSUMIDOR / MINHAS_RESERVAS_POR_PAGINA
);

/** Próximas = ainda não terminaram; Anteriores = terminaram nos últimos 12 meses. */
export const SecaoMinhasReservas = z.enum(["proximas", "anteriores"]);
export type SecaoMinhasReservas = z.infer<typeof SecaoMinhasReservas>;

/**
 * Query de `GET /consumidor/reservas`. **Estrita**: não existe campo de e-mail nem de tenant — o
 * dono é SEMPRE o da sessão (`req.consumidor`), e um `?email=` recebe `400` em vez de ser ignorado.
 */
export const ListarMinhasReservasQuery = z
  .object({
    secao: SecaoMinhasReservas,
    pagina: z.coerce.number().int().positive().max(MAX_PAGINA_MINHAS_RESERVAS).default(1),
    porPagina: z.coerce
      .number()
      .int()
      .positive()
      .max(MAX_MINHAS_RESERVAS_POR_PAGINA)
      .default(MINHAS_RESERVAS_POR_PAGINA)
  })
  .strict();
export type ListarMinhasReservasQuery = z.infer<typeof ListarMinhasReservasQuery>;
export type ListarMinhasReservasQueryEntrada = z.input<typeof ListarMinhasReservasQuery>;

/**
 * Uma reserva na lista do consumidor — exposição MÍNIMA (0024, C8): nada de token, `tenantId`, nome,
 * telefone ou e-mail. O item abre pela troca do `id` pelo token numa rota com sessão. Estrita para
 * que um campo a mais no servidor quebre o teste, e não vaze.
 */
export const ReservaResumida = z
  .object({
    id: z.string().uuid(),
    status: z.enum(["confirmada", "cancelada"]),
    /** Início do item mais cedo do carrinho (ISO com o offset do fuso do estabelecimento). */
    inicio: z.string().datetime({ offset: true }),
    /** Fim do item mais tarde. */
    fim: z.string().datetime({ offset: true }),
    /**
     * Os serviços, na ordem do carrinho, cada um com a escolha congelada e SEM a observação (0052, #123): "Pintar o
     * cabelo (Cor: Loiro)". A observação é texto livre e fica na tela da reserva, aberta pelo token. `""` = serviço
     * apagado.
     */
    servicos: z.array(z.string()).min(1),
    /** Nomes dos profissionais, sem repetição. */
    profissionais: z.array(z.string()),
    valorTotalCentavos: z.number().int().nonnegative(),
    /** Pagamento online (0029), sem id do Stripe. `null` = não pago online. */
    pagamento: PagamentoResumo.nullable()
  })
  .strict();
export type ReservaResumida = z.infer<typeof ReservaResumida>;

/** Resposta de `GET /consumidor/reservas`. */
export const MinhasReservasResponse = z.object({
  itens: z.array(ReservaResumida),
  temMais: z.boolean()
});
export type MinhasReservasResponse = z.infer<typeof MinhasReservasResponse>;
