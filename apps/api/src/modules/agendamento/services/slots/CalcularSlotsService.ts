import { inject, injectable } from "tsyringe";
import type { PrismaClient } from "@prisma/client";
import { DateTime, IANAZone } from "luxon";
import {
  DataISO,
  MAX_ANTECEDENCIA_DIAS,
  type ConsultarSlotsResponse
} from "@aurea/contracts";
import { AppError } from "../../../../shared/errors/AppError";
import { ObterConfigService } from "../config/ObterConfigService";
import { ResolverExpedienteEfetivoService } from "./ResolverExpedienteEfetivoService";
import { gerarSlots, type IntervaloOcupado } from "../../motor/gerarSlots";
import { hojeNoFuso } from "../../motor/tempo";
import type { Relogio } from "../../motor/Relogio";
import type { FeriadosProvider } from "../feriados/FeriadosProvider";
import type { ReservasOcupadasProvider } from "./ReservasOcupadasProvider";
import { tiposDoServicoSelect } from "../tipos/selectTiposDoServico";
import { resolverEscolhas } from "../tipos/resolverEscolhas";

interface Entrada {
  tenantId: string;
  profissionalId: string;
  servicoId: string;
  de: string;
  ate: string;
  /**
   * (0004) Ao reagendar um item, o próprio item precisa ser IGNORADO na ocupação — senão o
   * horário atual dele bloquearia a si mesmo. Ausente = comportamento padrão (nada excluído).
   */
  excluirReservaServicoId?: string;
  /**
   * (0025) Ids das opções escolhidas — superfície pública e hold. A duração dos slots passa a ser
   * a do serviço com os acréscimos. Ausente = nenhuma escolha, e mesmo assim a escolha é
   * VALIDADA (tipo obrigatório sem opção → `400`).
   */
  opcoes?: readonly string[];
  /**
   * (0025) Duração CONGELADA de um item — só para o reagendamento (uso interno, nunca de uma
   * query). Substitui a resolução das opções. Não se usa junto com `opcoes`.
   */
  duracaoMin?: number;
}

/** Largura máxima da janela consultada (anti-abuso / perf), mesmo na superfície privada. */
const JANELA_MAX_DIAS = 62;

/**
 * MOTOR DE SLOTS (0002) — orquestra o IO e delega o cálculo à função pura `gerarSlots`.
 *
 * INVARIANTE 1: toda leitura (profissional, serviço, par prof×serviço, config, expediente,
 * bloqueios) filtra por `tenantId`; profissional/serviço são validados como do tenant antes
 * de qualquer cálculo. INVARIANTE 2: o entitlement é checado no middleware da rota.
 * Superfície: privada E pública — as rotas anônimas de slots e de hold (0003) reusam este serviço,
 * então o horizonte daqui é o que um anônimo pode varrer e reservar (invariante 3, 0019).
 */
@injectable()
export class CalcularSlotsService {
  constructor(
    @inject("PrismaClient") private readonly prisma: PrismaClient,
    @inject(ObterConfigService) private readonly obterConfig: ObterConfigService,
    @inject(ResolverExpedienteEfetivoService)
    private readonly resolverExpediente: ResolverExpedienteEfetivoService,
    @inject("Relogio") private readonly relogio: Relogio,
    @inject("FeriadosProvider") private readonly feriados: FeriadosProvider,
    @inject("ReservasOcupadasProvider")
    private readonly reservas: ReservasOcupadasProvider
  ) {}

