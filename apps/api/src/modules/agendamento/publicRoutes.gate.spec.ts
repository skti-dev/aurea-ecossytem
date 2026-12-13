import "reflect-metadata";
import { describe, it, expect } from "vitest";
import type { Router } from "express";

import { readFileSync } from "fs";
import { join } from "path";
import {
  rateLimitConsumidorCodigo,
  rateLimitConsumidorCodigoAgregado,
  rateLimitConsumidorEntrar,
  rateLimitConsumidorEntrarAgregado,
  rateLimitPublicoCriacao,
  rateLimitPublicoCriacaoAgregado,
  rateLimitPublicoLeitura,
  rateLimitPublicoLeituraAgregado,
  rateLimitSituacaoPagamento
} from "./http/rateLimitPublico";
import { agendamentoPublicRoutes } from "./publicRoutes";

/**
 * GUARDA DO SPLIT (0004) — invariante 2.
 *
 * A 0004 dividiu a superfície pública em dois grupos: o padrão, que exige assinatura
 * valendo, e o da carve-out, aberto por 90 dias após o vencimento para o consumidor-final
 * agir sobre uma reserva que já existe.
 *
 * O risco que este teste fecha NÃO é o split de hoje — é a erosão de amanhã: alguém adiciona
 * uma rota, esquece o portão, e a superfície pública passa a servir recurso de módulo de
 * graça sem ninguém notar. Por isso ele não confere uma lista escrita à mão de rotas
 * conhecidas (isso documentaria, não guardaria): percorre o STACK REAL do router e exige que
 * TODA rota tenha um dos dois portões. Rota nova sem portão quebra o teste; rota nova fora do
 * portão padrão quebra o teste até ser adicionada conscientemente à allowlist abaixo.
 */

/** Nome da função devolvida por `ensureEntitlement(...)` — nomeada para ser reconhecível. */
const PORTAO_PADRAO = "portaoEntitlement";
/** Nome da função devolvida por `ensureCarveOutOuEntitlement(...)`. */
const PORTAO_CARVE_OUT = "portaoCarveOut";

/**
 * As ÚNICAS rotas públicas que podem viver sem o portão padrão. As duas de token apenas leem ou
 * cancelam uma reserva que já existe — nenhuma cria ocupação, e não existe reagendar por token.
 * O `sair` do consumidor (0023) só destrói a própria sessão: não serve recurso de módulo, e um
 * "Sair" que respondesse 402 deixaria a pessoa sem como encerrar a sessão. O `excluir` (0041, C8)
 * pelo mesmo motivo: só apaga a conta da própria pessoa, e o direito de apagar não pode depender de o
 * lojista pagar. Mexer aqui é decisão de invariante: exige justificativa na spec.
 */
const ALLOWLIST_CARVE_OUT = [
  "GET /reservas/token/:token",
  "POST /reservas/token/:token/cancelar",
  "POST /consumidor/sair",
  "POST /consumidor/excluir"
];

/** Middlewares que leem a sessão do consumidor (0023). */
const LEITORES_DE_SESSAO = ["comSessaoConsumidor", "comSessaoConsumidorSemRenovar"];

/**
 * As ÚNICAS rotas que leem a sessão do consumidor (0023, D6). O risco é a erosão: alguém espalha
 * a sessão por rotas que não precisam dela, e o que era "opcional em três lugares" vira identidade
 * implícita da superfície pública inteira.
 *
 * 0024: as duas de "Minhas reservas" entram de propósito — são as primeiras que EXIGEM a sessão
 * (401 sem ela) e devolvem histórico de uma pessoa. Portão padrão (Q4), nunca a carve-out.
 */
const ROTAS_COM_SESSAO = [
  "GET /consumidor/sessao",
  "POST /consumidor/sair",
  // 0041: exige a sessão (401 sem ela) e só apaga a conta dela. Carve-out, lida sem renovar.
  "POST /consumidor/excluir",
  "POST /reservas/:reservaId/confirmar",
  "GET /consumidor/reservas",
  "GET /consumidor/reservas/:reservaId",
  // 0029: com sessão, o e-mail gravado no pagamento é o provado (0023, D8), como no confirmar.
  "POST /reservas/:reservaId/pagamento"
];

/**
 * Rotas que devolvem dado de UMA pessoa e saem com `Cache-Control: no-store` (0024, S3/N1 do
 * invariantes-guard): a sessão (e-mail, nome, telefone), a lista e o "abrir", e a reserva do token.
 */
const ROTAS_SEM_CACHE = [
  "GET /consumidor/sessao",
  "GET /consumidor/reservas",
  "GET /consumidor/reservas/:reservaId",
  "GET /reservas/token/:token",
  // 0029: a situação do pagamento pode levar o token da reserva (em `confirmada`).
  "POST /reservas/:reservaId/pagamento/situacao"
];

/**
 * 0029 — as ÚNICAS rotas públicas de pagamento. Todas no portão PADRÃO (herdado "a" da core/0020: rota de
 * cobrança passa por `ensureEntitlement`; `podeCobrar` é o segundo portão, no serviço), cada uma com o seu
 * limitador ANTES do portão. Rota nova de pagamento quebra este teste de propósito.
 */
