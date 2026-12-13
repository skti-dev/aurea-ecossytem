import { Tag } from "lucide-react";
import { Miniatura } from "./Miniatura";

/**
 * Miniaturas do demo das Promoções (core/0053, C5). Descrevem o que a agendamento/0044 entrega: desconto em % ou
 * valor, por serviço, dias da semana e faixa de horário; no link, o preço com desconto ao lado do cheio riscado
 * (`apps/agendar/src/pages/AgendarPage.tsx`). Mudou a promoção? Revise aqui.
 */

const DIAS = ["S", "T", "Q", "Q", "S", "S", "D"];

/** Passo 1: o formulário de uma promoção, já preenchido. */
export function MiniaturaCriarPromocao() {
  return (
    <Miniatura rotulo="Painel · Promoções">
      <div className="space-y-2.5 rounded-lg border border-gray-200 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2">
          <Tag className="h-4 w-4 text-primaria-500" />
          <span className="text-xs font-semibold text-gray-800">Tarde de terça</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-[10px] text-gray-500">Desconto</span>
          <span className="rounded-md bg-primaria-500 px-2 py-0.5 text-[11px] font-semibold text-sobre-primaria">
            20%
          </span>
          <span className="text-[10px] text-gray-400">em Corte</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-[10px] text-gray-500">Dias</span>
          <div className="flex gap-1">
            {DIAS.map((d, i) => (
              <span
                key={i}
                className={`flex h-5 w-5 items-center justify-center rounded-full text-[9px] font-semibold ${
                  i === 1 ? "bg-primaria-500 text-sobre-primaria" : "bg-gray-100 text-gray-400"
                }`}
              >
                {d}
              </span>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="w-14 text-[10px] text-gray-500">Horário</span>
          <span className="rounded-md border border-gray-200 px-2 py-0.5 text-[11px] text-gray-700">14:00</span>
          <span className="text-[10px] text-gray-400">até</span>
          <span className="rounded-md border border-gray-200 px-2 py-0.5 text-[11px] text-gray-700">17:00</span>
        </div>
        <div className="flex justify-end">
          <span className="rounded-md bg-primaria-500 px-2.5 py-1 text-[10px] font-semibold text-sobre-primaria">
            Criar promoção
          </span>
        </div>
      </div>
    </Miniatura>
  );
}

const HORARIOS: { hora: string; promo: boolean }[] = [
  { hora: "13:00", promo: false },
  { hora: "14:00", promo: true },
  { hora: "15:30", promo: true },
  { hora: "16:00", promo: true }
];

/** Passo 2: o link de agendamento, visto pelo cliente, com o preço riscado. */
export function MiniaturaPrecoNoLink() {
  return (
    <Miniatura rotulo="Seu link · terça">
      <div className="mx-auto h-full w-52 space-y-1.5 rounded-t-2xl border border-b-0 border-gray-200 bg-white p-2.5 shadow-sm">
        <p className="text-[10px] font-semibold text-gray-800">Corte · escolha o horário</p>
        {HORARIOS.map((h) => (
          <div
            key={h.hora}
            className={`flex items-center justify-between rounded-lg border px-2 py-1.5 ${
              h.promo ? "border-primaria-200 bg-primaria-50" : "border-gray-200"
            }`}
          >
            <span className="text-[11px] font-semibold text-gray-800">{h.hora}</span>
            {h.promo ? (
              <span className="text-[10px]">
                <span className="font-semibold text-green-700">R$ 32,00</span>{" "}
                <s className="text-gray-400">R$ 40,00</s>
              </span>
            ) : (
              <span className="text-[10px] text-gray-600">R$ 40,00</span>
            )}
          </div>
        ))}
      </div>
    </Miniatura>
  );
}

const TARDE = ["13h", "14h", "15h", "16h"];

/** Grade de uma tarde: `cheios` diz quais horários têm atendimento. */
function Tarde({ titulo, cheios }: { titulo: string; cheios: boolean[] }) {
  return (
    <div className="flex-1 rounded-lg border border-gray-200 bg-white p-2 shadow-sm">
      <p className="mb-1.5 text-[10px] font-semibold text-gray-700">{titulo}</p>
      <div className="space-y-1">
        {TARDE.map((h, i) => (
          <div key={h} className="flex items-center gap-1.5">
            <span className="w-6 text-[9px] text-gray-400">{h}</span>
            <span
              className={`h-4 flex-1 rounded ${cheios[i] ? "bg-primaria-400" : "border border-dashed border-gray-200"}`}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Passo 3: a tarde vazia, antes e depois da promoção. */
export function MiniaturaTardeCheia() {
  return (
    <Miniatura rotulo="Agenda · terça à tarde">
      <div className="flex h-full items-start gap-2">
        <Tarde titulo="Antes" cheios={[true, false, false, false]} />
        <Tarde titulo="Com a promoção" cheios={[true, true, true, true]} />
      </div>
    </Miniatura>
  );
}
