import "reflect-metadata";
import { describe, it, expect, vi } from "vitest";
import { AtualizarConfigService } from "./services/config/AtualizarConfigService";
import { AgendamentoConfigInput } from "@aurea/contracts";
import { AppError } from "../../shared/errors/AppError";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

function montar(over: { gravada?: number[] | null; semPlano?: boolean } = {}) {
  const upsert = vi.fn().mockImplementation((args) => Promise.resolve(args.create));
  const findUnique = vi
    .fn()
    .mockResolvedValue(over.gravada === undefined || over.gravada === null ? null : { lembretesMinutosAntes: over.gravada });
  const prisma = { agendamentoConfig: { upsert, findUnique } };
  const assertRecurso = vi
    .fn()
    .mockImplementation(() =>
      over.semPlano
        ? Promise.reject(new AppError("Este recurso faz parte do plano Premium.", 402, "PLANO_INSUFICIENTE"))
        : Promise.resolve()
    );
  const service = new AtualizarConfigService(prisma as Any, { assertRecurso } as Any);
  return { service, upsert, findUnique, assertRecurso };
}

describe("AtualizarConfigService — normalização dos lembretes (0014, em minutos)", () => {
  it("ordena os lembretes de forma decrescente (o mais distante primeiro)", async () => {
    const { service, upsert } = montar();
    const input = AgendamentoConfigInput.parse({ lembretesMinutosAntes: [120, 1440] });

    await service.execute({ tenantId: "t1", input });

    expect(upsert).toHaveBeenCalledTimes(1);
    const args = upsert.mock.calls[0]![0];
    expect(args.create.lembretesMinutosAntes).toEqual([1440, 120]);
    expect(args.update.lembretesMinutosAntes).toEqual([1440, 120]);
    // Não muta a entrada original.
    expect(input.lembretesMinutosAntes).toEqual([120, 1440]);
  });

  it("lista vazia permanece vazia (lembretes desligados)", async () => {
    const { service, upsert } = montar();
    const input = AgendamentoConfigInput.parse({ lembretesMinutosAntes: [] });

    await service.execute({ tenantId: "t1", input });

    expect(upsert.mock.calls[0]![0].create.lembretesMinutosAntes).toEqual([]);
  });
});

describe("AtualizarConfigService — lembretes são do Premium (agendamento/0054)", () => {
  it("lê a lista gravada do tenant da SESSÃO (isolamento)", async () => {
    const { service, findUnique } = montar({ gravada: [1440] });
    await service.execute({ tenantId: "t1", input: AgendamentoConfigInput.parse({}) });
    expect(findUnique.mock.calls[0]![0].where).toEqual({ tenantId: "t1" });
  });

  it("sem o plano, a mesma lista em outra ordem ⇒ salva o resto, sem conferir o plano", async () => {
    const { service, upsert, assertRecurso } = montar({ gravada: [1440, 120], semPlano: true });
    await service.execute({
      tenantId: "t1",
      input: AgendamentoConfigInput.parse({ lembretesMinutosAntes: [120, 1440], antecedenciaMaxDias: 15 })
    });
    expect(assertRecurso).not.toHaveBeenCalled();
    expect(upsert.mock.calls[0]![0].update.antecedenciaMaxDias).toBe(15);
  });

  it("sem linha gravada, o padrão [1440] conta como a lista atual", async () => {
    const { service, upsert, assertRecurso } = montar({ gravada: null, semPlano: true });
    await service.execute({ tenantId: "t1", input: AgendamentoConfigInput.parse({ lembretesMinutosAntes: [1440] }) });
    expect(assertRecurso).not.toHaveBeenCalled();
    expect(upsert).toHaveBeenCalled();
  });

  it.each([
    ["mudar", [60]],
    ["acrescentar", [1440, 60]],
    ["desligar", []]
  ])("sem o plano, %s ⇒ 402 PLANO_INSUFICIENTE e nada gravado", async (_n, lista) => {
    const { service, upsert, assertRecurso } = montar({ gravada: [1440], semPlano: true });
    await expect(
      service.execute({ tenantId: "t1", input: AgendamentoConfigInput.parse({ lembretesMinutosAntes: lista }) })
    ).rejects.toMatchObject({ statusCode: 402, code: "PLANO_INSUFICIENTE" });
    expect(assertRecurso).toHaveBeenCalledWith("t1", "lembretes");
    expect(upsert).not.toHaveBeenCalled();
  });

  it("omitir o campo com outra lista gravada ⇒ o contrato preenche [1440] ⇒ 402 (nunca sobrescreve calado)", async () => {
    const { service, upsert } = montar({ gravada: [120], semPlano: true });
    await expect(service.execute({ tenantId: "t1", input: AgendamentoConfigInput.parse({}) })).rejects.toMatchObject({
      code: "PLANO_INSUFICIENTE"
    });
    expect(upsert).not.toHaveBeenCalled();
  });

  it("com o Premium, mudar ⇒ grava", async () => {
    const { service, upsert, assertRecurso } = montar({ gravada: [1440] });
    await service.execute({ tenantId: "t1", input: AgendamentoConfigInput.parse({ lembretesMinutosAntes: [60] }) });
    expect(assertRecurso).toHaveBeenCalledWith("t1", "lembretes");
    expect(upsert.mock.calls[0]![0].update.lembretesMinutosAntes).toEqual([60]);
  });
});
