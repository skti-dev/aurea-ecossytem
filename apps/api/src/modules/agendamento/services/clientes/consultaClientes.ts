import { Prisma } from "@prisma/client";
import type { ChaveCliente, ClienteResumo } from "@aurea/contracts";
import { instanteISO } from "../../motor/tempo";

/**
 * Área de clientes (agendamento/0042) — a CONSULTA de agregação, fonte única dos números da lista e do cabeçalho
 * do detalhe (os contadores não têm uma segunda implementação em JS).
 *
 * Um cliente é um e-mail no estabelecimento (P1). As reservas SEM e-mail (anteriores à 0016) agrupam pelo
 * telefone, só entre si: a chave de uma reserva é o e-mail, ou o telefone quando não há e-mail.
 *
 * 0048 (juntar clientes): a chave da reserva passa pelo VÍNCULO (`agendamento_vinculos_cliente`): se ela foi juntada a
 * outro cliente, o GRUPO da reserva é a chave principal; senão, a própria. O `GROUP BY "grupoTipo", "grupoValor"` junta
 * o grupo num cliente só. As reservas não são reescritas (P1 da 0048). Cada chave está em no máximo um vínculo (único
 * no banco), então o `LEFT JOIN` traz no máximo uma linha por reserva e não multiplica nada.
 *
 * INVARIANTE 1: o `tenantId` filtra a reserva (`r`), o item (`i`, também no `ON`) e o vínculo (`v`, no `ON` do
 * `LEFT JOIN` — 0048), dentro do CTE, ANTES de qualquer agrupamento — não existe agregação global por e-mail ou
 * telefone que depois se filtre. As FKs não amarram o tenant; item e reserva de tenants diferentes caem fora (falha
 * fechada). O `grupo` do detalhe é só um `AND` a mais (fragmentos fixos por chave), nunca escolhe o tenant. Tudo por
 * parâmetro (`Prisma.sql`), nada como texto.
 *
 * LGPD (D1): lê SÓ `Reserva`/`ReservaServico`, nunca o cadastro do consumidor — o que a exclusão da conta (0041)
 * apaga não aparece aqui; o que ela mantém (as reservas) continua. O gate `clientes.gate.spec.ts` trava.
 *
 * ⚠️ Este arquivo só MONTA o SQL; quem executa (`$queryRaw`) são os serviços. Juntos no mesmo arquivo, o
 * `ocupacao.gate.spec.ts` (G1, `PADRAO_SQL_CRU`) o classificaria como escritor da agenda (A3 da crítica).
 */

/** Uma linha do SQL, como o Prisma devolve (`COUNT` é `bigint`; `TIMESTAMP(3)` vem como `Date` em UTC). */
export interface LinhaCliente {
  /** 0048: a chave do GRUPO (a principal) — `email` ou `telefone`. */
  grupoTipo: string;
  grupoValor: string;
  /** O e-mail da reserva mais recente COM e-mail do grupo; `null` se nenhuma tem. */
  email: string | null;
  nome: string;
  telefone: string;
  realizadas: bigint;
  proximas: bigint;
  canceladas: bigint;
  faltas: bigint;
  ultimaVisita: Date | null;
  proximaReserva: Date | null;
  total: bigint;
}

/** O grupo de um cliente (0048): a chave principal e todas as chaves (a principal incluída, no máximo 5). */
export interface GrupoDaConsulta {
  principal: ChaveCliente;
  chaves: ChaveCliente[];
}

/** As chaves achadas pela nota (0047): e-mails e, dos clientes de telefone, os telefones. */
export interface ChavesDaBusca {
  emails: string[];
  telefones: string[];
}

interface Parametros {
  tenantId: string;
  agora: Date;
  /**
   * Ausente na lista; no detalhe (e no cliente da reserva), restringe a UM cliente — o GRUPO (0048): a `principal` e
   * todas as `chaves` dele (a principal incluída), já resolvidas no servidor (`chavesDoGrupo`). Dentro do tenant.
   */
  grupo?: GrupoDaConsulta;
  /** Busca (0043): termo já validado pelo contrato (aparado, 2..100). Só restringe os GRUPOS, pelo `HAVING`. */
  busca?: string;
  /**
   * 0047 (D7): os clientes com uma ANOTAÇÃO que casa com o termo — chaves já lidas no MESMO tenant
   * (`chavesComAnotacao`). Também só restringem os grupos, no mesmo `HAVING`.
   */
  chavesDaBusca?: ChavesDaBusca;
  limite: number;
  deslocamento: number;
}

