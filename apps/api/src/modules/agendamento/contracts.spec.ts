import { describe, it, expect } from "vitest";
import {
  AgendamentoConfigInput,
  BloqueioInput,
  ConfirmarReservaInput,
  FaixaDisponibilidadeInput,
  MAX_ANTECEDENCIA_DIAS,
  MAX_ANTECEDENCIA_MIN_HORAS,
  MAX_BUFFER_MIN,
  ReservaPainel,
  ReservaPublica,
  ServicoInput
} from "@aurea/contracts";

describe("contratos do agendamento (regras de validação)", () => {
  it("ServicoInput rejeita duração <= 0", () => {
    const r = ServicoInput.safeParse({
      nome: "Corte",
      valorCentavos: 5000,
      duracaoMin: 0
    });
    expect(r.success).toBe(false);
  });

  it("ServicoInput válido aplica ativo=true por padrão", () => {
    const r = ServicoInput.parse({
      nome: "Corte",
      valorCentavos: 5000,
      duracaoMin: 30
    });
    expect(r.ativo).toBe(true);
  });

  it("FaixaDisponibilidade rejeita fim <= início", () => {
    const r = FaixaDisponibilidadeInput.safeParse({
      diaSemana: "segunda",
      horaInicio: "10:00",
      horaFim: "09:00"
    });
    expect(r.success).toBe(false);
  });

  it("FaixaDisponibilidade rejeita hora fora do formato HH:mm", () => {
    const r = FaixaDisponibilidadeInput.safeParse({
      diaSemana: "segunda",
      horaInicio: "9:0",
      horaFim: "10:00"
    });
    expect(r.success).toBe(false);
  });

  it("BloqueioInput rejeita fim <= início", () => {
    const r = BloqueioInput.safeParse({
      inicio: "2026-07-10T10:00:00Z",
      fim: "2026-07-10T09:00:00Z"
    });
    expect(r.success).toBe(false);
  });

  it("AgendamentoConfigInput aplica os padrões do módulo", () => {
    const c = AgendamentoConfigInput.parse({});
    expect(c).toMatchObject({
      timezone: "America/Sao_Paulo",
      antecedenciaMinHoras: 0,
      antecedenciaMaxDias: 60,
      bufferPadraoMin: 0,
      atendeFeriadosNacionais: false,
      lembretesMinutosAntes: [1440]
    });
  });

  // --- 0032: avisos por e-mail ao estabelecimento ---
  it("avisos ao estabelecimento: ligados por padrão (inclusive para quem nunca salvou a config)", () => {
    const c = AgendamentoConfigInput.parse({});
    expect(c.avisoNovaReserva).toBe(true);
    expect(c.avisoCancelamentoCliente).toBe(true);
  });

  it("avisos ao estabelecimento: desligáveis um a um, e só booleano", () => {
    const c = AgendamentoConfigInput.parse({ avisoNovaReserva: false });
    expect([c.avisoNovaReserva, c.avisoCancelamentoCliente]).toEqual([false, true]);
    expect(AgendamentoConfigInput.safeParse({ avisoNovaReserva: "sim" }).success).toBe(false);
    expect(AgendamentoConfigInput.safeParse({ avisoCancelamentoCliente: 0 }).success).toBe(false);
  });

  // --- 0019: tetos da janela de agendamento ---
  it.each([
    ["antecedenciaMaxDias", MAX_ANTECEDENCIA_DIAS],
    ["antecedenciaMinHoras", MAX_ANTECEDENCIA_MIN_HORAS],
    ["bufferPadraoMin", MAX_BUFFER_MIN]
  ])("%s: aceita a borda exata do teto (%i) e recusa o teto + 1", (campo, teto) => {
    expect(AgendamentoConfigInput.safeParse({ [campo]: teto }).success).toBe(true);
    const r = AgendamentoConfigInput.safeParse({ [campo]: teto + 1 });
    expect(r.success).toBe(false);
    // A mensagem é PT-BR e diz o teto (vai no `issues` do 400).
    expect(r.error?.issues[0]?.message).toContain(String(teto));
  });

  it.each(["antecedenciaMaxDias", "antecedenciaMinHoras", "bufferPadraoMin"])(
    "%s: recusa 3.000.000.000 (acima do Int de 32 bits — antes virava 500 no Prisma)",
    (campo) => {
      expect(AgendamentoConfigInput.safeParse({ [campo]: 3_000_000_000 }).success).toBe(false);
    }
  );

  it("os tetos são 365 dias / 720 h / 1440 min, e os padrões seguem 60 / 0 / 0", () => {
    expect([MAX_ANTECEDENCIA_DIAS, MAX_ANTECEDENCIA_MIN_HORAS, MAX_BUFFER_MIN]).toEqual([
      365, 720, 1440
    ]);
    const c = AgendamentoConfigInput.parse({});
    expect([c.antecedenciaMaxDias, c.antecedenciaMinHoras, c.bufferPadraoMin]).toEqual([60, 0, 0]);
  });

  it("lembretesMinutosAntes: lista vazia ([]) é válida (lembretes desligados)", () => {
    const r = AgendamentoConfigInput.safeParse({ lembretesMinutosAntes: [] });
    expect(r.success).toBe(true);
  });

  it("lembretesMinutosAntes: aceita granularidade de minutos (mín. 10)", () => {
    const r = AgendamentoConfigInput.safeParse({ lembretesMinutosAntes: [1440, 10] });
    expect(r.success).toBe(true);
  });

  it("lembretesMinutosAntes: rejeita duplicatas", () => {
    const r = AgendamentoConfigInput.safeParse({ lembretesMinutosAntes: [1440, 1440] });
    expect(r.success).toBe(false);
  });

  it("lembretesMinutosAntes: rejeita mais de 3 lembretes (teto anti-abuso)", () => {
    const r = AgendamentoConfigInput.safeParse({ lembretesMinutosAntes: [10, 20, 30, 40] });
    expect(r.success).toBe(false);
  });

  it("lembretesMinutosAntes: rejeita abaixo de 10 min (piso; desligar é lista vazia)", () => {
    const r = AgendamentoConfigInput.safeParse({ lembretesMinutosAntes: [9] });
    expect(r.success).toBe(false);
  });

  it("lembretesMinutosAntes: rejeita acima de 43200 min (720 h)", () => {
    const r = AgendamentoConfigInput.safeParse({ lembretesMinutosAntes: [43201] });
    expect(r.success).toBe(false);
  });

  // --- 0016: e-mail obrigatório na confirmação ---

  const confirmarValido = {
    nome: "João",
    telefone: "+5511999998888",
    email: "joao@exemplo.com",
    segredoHold: "A".repeat(32) // 0021: o formato real do gerador
  };

  it("ConfirmarReservaInput exige e-mail (0016 — é o destino do único canal automático)", () => {
    const { email: _omitido, ...semEmail } = confirmarValido;
    const r = ConfirmarReservaInput.safeParse(semEmail);
    expect(r.success).toBe(false);
  });

  it("ConfirmarReservaInput rejeita e-mail vazio (o form não pode 'passar em branco')", () => {
    const r = ConfirmarReservaInput.safeParse({ ...confirmarValido, email: "" });
    expect(r.success).toBe(false);
  });

  it("ConfirmarReservaInput rejeita e-mail malformado", () => {
    const r = ConfirmarReservaInput.safeParse({ ...confirmarValido, email: "joao@" });
    expect(r.success).toBe(false);
  });

  it("ConfirmarReservaInput aceita nome+telefone+e-mail válidos", () => {
    const r = ConfirmarReservaInput.safeParse(confirmarValido);
    expect(r.success).toBe(true);
  });

  /**
   * ASSIMETRIA escrita/leitura (0016): a ESCRITA exige e-mail, mas a LEITURA precisa continuar
   * aceitando `email: null` — reservas anteriores à 0016 existem assim e têm de abrir nas telas.
   * Este teste é a trava contra "uniformizar" os dois lados numa refatoração futura.
   */
  it("ReservaPublica/ReservaPainel ACEITAM consumidor com email null (histórico pré-0016)", () => {
    const consumidor = { nome: "João", telefone: "+5511999998888", email: null };
    expect(
      ReservaPublica.shape.consumidor.safeParse(consumidor).success
    ).toBe(true);
    expect(
      ReservaPainel.shape.consumidor.safeParse(consumidor).success
    ).toBe(true);
  });
});
