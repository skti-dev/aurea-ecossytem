import "reflect-metadata";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { COR_PRIMARIA_PADRAO, COR_TEXTO_CLARO, COR_TEXTO_ESCURO } from "@aurea/contracts";
import { AgendarNotificacaoService } from "./services/notificacoes/AgendarNotificacaoService";
import { ProcessarNotificacaoService } from "./services/notificacoes/ProcessarNotificacaoService";
import { RenderizarNotificacaoService, reais } from "./services/notificacoes/RenderizarNotificacaoService";
import { FilaNotificacoesMemoria } from "./services/notificacoes/FilaNotificacoesMemoria";
import { HoldStoreMemoria } from "../../shared/infra/contadores/HoldStoreMemoria";
import { env } from "../../env";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

const relogio = { agora: () => new Date("2026-07-01T00:00:00.000Z") };

// ---------------------------------------------------------------------------
// AgendarNotificacaoService — enfileiramento + agenda/cancela/recalcula o lembrete
// ---------------------------------------------------------------------------
/** Quantos slots de LEMBRETE estão agendados (0032: o aviso ao dono também mora em `agendados`). */
function nLembretes(fila: FilaNotificacoesMemoria): number {
  return [...fila.agendados.keys()].filter((k) => k.startsWith("lembrete:")).length;
}

describe("AgendarNotificacaoService (0006 → 0014: até 3 lembretes, em minutos)", () => {
  function montar(lembretesMinutosAntes: number[], inicioItem: string) {
    const fila = new FilaNotificacoesMemoria();
    const obterConfig = { execute: vi.fn().mockResolvedValue({ lembretesMinutosAntes }) };
    const prisma = {
      reservaServico: {
        findFirst: vi.fn().mockResolvedValue({ inicio: new Date(inicioItem) })
      }
    };
    const service = new AgendarNotificacaoService(
      prisma as Any,
      fila,
      obterConfig as Any,
      relogio as Any
    );
    return { fila, service, prisma, obterConfig };
  }

  it("aoConfirmar: AGENDA N lembretes, um por slot de índice (âncora = item mais cedo − minutos)", async () => {
    // item começa Jul 2 12:00Z; agora = Jul 1 00:00Z.
    // 1440 min (24h) antes = Jul 1 12:00Z → 12h; 120 min (2h) antes = Jul 2 10:00Z → 34h.
    const { fila, service } = montar([1440, 120], "2026-07-02T12:00:00.000Z");
    await service.aoConfirmar("t1", "r1");

    expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["confirmacao"]);
    // Remove SEMPRE os MAX_LEMBRETES slots antes de reagendar (idempotência).
    expect(fila.removidos).toEqual(
      expect.arrayContaining(["lembrete:r1:0", "lembrete:r1:1", "lembrete:r1:2"])
    );
    expect(fila.agendados.get("lembrete:r1:0")?.delayMs).toBe(12 * 3600_000);
    expect(fila.agendados.get("lembrete:r1:1")?.delayMs).toBe(34 * 3600_000);
    expect(fila.agendados.get("lembrete:r1:0")?.job.tipo).toBe("lembrete");
    expect(nLembretes(fila)).toBe(2);
  });

  it("aoConfirmar: granularidade de MINUTOS — lembrete de 10 min antes agenda no instante certo", async () => {
    // item Jul 2 12:00Z; agora Jul 1 00:00Z → 36h até o item. 10 min antes = 36h − 10min.
    const { fila, service } = montar([10], "2026-07-02T12:00:00.000Z");
    await service.aoConfirmar("t1", "r1");
    expect(fila.agendados.get("lembrete:r1:0")?.delayMs).toBe(36 * 3600_000 - 10 * 60_000);
  });

  it("aoConfirmar: lista vazia ([]) → só confirmacao, sem agendar nem ler o item", async () => {
    const { fila, service, prisma } = montar([], "2026-07-02T12:00:00.000Z");
    await service.aoConfirmar("t1", "r1");

    expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["confirmacao"]);
    expect(nLembretes(fila)).toBe(0);
    expect(prisma.reservaServico.findFirst).not.toHaveBeenCalled();
  });

  it("aoConfirmar: lembrete cujo instante já passou é PULADO; os demais agendam", async () => {
    // item Jul 1 06:00Z; agora = Jul 1 00:00Z.
    // 1440 min (24h) antes = Jun 30 06:00Z (passou → pula slot 0); 120 min (2h) antes = Jul 1 04:00Z → 4h.
    const { fila, service } = montar([1440, 120], "2026-07-01T06:00:00.000Z");
    await service.aoConfirmar("t1", "r1");
    expect(fila.agendados.has("lembrete:r1:0")).toBe(false);
    expect(fila.agendados.get("lembrete:r1:1")?.delayMs).toBe(4 * 3600_000);
    expect(nLembretes(fila)).toBe(1);
  });

  it("aoConfirmar: reordenar a lista ([120,1440] → [1440,120]) não duplica nem deixa órfão (slots por índice)", async () => {
    // Slots são por índice: mesma reserva reprogramada limpa 0..MAX-1 e reescreve. O conjunto
    // de instantes é o mesmo; muda só o slot que cada valor ocupa — sem duplicar envio.
    const { fila, service } = montar([120, 1440], "2026-07-02T12:00:00.000Z");
    await service.aoConfirmar("t1", "r1");
    // slot 0 = 120 min (2h) antes = 34h; slot 1 = 1440 min (24h) antes = 12h.
    expect(fila.agendados.get("lembrete:r1:0")?.delayMs).toBe(34 * 3600_000);
    expect(fila.agendados.get("lembrete:r1:1")?.delayMs).toBe(12 * 3600_000);
    expect(nLembretes(fila)).toBe(2);
  });

  it("idempotência ao ENCOLHER: de 3 lembretes para 1 não deixa órfão nos slots :1/:2", async () => {
    const fila = new FilaNotificacoesMemoria();
    const obterConfig = { execute: vi.fn() };
    const prisma = {
      reservaServico: {
        findFirst: vi.fn().mockResolvedValue({ inicio: new Date("2026-07-02T12:00:00.000Z") })
      }
    };
    const service = new AgendarNotificacaoService(
      prisma as Any,
      fila,
      obterConfig as Any,
      relogio as Any
    );

    obterConfig.execute.mockResolvedValueOnce({ lembretesMinutosAntes: [1440, 120, 60] });
    await service.aoConfirmar("t1", "r1");
    expect(nLembretes(fila)).toBe(3);

    obterConfig.execute.mockResolvedValueOnce({ lembretesMinutosAntes: [1440] });
    await service.aoReagendar("t1", "r1");
    // Só o slot 0 sobra; :1 e :2 foram removidos (sem órfão).
    expect(fila.agendados.has("lembrete:r1:0")).toBe(true);
    expect(fila.agendados.has("lembrete:r1:1")).toBe(false);
    expect(fila.agendados.has("lembrete:r1:2")).toBe(false);
    expect(nLembretes(fila)).toBe(1);
  });

  it("aoCancelar: enfileira cancelamento e REMOVE todos os slots de lembrete", async () => {
    const { fila, service } = montar([1440, 120, 60], "2026-07-02T12:00:00.000Z");
    await service.aoCancelar("t1", "r1");
    expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["cancelamento"]);
    expect(fila.removidos).toEqual(
      expect.arrayContaining(["lembrete:r1:0", "lembrete:r1:1", "lembrete:r1:2"])
    );
    expect(nLembretes(fila)).toBe(0);
  });

  it("aoReagendar: enfileira reagendamento e RECALCULA todos os lembretes", async () => {
    const { fila, service } = montar([1440, 120], "2026-07-02T12:00:00.000Z");
    await service.aoReagendar("t1", "r1");
    expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["reagendamento"]);
    expect(fila.agendados.get("lembrete:r1:0")?.delayMs).toBe(12 * 3600_000);
    expect(fila.agendados.get("lembrete:r1:1")?.delayMs).toBe(34 * 3600_000);
    // 0032: reagendar é coisa do lojista — nenhum aviso ao dono.
    expect(fila.agendados.has("aviso-nova-r1")).toBe(false);
  });

  // --- 0032: avisos ao estabelecimento ---
  describe("aviso ao estabelecimento (0032)", () => {
    it("aoConfirmar: AGENDA o aviso de nova reserva com 2 min de atraso e jobId determinístico (só chaves)", async () => {
      const { fila, service } = montar([1440], "2026-07-02T12:00:00.000Z");
      await service.aoConfirmar("t1", "r1");
      expect(fila.agendados.get("aviso-nova-r1")).toEqual({
        job: { tenantId: "t1", reservaId: "r1", tipo: "aviso_nova_reserva" },
        delayMs: 2 * 60_000,
        jobId: "aviso-nova-r1"
      });
      // O jobId não pode ter `:` (BullMQ 6 rejeita).
      expect("aviso-nova-r1").not.toContain(":");
    });

    it("aoConfirmar: lembretes que LANÇAM não impedem o aviso (bloco independente); o erro segue para o chamador", async () => {
      const { fila, service, prisma } = montar([1440], "2026-07-02T12:00:00.000Z");
      prisma.reservaServico.findFirst.mockRejectedValue(new Error("banco caiu"));
      await expect(service.aoConfirmar("t1", "r1")).rejects.toThrow("banco caiu");
      expect(fila.agendados.has("aviso-nova-r1")).toBe(true);
    });

    it("aoConfirmar: o aviso que LANÇA não derruba a confirmação nem os lembretes (só loga)", async () => {
      const { fila, service } = montar([1440], "2026-07-02T12:00:00.000Z");
      const agendarOriginal = fila.agendar.bind(fila);
      vi.spyOn(fila, "agendar").mockImplementation(async (job, delay, id) => {
        if (job.tipo === "aviso_nova_reserva") throw new Error("redis caiu");
        return agendarOriginal(job, delay, id);
      });
      const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
      await expect(service.aoConfirmar("t1", "r1")).resolves.toBeUndefined();
      expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["confirmacao"]);
      expect(nLembretes(fila)).toBe(1);
      expect(erro).toHaveBeenCalledWith(expect.stringContaining("aviso de nova reserva"));
      erro.mockRestore();
    });

    it("aoCancelarPeloCliente com o aviso de nova reserva AINDA ESPERANDO ⇒ remove-o e NÃO avisa (ciclo cortado)", async () => {
      const { fila, service } = montar([1440], "2026-07-02T12:00:00.000Z");
      await service.aoConfirmar("t1", "r1");
      await service.aoCancelarPeloCliente("t1", "r1");
      expect(fila.agendados.has("aviso-nova-r1")).toBe(false);
      expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["confirmacao", "cancelamento"]);
    });

    it("aoCancelarPeloCliente com o aviso de nova reserva JÁ CONCLUÍDO (retido pela fila) ⇒ avisa o cancelamento", async () => {
      const { fila, service } = montar([1440], "2026-07-02T12:00:00.000Z");
      await service.aoConfirmar("t1", "r1");
      fila.concluir("aviso-nova-r1");
      await service.aoCancelarPeloCliente("t1", "r1");
      expect(fila.enfileirados.map((e) => e.job)).toEqual([
        { tenantId: "t1", reservaId: "r1", tipo: "confirmacao" },
        { tenantId: "t1", reservaId: "r1", tipo: "cancelamento" },
        { tenantId: "t1", reservaId: "r1", tipo: "aviso_cancelamento_cliente" }
      ]);
    });

    it("aoCancelarPeloCliente sem aviso pendente (ex.: reserva antiga) ⇒ avisa; e cancela os lembretes como o aoCancelar", async () => {
      const { fila, service } = montar([1440, 120, 60], "2026-07-02T12:00:00.000Z");
      await service.aoCancelarPeloCliente("t1", "r1");
      expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["cancelamento", "aviso_cancelamento_cliente"]);
      expect(fila.removidos).toEqual(
        expect.arrayContaining(["lembrete:r1:0", "lembrete:r1:1", "lembrete:r1:2"])
      );
    });

    it("aoCancelarPeloCliente: remover lembretes que LANÇA não impede o aviso", async () => {
      const { fila, service } = montar([1440], "2026-07-02T12:00:00.000Z");
      vi.spyOn(fila, "remover").mockRejectedValue(new Error("redis caiu"));
      await expect(service.aoCancelarPeloCliente("t1", "r1")).rejects.toThrow("redis caiu");
      expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["cancelamento", "aviso_cancelamento_cliente"]);
    });

    it("aoCancelar (o do PAINEL) não avisa o dono", async () => {
      const { fila, service } = montar([1440], "2026-07-02T12:00:00.000Z");
      await service.aoCancelar("t1", "r1");
      expect(fila.enfileirados.map((e) => e.job.tipo)).toEqual(["cancelamento"]);
    });
  });
});

