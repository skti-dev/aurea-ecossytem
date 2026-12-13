import * as React from "react";
import { SeletorDia, type DiaSelecionavel, type VisualSeletorDia } from "./seletor-dia.js";
import { GradeHorarios, type HorarioSelecionavel } from "./grade-horarios.js";

/** Estado do corpo (horários) — o texto de cada estado fica no consumidor (PT-BR no app). */
export type EstadoSeletorHorario = "ok" | "carregando" | "erro" | "vazio";

/**
 * "Picker Calendly" pronto: faixa de dias (`SeletorDia`) + grade de horários
 * (`GradeHorarios`) do dia selecionado. Controlado — o pai é dono de `diaSelecionado` e dos
 * `horarios` do dia (cobre tanto o agendar, que recebe todos os dias numa resposta, quanto
 * o reagendar, que consulta por janela). Presentacional: sem rede, sem fuso, sem tenant.
 */
export function SeletorHorario({
  dias,
  diaSelecionado,
  onSelecionarDia,
  horarios,
  horarioSelecionado,
  onEscolherHorario,
  estado = "ok",
  slotVazio,
  colunas = 3,
  agruparPorPeriodo = false,
  visualDia = "atual"
}: {
  dias: DiaSelecionavel[];
  diaSelecionado: string | null;
  onSelecionarDia: (chave: string) => void;
  horarios: HorarioSelecionavel[];
  horarioSelecionado?: string | null;
  onEscolherHorario: (chave: string) => void;
  estado?: EstadoSeletorHorario;
  /** Conteúdo para os estados carregando/erro/vazio (mensagens em PT-BR vêm do app). */
  slotVazio?: React.ReactNode;
  colunas?: 3 | 4;
  /** core/0047: repassado à `GradeHorarios` (agendar). */
  agruparPorPeriodo?: boolean;
  /** core/0048 (#226): repassado ao `SeletorDia` (padrão: o visual de antes). */
  visualDia?: VisualSeletorDia;
}) {
  return (
    <div className="flex flex-col gap-4">
      <SeletorDia
        dias={dias}
        selecionado={diaSelecionado}
        onSelecionar={onSelecionarDia}
        visual={visualDia}
      />
      {estado === "ok" ? (
        <GradeHorarios
          horarios={horarios}
          selecionado={horarioSelecionado}
          onEscolher={onEscolherHorario}
          colunas={colunas}
          agruparPorPeriodo={agruparPorPeriodo}
        />
      ) : (
        slotVazio ?? null
      )}
    </div>
  );
}