  async execute({
    tenantId,
    profissionalId,
    servicoId,
    de,
    ate,
    excluirReservaServicoId,
    opcoes,
    duracaoMin: duracaoCongelada
  }: Entrada): Promise<ConsultarSlotsResponse> {
    // 0025 — erro de programação, não de entrada: as duas fontes de duração não se combinam.
    if (opcoes !== undefined && duracaoCongelada !== undefined) {
      throw new AppError("Opções e duração congelada juntas.", 500, "ERRO_INTERNO");
    }
    // Guard A-S2 da 0025: a duração é o passo da grade. Com 0 (ou fração, ou NaN) o laço do
    // `gerarSlots` não termina. SEM teto: um item anterior à 0021 pode ter mais de 720 min e hoje
    // reagenda normalmente.
    if (
      duracaoCongelada !== undefined &&
      !(Number.isInteger(duracaoCongelada) && duracaoCongelada >= 1)
    ) {
      throw new AppError("Duração inválida.", 500, "ERRO_INTERNO");
    }

    // 0021 — falha fechada, ANTES de qualquer consulta. As rotas já validam pelo contrato, mas o
    // hold e o reagendamento chamam este serviço com datas calculadas por dentro. Uma data que não
    // existe viraria `Invalid Date`, que o Prisma recusa com `500`, e uma largura `NaN`, que
    // escapava do teto da janela.
    if (!DataISO.safeParse(de).success || !DataISO.safeParse(ate).success) {
      throw new AppError("Data inválida (use YYYY-MM-DD).", 400, "DATA_INVALIDA");
    }

    // Posse (INVARIANTE 1): profissional e serviço têm de ser do tenant autenticado.
    const profissional = await this.prisma.profissional.findFirst({
      where: { id: profissionalId, tenantId },
      select: { id: true, ativo: true, segueExpedienteGeral: true }
    });
    if (!profissional) {
      throw new AppError("Profissional não encontrado.", 404, "PROFISSIONAL_NOT_FOUND");
    }

    const servico = await this.prisma.servico.findFirst({
      where: { id: servicoId, tenantId },
      select: {
        id: true,
        ativo: true,
        duracaoMin: true,
        valorCentavos: true,
        bufferMin: true,
        ...tiposDoServicoSelect(tenantId)
      }
    });
    if (!servico) {
      throw new AppError("Serviço não encontrado.", 404, "SERVICO_NOT_FOUND");
    }

    // Config do módulo — via ObterConfigService (fallback para defaults se não existir).
    const config = await this.obterConfig.execute({ tenantId });
    if (!IANAZone.isValidZone(config.timezone)) {
      throw new AppError(
        `Fuso inválido na configuração: ${config.timezone}.`,
        422,
        "FUSO_INVALIDO"
      );
    }
    const tz = config.timezone;

    // Par prof×serviço (decisão do gate): profissional precisa EXECUTAR o serviço.
    // Par inválido, ou qualquer dos dois inativo → nada a oferecer ("exibir só o necessário").
    const executa = await this.prisma.profissionalServico.findFirst({
      where: { tenantId, profissionalId, servicoId },
      select: { profissionalId: true }
    });
    if (!executa || !profissional.ativo || !servico.ativo) {
      return { timezone: tz, dias: [] };
    }

    // 0025 — duração do slot. DEPOIS do curto-circuito acima (guard A-S5): quem só conhece o uuid
    // de um serviço inativo não sonda as opções dele. A resolução roda SEMPRE, também sem
    // `opcoes`, porque é ela que garante o tipo obrigatório; o hold usa a mesma função pura, e por
    // isso oferta e revalidação chegam ao mesmo instante.
    const duracaoMin =
      duracaoCongelada ??
      // A observação não muda a duração, e a consulta de horários não carrega texto (0025, C16).
      resolverEscolhas(tenantId, servico, opcoes ?? [], { conferir: false }).duracaoMin;

    const agora = this.relogio.agora();

    // Recorte da janela ao horizonte (exposição mínima + anti-abuso): de ≥ hoje;
    // ate ≤ hoje + antecedenciaMaxDias.
    //
    // 0019: o contrato já barra acima do teto, mas o recorte usa `min` porque uma linha gravada
    // ANTES do teto continua no banco. E ele roda antes do `plus`: com `1e8` dias o Luxon devolvia
    // uma data inválida, o horizonte virava a string "Invalid DateTime", e a comparação por texto
    // (`'9' < 'I'`) desligava o recorte — um anônimo reservava no ano 9999. O MESMO valor vai para o
    // `gerarSlots`, que refaz o limite em instantes: se divergissem, um recorte vazaria o outro.
    const antecedenciaMaxDias = Math.min(config.antecedenciaMaxDias, MAX_ANTECEDENCIA_DIAS);
    const hoje = hojeNoFuso(agora, tz);
    const fimDoHorizonte = DateTime.fromJSDate(agora, { zone: tz }).plus({
      days: antecedenciaMaxDias
    });
    // Falha fechada: um horizonte que ainda assim não se calcula não abre agenda nenhuma.
    if (!fimDoHorizonte.isValid) {
      return { timezone: tz, dias: [] };
    }
    const horizonte = fimDoHorizonte.toFormat("yyyy-MM-dd");
    const deEfetivo = de < hoje ? hoje : de;
    const ateEfetivo = ate > horizonte ? horizonte : ate;
    if (ateEfetivo < deEfetivo) {
      return { timezone: tz, dias: [] };
    }

    const larguraDias = DateTime.fromISO(ateEfetivo, { zone: tz }).diff(
      DateTime.fromISO(deEfetivo, { zone: tz }),
      "days"
    ).days;
    // Escrito ao contrário de propósito (0021): `NaN > 62` é falso e deixava passar; `NaN <= 62`
    // também é falso, e agora barra.
    if (!(larguraDias <= JANELA_MAX_DIAS)) {
      throw new AppError(
        `Janela máxima de ${JANELA_MAX_DIAS} dias por consulta.`,
        422,
        "JANELA_MUITO_LONGA"
      );
    }

    const faixas = await this.resolverExpediente.execute({
      tenantId,
      profissionalId,
      segueExpedienteGeral: profissional.segueExpedienteGeral
    });

    // Bloqueios aplicáveis: do profissional OU do estabelecimento inteiro (profissionalId null).
    const bloqueios = await this.prisma.bloqueio.findMany({
      where: {
        tenantId,
        OR: [{ profissionalId }, { profissionalId: null }]
      },
      select: { inicio: true, fim: true }
    });

    // Reservas já ocupadas (0003→0009). `excluirReservaServicoId` (0004) tira o próprio item
    // ao reagendar, para o horário atual não bloquear a si mesmo.
    const ocupadasReservas = await this.reservas.ocupados({
      tenantId,
      profissionalId,
      de: DateTime.fromISO(deEfetivo, { zone: tz }).startOf("day").toJSDate(),
      ate: DateTime.fromISO(ateEfetivo, { zone: tz }).endOf("day").toJSDate(),
      excluirReservaServicoId
    });

    const ocupados: IntervaloOcupado[] = [
      ...bloqueios.map((b) => ({ inicio: b.inicio, fim: b.fim })),
      ...ocupadasReservas
    ];

    const feriados = await this.coletarFeriados(deEfetivo, ateEfetivo);
    const intervaloMin = servico.bufferMin ?? config.bufferPadraoMin;

    const dias = gerarSlots({
      de: deEfetivo,
      ate: ateEfetivo,
      tz,
      agora,
      antecedenciaMinHoras: config.antecedenciaMinHoras,
      antecedenciaMaxDias,
      duracaoMin,
      intervaloMin,
      atendeFeriadosNacionais: config.atendeFeriadosNacionais,
      feriados,
      faixas,
      ocupados
    });

    return { timezone: tz, dias };
  }

  /** Une os feriados de todos os anos civis abrangidos pela janela. */
  private async coletarFeriados(de: string, ate: string): Promise<Set<string>> {
    const anoDe = Number(de.slice(0, 4));
    const anoAte = Number(ate.slice(0, 4));
    const datas = new Set<string>();
    for (let ano = anoDe; ano <= anoAte; ano++) {
      for (const d of await this.feriados.doAno(ano)) datas.add(d);
    }
    return datas;
  }
}