/**
 * Normalização de acento do NOME no SQL (0043, R5: o banco não tem `unaccent`). Maiúsculas e minúsculas, cada letra
 * na mesma posição da sua forma sem acento (o `translate` troca posição a posição; o teste confere os tamanhos).
 * Vão como PARÂMETRO, nunca como texto do SQL.
 */
export const ACENTUADAS = "ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑáàâãäéèêëíìîïóòôõöúùûüçñ";
export const SEM_ACENTO = "aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn";

/** Termo "de telefone": só dígitos, espaço e `()+-.` (A9 — "ana 2024" não procura telefone). */
const TERMO_DE_TELEFONE = /^[0-9\s()+.-]+$/;
const MIN_DIGITOS_TELEFONE = 3;

/** Escapa os curingas do `LIKE` (e o próprio escape) com `!` — `ESCAPE '!'` no SQL, sem barra invertida (C10). */
function escaparLike(s: string): string {
  return s.replace(/[!%_]/g, (c) => `!${c}`);
}

/**
 * Os padrões `LIKE` da busca (0043, D5). Puro e testado: o nome sem acento e em minúsculas; o e-mail em minúsculas
 * (é gravado assim desde a 0024); o telefone pelos dígitos, só num termo "de telefone" com 3+ dígitos.
 */
export function padroesDaBusca(busca: string): { nome: string; email: string; digitos: string | null } {
  const minusculo = busca.trim().toLowerCase();
  const semAcento = minusculo.normalize("NFD").replace(/\p{M}/gu, "");
  const digitos = minusculo.replace(/[^0-9]/g, "");
  return {
    nome: `%${escaparLike(semAcento)}%`,
    email: `%${escaparLike(minusculo)}%`,
    digitos: TERMO_DE_TELEFONE.test(minusculo) && digitos.length >= MIN_DIGITOS_TELEFONE ? `%${digitos}%` : null
  };
}

/**
 * O filtro da busca: um `HAVING` sobre os GRUPOS (clientes) — casa se ALGUMA reserva do cliente casa. Nunca no CTE:
 * filtrar reservas lá mudaria os contadores. Os grupos já saíram do CTE preso ao tenant; o termo só restringe.
 */
function filtroDaBusca(busca: string | undefined, chavesDaBusca: ChavesDaBusca | undefined): Prisma.Sql {
  if (busca === undefined) return Prisma.empty;
  const p = padroesDaBusca(busca);
  const telefone = p.digitos
    ? Prisma.sql`OR regexp_replace(telefone, '[^0-9]', '', 'g') LIKE ${p.digitos} ESCAPE '!'`
    : Prisma.empty;
  // 0047 (D7): o cliente achado pela NOTA. 0048: a nota pode ser de QUALQUER chave do grupo, então a conferência é por
  // reserva (`bool_or`): alguma reserva do grupo tem a chave da nota. O telefone só vale na reserva sem e-mail (a regra
  // da chave). Cada lista vai como UM parâmetro (`text[]`); vazia, fica de fora.
  const porEmail = chavesDaBusca?.emails.length
    ? Prisma.sql`OR bool_or(email = ANY(${chavesDaBusca.emails}::text[]))`
    : Prisma.empty;
  const porTelefone = chavesDaBusca?.telefones.length
    ? Prisma.sql`OR bool_or(email IS NULL AND telefone = ANY(${chavesDaBusca.telefones}::text[]))`
    : Prisma.empty;
  return Prisma.sql`HAVING bool_or(
      lower(translate(nome, ${ACENTUADAS}, ${SEM_ACENTO})) LIKE ${p.nome} ESCAPE '!'
      OR email LIKE ${p.email} ESCAPE '!'
      ${telefone}
    )
    ${porEmail}
    ${porTelefone}`;
}

/** O predicado de UMA chave — o mesmo do `whereDaChave` (Prisma), para lista, contadores e detalhe baterem. */
function predicadoDaChave(chave: ChaveCliente): Prisma.Sql {
  if (chave.tipo === "email") return Prisma.sql`r."consumidorEmail" = ${chave.email}`;
  return Prisma.sql`(r."consumidorEmail" IS NULL AND r."consumidorTelefone" = ${chave.telefone})`;
}

