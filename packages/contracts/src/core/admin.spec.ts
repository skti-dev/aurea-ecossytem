import { describe, expect, it } from "vitest";
import {
  AdminConta,
  AdminCodigoInput,
  CriarAdminInput,
  GerirAdminInput,
  SenhaGeradaAdminSaida,
  AdminLoginInput,
  AlterarStatusTenantInput,
  AlterarStatusTenantSaida,
  AuditoriaItem,
  CategoriaSuspensao,
  ListarAuditoriaQuery,
  ListarTenantsQuery,
  MAX_PAGINA_ADMIN,
  MINUTOS_DESAFIO_ADMIN,
  MAX_POR_PAGINA,
  PaginacaoQuery,
  RessincronizarAssinaturaSaida,
  ResultadoRessincronizacaoAdmin,
  ResumoPlataforma,
  SuspenderTenantInput,
  TenantAdminDetalhe,
  TenantAdminResumo,
  paginaDe
} from "./admin.js";

/**
 * O contrato da área administrativa é onde a exceção à invariante 1 fica legível de fora, então
 * estes testes não conferem só shape: eles **travam decisões**. Cada `it` abaixo corresponde a
 * uma frase da `spec.md` que, se afrouxada, muda o que a superfície mais sensível do sistema
 * deixa passar.
 */
/** O bloco de recebimento de um tenant sem conta (core/0043). */
const SEM_CONTA = {
  estado: "nao_conectada",
  podeCobrar: false,
  origem: null,
  stripeContaId: null,
  sincronizadoEm: null
} as const;