// ---------------------------------------------------------------------------
// ProcessarNotificacaoService — entitlement, throttle, envio (canal fake)
// ---------------------------------------------------------------------------
describe("ProcessarNotificacaoService (0006)", () => {
  const JOB = { tenantId: "t1", reservaId: "r1", tipo: "confirmacao" as const };
  const conteudo = { assunto: "a", texto: "t", html: "<p>t</p>" };

  const DIA_MS = 24 * 60 * 60 * 1000;

  /**
   * 0038: o render devolve a situação do atendimento. Padrão: confirmado, daqui a uma semana — relativo ao relógio REAL,
   * porque a montagem usa o relógio real (os testes da carve-out medem `fimDoAcesso` a partir de `Date.now()`).
   */
  function atendimentoFuturo() {
    return {
      status: "confirmada" as const,
      primeiroInicio: new Date(Date.now() + 7 * DIA_MS),
      ultimoFim: new Date(Date.now() + 7 * DIA_MS + 60 * 60_000)
    };
  }

  /** Render de cliente que envia (CR2 da 0038: todo mock avulso do render passa por aqui). */
  function renderOk(destino: string | null = "vitima@x.com", atendimento: unknown = atendimentoFuturo()) {
    return { destino, conteudo, atendimento };
  }

  function montar(over: {
    /** Situação da assinatura devolvida por `EntitlementsService.situacao`. */
    situacao?: unknown;
    situacaoErro?: () => Promise<never>;
    tenantAtivo?: boolean;
    render?: unknown;
    canalErro?: boolean;
    /** 0032: desfecho do renderizador do aviso ao dono. */
    renderAviso?: unknown;
    contadores?: HoldStoreMemoria;
    /** 0038: relógio do worker (padrão: o real). */
    agora?: Date;
  } = {}) {
    const entitlements = {
      situacao: vi
        .fn()
        .mockImplementation(
          over.situacaoErro ??
            (() =>
              Promise.resolve(
                over.situacao === undefined
                  ? { status: "trial", estado: "em_teste", liberado: true, fimDoAcesso: null, planoKey: "premium" }
                  : over.situacao
              ))
        )
    };
    const tenantAtivo = { execute: vi.fn().mockResolvedValue(over.tenantAtivo ?? true) };
    const contadores = over.contadores ?? new HoldStoreMemoria();
    const render = {
      execute: vi
        .fn()
        .mockResolvedValue(
          over.render === undefined ? renderOk() : over.render
        )
    };
    const renderAviso = {
      execute: vi
        .fn()
        .mockResolvedValue(
          over.renderAviso === undefined ? { destino: "dono@salao.com", conteudo } : over.renderAviso
        ),
      pausa: vi.fn().mockResolvedValue({
        destino: "dono@salao.com",
        conteudo: { assunto: "pausa", texto: "p", html: "<p>p</p>" }
      })
    };
    const canal = {
      tipo: "email" as const,
      enviar: over.canalErro
        ? vi.fn().mockRejectedValue(new Error("smtp caiu"))
        : vi.fn().mockResolvedValue(undefined)
    };
    const service = new ProcessarNotificacaoService(
      entitlements as Any,
      tenantAtivo as Any,
      contadores,
      render as Any,
      canal as Any,
      renderAviso as Any,
      { agora: () => over.agora ?? new Date() }
    );
    return { service, entitlements, tenantAtivo, canal, render, renderAviso, contadores };
  }

  it("envia quando a assinatura está valendo e há destino", async () => {
    const { service, canal } = montar();
    await expect(service.execute(JOB)).resolves.toBe("enviada");
    expect(canal.enviar).toHaveBeenCalledWith("vitima@x.com", conteudo);
  });

  /**
   * 0004 — CARVE-OUT. Antes desta spec, assinatura vencida descartava o job: quem tinha
   * marcado para semana que vem simplesmente não recebia o lembrete, e levava a culpa o
   * lojista. A reserva JÁ existe e quem a marcou foi o consumidor-final, que não tem nada a
   * ver com o pagamento — então o compromisso é honrado.
   */
  it("CARVE-OUT: assinatura vencida ainda ENVIA (compromisso já assumido)", async () => {
    const { service, canal } = montar({
      situacao: {
        status: "trial",
        estado: "vencida",
        liberado: false,
        fimDoAcesso: new Date(Date.now() - 10 * DIA_MS)
      }
    });
    await expect(service.execute(JOB)).resolves.toBe("enviada");
    expect(canal.enviar).toHaveBeenCalled();
  });

  /**
   * O outro lado da carve-out, e o que impede que ela vire infraestrutura grátis eterna:
   * o horizonte da agenda tem teto de 365 dias (0019), MAIOR que estes 90 — então é este limite
   * que corta a cauda, e sem ele um tenant nos custearia e-mail por até um ano.
   */
  it("CARVE-OUT: passados os 90 dias, descarta (é o teto que limita a cauda)", async () => {
    const { service, canal } = montar({
      situacao: {
        status: "trial",
        estado: "vencida",
        liberado: false,
        fimDoAcesso: new Date(Date.now() - 91 * DIA_MS)
      }
    });
    await expect(service.execute(JOB)).resolves.toBe("carve_out_expirada");
    expect(canal.enviar).not.toHaveBeenCalled();
  });

  /**
   * Suspensão é freio de ABUSO da plataforma, não questão de cobrança — por isso corta na
   * hora, sem carve-out nenhuma, mesmo com a assinatura em dia.
   */
  it("TENANT SUSPENSO: descarta na hora, mesmo com assinatura valendo", async () => {
    const { service, canal, entitlements } = montar({ tenantAtivo: false });
    await expect(service.execute(JOB)).resolves.toBe("tenant_suspenso");
    expect(canal.enviar).not.toHaveBeenCalled();
    // Corta ANTES de sequer olhar a assinatura: a precedência é do freio da plataforma.
    expect(entitlements.situacao).not.toHaveBeenCalled();
  });

  it("erro de INFRA ao ler a assinatura → propaga (BullMQ re-tenta)", async () => {
    const { service } = montar({ situacaoErro: () => Promise.reject(new Error("db fora")) });
    await expect(service.execute(JOB)).rejects.toThrow("db fora");
  });

  it("reserva ausente (render null) → descarta", async () => {
    const { service, canal } = montar({ render: null });
    await expect(service.execute(JOB)).resolves.toBe("reserva_ausente");
    expect(canal.enviar).not.toHaveBeenCalled();
  });

  it("sem e-mail no destino → descarta", async () => {
    const { service, canal } = montar({ render: renderOk(null) });
    await expect(service.execute(JOB)).resolves.toBe("sem_destino");
    expect(canal.enviar).not.toHaveBeenCalled();
  });

  it("SUPERFÍCIE: acima do teto por destino na janela → throttle (anti e-mail-bombing)", async () => {
    const { service, canal } = montar();
    const limite = env.NOTIF_DESTINO_LIMITE;
    const resultados: string[] = [];
    for (let i = 0; i < limite + 1; i++) resultados.push(await service.execute(JOB));
    // Os `limite` primeiros enviam; o seguinte é barrado.
    expect(resultados.slice(0, limite).every((r) => r === "enviada")).toBe(true);
    expect(resultados[limite]).toBe("throttle");
    expect(canal.enviar).toHaveBeenCalledTimes(limite);
  });

  /**
   * 0016 — com o e-mail agora OBRIGATÓRIO (`ConfirmarReservaInput`), toda confirmação passa a
   * gerar envio para o endereço que o anônimo digitou. O vetor de e-mail-bombing já existia (o
   * campo era opcional, mas aceito) e a defesa é o teto POR DESTINO, que é deliberadamente
   * GLOBAL — não por tenant. Este teste trava isso: um abusador não escapa do teto trocando de
   * estabelecimento. Cada `t?` fica MUITO abaixo do `NOTIF_TENANT_LIMITE` (200), então quem
   * barra aqui só pode ser o contador de destino.
   */
  it("SUPERFÍCIE: o teto por destino vale ENTRE TENANTS (0016 — não dá para escapar trocando de tenant)", async () => {
    const { service, canal } = montar();
    const limite = env.NOTIF_DESTINO_LIMITE;
    const resultados: string[] = [];

    // Distribui as tentativas por tenants diferentes, sempre para a MESMA vítima.
    for (let i = 0; i < limite + 1; i++) {
      resultados.push(await service.execute({ ...JOB, tenantId: `t${i}` }));
    }

    expect(resultados.slice(0, limite).every((r) => r === "enviada")).toBe(true);
    expect(resultados[limite]).toBe("throttle");
    expect(canal.enviar).toHaveBeenCalledTimes(limite);
  });

  /**
   * 0020 (O1 do guard): a chave do teto é o destino NORMALIZADO. Variar maiúsculas e espaços é
   * a mesma caixa de entrada — sem a normalização, cada variação ganhava um teto novo.
   */
  it("SUPERFÍCIE: o teto por destino não se contorna variando a caixa do e-mail (0020)", async () => {
    const { service, canal, render } = montar();
    const limite = env.NOTIF_DESTINO_LIMITE;
    const variacoes = ["vitima@x.com", "VITIMA@x.com", "Vitima@X.Com", " vitima@x.com "];
    let i = 0;
    render.execute.mockImplementation(() =>
      Promise.resolve(renderOk(variacoes[i++ % variacoes.length]))
    );

    const resultados: string[] = [];
    for (let n = 0; n < limite + 1; n++) resultados.push(await service.execute(JOB));

    expect(resultados[limite]).toBe("throttle");
    expect(canal.enviar).toHaveBeenCalledTimes(limite);
    // O envio vai para o endereço como foi gravado — só a CHAVE do contador é normalizada.
    expect(canal.enviar.mock.calls[1]![0]).toBe("VITIMA@x.com");
  });

  it("erro do canal ao enviar → propaga para o BullMQ re-tentar", async () => {
    const { service } = montar({ canalErro: true });
    await expect(service.execute(JOB)).rejects.toThrow("smtp caiu");
  });

  // -------------------------------------------------------------------------
  // 0032 — aviso ao estabelecimento
  // -------------------------------------------------------------------------
  describe("descarte no envio (0038, #214, #129)", () => {
    // Atendimento das 14:00 às 15:00 de 10/10; o relógio do worker é fixo em cada caso.
    const INICIO = new Date("2026-10-10T14:00:00.000Z");
    const FIM = new Date("2026-10-10T15:00:00.000Z");
    const ANTES = new Date("2026-10-10T12:00:00.000Z");
    const DURANTE = new Date("2026-10-10T14:30:00.000Z");
    const DEPOIS = new Date("2026-10-11T09:00:00.000Z");
    const atendimento = (status = "confirmada") => ({ status, primeiroInicio: INICIO, ultimoFim: FIM });
    const LEMBRETE = { tenantId: "t1", reservaId: "r1", tipo: "lembrete" as const };

    it("lembrete com o atendimento já começado ⇒ atendimento_passou: sem canal, sem marca, sem teto, sem lançar", async () => {
      const contadores = new HoldStoreMemoria();
      const segurar = vi.spyOn(contadores, "tentarSegurar");
      const { service, canal } = montar({ contadores, agora: DEPOIS, render: renderOk("vitima@x.com", atendimento()) });

      await expect(service.execute(LEMBRETE, { id: "lembrete:r1:0", criadoEm: 1 })).resolves.toBe("atendimento_passou");

      expect(canal.enviar).not.toHaveBeenCalled();
      expect(segurar).not.toHaveBeenCalled(); // G3: nenhuma marca "já enviado"
      // Os contadores não viram nada: o próximo INCR é o primeiro.
      expect(await contadores.incrementarPorIp("notif:destino:vitima@x.com", 60_000)).toBe(1);
      expect(await contadores.incrementarPorIp("notif:tenant:t1", 60_000)).toBe(1);
    });

    it("o mesmo lembrete antes do horário ⇒ enviada (a marca e os tetos seguem como antes)", async () => {
      const contadores = new HoldStoreMemoria();
      const segurar = vi.spyOn(contadores, "tentarSegurar");
      const { service, canal } = montar({ contadores, agora: ANTES, render: renderOk("vitima@x.com", atendimento()) });

      await expect(service.execute(LEMBRETE, { id: "lembrete:r1:0", criadoEm: 1 })).resolves.toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(1);
      expect(segurar).toHaveBeenCalledTimes(1);
    });

    it("lembrete no instante do início ⇒ atendimento_passou", async () => {
      const { service } = montar({ agora: INICIO, render: renderOk("vitima@x.com", atendimento()) });
      expect(await service.execute(LEMBRETE)).toBe("atendimento_passou");
    });

    it("reagendamento de reserva CANCELADA ⇒ reserva_nao_confirmada (#129)", async () => {
      const { service, canal } = montar({ agora: ANTES, render: renderOk("vitima@x.com", atendimento("cancelada")) });
      expect(await service.execute({ ...LEMBRETE, tipo: "reagendamento" })).toBe("reserva_nao_confirmada");
      expect(canal.enviar).not.toHaveBeenCalled();
    });

    it("lembrete de reserva cancelada (o aoCancelar não removeu) ⇒ reserva_nao_confirmada", async () => {
      const { service, canal } = montar({ agora: ANTES, render: renderOk("vitima@x.com", atendimento("cancelada")) });
      expect(await service.execute(LEMBRETE)).toBe("reserva_nao_confirmada");
      expect(canal.enviar).not.toHaveBeenCalled();
    });

    it("confirmação com o atendimento EM ANDAMENTO ⇒ enviada (confirmação de última hora, CR3)", async () => {
      const { service, canal } = montar({ agora: DURANTE, render: renderOk("vitima@x.com", atendimento()) });
      expect(await service.execute(JOB)).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(1);
    });

    it("confirmação e cancelamento com o atendimento TERMINADO ⇒ atendimento_passou", async () => {
      const a = montar({ agora: DEPOIS, render: renderOk("vitima@x.com", atendimento()) });
      expect(await a.service.execute(JOB)).toBe("atendimento_passou");
      const b = montar({ agora: DEPOIS, render: renderOk("vitima@x.com", atendimento("cancelada")) });
      expect(await b.service.execute({ ...JOB, tipo: "cancelamento" })).toBe("atendimento_passou");
      expect(a.canal.enviar).not.toHaveBeenCalled();
      expect(b.canal.enviar).not.toHaveBeenCalled();
    });

    it("reembolso com o atendimento terminado e a reserva cancelada ⇒ enviada (dinheiro devolvido sempre avisa)", async () => {
      const { service, canal } = montar({ agora: DEPOIS, render: renderOk("vitima@x.com", atendimento("cancelada")) });
      expect(await service.execute({ ...JOB, tipo: "reembolso", sessaoId: "s1" })).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(1);
    });

    it("reembolso de um pagamento anonimizado (0046: e-mail \"\") ⇒ sem_destino, nada enviado", async () => {
      const { service, canal } = montar({ agora: DEPOIS, render: renderOk("", atendimento("cancelada")) });
      expect(await service.execute({ ...JOB, tipo: "reembolso", sessaoId: "s1" })).toBe("sem_destino");
      expect(canal.enviar).not.toHaveBeenCalled();
    });

    it("aviso ao dono não passa pelo descarte: o render do cliente nem é chamado (D3)", async () => {
      const { service, render } = montar({ agora: DEPOIS });
      expect(await service.execute({ ...JOB, tipo: "aviso_nova_reserva" })).toBe("enviada");
      expect(render.execute).not.toHaveBeenCalled();
    });

    it("ORDEM DOS PORTÕES: carve-out expirada vence antes do descarte (o render nem é chamado)", async () => {
      const { service, render } = montar({
        agora: DEPOIS,
        render: renderOk("vitima@x.com", atendimento()),
        situacao: { status: "trial", estado: "vencida", liberado: false, fimDoAcesso: new Date(DEPOIS.getTime() - 91 * DIA_MS) }
      });
      expect(await service.execute(LEMBRETE)).toBe("carve_out_expirada");
      expect(render.execute).not.toHaveBeenCalled();
    });

    it("o relógio do worker é o da carve-out: dentro dos 90 dias contados do MESMO agora, segue para o descarte", async () => {
      const { service } = montar({
        agora: DEPOIS,
        render: renderOk("vitima@x.com", atendimento()),
        situacao: { status: "trial", estado: "vencida", liberado: false, fimDoAcesso: new Date(DEPOIS.getTime() - 89 * DIA_MS) }
      });
      // agendamento/0054: na carve-out o LEMBRETE nunca sai (é recurso de plano); a confirmação segue a carve-out, e é
      // ela que mostra o relógio comum (DEPOIS já passou do fim do atendimento).
      expect(await service.execute({ ...LEMBRETE, tipo: "confirmacao" })).toBe("atendimento_passou");
    });
  });

  describe("aviso ao estabelecimento (0032)", () => {
    const AVISO = { tenantId: "t1", reservaId: "r1", tipo: "aviso_nova_reserva" as const };
    const VENCIDA_NA_CARVE_OUT = {
      status: "vencida",
      estado: "vencida",
      liberado: false,
      fimDoAcesso: new Date(Date.now() - 10 * DIA_MS)
    };

    it("envia ao DONO quando a assinatura está liberada", async () => {
      const { service, canal, render, renderAviso } = montar();
      expect(await service.execute(AVISO)).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledWith("dono@salao.com", conteudo);
      expect(renderAviso.execute).toHaveBeenCalledWith({ tenantId: "t1", reservaId: "r1", tipo: "aviso_nova_reserva" });
      expect(render.execute).not.toHaveBeenCalled();
    });

    it("ENTITLEMENT ESTRITO: vencida DENTRO da carve-out ⇒ aviso descarta; o e-mail do CLIENTE ainda envia", async () => {
      const aviso = montar({ situacao: VENCIDA_NA_CARVE_OUT });
      expect(await aviso.service.execute(AVISO)).toBe("sem_entitlement");
      expect(aviso.renderAviso.execute).not.toHaveBeenCalled();
      expect(aviso.canal.enviar).not.toHaveBeenCalled();

      const cliente = montar({ situacao: VENCIDA_NA_CARVE_OUT });
      expect(await cliente.service.execute(JOB)).toBe("enviada");
    });

    it("ENTITLEMENT ESTRITO: sem assinatura nenhuma (`situacao` nula) ⇒ aviso descarta", async () => {
      const { service, canal } = montar({ situacao: null });
      expect(await service.execute(AVISO)).toBe("sem_entitlement");
      expect(canal.enviar).not.toHaveBeenCalled();
    });

    it("TENANT SUSPENSO ⇒ nada sai", async () => {
      const { service, canal } = montar({ tenantAtivo: false });
      expect(await service.execute(AVISO)).toBe("tenant_suspenso");
      expect(canal.enviar).not.toHaveBeenCalled();
    });

    it.each([
      ["desligado", "aviso_desligado"],
      ["reserva_cancelada", "reserva_cancelada"],
      [null, "reserva_ausente"]
    ])("render %s ⇒ %s, sem marca e sem contador", async (render, esperado) => {
      const contadores = new HoldStoreMemoria();
      const { service, canal } = montar({ renderAviso: render, contadores });
      expect(await service.execute(AVISO, { id: "9", criadoEm: 1 })).toBe(esperado);
      expect(canal.enviar).not.toHaveBeenCalled();
      expect(await contadores.dono("notif:enviado:9:1")).toBeNull();
      expect(await contadores.incrementarPorIp("notif:aviso:tenant:t1", 60_000)).toBe(1);
    });

    it("tenant sem dono ⇒ sem_destino", async () => {
      const { service } = montar({ renderAviso: { destino: null, conteudo } });
      expect(await service.execute(AVISO)).toBe("sem_destino");
    });

    it("TETOS SEPARADOS: o aviso não conta em notif:destino/notif:tenant; o cliente não conta em notif:aviso", async () => {
      const contadores = new HoldStoreMemoria();
      const { service } = montar({ contadores, render: renderOk("dono@salao.com") });
      await service.execute(AVISO);
      await service.execute(JOB);
      // Cada contador viu exatamente um envio (o próximo INCR dá 2).
      expect(await contadores.incrementarPorIp("notif:aviso:tenant:t1", 60_000)).toBe(2);
      expect(await contadores.incrementarPorIp("notif:destino:dono@salao.com", 60_000)).toBe(2);
      expect(await contadores.incrementarPorIp("notif:tenant:t1", 60_000)).toBe(2);
    });

    it("TETOS SEPARADOS: o teto do CLIENTE estourado não corta o aviso, e o do aviso não corta o cliente", async () => {
      const contadores = new HoldStoreMemoria();
      for (let i = 0; i < env.NOTIF_TENANT_LIMITE; i++) await contadores.incrementarPorIp("notif:tenant:t1", 60_000);
      const a = montar({ contadores });
      expect(await a.service.execute(AVISO)).toBe("enviada");

      const contadores2 = new HoldStoreMemoria();
      for (let i = 0; i < env.NOTIF_AVISO_TENANT_LIMITE; i++)
        await contadores2.incrementarPorIp("notif:aviso:tenant:t1", 60_000);
      const b = montar({ contadores: contadores2 });
      expect(await b.service.execute(JOB)).toBe("enviada");
    });

    it("TETO DO TENANT: o aviso acima do limite ⇒ throttle e UM e-mail de pausa por janela (com log)", async () => {
      const contadores = new HoldStoreMemoria();
      const { service, canal, renderAviso } = montar({ contadores });
      const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      for (let i = 0; i < env.NOTIF_AVISO_TENANT_LIMITE; i++) {
        expect(await service.execute(AVISO)).toBe("enviada");
      }
      expect(await service.execute(AVISO)).toBe("throttle");
      expect(await service.execute(AVISO)).toBe("throttle");
      expect(renderAviso.pausa).toHaveBeenCalledTimes(1);
      expect(renderAviso.pausa).toHaveBeenCalledWith("t1", expect.any(Date));
      const pausas = canal.enviar.mock.calls.filter((c) => c[1].assunto === "pausa");
      expect(pausas).toHaveLength(1);
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining("[notificacao:aviso-pausa] tenant=t1"));
      aviso.mockRestore();
    });

    it("TETO GLOBAL: o aviso barrado pelo teto do TENANT não conta no global", async () => {
      const contadores = new HoldStoreMemoria();
      for (let i = 0; i < env.NOTIF_AVISO_TENANT_LIMITE; i++)
        await contadores.incrementarPorIp("notif:aviso:tenant:t1", 60_000);
      const { service } = montar({ contadores });
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(await service.execute(AVISO)).toBe("throttle");
      expect(await contadores.incrementarPorIp("notif:aviso:global", 60_000)).toBe(1);
      vi.mocked(console.warn).mockRestore();
    });

    it("TETO GLOBAL: os 10 primeiros avisos do tenant não contam; com o global estourado, eles ainda passam", async () => {
      const contadores = new HoldStoreMemoria();
      for (let i = 0; i < env.NOTIF_AVISO_GLOBAL_LIMITE; i++) await contadores.incrementarPorIp("notif:aviso:global", 60_000);
      const { service } = montar({ contadores });
      const aviso = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      for (let i = 0; i < 10; i++) expect(await service.execute(AVISO)).toBe("enviada");
      // O 11º conta no global, que já estourou.
      expect(await service.execute(AVISO)).toBe("throttle");
      expect(aviso).toHaveBeenCalledWith(expect.stringContaining("[notificacao:aviso-global]"));
      aviso.mockRestore();
    });
  });

  // -------------------------------------------------------------------------
  // 0032 / #157 — envio idempotente por execução de job (todos os tipos)
  // -------------------------------------------------------------------------
  describe("envio idempotente por job (#157)", () => {
    it("reprocessamento (mesmo id + criadoEm) ⇒ ja_enviada; canal e contadores uma vez", async () => {
      const contadores = new HoldStoreMemoria();
      const { service, canal } = montar({ contadores });
      expect(await service.execute(JOB, { id: "7", criadoEm: 1000 })).toBe("enviada");
      expect(await service.execute(JOB, { id: "7", criadoEm: 1000 })).toBe("ja_enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(1);
      expect(await contadores.incrementarPorIp("notif:destino:vitima@x.com", 60_000)).toBe(2);
    });

    it("vale também para o aviso ao dono", async () => {
      const { service, canal } = montar();
      const avisoJob = { tenantId: "t1", reservaId: "r1", tipo: "aviso_cancelamento_cliente" as const };
      expect(await service.execute(avisoJob, { id: "8", criadoEm: 1 })).toBe("enviada");
      expect(await service.execute(avisoJob, { id: "8", criadoEm: 1 })).toBe("ja_enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(1);
    });

    it("erro do CANAL ⇒ marca liberada; a retentativa envia", async () => {
      const contadores = new HoldStoreMemoria();
      const { service, canal } = montar({ contadores });
      canal.enviar.mockRejectedValueOnce(new Error("smtp caiu"));
      await expect(service.execute(JOB, { id: "7", criadoEm: 1 })).rejects.toThrow("smtp caiu");
      expect(await service.execute(JOB, { id: "7", criadoEm: 1 })).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(2);
    });

    it("erro do CONTADOR do teto ⇒ marca liberada; a retentativa envia (não perde o e-mail)", async () => {
      const contadores = new HoldStoreMemoria();
      const { service, canal } = montar({ contadores });
      const original = contadores.incrementarPorIp.bind(contadores);
      const espiao = vi
        .spyOn(contadores, "incrementarPorIp")
        .mockRejectedValueOnce(new Error("redis caiu"))
        .mockImplementation(original);
      await expect(service.execute(JOB, { id: "7", criadoEm: 1 })).rejects.toThrow("redis caiu");
      expect(await service.execute(JOB, { id: "7", criadoEm: 1 })).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(1);
      espiao.mockRestore();
    });

    it("mesmo jobId com criadoEm DIFERENTE (lembrete recriado após reagendar) ⇒ envia", async () => {
      const { service, canal } = montar();
      const lembrete = { tenantId: "t1", reservaId: "r1", tipo: "lembrete" as const };
      expect(await service.execute(lembrete, { id: "lembrete:r1:0", criadoEm: 1 })).toBe("enviada");
      expect(await service.execute(lembrete, { id: "lembrete:r1:0", criadoEm: 2 })).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(2);
    });

    it("job DESCARTADO não marca: a mesma execução, depois liberada, envia", async () => {
      const contadores = new HoldStoreMemoria();
      const descartado = montar({ contadores, render: null });
      expect(await descartado.service.execute(JOB, { id: "7", criadoEm: 1 })).toBe("reserva_ausente");
      const ok = montar({ contadores });
      expect(await ok.service.execute(JOB, { id: "7", criadoEm: 1 })).toBe("enviada");
    });

    it("throttle MANTÉM a marca (o job termina sem retentativa)", async () => {
      const contadores = new HoldStoreMemoria();
      for (let i = 0; i < env.NOTIF_DESTINO_LIMITE; i++)
        await contadores.incrementarPorIp("notif:destino:vitima@x.com", 60_000);
      const { service } = montar({ contadores });
      vi.spyOn(console, "warn").mockImplementation(() => undefined);
      expect(await service.execute(JOB, { id: "7", criadoEm: 1 })).toBe("throttle");
      expect(await service.execute(JOB, { id: "7", criadoEm: 1 })).toBe("ja_enviada");
      vi.mocked(console.warn).mockRestore();
    });

    it("sem meta (id) ⇒ envia sem marcar (compatível)", async () => {
      const { service, canal } = montar();
      expect(await service.execute(JOB)).toBe("enviada");
      expect(await service.execute(JOB)).toBe("enviada");
      expect(canal.enviar).toHaveBeenCalledTimes(2);
    });
  });

  /**
   * agendamento/0054 — o LEMBRETE é recurso do Premium (guarda e pausa). Conferido no envio: os jobs seguem programados
   * para toda reserva, e quem assina o Premium depois passa a ter os lembretes das reservas que já existiam.
   */
  describe("lembrete só no Premium (agendamento/0054)", () => {
    const LEMBRETE = { tenantId: "t1", reservaId: "r1", tipo: "lembrete" as const };
    const sit = (estado: string, planoKey: string, extra: Record<string, unknown> = {}) => ({
      status: estado === "em_teste" ? "trial" : "ativa",
      estado,
      planoKey,
      liberado: ["ativa", "em_teste", "em_graca"].includes(estado),
      fimDoAcesso: null,
      ...extra
    });

    it.each([
      ["teste (Básico)", sit("em_teste", "basico")],
      ["Básico pago", sit("ativa", "basico")],
      ["Standard", sit("ativa", "standard")]
    ])("%s ⇒ fora_do_plano: não renderiza, não envia, não marca, não gasta teto", async (_n, situacao) => {
      const contadores = new HoldStoreMemoria();
      const { service, canal, render } = montar({ situacao, contadores });
      expect(await service.execute(LEMBRETE, { id: "lembrete:r1:0", criadoEm: 1 })).toBe("fora_do_plano");
      expect(render.execute).not.toHaveBeenCalled();
      expect(canal.enviar).not.toHaveBeenCalled();
      // Sem teto gasto: os contadores começam do zero.
      expect(await contadores.incrementarPorIp("notif:destino:vitima@x.com", 60_000)).toBe(1);
      expect(await contadores.incrementarPorIp("notif:tenant:t1", 60_000)).toBe(1);
      // Sem marca: o mesmo job, já com o Premium, envia (volta ao assinar).
      const premium = montar({ situacao: sit("ativa", "premium"), contadores });
      expect(await premium.service.execute(LEMBRETE, { id: "lembrete:r1:0", criadoEm: 1 })).toBe("enviada");
    });

    it("sem assinatura (situação nula) ⇒ fora_do_plano", async () => {
      const { service, canal } = montar({ situacao: null });
      expect(await service.execute(LEMBRETE)).toBe("fora_do_plano");
      expect(canal.enviar).not.toHaveBeenCalled();
    });

    it("Premium (inclusive na graça) ⇒ envia como antes", async () => {
      for (const s of [sit("ativa", "premium"), sit("em_graca", "premium")]) {
        const { service, canal } = montar({ situacao: s });
        expect(await service.execute(LEMBRETE)).toBe("enviada");
        expect(canal.enviar).toHaveBeenCalledTimes(1);
      }
    });

    it("Premium VENCIDO na carve-out: o lembrete não sai, a confirmação sim (carve-out não concede plano)", async () => {
      const vencida = sit("vencida", "premium", { status: "ativa", fimDoAcesso: new Date(Date.now() - 10 * DIA_MS) });
      const lembrete = montar({ situacao: vencida });
      expect(await lembrete.service.execute(LEMBRETE)).toBe("fora_do_plano");
      const confirmacao = montar({ situacao: vencida });
      expect(await confirmacao.service.execute(JOB)).toBe("enviada");
    });

    it.each(["confirmacao", "reagendamento", "cancelamento"] as const)(
      "%s no Básico ⇒ envia (só o lembrete depende de plano)",
      async (tipo) => {
        const { service } = montar({ situacao: sit("em_teste", "basico") });
        expect(await service.execute({ tenantId: "t1", reservaId: "r1", tipo })).toBe("enviada");
      }
    );
  });
});

// ---------------------------------------------------------------------------
// RenderizarNotificacaoService — isolamento por tenant + conteúdo PT-BR
// ---------------------------------------------------------------------------
describe("RenderizarNotificacaoService (0006)", () => {
  const obterConfig = { execute: vi.fn().mockResolvedValue({ timezone: "America/Sao_Paulo" }) };
  // Personalização (0015). Mock COMPARTILHADO pelo describe → precisa de reset no `beforeEach`,
  // senão um teste que sobrescreve a cor vaza para os seguintes (falha ordem-dependente).
  const obterPersonalizacao = { execute: vi.fn() };
  const PERSONALIZACAO_PADRAO = { corPrimaria: COR_PRIMARIA_PADRAO, logoUrl: null };

  function prismaComReserva() {
    return {
      reserva: {
        findFirst: vi.fn().mockResolvedValue({
          id: "r1",
          tenantId: "t1",
          status: "confirmada",
          consumidorNome: "João",
          consumidorTelefone: "+5511999998888",
          consumidorEmail: "joao@x.com",
          token: "tok123",
          itens: [
            {
              id: "i1",
              tenantId: "t1",
              reservaId: "r1",
              servicoId: "s1",
              profissionalId: "p1",
              inicio: new Date("2026-07-10T18:00:00.000Z"),
              fim: new Date("2026-07-10T19:00:00.000Z"),
              duracaoMin: 60,
              valorCentavos: 5000,
              ordem: 0
            }
          ]
        })
      },
      tenant: { findUnique: vi.fn().mockResolvedValue({ nome: "Salão X", slug: "salao-x" }) },
      servico: { findFirst: vi.fn().mockResolvedValue({ nome: "Corte" }) },
      profissional: { findFirst: vi.fn().mockResolvedValue({ nome: "Ana" }) }
    };
  }

  beforeEach(() => {
    obterConfig.execute.mockResolvedValue({ timezone: "America/Sao_Paulo" });
    obterPersonalizacao.execute.mockResolvedValue(PERSONALIZACAO_PADRAO);
  });

  /** Monta o service com os 3 mocks (o 3º é a personalização — 0015). */
  function montarRender(prisma: unknown) {
    return new RenderizarNotificacaoService(
      prisma as Any,
      obterConfig as Any,
      obterPersonalizacao as Any
    );
  }

  it("ISOLAMENTO: lê a reserva por { id, tenantId }; conteúdo traz estabelecimento, itens e link", async () => {
    const prisma = prismaComReserva();
    const service = montarRender(prisma);

    const out = await service.execute({ tenantId: "t1", reservaId: "r1", tipo: "confirmacao" });

    expect(prisma.reserva.findFirst).toHaveBeenCalledWith({
      where: { id: "r1", tenantId: "t1" },
      include: { itens: true }
    });
    expect(out?.destino).toBe("joao@x.com");
    expect(out?.conteudo.assunto).toContain("Salão X");
    expect(out?.conteudo.texto).toContain("Corte");
    expect(out?.conteudo.texto).toContain("Ana");
    // Link self-service no fuso/rota corretos.
    expect(out?.conteudo.texto).toContain("/salao-x/reserva/tok123");
  });

  describe("remetente com o nome do estabelecimento (core/0037, D5, #24)", () => {
    it.each(["confirmacao", "lembrete", "cancelamento", "reagendamento"] as const)(
      "%s: o conteúdo leva o nome do tenant para o 'De:'",
      async (tipo) => {
        const out = await montarRender(prismaComReserva()).execute({ tenantId: "t1", reservaId: "r1", tipo });
        expect(out?.conteudo.remetente).toBe("Salão X");
      }
    );

    it("nome com cara de endereço ⇒ sem remetente (o EMAIL_FROM de sempre)", async () => {
      const prisma = prismaComReserva();
      prisma.tenant.findUnique.mockResolvedValue({ nome: "pix-banco.com", slug: "salao-x" });
      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo: "confirmacao" });
      expect(out?.conteudo.remetente).toBeUndefined();
    });

    it("tenant sumido ⇒ sem remetente", async () => {
      const prisma = prismaComReserva();
      prisma.tenant.findUnique.mockResolvedValue(null);
      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo: "confirmacao" });
      expect(out?.conteudo.remetente).toBeUndefined();
    });
  });

  /**
   * 0021 (#85): nome e e-mail de destino são escolhidos pelo mesmo anônimo, no mesmo `POST`. Um
   * nome com URL virava phishing com o nosso remetente. Nada escrito por ele entra no e-mail.
   */
  it.each(["confirmacao", "lembrete", "cancelamento", "reagendamento"] as const)(
    "EXPOSIÇÃO MÍNIMA (%s): o nome do consumidor não entra no e-mail — saudação fixa",
    async (tipo) => {
      const prisma = prismaComReserva();
      const reserva = await prisma.reserva.findFirst();
      prisma.reserva.findFirst.mockResolvedValue({
        ...reserva,
        status: tipo === "cancelamento" ? "cancelada" : "confirmada",
        consumidorNome: "Clique em https://golpe.example"
      });

      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo });

      expect(out?.conteudo.texto.startsWith("Olá!\n")).toBe(true);
      for (const parte of [out?.conteudo.texto, out?.conteudo.html, out?.conteudo.assunto]) {
        expect(parte).not.toContain("golpe");
        expect(parte).not.toContain("Clique em");
      }
      expect(out?.conteudo.html).toContain("Olá!");
    }
  );

  // 0025: a escolha congelada entra na linha do item, em texto e HTML, nos quatro eventos.
  it.each(["confirmacao", "lembrete", "cancelamento", "reagendamento"] as const)(
    "ESCOLHAS (%s): a linha do item traz \"Corte (Cor: Loiro; Adicionais: A, B)\"",
    async (tipo) => {
      const prisma = prismaComReserva();
      const reserva = await prisma.reserva.findFirst();
      const o = (nome: string) => ({ nome, acrescimoCentavos: 0, acrescimoMin: 0 });
      prisma.reserva.findFirst.mockResolvedValue({
        ...reserva,
        status: tipo === "cancelamento" ? "cancelada" : "confirmada",
        itens: [
          {
            ...reserva.itens[0],
            escolhas: [
              { tipo: "Cor", opcoes: [o("Loiro")] },
              { tipo: "Adicionais", opcoes: [o("A"), o("B")] }
            ]
          }
        ]
      });

      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo });

      expect(out?.conteudo.texto).toContain("• Corte (Cor: Loiro; Adicionais: A, B) com Ana");
      expect(out?.conteudo.html).toContain("Corte (Cor: Loiro; Adicionais: A, B)");
    }
  );

  it("ESCOLHAS (0025, guard A-S4): nome gravado fora da aplicação com quebra de linha não chega ao e-mail", async () => {
    const prisma = prismaComReserva();
    const reserva = await prisma.reserva.findFirst();
    prisma.reserva.findFirst.mockResolvedValue({
      ...reserva,
      itens: [
        {
          ...reserva.itens[0],
          escolhas: [
            {
              tipo: "Cor\nClique em https://golpe.example",
              opcoes: [{ nome: "Loiro", acrescimoCentavos: 0, acrescimoMin: 0 }]
            }
          ]
        }
      ]
    });

    const out = await montarRender(prisma).execute({
      tenantId: "t1",
      reservaId: "r1",
      tipo: "confirmacao"
    });

    expect(out?.conteudo.texto).not.toContain("golpe");
    expect(out?.conteudo.texto).toContain("• Corte com Ana");
  });

  // 0025 (C15): a observação é texto do ANÔNIMO que escolhe o destino — fora do e-mail (#85).
  it.each(["confirmacao", "lembrete", "cancelamento", "reagendamento"] as const)(
    "OBSERVAÇÃO (%s): o texto do cliente NÃO entra no e-mail (texto e HTML)",
    async (tipo) => {
      const prisma = prismaComReserva();
      const reserva = await prisma.reserva.findFirst();
      prisma.reserva.findFirst.mockResolvedValue({
        ...reserva,
        status: tipo === "cancelamento" ? "cancelada" : "confirmada",
        itens: [
          {
            ...reserva.itens[0],
            escolhas: [
              {
                tipo: "Cor",
                opcoes: [
                  {
                    nome: "Colorido",
                    acrescimoCentavos: 0,
                    acrescimoMin: 0,
                    observacao: "acesse golpe.example"
                  }
                ]
              }
            ]
          }
        ]
      });

      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo });

      expect(out?.conteudo.texto).toContain("Corte (Cor: Colorido) com Ana");
      for (const parte of [out?.conteudo.texto, out?.conteudo.html, out?.conteudo.assunto]) {
        expect(parte).not.toContain("golpe");
      }
    }
  );

  it("ANTI-INJEÇÃO (0025): a escolha é escapada no HTML", async () => {
    const prisma = prismaComReserva();
    const reserva = await prisma.reserva.findFirst();
    prisma.reserva.findFirst.mockResolvedValue({
      ...reserva,
      itens: [
        {
          ...reserva.itens[0],
          escolhas: [
            { tipo: "Cor", opcoes: [{ nome: "<b>x</b>", acrescimoCentavos: 0, acrescimoMin: 0 }] }
          ]
        }
      ]
    });

    const out = await montarRender(prisma).execute({
      tenantId: "t1",
      reservaId: "r1",
      tipo: "confirmacao"
    });

    expect(out?.conteudo.html).not.toContain("<b>x</b>");
    expect(out?.conteudo.html).toContain("&lt;b&gt;x&lt;/b&gt;");
  });

  it("0038: devolve a situação do atendimento da MESMA leitura — status, menor início e maior fim dos itens", async () => {
    const prisma = prismaComReserva();
    const base = (await prisma.reserva.findFirst()) as Any;
    const item = base.itens[0];
    prisma.reserva.findFirst.mockResolvedValue({
      ...base,
      status: "cancelada",
      // Fora de ordem: o segundo item começa antes e termina depois do primeiro.
      itens: [
        { ...item, id: "i1", inicio: new Date("2026-07-10T18:00:00.000Z"), fim: new Date("2026-07-10T19:00:00.000Z") },
        { ...item, id: "i2", inicio: new Date("2026-07-10T16:00:00.000Z"), fim: new Date("2026-07-10T20:30:00.000Z") }
      ]
    });
    prisma.reserva.findFirst.mockClear();

    const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo: "lembrete" });

    expect(out?.atendimento).toEqual({
      status: "cancelada",
      primeiroInicio: new Date("2026-07-10T16:00:00.000Z"),
      ultimoFim: new Date("2026-07-10T20:30:00.000Z")
    });
    // G1: nenhuma leitura nova da reserva — a mesma única `findFirst({ id, tenantId })`.
    expect(prisma.reserva.findFirst).toHaveBeenCalledTimes(1);
    expect(prisma.reserva.findFirst).toHaveBeenCalledWith({ where: { id: "r1", tenantId: "t1" }, include: { itens: true } });
  });

  it("ISOLAMENTO: reserva de outro tenant (findFirst → null) → não renderiza nada", async () => {
    const prisma = prismaComReserva();
    prisma.reserva.findFirst.mockResolvedValue(null);
    const service = montarRender(prisma);

    const out = await service.execute({ tenantId: "t1", reservaId: "r1", tipo: "confirmacao" });
    expect(out).toBeNull();
  });

  it("cancelamento NÃO inclui link de remarcar/cancelar (evento terminal)", async () => {
    const prisma = prismaComReserva();
    const service = montarRender(prisma);
    const out = await service.execute({ tenantId: "t1", reservaId: "r1", tipo: "cancelamento" });
    expect(out?.conteudo.texto).not.toContain("/salao-x/reserva/");
  });

  // -------------------------------------------------------------------------
  // Identidade visual do e-mail (0015)
  // -------------------------------------------------------------------------
  describe("pagamento devolvido (0030, #136)", () => {
    function prismaComReembolso(sessao: Record<string, unknown> | null) {
      const prisma = prismaComReserva() as ReturnType<typeof prismaComReserva> & Record<string, unknown>;
      return Object.assign(prisma, {
        pagamentoReserva: {
          findFirst: vi.fn().mockResolvedValue({ id: "p1", consumidorEmail: "pagante@x.com" })
        },
        sessaoPagamento: { findFirst: vi.fn().mockResolvedValue(sessao) }
      });
    }
    const parcial = { meio: "cartao", totalCentavos: 10561, reembolsoValorCentavos: 10000, motivoReembolso: "cancelada_pelo_cliente" };

    it("destino = e-mail do PAGAMENTO; sessão amarrada ao pagamento daquela reserva, por tenant", async () => {
      const prisma = prismaComReembolso(parcial);
      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo: "reembolso", sessaoId: "s1" });

      expect(out?.destino).toBe("pagante@x.com");
      expect(prisma.pagamentoReserva.findFirst).toHaveBeenCalledWith({
        where: { reservaId: "r1", tenantId: "t1" },
        select: { id: true, consumidorEmail: true }
      });
      expect((prisma.sessaoPagamento.findFirst as ReturnType<typeof vi.fn>).mock.calls[0]![0].where).toEqual({
        id: "s1",
        tenantId: "t1",
        pagamentoId: "p1",
        status: "reembolsada"
      });
      expect(out?.conteudo.assunto).toBe("Pagamento devolvido — Salão X");
    });

    it("parcial do cliente: devolve o preço e diz que a taxa (R$ 5,61) não volta; sem link de 'remarcar'", async () => {
      const out = await montarRender(prismaComReembolso(parcial)).execute({
        tenantId: "t1",
        reservaId: "r1",
        tipo: "reembolso",
        sessaoId: "s1"
      });
      expect(out?.conteudo.texto).toContain("Devolvemos R$ 100,00 no seu cartão.");
      expect(out?.conteudo.texto).toContain("(R$ 5,61) não é devolvida");
      expect(out?.conteudo.texto).toContain("10 dias úteis");
      expect(out?.conteudo.texto).not.toContain("/reserva/tok123");
      expect(out?.conteudo.html).toContain("Devolvemos R$ 100,00");
    });

    it("E3 (horário indisponível, Pix): integral, explica que não confirmou, conta de origem", async () => {
      const out = await montarRender(
        prismaComReembolso({ meio: "pix", totalCentavos: 10222, reembolsoValorCentavos: null, motivoReembolso: "horario_indisponivel" })
      ).execute({ tenantId: "t1", reservaId: "r1", tipo: "reembolso", sessaoId: "s1" });
      expect(out?.conteudo.texto).toContain("Devolvemos R$ 102,22 para a conta de origem do Pix.");
      expect(out?.conteudo.texto).toContain("Não foi possível confirmar o seu horário");
    });

    it("0050 — cortesia: o valor uma vez só, o contexto, e o que ficou em reais", async () => {
      const out = await montarRender(
        prismaComReembolso({ meio: "cartao", totalCentavos: 10561, reembolsoValorCentavos: 5000, motivoReembolso: "cortesia" })
      ).execute({ tenantId: "t1", reservaId: "r1", tipo: "reembolso", sessaoId: "s1" });
      const texto = out?.conteudo.texto ?? "";
      expect(texto).toContain("Devolvemos R$ 50,00 no seu cartão.");
      expect(texto).toContain("O estabelecimento fez esta devolução por cortesia.");
      expect(texto).toContain("O restante (R$ 55,61) não é devolvido.");
      expect(texto.match(/R\$ 50,00/g)).toHaveLength(1);
      expect(texto).not.toContain("prazo");
    });

    it("sessão ausente (ou não reembolsada) ou sem sessaoId ⇒ null (descarta)", async () => {
      expect(
        await montarRender(prismaComReembolso(null)).execute({ tenantId: "t1", reservaId: "r1", tipo: "reembolso", sessaoId: "s1" })
      ).toBeNull();
      expect(
        await montarRender(prismaComReembolso(parcial)).execute({ tenantId: "t1", reservaId: "r1", tipo: "reembolso" })
      ).toBeNull();
    });

    it("EXPOSIÇÃO MÍNIMA: nada digitado pelo cliente entra no e-mail", async () => {
      const prisma = prismaComReembolso(parcial);
      const reserva = await prisma.reserva.findFirst();
      prisma.reserva.findFirst.mockResolvedValue({ ...reserva, consumidorNome: "Clique em https://golpe.example" });
      const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo: "reembolso", sessaoId: "s1" });
      for (const parte of [out?.conteudo.texto, out?.conteudo.html, out?.conteudo.assunto]) {
        expect(parte).not.toContain("golpe");
      }
    });

    it("reais(): aritmética inteira, sem Intl", () => {
      expect(reais(0)).toBe("R$ 0,00");
      expect(reais(561)).toBe("R$ 5,61");
      expect(reais(123456789)).toBe("R$ 1.234.567,89");
    });
  });

  describe("identidade visual (0015)", () => {
    /** Renderiza uma confirmação com a personalização informada e devolve o HTML. */
    async function htmlCom(personalizacao: { corPrimaria: string }, nomeTenant?: string) {
      const prisma = prismaComReserva();
      if (nomeTenant) {
        prisma.tenant.findUnique.mockResolvedValue({ nome: nomeTenant, slug: "salao-x" });
      }
      obterPersonalizacao.execute.mockResolvedValue({ ...personalizacao, logoUrl: null });
      const out = await montarRender(prisma).execute({
        tenantId: "t1",
        reservaId: "r1",
        tipo: "confirmacao"
      });
      return { html: out?.conteudo.html ?? "", conteudo: out?.conteudo, prisma };
    }

    it("aplica a COR DO TENANT na faixa e no botão; some o #6366F1 hardcoded", async () => {
      const { html } = await htmlCom({ corPrimaria: "#0EA5E9" });
      const minusculo = html.toLowerCase();

      // Faixa (bgcolor + background) e botão — 3 ocorrências da cor do tenant.
      expect(minusculo).toContain('bgcolor="#0ea5e9"');
      expect(minusculo).toContain("background:#0ea5e9");
      // Comparação case-insensitive: CorHex aceita a-f e o painel só normaliza na UI.
      expect(minusculo).not.toContain(COR_PRIMARIA_PADRAO.toLowerCase());
    });

    it("FALLBACK: tenant sem personalização usa a cor padrão aurea (e-mail nunca fica sem cor)", async () => {
      // `mapPersonalizacao(null)` devolve o padrão — aqui o mock já reflete isso.
      const { html } = await htmlCom({ corPrimaria: COR_PRIMARIA_PADRAO });
      expect(html.toLowerCase()).toContain(COR_PRIMARIA_PADRAO.toLowerCase());
      // Mesma cor de botão da 0006 ⇒ sem mudança de cor para quem nunca personalizou.
      expect(html.toLowerCase()).toContain(
        `background:${COR_PRIMARIA_PADRAO.toLowerCase()};color:${COR_TEXTO_CLARO.toLowerCase()}`
      );
    });

    it("SUPERFÍCIE: cor inválida no banco NÃO injeta CSS — cai no padrão", async () => {
      // A coluna é `String`: seed/migration/UPDATE manual podem gravar qualquer coisa.
      const veneno = "red;background:url(javascript:alert(1))";
      const { html } = await htmlCom({ corPrimaria: veneno });

      expect(html).not.toContain(veneno);
      expect(html).not.toContain("javascript:");
      expect(html).not.toContain("url(");
      expect(html.toLowerCase()).toContain(COR_PRIMARIA_PADRAO.toLowerCase());
    });

    it("CONTRASTE: cor clara ⇒ texto escuro; cor escura ⇒ texto claro", async () => {
      const claro = await htmlCom({ corPrimaria: "#FFD700" });
      expect(claro.html.toLowerCase()).toContain(`color:${COR_TEXTO_ESCURO.toLowerCase()}`);
      expect(claro.html.toLowerCase()).not.toContain(
        `background:#ffd700;color:${COR_TEXTO_CLARO.toLowerCase()}`
      );

      const escuro = await htmlCom({ corPrimaria: "#1E1B4B" });
      expect(escuro.html.toLowerCase()).toContain(
        `background:#1e1b4b;color:${COR_TEXTO_CLARO.toLowerCase()}`
      );
    });

    it("ISOLAMENTO: lê a personalização com o tenantId DO JOB", async () => {
      await htmlCom({ corPrimaria: "#0EA5E9" });
      expect(obterPersonalizacao.execute).toHaveBeenCalledWith({ tenantId: "t1" });
    });

    it("ISOLAMENTO: reserva ausente ⇒ nem consulta a personalização (guarda antes da leitura)", async () => {
      const prisma = prismaComReserva();
      prisma.reserva.findFirst.mockResolvedValue(null);
      obterPersonalizacao.execute.mockClear();

      const out = await montarRender(prisma).execute({
        tenantId: "t1",
        reservaId: "r1",
        tipo: "confirmacao"
      });

      expect(out).toBeNull();
      expect(obterPersonalizacao.execute).not.toHaveBeenCalled();
    });

    it("EXPOSIÇÃO MÍNIMA: o HTML não carrega dado interno do tenant", async () => {
      const { html } = await htmlCom({ corPrimaria: "#0EA5E9" });
      for (const interno of ["tenantId", "t1", "logoKey", "midiaPrefixo", "iconeFundoKey"]) {
        expect(html).not.toContain(interno);
      }
    });

    it("ANTI-INJEÇÃO: nome do estabelecimento é escapado na faixa (tag, aspas simples e duplas)", async () => {
      const { html } = await htmlCom(
        { corPrimaria: "#0EA5E9" },
        `Salão <b>X</b> "do" 'Zé' & Cia`
      );

      expect(html).not.toContain("<b>");
      expect(html).toContain("&lt;b&gt;");
      expect(html).toContain("&quot;");
      expect(html).toContain("&#39;");
      expect(html).toContain("&amp;");
    });

    it("faixa de identidade presente com altura fixa (espaço reservado do logo)", async () => {
      const { html } = await htmlCom({ corPrimaria: "#0EA5E9" });
      expect(html).toContain('role="presentation"');
      expect(html).toContain('height="64"');
      expect(html).toContain("Salão X");
    });

    it("NÃO REGRIDE: assunto e corpo em TEXTO puro seguem sem cor nem markup", async () => {
      const { conteudo } = await htmlCom({ corPrimaria: "#FFD700" });
      expect(conteudo?.texto).not.toContain("#");
      expect(conteudo?.texto).not.toContain("<");
      expect(conteudo?.texto).toContain("Corte");
      expect(conteudo?.assunto).toBe("Agendamento confirmado — Salão X");
    });

    /**
     * 0031 (#154): o botão "Ver, remarcar ou cancelar" precisa PARECER botão sobre o corpo branco,
     * e o link vai também em texto, para copiar. Tudo comparado em minúsculas, como acima.
     */
    describe("botão e link em texto (0031)", () => {
      /** O `<a>` do botão, isolado — a faixa também tem `background:`. */
      function estiloDoBotao(html: string): string {
        const m = /<a href="[^"]*" style="([^"]*)">Ver, remarcar ou cancelar<\/a>/.exec(html);
        expect(m).not.toBeNull();
        return m![1]!.toLowerCase();
      }

      it("BRANCO: o botão sai preto com texto branco, sem borda — e a faixa segue branca", async () => {
        const { html } = await htmlCom({ corPrimaria: "#FFFFFF" });
        const botao = estiloDoBotao(html);
        expect(botao).toContain("display:inline-block;background:#000000;color:#ffffff;padding:");
        expect(botao).not.toContain("border:");
        // C4: a faixa não muda (decisão R2 do gate).
        expect(html.toLowerCase()).toContain('bgcolor="#ffffff"');
      });

      it("BRANCO do seletor do sistema (#FEFEFE) também vira preto", async () => {
        const { html } = await htmlCom({ corPrimaria: "#fefefe" });
        expect(estiloDoBotao(html)).toContain("background:#000000;color:#ffffff;");
      });

      it.each(["#FFD700", "#FACC15", "#FFF8E7"])(
        "QUASE BRANCO (%s): mantém a cor da marca e ganha borda na cor do texto",
        async (cor) => {
          const { html } = await htmlCom({ corPrimaria: cor });
          const botao = estiloDoBotao(html);
          expect(botao).toContain(
            `background:${cor.toLowerCase()};color:${COR_TEXTO_ESCURO.toLowerCase()};border:1px solid ${COR_TEXTO_ESCURO.toLowerCase()};padding:`
          );
        }
      );

      it.each(["#0EA5E9", "#22C55E", "#F97316", COR_PRIMARIA_PADRAO, "#1E1B4B"])(
        "MARCA MÉDIA OU ESCURA (%s): como antes, sem borda",
        async (cor) => {
          const { html } = await htmlCom({ corPrimaria: cor });
          const botao = estiloDoBotao(html);
          expect(botao).toContain(`background:${cor.toLowerCase()};color:`);
          expect(botao).not.toContain("border:");
        }
      );

      it("SUPERFÍCIE: cor inválida gravada na linha ⇒ cor padrão, sem borda, sem o lixo", async () => {
        const { html } = await htmlCom({ corPrimaria: "#FFFFFF;x" });
        const botao = estiloDoBotao(html);
        expect(botao).toContain(`background:${COR_PRIMARIA_PADRAO.toLowerCase()};color:#ffffff;padding:`);
        expect(html).not.toContain(";x");
      });

      async function renderTipo(
        tipo: "confirmacao" | "lembrete" | "reagendamento" | "cancelamento",
        token: string | null = "tok123"
      ) {
        const prisma = prismaComReserva();
        const reserva = await prisma.reserva.findFirst();
        prisma.reserva.findFirst.mockResolvedValue({
          ...reserva,
          token,
          status: tipo === "cancelamento" ? "cancelada" : "confirmada"
        });
        const out = await montarRender(prisma).execute({ tenantId: "t1", reservaId: "r1", tipo });
        return out?.conteudo.html ?? "";
      }

      it.each(["confirmacao", "lembrete", "reagendamento"] as const)(
        "LINK EM TEXTO (%s): o endereço aparece para copiar, em parágrafo que quebra",
        async (tipo) => {
          const html = await renderTipo(tipo);
          expect(html).toContain("Ou copie e cole este endereço no navegador:");
          expect(html).toMatch(
            /<p style="[^"]*word-break:break-all;overflow-wrap:anywhere[^"]*">[^<]*\/salao-x\/reserva\/tok123<\/p>/
          );
        }
      );

      it("CANCELAMENTO: sem botão e sem link em texto", async () => {
        const html = await renderTipo("cancelamento");
        expect(html).not.toContain("Ver, remarcar ou cancelar");
        expect(html).not.toContain("copie e cole");
        expect(html).not.toContain("/reserva/");
      });

      it("RESERVA SEM TOKEN: sem botão e sem link em texto", async () => {
        const html = await renderTipo("confirmacao", null);
        expect(html).not.toContain("Ver, remarcar ou cancelar");
        expect(html).not.toContain("copie e cole");
      });

      it("ANTI-INJEÇÃO: o link é escapado no href e no texto", async () => {
        const html = await renderTipo("confirmacao", `t&"<b>`);
        expect(html).not.toContain(`t&"<b>`);
        const escapado = "/reserva/t&amp;&quot;&lt;b&gt;";
        expect(html.split(escapado).length - 1).toBe(2);
      });
    });
  });
});