const ROTAS_DE_PAGAMENTO: Record<string, string> = {
  "POST /reservas/:reservaId/pagamento": "rateLimitPublicoCriacao",
  "POST /reservas/:reservaId/pagamento/situacao": "rateLimitSituacaoPagamento",
  "POST /reservas/:reservaId/pagamento/no-local": "rateLimitPublicoCriacao"
};

/** 0029 — as rotas que CONFIRMAM uma reserva sem pagamento: o confirmar de sempre e o "no local". */
const ROTAS_QUE_CONFIRMAM = ["POST /reservas/:reservaId/confirmar", "POST /reservas/:reservaId/pagamento/no-local"];

interface CamadaRota {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: { name: string }[];
  };
}

function rotasDoRouter(router: Router) {
  return (router.stack as unknown as CamadaRota[])
    .filter((camada) => camada.route)
    .map((camada) => {
      const route = camada.route!;
      const metodo = Object.keys(route.methods)[0]!.toUpperCase();
      return {
        assinatura: `${metodo} ${route.path}`,
        middlewares: route.stack.map((m) => m.name),
        handles: (route.stack as unknown as { handle: unknown }[]).map((m) => m.handle)
      };
    });
}

const rotas = rotasDoRouter(agendamentoPublicRoutes);

describe("Superfície pública: guarda dos portões de entitlement (0004)", () => {
  it("o router expõe rotas (o teste não passa por vacuidade)", () => {
    expect(rotas.length).toBeGreaterThan(0);
  });

  it("TODA rota pública tem um dos dois portões de assinatura", () => {
    const semPortao = rotas
      .filter(
        (r) =>
          !r.middlewares.includes(PORTAO_PADRAO) &&
          !r.middlewares.includes(PORTAO_CARVE_OUT)
      )
      .map((r) => r.assinatura);

    expect(semPortao).toEqual([]);
  });

  it("só as rotas da allowlist escapam do portão PADRÃO", () => {
    const semPortaoPadrao = rotas
      .filter((r) => !r.middlewares.includes(PORTAO_PADRAO))
      .map((r) => r.assinatura)
      .sort();

    expect(semPortaoPadrao).toEqual([...ALLOWLIST_CARVE_OUT].sort());
  });

  it("as rotas que CRIAM ocupação estão no portão padrão, nunca na carve-out", () => {
    const criamOcupacao = rotas.filter(
      (r) => r.assinatura.includes("/reservas/hold") || r.assinatura.includes("confirmar")
    );

    // Se um dia nascer outra rota de criação, ela entra aqui e é conferida também.
    expect(criamOcupacao.length).toBe(2);
    for (const rota of criamOcupacao) {
      expect(rota.middlewares).toContain(PORTAO_PADRAO);
      expect(rota.middlewares).not.toContain(PORTAO_CARVE_OUT);
    }
  });

  it("só as rotas da lista leem a sessão do consumidor (0023)", () => {
    const comSessao = rotas
      .filter((r) => r.middlewares.some((m) => LEITORES_DE_SESSAO.includes(m)))
      .map((r) => r.assinatura)
      .sort();

    expect(comSessao).toEqual([...ROTAS_COM_SESSAO].sort());
  });

  it("o portão vem ANTES do leitor de sessão (0024, E1): nenhuma sessão renova antes de um 402", () => {
    const comSessao = rotas.filter((r) => r.middlewares.some((m) => LEITORES_DE_SESSAO.includes(m)));
    expect(comSessao.length).toBe(ROTAS_COM_SESSAO.length);
    for (const rota of comSessao) {
      const portao = rota.middlewares.findIndex((m) => m === PORTAO_PADRAO || m === PORTAO_CARVE_OUT);
      const sessao = rota.middlewares.findIndex((m) => LEITORES_DE_SESSAO.includes(m));
      expect(portao, rota.assinatura).toBeGreaterThanOrEqual(0);
      expect(portao, rota.assinatura).toBeLessThan(sessao);
    }
  });

  it("as rotas com dado de uma pessoa saem sem cache, com o `semCache` antes do portão (0024)", () => {
    const semCache = rotas
      .filter((r) => r.middlewares.includes("semCache"))
      .map((r) => r.assinatura)
      .sort();
    expect(semCache).toEqual([...ROTAS_SEM_CACHE].sort());
    for (const rota of rotas.filter((r) => ROTAS_SEM_CACHE.includes(r.assinatura))) {
      const portao = rota.middlewares.findIndex((m) => m === PORTAO_PADRAO || m === PORTAO_CARVE_OUT);
      expect(rota.middlewares.indexOf("semCache"), rota.assinatura).toBeLessThan(portao);
    }
  });

  it("0029: as rotas de pagamento são EXATAMENTE a lista, no portão padrão, com o limitador antes", () => {
    const pagamento = rotas.filter((r) => r.assinatura.includes("/pagamento"));
    expect(pagamento.map((r) => r.assinatura).sort()).toEqual(Object.keys(ROTAS_DE_PAGAMENTO).sort());
    const limitadores: Record<string, unknown> = { rateLimitPublicoCriacao, rateLimitSituacaoPagamento };
    for (const rota of pagamento) {
      expect(rota.middlewares, rota.assinatura).toContain(PORTAO_PADRAO);
      expect(rota.middlewares, rota.assinatura).not.toContain(PORTAO_CARVE_OUT);
      const limitador = limitadores[ROTAS_DE_PAGAMENTO[rota.assinatura]!];
      const iLimite = rota.handles.indexOf(limitador);
      expect(iLimite, rota.assinatura).toBeGreaterThanOrEqual(0);
      expect(iLimite, rota.assinatura).toBeLessThan(rota.middlewares.indexOf(PORTAO_PADRAO));
    }
    // A situação NÃO gasta o balde de criação (o polling o esgotaria — achado 7 da api).
    const situacao = rotas.find((r) => r.assinatura === "POST /reservas/:reservaId/pagamento/situacao")!;
    expect(situacao.handles).not.toContain(rateLimitPublicoCriacao);
  });

  it("0029: só o confirmar e o no-local confirmam sem pagamento, os dois no portão padrão", () => {
    for (const assinatura of ROTAS_QUE_CONFIRMAM) {
      const rota = rotas.find((r) => r.assinatura === assinatura);
      expect(rota, assinatura).toBeDefined();
      expect(rota!.middlewares).toContain(PORTAO_PADRAO);
    }
  });

  it("as escritas do consumidor exigem JSON (0023, D11): um <form> de outro site não chega", () => {
    const escritas = rotas.filter(
      (r) => r.assinatura.startsWith("POST /consumidor/")
    );

    expect(escritas.map((r) => r.assinatura).sort()).toEqual([
      "POST /consumidor/codigo",
      "POST /consumidor/entrar",
      "POST /consumidor/excluir",
      "POST /consumidor/sair"
    ]);
    for (const rota of escritas) {
      expect(rota.middlewares[0]).toBe("exigeJson");
    }
  });
});

