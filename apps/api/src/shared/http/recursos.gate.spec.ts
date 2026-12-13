import "reflect-metadata";
import express, { Router, type RequestHandler } from "express";
import { describe, expect, it } from "vitest";
import { createApp } from "../../app";
import { ensureAuthenticated } from "./middlewares/ensureAuthenticated";
import { withTenant } from "./middlewares/withTenant";
import { ensureEntitlement } from "./middlewares/ensureEntitlement";
import { ensureRecurso } from "./middlewares/ensureRecurso";

/**
 * Gate de stack do recurso por plano (core/0039).
 *
 * O `portaoRecurso` é um SEGUNDO portão: sozinho, ele daria recurso de plano a quem não tem o módulo
 * (ou responderia `PLANO_INSUFICIENTE` na superfície pública, revelando o plano pelo slug). Este gate
 * lê a pilha REAL do `createApp()` e prende, para TODA rota alcançável:
 *
 * - **G1:** rota com `portaoRecurso` tem `portaoEntitlement` ou `portaoCarveOut` ANTES dele — na pilha
 *   da própria rota (índice menor) ou num `use` SEM caminho registrado antes, num router ancestral. Um
 *   `use` registrado depois da rota não roda para ela, e um `use("/x", …)` não vale para rotas fora de
 *   `/x` (contado como ausente — erra para o lado vermelho).
 * - **G2:** nenhum `use` (com ou sem caminho) se chama `portaoRecurso`: ele é por rota (o `cobranca.gate`
 *   exige a lista exata `[ensureAuthenticated, withTenant, portaoEntitlement]` no router privado).
 * - **G3 (positivo):** rota com `portaoRecurso` tem `ensureAuthenticated` ANTES dele. A superfície
 *   pública nunca autentica, então isto o proíbe em qualquer rota anônima, sem depender do prefixo.
 * - **G4:** o verificador verifica — as sanidades provam que o percurso enxerga o router privado e o
 *   público do agendamento (senão G1–G3 passariam em vazio, já que nenhuma rota real usa o portão
 *   nesta spec), e as fixtures provam que cada regra reprova o que deve.
 *
 * Pelo `name` da camada, não pela identidade da função: o `express-async-errors` (importado pelo
 * `app.ts`) embrulha todo handle num `newFn`, e o `name` da camada é lido antes do embrulho
 * (`requisicaoPropria.gate.spec.ts`). Cada caminho de montagem de um router é percorrido de novo, sem
 * memoizar: o mesmo router montado em dois lugares é conferido nos dois.
 */

interface Camada {
  name: string;
  handle: unknown;
  regexp?: RegExp & { fast_slash?: boolean };
  route?: { path: string; stack: Camada[] };
}

interface RotaVista {
  caminho: string;
  /** Nomes das camadas que rodam antes, na ordem: `use` sem caminho herdados + a pilha da rota. */
  cadeia: string[];
}

interface Percurso {
  rotas: RotaVista[];
  /** `use` com nome de portão de recurso (G2). */
  usosDoPortao: string[];
}

const PORTAO_RECURSO = ensureRecurso("promocoes").name;
const PORTOES_DE_MODULO = ["portaoEntitlement", "portaoCarveOut"];

function ehRouter(handle: unknown): handle is { stack: Camada[] } {
  return typeof handle === "function" && Array.isArray((handle as { stack?: unknown }).stack);
}

/** `use` sem caminho (montado em `/`): roda para tudo que vem depois na mesma pilha. */
const semCaminho = (c: Camada): boolean => c.regexp?.fast_slash === true;

function percorrer(stack: Camada[], herdados: string[], prefixo: string, saida: Percurso): Percurso {
  const anteriores: string[] = [];
  for (const camada of stack) {
    if (camada.route) {
      saida.rotas.push({
        caminho: `${prefixo}${camada.route.path}`,
        cadeia: [...herdados, ...anteriores, ...camada.route.stack.map((c) => c.name)]
      });
    } else if (ehRouter(camada.handle)) {
      const rotulo = camada.regexp && !semCaminho(camada) ? `${prefixo}<${camada.regexp.source}>` : prefixo;
      percorrer(camada.handle.stack, [...herdados, ...anteriores], rotulo, saida);
    } else {
      if (camada.name === PORTAO_RECURSO) {
        saida.usosDoPortao.push(`${prefixo} (use)`);
      }
      if (semCaminho(camada)) {
        anteriores.push(camada.name);
      }
    }
  }
  return saida;
}

function percorrerApp(app: express.Express): Percurso {
  const pilha = (app as unknown as { _router: { stack: Camada[] } })._router.stack;
  return percorrer(pilha, [], "", { rotas: [], usosDoPortao: [] });
}

/** As violações de G1, G2 e G3 de um percurso. */
function violacoes(p: Percurso): string[] {
  const erros: string[] = p.usosDoPortao.map((onde) => `G2: portaoRecurso num use em ${onde}`);
  for (const rota of p.rotas) {
    const iRecurso = rota.cadeia.indexOf(PORTAO_RECURSO);
    if (iRecurso < 0) continue;
    const antes = rota.cadeia.slice(0, iRecurso);
    if (!antes.some((n) => PORTOES_DE_MODULO.includes(n))) {
      erros.push(`G1: ${rota.caminho} tem portaoRecurso sem o portão do módulo antes`);
    }
    if (!antes.includes("ensureAuthenticated")) {
      erros.push(`G3: ${rota.caminho} tem portaoRecurso fora de rota autenticada`);
    }
  }
  return erros;
}

