import { Bell, Check, Mail } from "lucide-react";
import { Miniatura } from "./Miniatura";

/**
 * Miniaturas do demo dos Lembretes (agendamento/0054, C9). Descrevem o que o motor entrega (0006/0014): até 3 lembretes
 * por e-mail, em horas ou minutos antes do horário. Só e-mail — WhatsApp ainda não existe. Mudou o lembrete? Revise.
 */

/** Passo 1: o campo de lembretes com dois escolhidos. */
export function MiniaturaEscolherLembretes() {
  return (
    <Miniatura rotulo="Painel · Configurações">
      <div className="space-y-2.5 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-primaria-500" />
          <span className="text-xs font-semibold text-gray-800">Lembretes antes do atendimento</span>
        </div>
        {["24", "2"].map((h) => (
          <div key={h} className="flex items-center gap-2">
            <span className="w-10 rounded-md border border-gray-200 px-2 py-0.5 text-right text-[11px] text-gray-700">
              {h}
            </span>
            <span className="rounded-md border border-gray-200 px-2 py-0.5 text-[11px] text-gray-700">horas antes</span>
          </div>
        ))}
        <span className="block text-[10px] font-medium text-primaria-600">+ Adicionar lembrete</span>
      </div>
    </Miniatura>
  );
}

/** Passo 2: o e-mail de lembrete chegando na caixa do cliente. */
export function MiniaturaEmailDoLembrete() {
  return (
    <Miniatura rotulo="Caixa de entrada do cliente">
      <div className="space-y-2 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-full bg-primaria-50 text-primaria-600">
            <Mail className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-semibold text-gray-800">Lembrete: amanhã, 15h</p>
            <p className="text-[10px] text-gray-400">Seu estabelecimento via Aurea</p>
          </div>
        </div>
        <div className="space-y-1 rounded-md bg-gray-50 p-2">
          <p className="text-[10px] text-gray-600">Oi, Ana! Passando para lembrar do seu horário:</p>
          <p className="text-[11px] font-semibold text-gray-800">Corte · quarta, 15:00</p>
        </div>
      </div>
    </Miniatura>
  );
}

const DIA: { hora: string; nome: string }[] = [
  { hora: "09:00", nome: "Ana" },
  { hora: "10:30", nome: "Bruno" },
  { hora: "14:00", nome: "Carla" },
  { hora: "15:00", nome: "Davi" }
];

/** Passo 3: o dia com todo mundo presente. */
export function MiniaturaMenosFaltas() {
  return (
    <Miniatura rotulo="Agenda · hoje">
      <div className="space-y-1.5 rounded-lg border border-gray-200 bg-white p-2.5 shadow-sm">
        {DIA.map((a) => (
          <div key={a.hora} className="flex items-center gap-2 rounded-md bg-primaria-50 px-2 py-1.5">
            <span className="w-9 text-[10px] font-semibold text-gray-700">{a.hora}</span>
            <span className="flex-1 text-[11px] text-gray-800">{a.nome}</span>
            <span className="flex items-center gap-0.5 text-[10px] font-medium text-green-700">
              <Check className="h-3 w-3" />
              veio
            </span>
          </div>
        ))}
      </div>
    </Miniatura>
  );
}
