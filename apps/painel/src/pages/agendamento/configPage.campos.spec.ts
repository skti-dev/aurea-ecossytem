import { describe, expect, it } from "vitest";
import { AgendamentoConfig } from "@aurea/contracts";
import { camposGerais } from "./ConfigPage";

/**
 * 0029/0030: o formulário geral da ConfigPage reseta pela chave dos campos GERAIS. Se o card "Pagamento online"
 * (modo e, desde a 0030, o prazo de devolução) vazasse para ela, salvar o card descartaria a edição em andamento do
 * formulário geral (critério 6 da 0029). O TypeScript não pega o esquecimento (o resto é estrutural): este teste pega.
 */
describe("camposGerais — o formulário geral não carrega os campos do card de pagamento", () => {
  it("tira o modo de cobrança e o prazo de devolução, e mantém o resto", () => {
    const config = AgendamentoConfig.parse({ pagamentoOnline: "opcional", prazoReembolsoHoras: 48, antecedenciaMinHoras: 2 });
    const gerais = camposGerais(config) as Record<string, unknown>;
    expect("pagamentoOnline" in gerais).toBe(false);
    expect("prazoReembolsoHoras" in gerais).toBe(false);
    expect(gerais.antecedenciaMinHoras).toBe(2);
  });

  it("0032: os avisos ao estabelecimento SEGUEM no formulário geral (vão no PUT /config)", () => {
    const gerais = camposGerais(AgendamentoConfig.parse({ avisoNovaReserva: false }));
    expect(gerais.avisoNovaReserva).toBe(false);
    expect(gerais.avisoCancelamentoCliente).toBe(true);
  });

  it("0032: config sem os campos (cast, api anterior) ⇒ avisos ligados, sem mudança-fantasma", () => {
    const semCampos = AgendamentoConfig.parse({}) as Record<string, unknown>;
    delete semCampos.avisoNovaReserva;
    delete semCampos.avisoCancelamentoCliente;
    const gerais = camposGerais(semCampos as unknown as AgendamentoConfig);
    expect([gerais.avisoNovaReserva, gerais.avisoCancelamentoCliente]).toEqual([true, true]);
  });

  it("0049: config sem o campo (cast, api anterior) ⇒ atendimento simultâneo desligado, sem mudança-fantasma", () => {
    const semCampo = AgendamentoConfig.parse({}) as Record<string, unknown>;
    delete semCampo.permiteAtendimentoSimultaneo;
    const gerais = camposGerais(semCampo as unknown as AgendamentoConfig);
    expect(gerais.permiteAtendimentoSimultaneo).toBe(false);
  });

  it("0049: a opção ligada segue no formulário geral (vai no PUT /config)", () => {
    expect(camposGerais(AgendamentoConfig.parse({ permiteAtendimentoSimultaneo: true })).permiteAtendimentoSimultaneo).toBe(
      true
    );
  });

  it("mudar só o prazo NÃO muda a chave do formulário geral", () => {
    const a = AgendamentoConfig.parse({ prazoReembolsoHoras: 24 });
    const b = AgendamentoConfig.parse({ prazoReembolsoHoras: 72 });
    expect(JSON.stringify(camposGerais(a))).toBe(JSON.stringify(camposGerais(b)));
  });
});