/**
 * 0036 (#170, D1): todo limitador público conta pelo GRUPO do IP — a rede /64 com o teto de sempre e, logo depois, o
 * agregado do bloco /56. Um limitador novo nascido com a chave padrão (`req.ip`, por endereço) ou uma rota que monte o
 * de /64 sem o agregado quebra este teste.
 */
describe("Superfície pública: chave agrupada dos limitadores (0036)", () => {
  const PARES: [string, unknown, unknown][] = [
    ["rateLimitPublicoLeitura", rateLimitPublicoLeitura, rateLimitPublicoLeituraAgregado],
    ["rateLimitPublicoCriacao", rateLimitPublicoCriacao, rateLimitPublicoCriacaoAgregado],
    ["rateLimitConsumidorCodigo", rateLimitConsumidorCodigo, rateLimitConsumidorCodigoAgregado],
    ["rateLimitConsumidorEntrar", rateLimitConsumidorEntrar, rateLimitConsumidorEntrarAgregado]
  ];

  it("todo `rateLimit({` de rateLimitPublico.ts declara a chave agrupada (chaveDoIp ou chaveDoIp56)", () => {
    const fonte = readFileSync(join(__dirname, "http", "rateLimitPublico.ts"), "utf8");
    const blocos = fonte.split("rateLimit({").slice(1).map((b) => b.slice(0, b.indexOf("});")));
    expect(blocos.length).toBe(9);
    for (const bloco of blocos) expect(bloco).toMatch(/keyGenerator: (chaveDoIp(56)?\b|\(req\) => \{[\s\S]*chaveDoIp\(req\))/);
  });

  it("o de leitura do router vem com o agregado logo depois, antes do tenant", () => {
    const camadas = (agendamentoPublicRoutes.stack as unknown as { route?: unknown; handle: unknown }[]).filter(
      (c) => !c.route
    );
    const handles = camadas.map((c) => c.handle);
    const i = handles.indexOf(rateLimitPublicoLeitura);
    expect(i).toBeGreaterThanOrEqual(0);
    expect(handles[i + 1]).toBe(rateLimitPublicoLeituraAgregado);
  });

  it("toda rota com um limitador de rede /64 tem o agregado do /56 logo em seguida", () => {
    let pares = 0;
    for (const rota of rotas) {
      for (const [nome, porRede, porBloco] of PARES) {
        const i = rota.handles.indexOf(porRede);
        if (i < 0) continue;
        pares += 1;
        expect(rota.handles[i + 1], `${rota.assinatura}: ${nome}`).toBe(porBloco);
      }
    }
    expect(pares).toBeGreaterThanOrEqual(8);
  });

  it("o hold usa o hash AGRUPADO (o `hashIp` cru, por endereço, não aparece nas rotas)", () => {
    const fonte = readFileSync(join(__dirname, "publicRoutes.ts"), "utf8");
    expect(fonte).not.toMatch(/\bhashIp\(/);
    expect(fonte).toMatch(/ipHash: hashIpAgrupado\(req\.ip\),\s*ipHash56: hashIpAgrupado\(req\.ip, 56\)/);
  });
});