/**
 * 0048 (A4 da crítica): no detalhe, o CTE já lê só as reservas das chaves do grupo (um fragmento fixo por chave, no
 * máximo 5 — nunca `= ANY` no CTE), para não agregar o tenant inteiro a cada abertura.
 */
function filtroDasChaves(grupo: GrupoDaConsulta | undefined): Prisma.Sql {
  if (!grupo) return Prisma.empty;
  if (grupo.chaves.length === 0) throw new Error("Grupo sem chaves.");
  return Prisma.sql`AND (${Prisma.join(grupo.chaves.map(predicadoDaChave), " OR ")})`;
}

/**
 * 0048: e só o GRUPO da principal — fora do CTE, antes do `GROUP BY`. Uma reserva do pré-filtro cuja chave pertencesse
 * a outro grupo (não acontece: as chaves vêm do próprio grupo) cairia aqui.
 */
function filtroDoGrupo(grupo: GrupoDaConsulta | undefined): Prisma.Sql {
  if (!grupo) return Prisma.empty;
  const { chaveTipo, chaveValor } = chaveParaColunas(grupo.principal);
  return Prisma.sql`WHERE "grupoTipo" = ${chaveTipo} AND "grupoValor" = ${chaveValor}`;
}

/** A chave de uma reserva no SQL — a regra do agrupamento: o tipo (no enum do vínculo) e o valor. */
const TIPO_DA_RESERVA = Prisma.sql`(CASE WHEN r."consumidorEmail" IS NULL THEN 'telefone' ELSE 'email' END)`;
const VALOR_DA_RESERVA = Prisma.sql`COALESCE(r."consumidorEmail", r."consumidorTelefone")`;

export function consultaClientes({
  tenantId,
  agora,
  grupo,
  busca,
  chavesDaBusca,
  limite,
  deslocamento
}: Parametros): Prisma.Sql {
  // A1 (fuso): as colunas são `TIMESTAMP(3)` sem fuso, gravadas em UTC; o `Date` vai como `timestamptz`.
  // Convertido aqui para UTC, a comparação não depende do `TimeZone` da sessão do banco.
  const ag = Prisma.sql`(${agora}::timestamptz AT TIME ZONE 'UTC')`;
  return Prisma.sql`
    WITH reservas AS (
      SELECT r.id,
             r."consumidorEmail" AS email,
             r."consumidorTelefone" AS telefone,
             r."consumidorNome" AS nome,
             r.status::text AS status,
             r."createdAt",
             -- 0043: a régua única da falta — marcada no início atual ou depois (a de antes de um reagendar não vale).
             (r."faltaEm" IS NOT NULL AND r."faltaEm" >= MIN(i.inicio)) AS "comFalta",
             MIN(i.inicio) AS inicio,
             -- 0048: o GRUPO da reserva — a principal do vínculo, ou a própria chave.
             COALESCE(v."principalTipo"::text, ${TIPO_DA_RESERVA}) AS "grupoTipo",
             COALESCE(v."principalValor", ${VALOR_DA_RESERVA}) AS "grupoValor"
      FROM agendamento_reservas r
      JOIN agendamento_reserva_servicos i
        ON i."reservaId" = r.id AND i."tenantId" = ${tenantId}
      LEFT JOIN agendamento_vinculos_cliente v
        ON v."tenantId" = ${tenantId}
       AND v."chaveTipo" = ${TIPO_DA_RESERVA}::"TipoChaveCliente"
       AND v."chaveValor" = ${VALOR_DA_RESERVA}
      WHERE r."tenantId" = ${tenantId}
        AND r.status IN ('confirmada', 'cancelada')
        AND r."consumidorNome" IS NOT NULL
        AND r."consumidorTelefone" IS NOT NULL
        ${filtroDasChaves(grupo)}
      GROUP BY r.id, v."principalTipo", v."principalValor"
    )
    SELECT "grupoTipo",
           "grupoValor",
           (array_agg(email ORDER BY "createdAt" DESC, id DESC) FILTER (WHERE email IS NOT NULL))[1] AS email,
           (array_agg(nome ORDER BY "createdAt" DESC, id DESC))[1] AS nome,
           (array_agg(telefone ORDER BY "createdAt" DESC, id DESC))[1] AS telefone,
           COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio <= ${ag} AND NOT "comFalta") AS realizadas,
           COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio > ${ag}) AS proximas,
           COUNT(*) FILTER (WHERE status = 'cancelada') AS canceladas,
           COUNT(*) FILTER (WHERE status = 'confirmada' AND inicio <= ${ag} AND "comFalta") AS faltas,
           MAX(inicio) FILTER (WHERE status = 'confirmada' AND inicio <= ${ag} AND NOT "comFalta") AS "ultimaVisita",
           MIN(inicio) FILTER (WHERE status = 'confirmada' AND inicio > ${ag}) AS "proximaReserva",
           COUNT(*) OVER () AS total
    FROM reservas
    ${filtroDoGrupo(grupo)}
    GROUP BY "grupoTipo", "grupoValor"
    ${filtroDaBusca(busca, chavesDaBusca)}
    ORDER BY MIN(ABS(EXTRACT(EPOCH FROM (inicio - ${ag})))) ASC,
             "grupoTipo" ASC,
             "grupoValor" ASC
    LIMIT ${limite} OFFSET ${deslocamento}
  `;
}