describe("[0008] contrato da área administrativa", () => {
  describe("paginação", () => {
    it("recusa `porPagina` acima do teto — sem ele, a paginação vira dump", () => {
      // O teto não é ergonomia. Esta é a leitura cross-tenant mais barata da API, e ela não
      // filtra por tenant por desenho: `?porPagina=999999` exportaria a base inteira.
      expect(PaginacaoQuery.safeParse({ porPagina: MAX_POR_PAGINA + 1 }).success).toBe(false);
      expect(PaginacaoQuery.safeParse({ porPagina: MAX_POR_PAGINA }).success).toBe(true);
    });

    it("[0019] recusa `pagina` acima do teto e aceita exatamente o teto", () => {
      expect(PaginacaoQuery.safeParse({ pagina: MAX_PAGINA_ADMIN }).success).toBe(true);
      expect(PaginacaoQuery.safeParse({ pagina: MAX_PAGINA_ADMIN + 1 }).success).toBe(false);
    });

    it("[0019] recusa `1e20` — inteiro para o `.int()`, `skip` impossível para o Prisma", () => {
      // Como número e como texto, que é como chega da query string.
      expect(PaginacaoQuery.safeParse({ pagina: 1e20 }).success).toBe(false);
      expect(PaginacaoQuery.safeParse({ pagina: "1e20" }).success).toBe(false);
    });

    it("[0019] o maior `skip` possível é inteiro seguro e cabe em 32 bits", () => {
      const maiorSkip = (MAX_PAGINA_ADMIN - 1) * MAX_POR_PAGINA;
      expect(Number.isSafeInteger(maiorSkip)).toBe(true);
      expect(maiorSkip).toBeLessThanOrEqual(2 ** 31 - 1);
    });

    it("tem padrão utilizável sem query nenhuma", () => {
      expect(PaginacaoQuery.parse({})).toEqual({ pagina: 1, porPagina: 20 });
    });

    it("coage os números da query string (que chega como texto)", () => {
      expect(PaginacaoQuery.parse({ pagina: "3", porPagina: "50" })).toEqual({
        pagina: 3,
        porPagina: 50
      });
    });

    it("`paginaDe` valida os itens de verdade — não é `z.any()`", () => {
      const schema = paginaDe(TenantAdminResumo);
      const pagina = { itens: [{ nao: "é um tenant" }], total: 1, pagina: 1, porPagina: 20 };
      expect(schema.safeParse(pagina).success).toBe(false);
    });
  });

  describe("login do admin", () => {
    it("`senha` é `min(1)` e NÃO a política da 0006 — schema de login não tranca ninguém", () => {
      // Exigir `SenhaForte` aqui expulsaria, no dia de um deploy, quem tem senha antiga. A
      // política vale onde a senha é CRIADA (o CLI). Mesma decisão que `LoginInput` carrega.
      expect(AdminLoginInput.safeParse({ email: "a@b.co", senha: "x" }).success).toBe(true);
    });

    it("recusa e-mail malformado antes de qualquer bcrypt", () => {
      expect(AdminLoginInput.safeParse({ email: "nao-e-email", senha: "x" }).success).toBe(false);
    });

    it("o código do TOTP é exatamente 6 dígitos", () => {
      const base = { desafioToken: "t".repeat(40) };
      expect(AdminCodigoInput.safeParse({ ...base, codigo: "123456" }).success).toBe(true);
      expect(AdminCodigoInput.safeParse({ ...base, codigo: "12345" }).success).toBe(false);
      expect(AdminCodigoInput.safeParse({ ...base, codigo: "1234567" }).success).toBe(false);
      expect(AdminCodigoInput.safeParse({ ...base, codigo: "12345a" }).success).toBe(false);
    });
  });

  describe("escrita — a alavanca", () => {
    it("motivo é obrigatório: trilha sem razão responde metade da pergunta", () => {
      expect(AlterarStatusTenantInput.safeParse({}).success).toBe(false);
      expect(AlterarStatusTenantInput.safeParse({ motivo: "  " }).success).toBe(false);
      expect(AlterarStatusTenantInput.safeParse({ motivo: "ab" }).success).toBe(false);
    });

    it("motivo tem teto — o campo vai para uma tabela append-only", () => {
      expect(AlterarStatusTenantInput.safeParse({ motivo: "x".repeat(501) }).success).toBe(false);
    });

    it("apara o motivo antes de gravar", () => {
      expect(AlterarStatusTenantInput.parse({ motivo: "  fraude confirmada  " }).motivo).toBe(
        "fraude confirmada"
      );
    });

    it("reativar é estrito: categoria não entra (core/0035)", () => {
      expect(
        AlterarStatusTenantInput.safeParse({ motivo: "voltou", categoria: "termos" }).success
      ).toBe(false);
    });

    it("suspender exige a categoria pública, do enum (core/0035, D6)", () => {
      expect(SuspenderTenantInput.safeParse({ motivo: "fraude confirmada" }).success).toBe(false);
      expect(
        SuspenderTenantInput.safeParse({ motivo: "fraude confirmada", categoria: "fraude" }).success
      ).toBe(false);
      expect(
        SuspenderTenantInput.parse({ motivo: "pediu pausa", categoria: "a_pedido" }).categoria
      ).toBe("a_pedido");
      expect(
        SuspenderTenantInput.safeParse({ motivo: "x", categoria: "a_pedido", extra: 1 }).success
      ).toBe(false);
      expect(CategoriaSuspensao.options).toEqual(["a_pedido", "pendencia", "termos"]);
    });

    it("[0050] a repetição é `true` ou ausente — nos dois verbos da alavanca (C5)", () => {
      expect(AlterarStatusTenantInput.parse({ motivo: "de novo", repeticao: true }).repeticao).toBe(true);
      expect(AlterarStatusTenantInput.parse({ motivo: "de novo" }).repeticao).toBeUndefined();
      expect(AlterarStatusTenantInput.safeParse({ motivo: "de novo", repeticao: false }).success).toBe(false);
      expect(AlterarStatusTenantInput.safeParse({ motivo: "de novo", repeticao: "true" }).success).toBe(false);
      expect(
        SuspenderTenantInput.parse({ motivo: "de novo", categoria: "termos", repeticao: true }).repeticao
      ).toBe(true);
    });
  });

  describe("projeções — o que NÃO pode sair", () => {
    const RESUMO = {
      id: "11111111-1111-1111-1111-111111111111",
      nome: "Barbearia do Zé",
      slug: "barbearia-do-ze",
      status: "ativo",
      criadoEm: new Date(),
      assinatura: { estado: "em_teste", plano: "basico", liberado: true }
    };

    it("L1 descarta campo fora da projeção (zod strip)", () => {
      // Se um `select` for alargado por descuido, o schema é a última barreira antes da rede.
      const saida = TenantAdminResumo.parse({ ...RESUMO, senhaHash: "$2a$10$vazou" }) as Record<
        string,
        unknown
      >;
      expect(saida.senhaHash).toBeUndefined();
    });

    it("L2 exige `cobrancaPausada` quando há cobrança (core/0035)", () => {
      const base = {
        ...RESUMO,
        stripeCustomerId: "cus_1",
        usuarios: 1,
        owner: null,
        recebimento: SEM_CONTA
      };
      const cobranca = {
        trialEndsAt: null,
        fimDoPeriodo: new Date(),
        cancelaNoFimDoPeriodo: false,
        pagamentoPendente: false,
        cobravelNoStripe: true,
        sincronizadoEm: null,
        reconciliadoEm: null
      };
      expect(TenantAdminDetalhe.safeParse({ ...base, cobranca }).success).toBe(false);
      expect(
        TenantAdminDetalhe.parse({ ...base, cobranca: { ...cobranca, cobrancaPausada: true } })
          .cobranca?.cobrancaPausada
      ).toBe(true);
    });

    it("[0050] L2 exige `cobravelNoStripe` quando há cobrança — o booleano, nunca o id", () => {
      const base = { ...RESUMO, stripeCustomerId: "cus_1", usuarios: 1, owner: null, recebimento: SEM_CONTA };
      const cobranca = {
        trialEndsAt: null,
        fimDoPeriodo: null,
        cancelaNoFimDoPeriodo: false,
        pagamentoPendente: false,
        cobrancaPausada: false,
        sincronizadoEm: null,
        reconciliadoEm: null
      };
      expect(TenantAdminDetalhe.safeParse({ ...base, cobranca }).success).toBe(false);
      const saida = TenantAdminDetalhe.parse({
        ...base,
        cobranca: { ...cobranca, cobravelNoStripe: true, stripeSubscriptionId: "sub_vazou" }
      });
      expect(saida.cobranca?.cobravelNoStripe).toBe(true);
      expect(JSON.stringify(saida)).not.toContain("sub_vazou");
    });

    it("L2 não tem lugar para dado de consumidor-final", () => {
      const saida = TenantAdminDetalhe.parse({
        ...RESUMO,
        stripeCustomerId: null,
        usuarios: 2,
        owner: { nome: "Zé", email: "ze@b.co" },
        cobranca: null,
        recebimento: SEM_CONTA,
        consumidorNome: "Maria",
        consumidorTelefone: "+5511999999999",
        consumidorEmail: "maria@x.co"
      }) as Record<string, unknown>;

      expect(saida.consumidorNome).toBeUndefined();
      expect(saida.consumidorTelefone).toBeUndefined();
      expect(saida.consumidorEmail).toBeUndefined();
    });

    it("L2 aceita `owner` nulo — a tela não pode quebrar por tenant sem dono", () => {
      const saida = TenantAdminDetalhe.parse({
        ...RESUMO,
        stripeCustomerId: null,
        usuarios: 0,
        owner: null,
        cobranca: null,
        recebimento: SEM_CONTA
      });
      expect(saida.owner).toBeNull();
    });

    it("[0043] L2 traz os dois carimbos da cobrança (#72) e exige o bloco de recebimento (#133)", () => {
      const base = { ...RESUMO, stripeCustomerId: null, usuarios: 1, owner: null, cobranca: null };
      expect(TenantAdminDetalhe.safeParse(base).success).toBe(false);
      const saida = TenantAdminDetalhe.parse({
        ...base,
        cobranca: {
          trialEndsAt: null,
          fimDoPeriodo: null,
          cancelaNoFimDoPeriodo: false,
          pagamentoPendente: false,
          cobrancaPausada: false,
          cobravelNoStripe: false,
          sincronizadoEm: "2026-11-13T10:00:00.000Z",
          reconciliadoEm: null
        },
        recebimento: SEM_CONTA
      });
      expect(saida.cobranca?.sincronizadoEm).toBeInstanceOf(Date);
      expect(saida.cobranca?.reconciliadoEm).toBeNull();
    });

    it("[0043] o recebimento do admin não tem lugar para a verificação financeira do titular", () => {
      const saida = TenantAdminDetalhe.parse({
        ...RESUMO,
        stripeCustomerId: null,
        usuarios: 1,
        owner: null,
        cobranca: null,
        recebimento: {
          estado: "com_pendencias",
          podeCobrar: true,
          origem: "criada",
          stripeContaId: "acct_1",
          sincronizadoEm: null,
          pendenciasAbertas: 3,
          prazoPendencias: new Date(),
          pixAtivo: true,
          repassesHabilitados: true
        }
      });
      expect(Object.keys(saida.recebimento).sort()).toEqual(
        ["estado", "origem", "podeCobrar", "stripeContaId", "sincronizadoEm"].sort()
      );
    });

    it("L3 é só número: nenhum campo do resumo aceita string de dado", () => {
      // É a garantia, não o estilo — um agregado não tem como vazar linha de tenant nenhum.
      const valores = Object.values(
        ResumoPlataforma.parse({
          tenantsAtivos: 3,
          tenantsSuspensos: 1,
          assinaturasPorEstado: { ativa: 1, em_teste: 2, em_graca: 0, vencida: 0, encerrada: 1 },
          reservas30d: 42
        })
      );
      const planos = valores.flatMap((v) => (typeof v === "object" ? Object.values(v!) : [v]));
      expect(planos.every((v) => typeof v === "number")).toBe(true);
    });

    it("o resumo exige os CINCO estados — chave faltando é recusada, não vira `undefined`", () => {
      // ⚠️ O motivo de `assinaturasPorEstado` ser `z.object` e não `z.record` (0010): com chave
      // de enum o zod infere `Partial<Record<…>>`, e a tela renderizaria vazio onde deve haver
      // `0`. Este teste é o que impede alguém de "simplificar" de volta para `z.record`.
      expect(
        ResumoPlataforma.safeParse({
          tenantsAtivos: 3,
          tenantsSuspensos: 1,
          assinaturasPorEstado: { ativa: 1, em_teste: 2, em_graca: 0, vencida: 0 },
          reservas30d: 42
        }).success
      ).toBe(false);
    });
  });

  describe("saída da alavanca", () => {
    const SAIDA = {
      tenantId: "11111111-1111-1111-1111-111111111111",
      status: "suspenso",
      semEfeito: false,
      cobranca: "pausada"
    };

    it("`cobranca` é obrigatória e do enum (core/0035)", () => {
      const { cobranca: _, ...sem } = SAIDA;
      expect(AlterarStatusTenantSaida.safeParse(sem).success).toBe(false);
      expect(AlterarStatusTenantSaida.safeParse({ ...SAIDA, cobranca: "cancelada" }).success).toBe(
        false
      );
      expect(AlterarStatusTenantSaida.parse({ ...SAIDA, cobranca: "pendente" }).cobranca).toBe(
        "pendente"
      );
    });

    it("`semEfeito` é obrigatório: a tela distingue 'suspendi' de 'já estava suspenso'", () => {
      const { semEfeito: _, ...sem } = SAIDA;
      expect(AlterarStatusTenantSaida.safeParse(sem).success).toBe(false);
      expect(AlterarStatusTenantSaida.parse({ ...SAIDA, semEfeito: true }).semEfeito).toBe(true);
    });

    it("`status` é o enum da plataforma, não string livre", () => {
      expect(AlterarStatusTenantSaida.safeParse({ ...SAIDA, status: "pausado" }).success).toBe(
        false
      );
    });
  });

  describe("trilha", () => {
    const LINHA = {
      id: "22222222-2222-2222-2222-222222222222",
      adminEmail: "quem@tentou.co",
      acao: "admin.login",
      tenantId: null,
      motivo: null,
      categoria: null,
      resultado: "recusado",
      ip: "203.0.113.7",
      criadoEm: new Date(),
      tenantNome: null,
      alvoAdminEmail: null
    };

    it("[0043] o nome do alvo é obrigatório no item (anulável) e a ação nova existe", () => {
      const { tenantNome: _semNome, ...semNome } = LINHA;
      expect(AuditoriaItem.safeParse({ ...semNome, adminId: null }).success).toBe(false);
      expect(
        AuditoriaItem.safeParse({
          ...LINHA,
          adminId: null,
          tenantId: "33333333-3333-3333-3333-333333333333",
          tenantNome: "Barbearia",
          acao: "tenant.assinatura_ressincronizada",
          resultado: "aplicado"
        }).success
      ).toBe(true);
    });

    it("aceita `adminId` nulo — sondagem com e-mail inexistente não tem conta atrás", () => {
      // Achado CR1: com a coluna obrigatória, o evento que mais importa numa trilha de admin
      // (alguém varrendo o login da plataforma) não teria onde ser gravado.
      expect(AuditoriaItem.safeParse({ ...LINHA, adminId: null }).success).toBe(true);
    });

    it("`adminEmail` é sempre exigido — é o campo que existe nos dois ramos", () => {
      const { adminEmail: _, ...semEmail } = LINHA;
      expect(AuditoriaItem.safeParse({ ...semEmail, adminId: null }).success).toBe(false);
    });

    it("recusa ação fora do enum — a trilha não aceita rótulo improvisado", () => {
      expect(
        AuditoriaItem.safeParse({ ...LINHA, adminId: null, acao: "tenant.apagado" }).success
      ).toBe(false);
    });

    it("`sem_efeito` é resultado válido: repetir a ação é um fato que a trilha guarda", () => {
      expect(
        AuditoriaItem.safeParse({ ...LINHA, adminId: null, resultado: "sem_efeito" }).success
      ).toBe(true);
    });

    it("[0019] a trilha herda o teto de página", () => {
      expect(ListarAuditoriaQuery.safeParse({ pagina: MAX_PAGINA_ADMIN + 1 }).success).toBe(false);
    });

    it("[0043] a saída da ressincronização conhece o freio de plataforma e coage a data", () => {
      expect(ResultadoRessincronizacaoAdmin.options).toContain("tenant_suspenso");
      const saida = RessincronizarAssinaturaSaida.parse({
        tenantId: "33333333-3333-3333-3333-333333333333",
        resultado: "aplicado",
        statusStripe: "active",
        fimDoPeriodo: "2026-12-13T00:00:00.000Z"
      });
      expect(saida.fimDoPeriodo).toBeInstanceOf(Date);
      expect(
        RessincronizarAssinaturaSaida.safeParse({ ...saida, resultado: "corrigido" }).success
      ).toBe(false);
    });

    it("o filtro por tenant da trilha é alvo, e exige uuid", () => {
      expect(ListarAuditoriaQuery.safeParse({ tenantId: "nao-uuid" }).success).toBe(false);
    });
  });

  describe("filtro da lista", () => {
    it("herda o teto de paginação", () => {
      expect(ListarTenantsQuery.safeParse({ porPagina: 500 }).success).toBe(false);
      expect(ListarTenantsQuery.safeParse({ pagina: MAX_PAGINA_ADMIN + 1 }).success).toBe(false);
    });

    it("só aceita status que existe no enum da plataforma", () => {
      expect(ListarTenantsQuery.safeParse({ status: "inadimplente" }).success).toBe(false);
      expect(ListarTenantsQuery.safeParse({ status: "suspenso" }).success).toBe(true);
    });
  });

  describe("[core/0044] gestão das contas de super-admin", () => {
    const GERIR = { motivo: "saiu da equipe de suporte", codigoTotp: "123456" };

    it("toda escrita exige o código atual do autenticador (6 dígitos) e o motivo", () => {
      expect(GerirAdminInput.safeParse(GERIR).success).toBe(true);
      expect(GerirAdminInput.safeParse({ motivo: GERIR.motivo }).success).toBe(false);
      expect(GerirAdminInput.safeParse({ ...GERIR, codigoTotp: "12345" }).success).toBe(false);
      expect(GerirAdminInput.safeParse({ ...GERIR, codigoTotp: "12345a" }).success).toBe(false);
      expect(GerirAdminInput.safeParse({ ...GERIR, motivo: "  x " }).success).toBe(false);
    });

    it("os corpos são estritos — nem senha nem `ativo` entram de contrabando", () => {
      expect(GerirAdminInput.safeParse({ ...GERIR, ativo: true }).success).toBe(false);
      expect(
        CriarAdminInput.safeParse({ ...GERIR, nome: "Ana", email: "ana@x.co", senha: "escolhida" }).success
      ).toBe(false);
    });

    it("criar normaliza o e-mail e recusa nome curto", () => {
      const r = CriarAdminInput.parse({ ...GERIR, nome: "  Ana Lima ", email: "  Ana@SeabraTech.COM " });
      expect(r.email).toBe("ana@seabratech.com");
      expect(r.nome).toBe("Ana Lima");
      expect(CriarAdminInput.safeParse({ ...GERIR, nome: "A", email: "a@x.co" }).success).toBe(false);
      expect(CriarAdminInput.safeParse({ ...GERIR, nome: "Ana", email: "não-é-email" }).success).toBe(false);
    });

    it("a conta sai só com booleanos derivados — e o zod descarta chave desconhecida", () => {
      const conta = AdminConta.parse({
        id: "33333333-3333-3333-3333-333333333333",
        nome: "Ana",
        email: "ana@x.co",
        ativo: true,
        totpAtivado: false,
        bloqueado: false,
        criadoEm: "2026-11-13T12:00:00.000Z",
        senhaHash: "$2a$10$vazou"
      });
      expect(Object.keys(conta).sort()).toEqual(
        ["ativo", "bloqueado", "criadoEm", "email", "id", "nome", "totpAtivado"].sort()
      );
      expect(conta.criadoEm).toBeInstanceOf(Date);
    });

    it("a saída com senha gerada exige a senha", () => {
      expect(SenhaGeradaAdminSaida.shape.senha.safeParse(undefined).success).toBe(false);
    });

    it("a trilha tem a ação de reativar e o alvo anulável", () => {
      expect(
        AuditoriaItem.safeParse({ ...LINHA_0044, acao: "admin.reativado", alvoAdminEmail: "ana@x.co" }).success
      ).toBe(true);
      const { alvoAdminEmail: _sem, ...semAlvo } = LINHA_0044;
      expect(AuditoriaItem.safeParse(semAlvo).success).toBe(false);
    });
  });
});

const LINHA_0044 = {
  id: "22222222-2222-2222-2222-222222222222",
  adminId: "33333333-3333-3333-3333-333333333333",
  adminEmail: "quem@agiu.co",
  acao: "admin.criado",
  tenantId: null,
  tenantNome: null,
  alvoAdminEmail: null,
  motivo: "entrou no suporte",
  categoria: null,
  resultado: "aplicado",
  ip: null,
  criadoEm: new Date()
};

describe("MINUTOS_DESAFIO_ADMIN (core/0049)", () => {
  it("vale 5: é a janela entre a senha e o segundo fator, e não um ajuste de interface", () => {
    expect(MINUTOS_DESAFIO_ADMIN).toBe(5);
  });
});
