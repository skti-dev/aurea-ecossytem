import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime } from "luxon";
import {
  MAX_ITENS_CARRINHO,
  atendimentosConflitam,
  melhorPromocao,
  type DetalhesErroItem,
  type Escolha,
  type HoldCriado
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import { CalcularSlotsService } from "../slots/CalcularSlotsService";
import { hojeNoFuso, instanteISO } from "../../motor/tempo";
import type { Relogio } from "../../motor/Relogio";
import type { HoldStore } from "../../../../shared/infra/contadores/HoldStore";
import { gerarTokenOpaco } from "./tokens";
import { tiposDoServicoSelect } from "../tipos/selectTiposDoServico";
import { resolverEscolhas } from "../tipos/resolverEscolhas";
import { OfertaPagamentoService } from "../pagamentos/OfertaPagamentoService";
import { PromocoesVigentesService } from "../promocoes/PromocoesVigentesService";
import { inicioLocalDoInstante } from "../promocoes/inicioLocal";
import {
  OcupacaoEmDisputa,
  OcupacaoIndisponivel,
  comTransacaoDeOcupacao,
  garantirOcupacaoLivre
} from "./ocupacao";

/** Um item do carrinho recebido do cliente (instante REVALIDADO no servidor). */
interface ItemEntrada {
  profissionalId: string;
  servicoId: string;
  inicio: string;
  /** Ids das opções escolhidas (0025). Ausente = `[]` — e o obrigatório é conferido mesmo assim. */
  opcoes?: string[];
  /** Observações das opções escolhidas (0025, C14). Ausente = `[]` — e a obrigatória é cobrada. */
  observacoes?: { opcaoId: string; texto: string }[];
}

interface Entrada {
  tenantId: string;
  itens: ItemEntrada[];
  /** Hash da rede /64 do consumidor (IPv4: o endereço inteiro) — anti-abuso. Não persiste no banco. */
  ipHash?: string;
  /**
   * Hash do bloco /56 (agendamento/0036, D1): o balde agregado, contra quem roda por redes /64 dentro da própria
   * delegação. IPv4: o endereço inteiro (o agregado vira um segundo teto, maior, sobre o mesmo endereço — inócuo).
   */
  ipHash56?: string;
}

/** Item já canonizado e com o snapshot (duração/valor) resolvido. */
interface ItemResolvido {
  profissionalId: string;
  servicoId: string;
  inicioMs: number;
  fimMs: number;
  diaISO: string;
  duracaoMin: number;
  /** O preço GRAVADO: serviço + opções e, com promoção (0044), já com o desconto. A oferta de pagamento lê este. */
  valorCentavos: number;
  /** 0044: o preço cheio quando o item entrou numa promoção; `null` sem promoção. */
  valorCheioCentavos: number | null;
  /** 0044: o nome da promoção no hold (snapshot); `null` sem promoção. */
  promocaoNome: string | null;
  /** Cópia congelada da escolha (0025). */
  escolhas: Escolha[];
  /** Ids das opções, para o motor revalidar com a mesma duração. */
  opcoes: string[];
  chave: string;
  ordem: number;
}

/** Janela de checkout: por quanto tempo o slot fica segurado. */
const HOLD_TTL_MS = 5 * 60 * 1000;
/** Anti-abuso: máximo de SLOTS ativos por IP na janela (conta por item, não por hold). */
const MAX_SLOTS_POR_IP = 15;
/** O mesmo, para o bloco /56 inteiro (0036, D1): 4× o de uma rede. */
const MAX_SLOTS_POR_BLOCO_56 = 4 * MAX_SLOTS_POR_IP;
const IP_WINDOW_MS = 10 * 60 * 1000;

/**
 * Segura (hold) um CARRINHO de 1..N serviços numa única reserva. (0009, evolui a 0003)
 *
 * INVARIANTE 1: toda leitura filtra por `tenantId` (o próprio `CalcularSlotsService` valida a
 * posse de profissional/serviço; o snapshot relê o serviço com `{id, tenantId}`). INVARIANTE 3:
 * NÃO confia nos instantes do cliente — canoniza por ms (C2) e REVALIDA CADA item; trava N locks
 * atômicos (`SET NX`) em ordem determinística, tudo-ou-nada; conta o teto de slots POR item.
 *
 * 0034: as chaves NX são por INSTANTE e servem de PROVA DE DONO do hold (confirmar, pagar). A exclusão por INTERVALO é a
 * trava da ocupação (`ocupacao.ts`), tomada na transação que grava.
 */
/** A mensagem do `SLOT_INDISPONIVEL`, uma só: o inativo (0052) responde igual à revalidação e à ocupação. */
const HORARIO_INDISPONIVEL = "Horário indisponível.";

/** Os códigos de "a escolha não vale mais" — os mesmos que o agendar trata como "escolha de novo" (0025, R2). */
const CODIGOS_DE_OPCAO = new Set([
  "OPCAO_INVALIDA",
  "OPCAO_UNICA",
  "OPCAO_OBRIGATORIA",
  "OBSERVACAO_INVALIDA",
  "OBSERVACAO_OBRIGATORIA"
]);

/**
 * 0052 (#125): o erro de opção de um item sai com a POSIÇÃO dele no pedido (`detalhes.item`), para o carrinho marcar
 * qual refazer. Mesma mensagem, status e código. Envolve SÓ a resolução da escolha (guard A3): nenhum outro erro do hold
 * ganha `detalhes`. O `resolverEscolhas` segue puro e sem saber do carrinho (o motor e a anotação de preço o usam).
 */
function resolverDoItem<T>(indice: number, resolver: () => T): T {
  try {
    return resolver();
  } catch (e) {
    if (e instanceof AppError && e.code && CODIGOS_DE_OPCAO.has(e.code)) {
      throw new AppError(e.message, e.statusCode, e.code, { item: indice } satisfies DetalhesErroItem);
    }
    throw e;
  }
}

@injectable()
export class CriarHoldService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(CalcularSlotsService) private readonly calcular: CalcularSlotsService,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject("HoldStore") private readonly holds: HoldStore,
    @inject(OfertaPagamentoService) private readonly ofertas: OfertaPagamentoService,
    @inject(PromocoesVigentesService) private readonly promocoes: PromocoesVigentesService
  ) {}

  async execute({ tenantId, itens, ipHash, ipHash56 }: Entrada): Promise<HoldCriado> {
    const config = await this.obterConfig.execute({ tenantId });
    const tz = config.timezone;

    // --- Composição do carrinho (validação forte; defesa em profundidade sobre o zod) ---
    if (itens.length === 0) {
      throw new AppError("Carrinho vazio.", 400, "CARRINHO_VAZIO");
    }
    if (itens.length > MAX_ITENS_CARRINHO) {
      throw new AppError(
        `Máximo de ${MAX_ITENS_CARRINHO} serviços por agendamento.`,
        400,
        "CARRINHO_CHEIO"
      );
    }
    if (!config.permiteServicosRepetidos) {
      const servicos = new Set<string>();
      for (const it of itens) {
        if (servicos.has(it.servicoId)) {
          throw new AppError(
            "Este serviço já está no carrinho.",
            400,
            "SERVICO_REPETIDO"
          );
        }
        servicos.add(it.servicoId);
      }
    }

    // --- Canoniza cada item + snapshot (posse do serviço por tenant) ---
    const resolvidos: ItemResolvido[] = [];
    for (let i = 0; i < itens.length; i++) {
      const it = itens[i]!;
      const inicioDt = DateTime.fromISO(it.inicio);
      if (!inicioDt.isValid) {
        throw new AppError("Instante inválido.", 400, "INICIO_INVALIDO");
      }
      const inicioMs = inicioDt.toMillis();

      const servico = await this.prisma.servico.findFirst({
        where: { id: it.servicoId, tenantId },
        select: { ativo: true, duracaoMin: true, valorCentavos: true, ...tiposDoServicoSelect(tenantId) }
      });
      if (!servico) {
        throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
      }
      // 0052 (#122 — o A-S5 da 0025, agora no hold): serviço inativo não resolve a escolha. Antes, quem conhecia o uuid
      // de um inativo distinguia opção vinculada (passava e caía no 409 da revalidação) de não vinculada (400), e lia o
      // nome do tipo nas mensagens de `OPCAO_OBRIGATORIA`/`OPCAO_UNICA`. Agora é a MESMA resposta da revalidação (o motor
      // devolve `dias: []` para inativo), com qualquer `opcoes`, antes das travas.
      if (!servico.ativo) {
        throw new AppError(HORARIO_INDISPONIVEL, 409, "SLOT_INDISPONIVEL");
      }
      // 0025 — escolha validada e calculada no servidor, SEMPRE (também sem `opcoes`: é o que
      // garante o tipo obrigatório — achado S1 do guard). Antes do conflito do carrinho, da
      // revalidação e das travas: uma escolha inválida não segura nada.
      const opcoes = it.opcoes ?? [];
      const { escolhas, duracaoMin, valorCentavos } = resolverDoItem(i, () =>
        resolverEscolhas(tenantId, servico, opcoes, {
          conferir: true,
          observacoes: it.observacoes ?? []
        })
      );
      const fimMs = inicioMs + duracaoMin * 60 * 1000;
      // 0049 (A1 do guard): o id do profissional CANÔNICO (minúsculas). A regra do carrinho decide pela igualdade dos
      // ids, e "ABC…" e "abc…" passariam como dois profissionais — e, se o banco achasse os dois, dariam overbooking do
      // mesmo profissional (chaves NX e de trava diferentes, e a releitura não vê o carrinho). Daqui em diante (chave,
      // motor, gravação) só o canônico circula.
      const profissionalId = it.profissionalId.toLowerCase();

      resolvidos.push({
        profissionalId,
        servicoId: it.servicoId,
        inicioMs,
        fimMs,
        diaISO: hojeNoFuso(new Date(inicioMs), tz),
        duracaoMin,
        valorCentavos,
        valorCheioCentavos: null,
        promocaoNome: null,
        escolhas,
        opcoes,
        chave: `hold:${tenantId}:${profissionalId}:${inicioMs}`,
        ordem: i
      });
    }

    // --- Conflito INTRA-carrinho (0022 + 0049) ---
    // O carrinho é de UMA pessoa: por padrão ela não está em dois lugares ao mesmo tempo (0022), e qualquer
    // sobreposição é recusada. Com a opção do estabelecimento (0049, #94), sobrepor com profissionais DIFERENTES passa
    // (manicure e pedicure juntas); com o MESMO profissional, nunca. Encostar (fim === início) não é sobrepor. A
    // revalidação por item lê a ocupação do banco e não enxerga os outros itens deste carrinho, ainda não persistidos:
    // esta é a ÚNICA barreira contra o mesmo profissional duas vezes no carrinho — e ela depende do id canônico (acima).
    // Checado aqui, antes dos locks, em ms (instante real), pela regra única do contrato.
    for (let a = 0; a < resolvidos.length; a++) {
      for (let b = a + 1; b < resolvidos.length; b++) {
        const x = resolvidos[a]!;
        const y = resolvidos[b]!;
        if (atendimentosConflitam(x, y, config.permiteAtendimentoSimultaneo)) {
          throw new AppError(
            "Dois serviços do seu agendamento ficariam no mesmo horário.",
            409,
            "CARRINHO_CONFLITANTE"
          );
        }
      }
    }

    // --- Revalida CADA item no servidor (expediente, antecedência, bloqueios, ocupação real) ---
    for (const item of resolvidos) {
      const resp = await this.calcular.execute({
        tenantId,
        profissionalId: item.profissionalId,
        servicoId: item.servicoId,
        de: item.diaISO,
        ate: item.diaISO,
        // 0025: a mesma escolha → a mesma duração → a mesma grade que o consumidor viu.
        opcoes: item.opcoes
      });
      const slots = resp.dias.find((d) => d.dia === item.diaISO)?.slots ?? [];
      const livre = slots.some(
        (s) => DateTime.fromISO(s.inicio).toMillis() === item.inicioMs
      );
      if (!livre) {
        throw new AppError(HORARIO_INDISPONIVEL, 409, "SLOT_INDISPONIVEL");
      }
    }

    // --- Promoção (0044): o desconto entra no preço do PRÓPRIO item, calculado aqui, nunca vindo do cliente ---
    // Depois da revalidação (um horário inválido não custa a leitura) e antes das travas e da transação de ocupação (a
    // leitura não ocupa nada). Uma leitura só, do menor ao maior dia do carrinho e dos serviços dele (A6, G5). O início
    // local sai do INSTANTE canônico no fuso do tenant (G4). Sem o Premium, `[]`: o preço cheio, em silêncio. A mesma
    // `melhorPromocao` que anotou os horários.
    const dias = resolvidos.map((i) => i.diaISO).sort();
    const vigentes = await this.promocoes.execute({
      tenantId,
      de: dias[0]!,
      ate: dias[dias.length - 1]!,
      servicoIds: [...new Set(resolvidos.map((i) => i.servicoId))]
    });
    for (const item of resolvidos) {
      const preco = melhorPromocao(item.valorCentavos, vigentes, item.servicoId, inicioLocalDoInstante(item.inicioMs, tz));
      if (preco) {
        item.valorCheioCentavos = preco.valorCheioCentavos;
        item.valorCentavos = preco.valorCentavos;
        item.promocaoNome = preco.promocao.nome;
      }
    }

    // --- Desfazer: um ponto só (0036, D2), fora do laço de tentativas da ocupação; nunca lança ---
    // Solta as chaves NX tomadas e, quando é CERTO que nada foi gravado, devolve os tetos — só os incrementos que
    // devolveram um número (um que lançou pode ter sido aplicado: devolver seria crédito), e só na mesma janela.
    const segredoHold = gerarTokenOpaco();
    const travadas: string[] = [];
    const contados: { chave: string; n: number; janela: number }[] = [];
    const desfazer = async (devolverTetos: boolean) => {
      await this.liberarTodas(travadas, segredoHold, tenantId);
      if (devolverTetos) await this.devolverTetos(contados, tenantId);
    };

    // --- Trava N locks atômicos, em ordem determinística (higiênico), tudo-ou-nada ---
    const ordenados = [...resolvidos].sort((x, y) => x.chave.localeCompare(y.chave));
    for (const item of ordenados) {
      // Anotada ANTES: se o `SET NX` lançar (Redis caiu no meio), ela pode ter sido gravada — o compare-and-delete
      // do `liberar` só apaga se for nossa (0036, CR8).
      travadas.push(item.chave);
      let segurou: boolean;
      try {
        segurou = await this.holds.tentarSegurar(item.chave, segredoHold, HOLD_TTL_MS);
      } catch (erro) {
        await desfazer(false);
        throw erro;
      }
      if (!segurou) {
        travadas.pop();
        await desfazer(false);
        throw new AppError(
          "Horário sendo reservado por outra pessoa.",
          409,
          "SLOT_EM_HOLD"
        );
      }
    }

    // --- Anti-abuso por IP: conta POR item (teto de SLOTS ativos por rede /64 e por bloco /56) ---
    const tetos: { chave: string; max: number }[] = [];
    if (ipHash) tetos.push({ chave: `holdsip:${tenantId}:${ipHash}`, max: MAX_SLOTS_POR_IP });
    if (ipHash56) tetos.push({ chave: `holdsip56:${tenantId}:${ipHash56}`, max: MAX_SLOTS_POR_BLOCO_56 });
    for (const teto of tetos) {
      let contado: { n: number; janela: number };
      try {
        contado = await this.holds.incrementarNaJanela(teto.chave, IP_WINDOW_MS, resolvidos.length);
      } catch (erro) {
        await desfazer(true);
        throw erro;
      }
      contados.push({ chave: teto.chave, n: resolvidos.length, janela: contado.janela });
      if (contado.n > teto.max) {
        // O teto mede slots SEGURADOS; tentativa é assunto do rate-limit. Quem está no teto continua recusado.
        await desfazer(true);
        throw new AppError("Muitas reservas em andamento.", 429, "MUITOS_HOLDS");
      }
    }

    // --- Persiste 1 reserva (carrinho) + N itens, sob a trava da ocupação (0034) ---
    // O motor acima leu a ocupação SEM trava: dois holds de durações diferentes (10:00/60 min e 10:30/30 min) pegam
    // chaves NX diferentes e os dois passam por ele. A releitura sob a trava consultiva por profissional é que decide.
    // Qualquer erro aqui solta as chaves NX. Os tetos só voltam nos dois erros da releitura, lançados antes do `create`
    // (rollback certo); um erro de banco pode vir de um COMMIT que gravou — o contador a mais é o lado seguro.
    const expiraEmMs = this.relogio.agora().getTime() + HOLD_TTL_MS;
    let reserva: { id: string };
    try {
      reserva = await comTransacaoDeOcupacao(
        this.prisma,
        { tenantId, profissionalIds: resolvidos.map((i) => i.profissionalId) },
        async (tx) => {
          await garantirOcupacaoLivre(tx, {
            tenantId,
            agora: this.relogio.agora(),
            itens: resolvidos.map((i) => ({
              profissionalId: i.profissionalId,
              inicio: new Date(i.inicioMs),
              fim: new Date(i.fimMs)
            }))
          });
          return tx.reserva.create({
            data: {
              tenantId,
              status: "hold",
              token: gerarTokenOpaco(),
              expiraEm: new Date(expiraEmMs),
              itens: {
                create: resolvidos.map((item) => ({
                  tenantId,
                  servicoId: item.servicoId,
                  profissionalId: item.profissionalId,
                  inicio: new Date(item.inicioMs),
                  fim: new Date(item.fimMs),
                  duracaoMin: item.duracaoMin,
                  valorCentavos: item.valorCentavos,
                  valorCheioCentavos: item.valorCheioCentavos,
                  promocaoNome: item.promocaoNome,
                  ordem: item.ordem,
                  escolhas: item.escolhas
                }))
              }
            },
            select: { id: true }
          });
        }
      );
    } catch (erro) {
      await desfazer(erro instanceof OcupacaoIndisponivel || erro instanceof OcupacaoEmDisputa);
      if (erro instanceof OcupacaoIndisponivel) {
        throw new AppError(HORARIO_INDISPONIVEL, 409, "SLOT_INDISPONIVEL");
      }
      if (erro instanceof OcupacaoEmDisputa) {
        throw new AppError("Horário sendo reservado por outra pessoa.", 409, "SLOT_EM_HOLD");
      }
      throw erro;
    }

    // 0029: a oferta de pagamento online, calculada no servidor, só para EXIBIR (o servidor recalcula em
    // toda ação). Fail-open: uma falha aqui não desfaz o hold — o cliente segue sem a opção de pagar.
    let pagamento: HoldCriado["pagamento"] = null;
    try {
      pagamento = (
        await this.ofertas.execute({
          tenantId,
          itens: resolvidos.map((i) => ({ valorCentavos: i.valorCentavos, inicio: new Date(i.inicioMs) }))
        })
      ).oferta;
    } catch (e) {
      console.error(`[pagamentos] falha ao calcular a oferta do hold: ${(e as Error).message}`);
    }

    return {
      reservaId: reserva.id,
      expiraEm: instanteISO(expiraEmMs, tz),
      segredoHold,
      pagamento,
      // 0044: o que foi GRAVADO, na ordem do pedido — o resumo do agendar mostra isto, não a conta do cliente.
      itens: resolvidos.map((i) => ({
        inicio: instanteISO(i.inicioMs, tz),
        valorCentavos: i.valorCentavos,
        valorCheioCentavos: i.valorCheioCentavos
      })),
      valorTotalCentavos: resolvidos.reduce((soma, i) => soma + i.valorCentavos, 0)
    };
  }

  /**
   * Melhor-esforço (0036, D4). core/0025 (D12): todas de uma vez — parar na 1ª falha deixava as outras chaves do
   * carrinho como holds fantasmas por 5 min. Cada comando tem prazo, e a fila do ioredis mantém a ordem.
   */
  private async liberarTodas(chaves: string[], segredo: string, tenantId: string): Promise<void> {
    const r = await Promise.allSettled(chaves.map((chave) => this.holds.liberar(chave, segredo)));
    if (r.some((x) => x.status === "rejected")) console.warn(`[holds] travas do hold não liberadas (tenant ${tenantId}).`);
  }

  /** Melhor-esforço, uma vez cada, na janela do incremento, todos de uma vez (D12). Sem o hash do IP no log. */
  private async devolverTetos(contados: { chave: string; n: number; janela: number }[], tenantId: string): Promise<void> {
    const r = await Promise.allSettled(contados.map((c) => this.holds.devolverNaJanela(c.chave, c.n, c.janela)));
    if (r.some((x) => x.status === "rejected")) console.warn(`[holds] teto por IP não devolvido (tenant ${tenantId}).`);
  }
}
