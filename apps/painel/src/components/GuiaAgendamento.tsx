import { useNavigate } from "react-router-dom";
import { Button, BottomSheet } from "@aurea/ui";
import { useServicos } from "../hooks/useServicos";
import { useProfissionais } from "../hooks/useProfissionais";

interface Passo {
  n: number;
  titulo: string;
  descricao: string;
  to: string;
  /** true/false quando dá para checar automaticamente; undefined = só orientação. */
  feito?: boolean;
}

/**
 * Guia em bottom sheet que conduz o assinante pela configuração do agendamento, na
 * ordem certa. Marca automaticamente os passos que dá para verificar (serviços e
 * profissionais já cadastrados) e leva direto para a aba de cada etapa.
 */
export function GuiaAgendamento({
  aberto,
  onFechar
}: {
  aberto: boolean;
  onFechar: () => void;
}) {
  const navigate = useNavigate();
  const { data: servicos } = useServicos();
  const { data: profissionais } = useProfissionais();

  const passos: Passo[] = [
    {
      n: 1,
      titulo: "Cadastre seus serviços",
      descricao:
        "O que você oferece, com preço e duração. Ex.: Corte (R$ 50, 30 min), Manicure (R$ 40, 45 min).",
      to: "/agendamento/servicos",
      feito: (servicos?.length ?? 0) > 0
    },
    {
      n: 2,
      titulo: "Cadastre quem atende",
      descricao:
        "Profissionais, cadeiras ou salas — e marque quais serviços cada um faz.",
      to: "/agendamento/profissionais",
      feito: (profissionais?.length ?? 0) > 0
    },
    {
      n: 3,
      titulo: "Crie o expediente geral",
      descricao:
        "Defina o horário padrão do estabelecimento na semana. Todo profissional que segue o geral usa esse horário — depois dá para dar um expediente específico a quem foge do padrão. Aqui também ficam os bloqueios (férias, folgas).",
      to: "/agendamento/disponibilidade"
    },
    {
      n: 4,
      titulo: "Ajuste as regras gerais",
      descricao:
        "Fuso horário, com quanta antecedência o cliente pode marcar e o intervalo entre atendimentos.",
      to: "/agendamento/config"
    }
  ];

  function ir(to: string) {
    navigate(to);
    onFechar();
  }

  return (
    <BottomSheet
      aberto={aberto}
      onFechar={onFechar}
      titulo="Como configurar o agendamento"
      rodape={
        <Button className="w-full" onClick={onFechar}>
          Entendi
        </Button>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-gray-600">
          Antes de receber agendamentos, deixe estes 4 passos prontos. Faça na
          ordem — cada um depende do anterior.
        </p>

        <ol className="space-y-3">
          {passos.map((p) => (
            <li key={p.n} className="rounded-lg border border-gray-200 p-3">
              <div className="flex items-start gap-3">
                <span
                  className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    p.feito
                      ? "bg-green-100 text-green-700"
                      : "bg-primaria-100 text-primaria-600"
                  }`}
                >
                  {p.feito ? "✓" : p.n}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-gray-800">
                    {p.titulo}
                    {p.feito && (
                      <span className="ml-2 text-xs font-normal text-green-600">
                        feito
                      </span>
                    )}
                  </p>
                  <p className="mt-0.5 text-xs text-gray-500">{p.descricao}</p>
                  <button
                    type="button"
                    onClick={() => ir(p.to)}
                    className="mt-2 text-xs font-medium text-primaria-600 hover:underline"
                  >
                    Abrir →
                  </button>
                </div>
              </div>
            </li>
          ))}
        </ol>

        <p className="rounded-lg bg-gray-50 p-3 text-xs text-gray-500">
          Dica: o cliente só consegue marcar horários que caibam no expediente,
          respeitando a antecedência e o intervalo entre atendimentos que você
          definir.
        </p>
      </div>
    </BottomSheet>
  );
}
