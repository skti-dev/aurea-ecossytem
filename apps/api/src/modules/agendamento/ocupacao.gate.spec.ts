import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * GUARDA ESTRUTURAL: quem escreve a agenda (agendamento/0034, roadmap #165).
 *
 * A exclusão por intervalo mora num lugar só (`services/reservas/ocupacao.ts`): todo escritor que OCUPA a agenda —
 * cria reserva, move item, confirma ou estende um hold — grava dentro de `comTransacaoDeOcupacao` e começa por
 * `garantirOcupacaoLivre`. Um escritor novo que esquecesse disso voltaria ao overbooking em silêncio. Esta lista
 * fechada é o que impede.
 *
 * - G1: quem escreve `Reserva`/`ReservaServico` (Prisma ou SQL cru) está numa lista FECHADA, classificada em "ocupa",
 *   "libera" ou "anota" (0043: grava só uma marca na reserva, sem mexer na ocupação).
 * - G2: todo "ocupa" chama o helper; no `EscritorPagamentoReserva`, que mistura métodos que ocupam e que liberam, a
 *   conferência é MÉTODO A MÉTODO.
 * - G2b: os "libera" só liberam (nenhum `data` grava `confirmada`/`hold` nem `expiraEm` não nulo).
 * - G2d (0043): os "anota" só gravam `faltaEm` na `Reserva` — nenhuma escrita em `ReservaServico`, todo `data`
 *   literal com só essa chave (um `data` passado como variável é problema: falha fechada), e nada que ocupe.
 * - G2e (0046): os "anonimiza" (a eliminação dos dados do cliente) só apagam os campos do cliente na `Reserva`
 *   (`CAMPOS_ANONIMIZA_RESERVA`) e só reescrevem as `escolhas` dos itens — só `updateMany`, todo `data` literal com
 *   essas chaves, todo `where` com `tenantId`, sem SQL cru e nada que ocupe.
 * - G3: a trava consultiva só no helper.
 * - G4: os detectores pegam o que prometem (escritas plantadas).
 *
 * ⚠️ Se este teste quebrou porque nasceu um escritor: se ele ocupa a agenda, use `comTransacaoDeOcupacao` +
 * `garantirOcupacaoLivre`; se só libera, acrescente-o à lista "libera" dizendo por quê; se só grava uma marca que não
 * muda a ocupação, à lista "anota" (e o G2d confere o formato); se só apaga dado do cliente, à lista "anonimiza" (G2e).
 */

const RAIZ_API = join(__dirname, "..", "..", "..");
const SEED = join(RAIZ_API, "prisma", "seed.ts");

const P = "src/modules/agendamento/services";
const OCUPA = [
  /** Cria o hold (C1). */
  `${P}/reservas/CriarHoldService.ts`,
  /** Move o item (C2). */
  `${P}/reservas/ReagendarItemService.ts`,
  /** Confirma o hold (C4). */
  `${P}/reservas/ConfirmarReservaService.ts`,
  /** Estende o prazo do hold para pagar (C4). */
  `${P}/pagamentos/IniciarPagamentoService.ts`,
  /** Confirma pago (no prazo e E3) e "no local" (C3/C4); também libera — conferido por método. */
  `${P}/pagamentos/EscritorPagamentoReserva.ts`
].sort();
const LIBERA = [
  /** Cancela pelo painel. */
  `${P}/reservas/CancelarReservaPainelService.ts`,
  /** Cancela pelo link do cliente. */
  `${P}/reservas/CancelarReservaPorTokenService.ts`
].sort();
const ANOTA = [
  /** Marca/desfaz a falta (0043): só `faltaEm`. */
  `${P}/reservas/MarcarFaltaService.ts`
].sort();
/** As marcas que um "anota" pode gravar na reserva (G2d). */
const MARCAS_ANOTA = ["faltaEm"];
const ANONIMIZA = [
  /** Elimina os dados do cliente a pedido dele (0046): só os campos do cliente na reserva e as escolhas dos itens. */
  `${P}/eliminacao/EliminarClienteService.ts`
].sort();
/** O que um "anonimiza" pode gravar na reserva (G2e): apagar o cliente e marcar quando. */
const CAMPOS_ANONIMIZA_RESERVA = ["consumidorNome", "consumidorTelefone", "consumidorEmail", "anonimizadaEm"];
/** O que um "anonimiza" pode gravar nos itens (G2e): as escolhas sem o texto das observações. */
const CAMPOS_ANONIMIZA_ITENS = ["escolhas"];
const ESCRITOR = `${P}/pagamentos/EscritorPagamentoReserva.ts`;
const HELPER = `${P}/reservas/ocupacao.ts`;
/**
 * Métodos do Escritor que gravam `expiraEm` não nulo para LIBERAR: `encerrarSessao` põe `expiraEm = agora` (o horário
 * volta na hora); `encurtarPrazoDoHold` (0037) devolve o prazo do hold depois de uma falha do `create` — só encurta,
 * condicional pelo valor exato gravado. Não ocupam, e por isso não tomam a trava. O G2c trava o formato deles: a lista
 * não é uma isenção por nome.
 */
const ESCRITOR_LIBERA_COM_PRAZO = ["encerrarSessao", "encurtarPrazoDoHold"];

const PADRAO_ESCRITA =
  /\.\s*(?:reserva|reservaServico)\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\b/;
const PADRAO_SQL_CRU =
  /\$(?:execute|query)Raw(?:Unsafe)?[\s\S]{0,300}?\b(?:agendamento_reservas|agendamento_reserva_servicos)\b/i;
const PADRAO_TRAVA_CONSULTIVA = /advisory_xact_lock/;
/** Escrita em `ReservaServico` (os itens: horário e profissional) — proibida a um "anota" (G2d). */
const PADRAO_ESCRITA_ITENS =
  /\.\s*reservaServico\s*\.\s*(?:create|createMany|createManyAndReturn|update|updateMany|upsert)\b/;

function semComentarios(fonte: string): string {
  return fonte.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
}

function fontes(raiz: string): Array<{ caminho: string; conteudo: string }> {
  if (!existsSync(raiz)) return [];
  const saida: Array<{ caminho: string; conteudo: string }> = [];
  for (const entrada of readdirSync(raiz, { withFileTypes: true })) {
    const caminho = join(raiz, entrada.name);
    if (entrada.isDirectory()) {
      if (entrada.name === "node_modules" || entrada.name === "dist") continue;
      saida.push(...fontes(caminho));
    } else if (
      /\.(?:ts|mjs|js)$/.test(entrada.name) &&
      !entrada.name.includes(".spec.") &&
      // Os fakes de teste (`*Fake.ts`) imitam o banco; não escrevem nele.
      !/Fake\.ts$/.test(entrada.name)
    ) {
      saida.push({ caminho, conteudo: semComentarios(readFileSync(caminho, "utf8")) });
    }
  }
  return saida;
}

const relativo = (caminho: string) => relative(RAIZ_API, caminho).split("\\").join("/");

const TODAS = [
  ...fontes(join(RAIZ_API, "src")),
  ...fontes(join(RAIZ_API, "scripts")),
  ...(existsSync(SEED) ? [{ caminho: SEED, conteudo: semComentarios(readFileSync(SEED, "utf8")) }] : [])
];
const fonteDe = (arquivo: string) => {
  const f = TODAS.find(({ caminho }) => relativo(caminho) === arquivo);
  expect(f, `${arquivo} existe`).toBeDefined();
  return f!.conteudo;
};

const escreveAgenda = (conteudo: string) => PADRAO_ESCRITA.test(conteudo) || PADRAO_SQL_CRU.test(conteudo);

/** O objeto (chaves balanceadas) que começa no `{` da posição `inicio`. */
function objetoEm(fonte: string, inicio: number): string {
  let nivel = 0;
  for (let i = inicio; i < fonte.length; i++) {
    if (fonte[i] === "{") nivel++;
    else if (fonte[i] === "}" && --nivel === 0) return fonte.slice(inicio, i + 1);
  }
  return fonte.slice(inicio);
}

/** Os argumentos (objeto) de cada escrita em `reserva`/`reservaServico` de um trecho. */
function escritasDaAgenda(fonte: string): string[] {
  const global = new RegExp(PADRAO_ESCRITA.source, "g");
  const args: string[] = [];
  for (const m of fonte.matchAll(global)) {
    const chave = fonte.indexOf("{", m.index! + m[0].length);
    if (chave >= 0) args.push(objetoEm(fonte, chave));
  }
  return args;
}

/** Algum `data` de escrita na agenda que OCUPA. */
const ocupaAgenda = (trecho: string) => escritasDaAgenda(trecho).some((arg) => blocosData(arg).some(dataOcupa));

/** Os blocos `data: { … }` de um trecho. */
function blocosData(fonte: string): string[] {
  const blocos: string[] = [];
  for (const m of fonte.matchAll(/\bdata\s*:\s*\{/g)) blocos.push(objetoEm(fonte, m.index! + m[0].length - 1));
  return blocos;
}

/** Um `data` que OCUPA: põe o status em `confirmada`/`hold`, grava `expiraEm` não nulo ou cria/mexe itens aninhados. */
function dataOcupa(bloco: string): boolean {
  return (
    /\bstatus\s*:\s*"(?:confirmada|hold)"/.test(bloco) ||
    /\bexpiraEm\s*:\s*(?!null\b)\S/.test(bloco) ||
    /\bitens\s*:\s*\{\s*(?:create|createMany|update|updateMany|upsert)\b/.test(bloco)
  );
}

/** O bloco `<campo>: { … }` de primeiro nível de um objeto de argumentos (`where`/`data`), ou `null`. */
function blocoDe(arg: string, campo: string): string | null {
  const m = new RegExp(`\\b${campo}\\s*:\\s*\\{`).exec(arg);
  return m ? objetoEm(arg, m.index + m[0].length - 1) : null;
}

/** As chaves de primeiro nível de um objeto `{ … }` (com `chave: valor` ou a forma curta `chave`). */
function chavesDe(objeto: string): string[] {
  const partes: string[] = [];
  let nivel = 0;
  let atual = "";
  for (const c of objeto.slice(1, -1)) {
    if (c === "{" || c === "[" || c === "(") nivel++;
    else if (c === "}" || c === "]" || c === ")") nivel--;
    if (c === "," && nivel === 0) {
      partes.push(atual);
      atual = "";
    } else atual += c;
  }
  partes.push(atual);
  return partes.map((p) => p.trim().match(/^(?:\.\.\.)?([A-Za-z_$][\w$]*)/)?.[0] ?? p.trim()).filter(Boolean);
}

/**
 * G2c (0037): o formato de um "libera com prazo" do Escritor — toda escrita na agenda tem `status: "hold"` no `where` e
 * `data` só com `expiraEm`. Devolve os problemas achados (vazio = ok).
 */
function problemasLiberaComPrazo(corpo: string): string[] {
  const escritas = escritasDaAgenda(corpo);
  if (escritas.length === 0) return ["nenhuma escrita na agenda (o método não é um 'libera com prazo')"];
  const problemas: string[] = [];
  for (const arg of escritas) {
    const where = blocoDe(arg, "where");
    const data = blocoDe(arg, "data");
    if (!where || !/\bstatus\s*:\s*"hold"/.test(where)) problemas.push(`where sem status "hold": ${arg}`);
    if (!data || chavesDe(data).join(",") !== "expiraEm") problemas.push(`data além de expiraEm: ${arg}`);
  }
  return problemas;
}

/**
 * G2c (0037): o `encurtarPrazoDoHold` só ENCURTA — `expiraEm` por igualdade no `where` (nunca `{ gt… }`) e o guarda
 * `… >= x.getTime()) return 0` ANTES da escrita. Devolve os problemas achados (vazio = ok).
 */
function problemasEncurtar(corpo: string): string[] {
  const problemas: string[] = [];
  const escrita = new RegExp(PADRAO_ESCRITA.source).exec(corpo);
  const guarda = />=\s*[\w$.]+\.getTime\(\)\s*\)\s*return\s+0\b/.exec(corpo);
  if (!guarda || !escrita || guarda.index > escrita.index) problemas.push("sem o guarda `>= gravado` antes da escrita");
  for (const arg of escritasDaAgenda(corpo)) {
    const where = blocoDe(arg, "where") ?? "";
    if (!/\bexpiraEm\s*:\s*[A-Za-z_$][\w$.]*\s*[,}]/.test(where)) problemas.push(`where sem expiraEm por igualdade: ${arg}`);
  }
  return problemas;
}

/**
 * G2d (0043): o formato de um "anota" — nenhuma escrita nos itens, nada que ocupe, e todo `data` de escrita na agenda
 * LITERAL com só as `MARCAS_ANOTA`. Devolve os problemas achados (vazio = ok).
 */
function problemasAnota(fonte: string): string[] {
  const problemas: string[] = [];
  if (PADRAO_ESCRITA_ITENS.test(fonte)) problemas.push("escreve nos itens (reservaServico)");
  if (PADRAO_SQL_CRU.test(fonte)) problemas.push("SQL cru na agenda");
  if (ocupaAgenda(fonte)) problemas.push("ocupa a agenda");
  const escritas = escritasDaAgenda(fonte);
  if (escritas.length === 0) problemas.push("nenhuma escrita na agenda (não é um 'anota')");
  for (const arg of escritas) {
    const data = blocoDe(arg, "data");
    if (!data) problemas.push(`data não literal: ${arg}`);
    else if (chavesDe(data).some((c) => !MARCAS_ANOTA.includes(c))) problemas.push(`data além das marcas: ${arg}`);
  }
  return problemas;
}

/** Cada escrita em `reserva`/`reservaServico` de um trecho, com o modelo, o método e o objeto de argumentos. */
function escritasComModelo(fonte: string): Array<{ modelo: string; metodo: string; arg: string }> {
  const global = new RegExp(PADRAO_ESCRITA.source, "g");
  const saida: Array<{ modelo: string; metodo: string; arg: string }> = [];
  for (const m of fonte.matchAll(global)) {
    const partes = /(reserva|reservaServico)\s*\.\s*(\w+)$/.exec(m[0])!;
    const chave = fonte.indexOf("{", m.index! + m[0].length);
    saida.push({ modelo: partes[1]!, metodo: partes[2]!, arg: chave >= 0 ? objetoEm(fonte, chave) : "" });
  }
  return saida;
}

/**
 * G2e (0046): o formato de um "anonimiza" — só `updateMany`, `where` com `tenantId`, `data` literal com só os campos
 * do cliente (na reserva) ou só as `escolhas` (nos itens), sem SQL cru e nada que ocupe. Devolve os problemas (vazio = ok).
 */
function problemasAnonimiza(fonte: string): string[] {
  const problemas: string[] = [];
  if (PADRAO_SQL_CRU.test(fonte)) problemas.push("SQL cru na agenda");
  if (ocupaAgenda(fonte)) problemas.push("ocupa a agenda");
  const escritas = escritasComModelo(fonte);
  if (escritas.length === 0) problemas.push("nenhuma escrita na agenda (não é um 'anonimiza')");
  for (const { modelo, metodo, arg } of escritas) {
    if (metodo !== "updateMany") problemas.push(`${modelo}.${metodo} (só updateMany): ${arg}`);
    const where = blocoDe(arg, "where");
    if (!where || !chavesDe(where).includes("tenantId")) problemas.push(`where sem tenantId: ${arg}`);
    const data = blocoDe(arg, "data");
    const permitidos = modelo === "reserva" ? CAMPOS_ANONIMIZA_RESERVA : CAMPOS_ANONIMIZA_ITENS;
    if (!data) problemas.push(`data não literal: ${arg}`);
    else if (chavesDe(data).some((c) => !permitidos.includes(c))) problemas.push(`data além dos campos do cliente: ${arg}`);
  }
  return problemas;
}

/** Os métodos de uma classe (indentação de 2 espaços), com o corpo até o próximo método. */
function metodos(fonte: string): Array<{ nome: string; corpo: string }> {
  const cabecalho = /^ {2}(?:(?:private|public|protected|static|async)\s+)*([A-Za-z_]\w*)\s*(?:<[^>]*>)?\(/gm;
  const achados = [...fonte.matchAll(cabecalho)].filter((m) => m[1] !== "constructor");
  return achados.map((m, k) => ({
    nome: m[1]!,
    corpo: fonte.slice(m.index!, k + 1 < achados.length ? achados[k + 1]!.index! : fonte.length)
  }));
}

describe("[agendamento/0034] quem escreve a agenda passa pela trava da ocupação", () => {
  it("G1 — a lista de escritores de Reserva/ReservaServico é FECHADA (ocupa + libera + anota + anonimiza)", () => {
    const encontrados = TODAS.filter(({ conteudo }) => escreveAgenda(conteudo))
      .map(({ caminho }) => relativo(caminho))
      .sort();
    expect(encontrados).toEqual([...OCUPA, ...LIBERA, ...ANOTA, ...ANONIMIZA].sort());
  });

  it("G2e — os \"anonimiza\" só apagam o dado do cliente (0046)", () => {
    for (const arquivo of ANONIMIZA) {
      expect(problemasAnonimiza(fonteDe(arquivo)), arquivo).toEqual([]);
    }
  });

  it("G2d — os \"anota\" só gravam a marca na reserva (0043)", () => {
    for (const arquivo of ANOTA) {
      expect(problemasAnota(fonteDe(arquivo)), arquivo).toEqual([]);
    }
  });

  it("G2 — todo \"ocupa\" fora do Escritor grava em comTransacaoDeOcupacao + garantirOcupacaoLivre", () => {
    for (const arquivo of OCUPA.filter((a) => a !== ESCRITOR)) {
      const fonte = fonteDe(arquivo);
      expect(fonte, arquivo).toMatch(/\bcomTransacaoDeOcupacao\(/);
      expect(fonte, arquivo).toMatch(/\bgarantirOcupacaoLivre\(/);
    }
  });

  it("G2 — no Escritor, todo MÉTODO que ocupa passa pela transação da ocupação", () => {
    const ms = metodos(fonteDe(ESCRITOR));
    expect(ms.map((m) => m.nome)).toEqual(expect.arrayContaining(["confirmarPago", "confirmarNoLocal", "emTransacaoDeOcupacao"]));

    const queOcupam = ms
      .filter((m) => !ESCRITOR_LIBERA_COM_PRAZO.includes(m.nome))
      .filter((m) => ocupaAgenda(m.corpo))
      .map((m) => m.nome)
      .sort();
    expect(queOcupam).toEqual(["confirmarNoLocal", "confirmarPago"]);
    for (const nome of queOcupam) {
      const corpo = ms.find((m) => m.nome === nome)!.corpo;
      expect(corpo, nome).toMatch(/\bemTransacaoDeOcupacao\(/);
    }
    const helper = ms.find((m) => m.nome === "emTransacaoDeOcupacao")!.corpo;
    expect(helper).toMatch(/\bcomTransacaoDeOcupacao\(/);
    expect(helper).toMatch(/\bgarantirOcupacaoLivre\(/);
  });

  it("G2c — os \"libera com prazo\" do Escritor só mexem no prazo de um hold, e o encurtar só encurta (0037)", () => {
    const ms = metodos(fonteDe(ESCRITOR));
    for (const nome of ESCRITOR_LIBERA_COM_PRAZO) {
      const m = ms.find((x) => x.nome === nome);
      expect(m, nome).toBeDefined();
      expect(problemasLiberaComPrazo(m!.corpo), nome).toEqual([]);
    }
    expect(problemasEncurtar(ms.find((x) => x.nome === "encurtarPrazoDoHold")!.corpo)).toEqual([]);
  });

  it("G2b — os \"libera\" só liberam", () => {
    for (const arquivo of LIBERA) {
      expect(ocupaAgenda(fonteDe(arquivo)), arquivo).toBe(false);
    }
  });

  it("G3 — a trava consultiva só no helper", () => {
    const com = TODAS.filter(({ conteudo }) => PADRAO_TRAVA_CONSULTIVA.test(conteudo)).map(({ caminho }) =>
      relativo(caminho)
    );
    expect(com).toEqual([HELPER]);
  });
});

describe("[agendamento/0034] G4 — os detectores pegam o que prometem (escritas plantadas)", () => {
  it.each([
    ["multilinha", "await this.prisma.reservaServico\n      .update({ where: { id }, data })"],
    ["no cliente de transação", "return tx.reserva.create({ data: { tenantId } })"],
    ["aninhada num update da reserva", "await prisma.reserva.update({ where, data: { itens: { create: [] } } })"],
    ["upsert", "prisma.reserva.upsert({})"],
    ["SQL cru", "await prisma.$executeRaw`UPDATE agendamento_reserva_servicos SET inicio = ${x}`"]
  ])("escrita %s é vista", (_r, codigo) => {
    expect(escreveAgenda(codigo)).toBe(true);
  });

  it("leitura não é escrita", () => {
    expect(escreveAgenda("prisma.reservaServico.findFirst({ where })")).toBe(false);
    expect(escreveAgenda("prisma.reserva.findMany({})")).toBe(false);
  });

  it("um método novo do Escritor que confirma sem a trava é visto", () => {
    const plantado = `
class X {
  async confirmarAtalho(d: D): Promise<boolean> {
    return this.emTransacao(async (tx) => {
      await tx.reserva.updateMany({ where: { id: d.id }, data: { status: "confirmada", expiraEm: null } });
    });
  }

  async soLibera(d: D): Promise<void> {
    await tx.reserva.updateMany({ where: { id: d.id }, data: { status: "cancelada", expiraEm: null } });
  }
}`;
    const ms = metodos(plantado);
    expect(ms.map((m) => m.nome)).toEqual(["confirmarAtalho", "soLibera"]);
    const ocupa = ms.filter((m) => ocupaAgenda(m.corpo));
    expect(ocupa.map((m) => m.nome)).toEqual(["confirmarAtalho"]);
    expect(ocupa[0]!.corpo).not.toMatch(/\bemTransacaoDeOcupacao\(/);
  });

  describe("G2c (0037) — um \"libera com prazo\" fora do formato é visto", () => {
    const encurtar = (guarda: string, where: string, data = "{ expiraEm: para }") => `
  async encurtarPrazoDoHold(d: D): Promise<number> {
    ${guarda}
    return this.prisma.$transaction(async (tx) => {
      const r = await tx.reserva.updateMany({ where: ${where}, data: ${data} });
      return r.count;
    });
  }`;
    const GUARDA = "if (para.getTime() >= gravado.getTime()) return 0;";
    const WHERE = '{ id: reservaId, tenantId, status: "hold", expiraEm: gravado }';

    it("(contraprova) o formato certo passa", () => {
      expect(problemasLiberaComPrazo(encurtar(GUARDA, WHERE))).toEqual([]);
      expect(problemasEncurtar(encurtar(GUARDA, WHERE))).toEqual([]);
    });

    it.each([
      ["sem status \"hold\" no where", encurtar(GUARDA, "{ id: reservaId, tenantId, expiraEm: gravado }")],
      ["status no data", encurtar(GUARDA, WHERE, '{ expiraEm: para, status: "hold" }')],
      ["itens no data", encurtar(GUARDA, WHERE, "{ expiraEm: para, itens: { create: [] } }")]
    ])("%s", (_r, codigo) => {
      expect(problemasLiberaComPrazo(codigo)).not.toEqual([]);
    });

    it.each([
      ["expiraEm por desigualdade no where", encurtar(GUARDA, '{ id, tenantId, status: "hold", expiraEm: { gt: agora } }')],
      ["sem expiraEm no where", encurtar(GUARDA, '{ id, tenantId, status: "hold" }')],
      ["sem o guarda", encurtar("", WHERE)],
      ["escrita antes do guarda", encurtar("", WHERE) + `\n    ${GUARDA}`]
    ])("%s", (_r, codigo) => {
      expect(problemasEncurtar(codigo)).not.toEqual([]);
    });
  });

  describe("G2d (0043) — um \"anota\" fora do formato é visto", () => {
    const anota = (escrita: string) => `
  async execute(d: D) {
    await this.prisma.reserva.findFirst({ where: { id: d.id, tenantId } });
    ${escrita}
  }`;

    it("(contraprova) gravar e limpar só a falta passa", () => {
      expect(
        problemasAnota(
          anota(
            "await this.prisma.reserva.updateMany({ where: { id, tenantId, faltaEm: null }, data: { faltaEm: agora } });\n" +
              "await this.prisma.reserva.updateMany({ where: { id, tenantId }, data: { faltaEm: null } });"
          )
        )
      ).toEqual([]);
    });

    it.each([
      ["grava o status", 'await tx.reserva.updateMany({ where, data: { faltaEm: agora, status: "cancelada" } })'],
      ["confirma (ocupa)", 'await tx.reserva.updateMany({ where, data: { status: "confirmada" } })'],
      ["data como variável", "await tx.reserva.updateMany({ where, data })"],
      ["mexe nos itens", "await tx.reservaServico.updateMany({ where, data: { faltaEm: agora } })"],
      ["SQL cru", "await prisma.$executeRaw`UPDATE agendamento_reservas SET status = 'hold'`"],
      ["nenhuma escrita", "await prisma.reserva.findMany({})"]
    ])("%s", (_r, escrita) => {
      expect(problemasAnota(anota(escrita))).not.toEqual([]);
    });
  });

  describe("G2e (0046) — um \"anonimiza\" fora do formato é visto", () => {
    const CERTO =
      "await tx.reserva.updateMany({ where: { tenantId, id: { in: ids } }, data: { consumidorNome: null, consumidorTelefone: null, consumidorEmail: null, anonimizadaEm: agora } });\n" +
      "await tx.reservaServico.updateMany({ where: { id: item.id, tenantId }, data: { escolhas: limpo.json as X } });";

    it("(contraprova) o formato da eliminação passa", () => {
      expect(problemasAnonimiza(CERTO)).toEqual([]);
    });

    it.each([
      ["status no data", 'await tx.reserva.updateMany({ where: { tenantId }, data: { consumidorNome: null, status: "cancelada" } })'],
      ["confirma (ocupa)", 'await tx.reserva.updateMany({ where: { tenantId }, data: { status: "confirmada" } })'],
      ["data como variável", "await tx.reserva.updateMany({ where: { tenantId }, data })"],
      ["cria itens", "await tx.reserva.updateMany({ where: { tenantId }, data: { itens: { create: [] } } })"],
      ["expiraEm", "await tx.reserva.updateMany({ where: { tenantId }, data: { expiraEm: prazo } })"],
      ["mexe no horário do item", "await tx.reservaServico.updateMany({ where: { tenantId }, data: { inicio, fim } })"],
      ["update por id", "await tx.reserva.update({ where: { id }, data: { consumidorNome: null } })"],
      ["where sem tenantId", "await tx.reserva.updateMany({ where: { id: { in: ids } }, data: { consumidorNome: null } })"],
      ["SQL cru", "await tx.$executeRaw`UPDATE agendamento_reservas SET \"consumidorNome\" = NULL`"],
      ["nenhuma escrita", "await tx.reserva.findMany({})"]
    ])("%s", (_r, codigo) => {
      expect(problemasAnonimiza(codigo)).not.toEqual([]);
    });
  });

  it("o `expiraEm` de OUTRA tabela (a sessão de pagamento) não conta", () => {
    expect(ocupaAgenda("await tx.sessaoPagamento.create({ data: { expiraEm: d.expiraEm } })")).toBe(false);
    expect(ocupaAgenda("await tx.reserva.updateMany({ where: { id }, data: { expiraEm: prazo } })")).toBe(true);
  });

  it.each([
    ['data: { status: "confirmada" }', true],
    ['data: { status: "hold", token }', true],
    ["data: { expiraEm: prazoReserva }", true],
    ["data: { escolhas: { a: 1 }, status: \"confirmada\" }", true],
    ["data: { itens: { create: [] } }", true],
    ['data: { status: "cancelada", expiraEm: null }', false],
    ["data: { inicio, fim }", false]
  ])("o detector de data que ocupa: %s ⇒ %s", (codigo, esperado) => {
    expect(blocosData(codigo as string).some(dataOcupa)).toBe(esperado);
  });
});