/** O mesmo predicado do `filtroDaChave`, para o `findMany` das reservas do detalhe. */
export function whereDaChave(chave: ChaveCliente): Prisma.ReservaWhereInput {
  return chave.tipo === "email"
    ? { consumidorEmail: chave.email }
    : { consumidorEmail: null, consumidorTelefone: chave.telefone };
}

/**
 * A chave do cliente de UMA reserva (agendamento/0045) — a mesma regra do agrupamento: o e-mail quando existe (`!==
 * null`, como o `email IS NULL` do SQL); senão o telefone; sem os dois (um hold), `null`.
 */
export function chaveDaReserva(r: {
  consumidorEmail: string | null;
  consumidorTelefone: string | null;
}): ChaveCliente | null {
  if (r.consumidorEmail !== null) return { tipo: "email", email: r.consumidorEmail };
  if (r.consumidorTelefone !== null) return { tipo: "telefone", telefone: r.consumidorTelefone };
  return null;
}

/** A `ChaveCliente` nas colunas da `AnotacaoCliente` (agendamento/0045). */
export function chaveParaColunas(chave: ChaveCliente): {
  chaveTipo: "email" | "telefone";
  chaveValor: string;
} {
  return chave.tipo === "email"
    ? { chaveTipo: "email", chaveValor: chave.email }
    : { chaveTipo: "telefone", chaveValor: chave.telefone };
}

/** A chave como texto, para `Map` e igualdade: `email:<valor>` ou `telefone:<valor>`. Puro. */
export function chaveDoMapa(chave: ChaveCliente): string {
  const { chaveTipo, chaveValor } = chaveParaColunas(chave);
  return `${chaveTipo}:${chaveValor}`;
}

/** A chave do cliente de uma linha do SQL — a do GRUPO (a principal, 0048), a mesma do `GROUP BY`. */
export function chaveDaLinha(linha: LinhaCliente): ChaveCliente {
  return linha.grupoTipo === "email"
    ? { tipo: "email", email: linha.grupoValor }
    : { tipo: "telefone", telefone: linha.grupoValor };
}

/**
 * Linha do SQL → `ClienteResumo` (instantes no fuso do estabelecimento, `bigint` → `number`). `anotacoes` (0047) vem
 * de fora — a contagem mora em `services/anotacoes/` (só ela toca a tabela).
 */
export function mapearCliente(linha: LinhaCliente, tz: string, anotacoes: number): ClienteResumo {
  return {
    chave: chaveDaLinha(linha),
    nome: linha.nome,
    email: linha.email,
    telefone: linha.telefone,
    realizadas: Number(linha.realizadas),
    proximas: Number(linha.proximas),
    canceladas: Number(linha.canceladas),
    faltas: Number(linha.faltas),
    ultimaVisita: linha.ultimaVisita ? instanteISO(linha.ultimaVisita.getTime(), tz) : null,
    proximaReserva: linha.proximaReserva ? instanteISO(linha.proximaReserva.getTime(), tz) : null,
    anotacoes
  };
}