const handler: RequestHandler = (_req, res) => {
  res.end();
};

/** App de fixture com um router montado em `/f`. */
function appCom(montar: (r: Router) => void): express.Express {
  const app = express();
  const r = Router();
  montar(r);
  app.use("/f", r);
  return app;
}

describe("recurso por plano — gate de stack (core/0039)", () => {
  const real = percorrerApp(createApp());

  it("o nome do portão é o que os gates conhecem", () => {
    expect(PORTAO_RECURSO).toBe("portaoRecurso");
    expect(ensureEntitlement("agendamento").name).toBe("portaoEntitlement");
  });

  it("G1–G3: nenhuma violação no app real", () => {
    expect(violacoes(real)).toEqual([]);
  });

  describe("G4 — sanidade: o percurso enxerga as duas superfícies do agendamento", () => {
    it("acha rotas privadas com ensureAuthenticated → withTenant → portaoEntitlement herdados", () => {
      const privadas = real.rotas.filter((r) => {
        const a = r.cadeia.indexOf("ensureAuthenticated");
        const t = r.cadeia.indexOf("withTenant");
        const e = r.cadeia.indexOf("portaoEntitlement");
        return a >= 0 && a < t && t < e;
      });
      expect(privadas.length).toBeGreaterThan(10);
    });

    it("acha rotas públicas (portão do módulo sem autenticação)", () => {
      const publicas = real.rotas.filter(
        (r) =>
          r.cadeia.some((n) => PORTOES_DE_MODULO.includes(n)) && !r.cadeia.includes("ensureAuthenticated")
      );
      expect(publicas.length).toBeGreaterThan(5);
    });
  });

  describe("G4 — o verificador reprova o que deve", () => {
    it("rota correta passa", () => {
      const app = appCom((r) => {
        r.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"));
        r.post("/ok", ensureRecurso("promocoes"), handler);
      });
      expect(violacoes(percorrerApp(app))).toEqual([]);
    });

    it("recurso sem portão de módulo ⇒ G1", () => {
      const app = appCom((r) => {
        r.use(ensureAuthenticated, withTenant);
        r.post("/x", ensureRecurso("promocoes"), handler);
      });
      expect(violacoes(percorrerApp(app))).toEqual([expect.stringMatching(/^G1/)]);
    });

    it("recurso ANTES do portão de módulo na mesma rota ⇒ G1", () => {
      const app = appCom((r) => {
        r.use(ensureAuthenticated, withTenant);
        r.post("/x", ensureRecurso("promocoes"), ensureEntitlement("agendamento"), handler);
      });
      expect(violacoes(percorrerApp(app))).toEqual([expect.stringMatching(/^G1/)]);
    });

    it("portão de módulo num use registrado DEPOIS da rota ⇒ G1", () => {
      const app = appCom((r) => {
        r.use(ensureAuthenticated, withTenant);
        r.post("/x", ensureRecurso("promocoes"), handler);
        r.use(ensureEntitlement("agendamento"));
      });
      expect(violacoes(percorrerApp(app))).toEqual([expect.stringMatching(/^G1/)]);
    });

    it("portão de módulo num use COM caminho ⇒ não conta ⇒ G1", () => {
      const app = appCom((r) => {
        r.use(ensureAuthenticated, withTenant);
        r.use("/outro", ensureEntitlement("agendamento"));
        r.post("/x", ensureRecurso("promocoes"), handler);
      });
      expect(violacoes(percorrerApp(app))).toEqual([expect.stringMatching(/^G1/)]);
    });

    it("rota pública (sem autenticação) com o portão ⇒ G3", () => {
      const app = appCom((r) => {
        r.get("/public/:slug/promocoes", ensureEntitlement("agendamento"), ensureRecurso("promocoes"), handler);
      });
      expect(violacoes(percorrerApp(app))).toEqual([expect.stringMatching(/^G3/)]);
    });

    it("use(portaoRecurso) ⇒ G2", () => {
      const app = appCom((r) => {
        r.use(ensureAuthenticated, withTenant, ensureEntitlement("agendamento"), ensureRecurso("promocoes"));
        r.post("/x", handler);
      });
      expect(violacoes(percorrerApp(app))).toEqual([expect.stringMatching(/^G2/)]);
    });

    it("o mesmo router montado em dois lugares é conferido nos dois (sem memoizar)", () => {
      const app = express();
      const comPortao = Router();
      comPortao.post("/x", ensureRecurso("promocoes"), handler);
      app.use("/privado", ensureAuthenticated, withTenant, ensureEntitlement("agendamento"));
      app.use("/privado", comPortao);
      app.use("/aberto", comPortao);
      const erros = violacoes(percorrerApp(app));
      // Pelo `/privado` os `use` têm caminho e não contam (lado vermelho); pelo `/aberto` falta tudo.
      expect(erros.filter((e) => e.startsWith("G1")).length).toBe(2);
    });
  });
});
