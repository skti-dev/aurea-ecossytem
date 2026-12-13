import type { Prisma } from "@prisma/client";
import type {
  GeneroTermo,
  IconePreset,
  Personalizacao,
  Profissional,
  RotulosInput,
  Servico
} from "@aurea/contracts";
import {
  COR_PRIMARIA_PADRAO,
  Forma,
  FORMA_PADRAO,
  ICONE_PRESET_PADRAO,
  resolverRotulos
} from "@aurea/contracts";
import { env } from "../../../env";

/**
 * `select`s reutilizados pelos services do módulo. Expõem só a forma pública
 * (nunca `tenantId`/timestamps) — casam com os contratos de `@aurea/contracts`.
 */

export const profissionalSelect = {
  id: true,
  nome: true,
  ativo: true,
  segueExpedienteGeral: true,
  servicos: { select: { servicoId: true } }
} satisfies Prisma.ProfissionalSelect;

/** Converte a linha do Prisma (com `servicos`) para o contrato `Profissional`. */
export function mapProfissional(p: {
  id: string;
  nome: string;
  ativo: boolean;
  segueExpedienteGeral: boolean;
  servicos: { servicoId: string }[];
}): Profissional {
  return {
    id: p.id,
    nome: p.nome,
    ativo: p.ativo,
    segueExpedienteGeral: p.segueExpedienteGeral,
    servicoIds: p.servicos.map((s) => s.servicoId)
  };
}

/**
 * Select do serviço na superfície privada. Função do `tenantId` desde a 0025: os `tipos`
 * vinculados são lidos com `where: { tenantId }` (isolamento também na relação).
 */
export const servicoSelect = (tenantId: string) =>
  ({
    id: true,
    nome: true,
    descricao: true,
    valorCentavos: true,
    duracaoMin: true,
    bufferMin: true,
    midiaKey: true,
    ativo: true,
    tipos: {
      where: { tenantId },
      orderBy: { ordem: "asc" },
      select: { tipoId: true, obrigatorio: true }
    }
  }) satisfies Prisma.ServicoSelect;

/**
 * Converte a linha do Prisma para o contrato `Servico` (0025). `tipos ?? []`: é leitura privada,
 * sem peso de segurança, e a tolerância mantém os mocks antigos dos testes de isolamento.
 */
export function mapServico(s: {
  id: string;
  nome: string;
  descricao: string | null;
  valorCentavos: number;
  duracaoMin: number;
  bufferMin: number | null;
  midiaKey: string | null;
  ativo: boolean;
  tipos?: { tipoId: string; obrigatorio: boolean }[];
}): Servico {
  return {
    id: s.id,
    nome: s.nome,
    descricao: s.descricao,
    valorCentavos: s.valorCentavos,
    duracaoMin: s.duracaoMin,
    bufferMin: s.bufferMin,
    midiaKey: s.midiaKey,
    ativo: s.ativo,
    tipos: (s.tipos ?? []).map((t) => ({ tipoId: t.tipoId, obrigatorio: t.obrigatorio }))
  };
}

export const faixaSelect = {
  id: true,
  diaSemana: true,
  horaInicio: true,
  horaFim: true
} satisfies Prisma.DisponibilidadeSemanalSelect;

export const bloqueioSelect = {
  id: true,
  profissionalId: true,
  inicio: true,
  fim: true,
  observacao: true
} satisfies Prisma.BloqueioSelect;

export const configSelect = {
  timezone: true,
  antecedenciaMinHoras: true,
  antecedenciaMaxDias: true,
  bufferPadraoMin: true,
  atendeFeriadosNacionais: true,
  permiteServicosRepetidos: true,
  // 0049: escrito pelo `PUT /config` geral.
  permiteAtendimentoSimultaneo: true,
  lembretesMinutosAntes: true,
  // 0029: só leitura aqui; quem escreve é o `DefinirPagamentoOnlineService` (dono + podeCobrar).
  pagamentoOnline: true,
  // 0030: idem (prazo de devolução, só o dono muda).
  prazoReembolsoHoras: true,
  // 0032: avisos por e-mail ao dono (escritos pelo `PUT /config` geral).
  avisoNovaReserva: true,
  avisoCancelamentoCliente: true
} satisfies Prisma.AgendamentoConfigSelect;

/**
 * Forma pública da personalização (feature 0008). NUNCA inclui `tenantId`, `midiaPrefixo`
 * (prefixo opaco interno do R2) nem timestamps. `logoKey`/`iconeFundoKey` entram só para
 * o mapper montar a URL pública — nunca vazam crus.
 */
export const personalizacaoSelect = {
  corPrimaria: true,
  iconePreset: true,
  servicoGenero: true,
  profissionalGenero: true,
  rotulos: true,
  forma: true,
  logoKey: true,
  iconeFundoKey: true
} satisfies Prisma.PersonalizacaoAgendamentoSelect;

/** Linha do Prisma no formato de `personalizacaoSelect`. */
export type PersonalizacaoRow = {
  corPrimaria: string;
  iconePreset: string;
  servicoGenero: string;
  profissionalGenero: string;
  rotulos: Prisma.JsonValue;
  forma: string;
  logoKey: string | null;
  iconeFundoKey: string | null;
};

/** A forma gravada, se for uma das três; senão a padrão (core/0047). */
function formaOuPadrao(valor: unknown): Forma {
  const r = Forma.safeParse(valor);
  return r.success ? r.data : FORMA_PADRAO;
}

/** Monta a URL pública de uma imagem de marca a partir da chave + base do R2. */
function urlPublicaImagem(key: string | null, urlBase?: string): string | null {
  if (!key || !urlBase) return null;
  return `${urlBase.replace(/\/+$/, "")}/${key}`;
}

/**
 * Converte a linha do Prisma no contrato `Personalizacao` — resolvendo o dicionário
 * (PADRÃO ⊕ overrides) e as URLs de imagem. `row` null ⇒ devolve os PADRÕES (a tela
 * continua bonita sem o tenant ter configurado nada). `urlBase` = `R2_PUBLIC_URL`; sem ele
 * (ou sem `logoKey`/`iconeFundoKey`), as URLs de imagem ficam null.
 */
export function mapPersonalizacao(
  row: PersonalizacaoRow | null,
  urlBase: string | undefined = env.R2_PUBLIC_URL
): Personalizacao {
  return {
    corPrimaria: row?.corPrimaria ?? COR_PRIMARIA_PADRAO,
    iconePreset: (row?.iconePreset ?? ICONE_PRESET_PADRAO) as IconePreset,
    servicoGenero: (row?.servicoGenero ?? "m") as GeneroTermo,
    profissionalGenero: (row?.profissionalGenero ?? "m") as GeneroTermo,
    rotulos: resolverRotulos((row?.rotulos ?? {}) as RotulosInput),
    logoUrl: urlPublicaImagem(row?.logoKey ?? null, urlBase),
    iconeFundoUrl: urlPublicaImagem(row?.iconeFundoKey ?? null, urlBase),
    // core/0047: a coluna é String — valor fora do conjunto (ou linha sem o campo) sai como o padrão.
    forma: formaOuPadrao(row?.forma)
  };
}
