import { useEffect, useState } from "react";
import { DIAS_RESUMO_RESERVAS, type EstadoAssinatura } from "@aurea/contracts";
import { Esqueleto, NumeroRolante } from "@aurea/ui";
import { useResumo } from "../hooks/useResumo.js";
import { Aviso, Card } from "../components/campos.js";
import { textoDoErro } from "../lib/textosErro.js";
import { ORDEM_ESTADOS, fatiasDistribuicao, zerosDoMesmoFormato } from "../lib/visual.js";

const ROTULOS_ESTADO: Record<EstadoAssinatura, string> = {
  ativa: "Ativas",
  em_teste: "Em teste",
  em_graca: "Em carência",
  vencida: "Vencidas",
  encerrada: "Encerradas"
};

/** A cor de cada estado na barra: a mesma família dos selos (`Selos.tsx`), nunca a rampa. */
const COR_ESTADO: Record<EstadoAssinatura, string> = {
  ativa: "bg-green-500",
  em_teste: "bg-blue-500",
  em_graca: "bg-amber-500",
  vencida: "bg-red-500",
  encerrada: "bg-gray-400"
};

/**
 * Número que rola ao abrir a tela (core/0049, C10): o primeiro quadro mostra zeros do mesmo formato e o seguinte, o
 * valor; os dígitos rolam entre os dois (o mesmo truque da 0048). O leitor de tela lê o valor do `NumeroRolante`.
 */
function Rolante({ valor }: { valor: number }) {
  const texto = valor.toLocaleString("pt-BR");
  const [pronto, setPronto] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setPronto(true));
    return () => window.cancelAnimationFrame(id);
  }, []);
  return <NumeroRolante valor={pronto ? texto : zerosDoMesmoFormato(texto)} />;
}

function Numero({ rotulo, valor, destaque }: { rotulo: string; valor: number; destaque?: boolean }) {
  return (
    <Card>
      <p className="text-sm text-gray-500">{rotulo}</p>
      <p
        className={`mt-1 font-titulo text-3xl font-semibold tracking-tight ${
          destaque && valor > 0 ? "text-red-600" : "text-gray-900"
        }`}
      >
        <Rolante valor={valor} />
      </p>
    </Card>
  );
}

/**
 * **L3** — a plataforma em números. A tela inicial (decisão **N5**).
 *
 * ⚠️ **Só números, e isso é a garantia da leitura, não uma escolha de layout.** Nenhum campo
 * desta tela é `string` vinda de linha de dado: um agregado não tem como vazar linha de tenant
 * nenhum. É o que faz a leitura mais barata da área administrativa ser também a mais inofensiva.
 * A barra de distribuição (core/0049) desenha os MESMOS cinco números: nenhum dado novo.
 *
 * Os **cinco** estados de assinatura aparecem sempre, zerados inclusive — e isso é garantia do
 * contrato desde a 0010 (`assinaturasPorEstado` é `z.object`, não `z.record`; com `z.record` de
 * enum o zod inferia `Partial<Record<>>` e a tela renderizaria vazio onde deve haver `0`).
 */
export function ResumoPage() {
  const { data: resumo, isPending, error } = useResumo();

  const cabecalho = (
    <div>
      <h1 className="font-titulo text-2xl font-semibold tracking-tight text-gray-900">A plataforma em números</h1>
      <p className="text-sm text-gray-500">Visão geral de todos os estabelecimentos.</p>
    </div>
  );

  if (isPending) {
    return (
      <div className="space-y-6">
        {cabecalho}
        <Esqueleto linhas={3} altura={92} colunas={3} />
        {/* Um só `role="status"` por tela: o segundo bloco é só forma. */}
        <div aria-hidden="true">
          <Esqueleto linhas={1} altura={150} rotulo="" />
        </div>
      </div>
    );
  }

  if (error) {
    return <Aviso tom="erro">{textoDoErro(error)}</Aviso>;
  }

  const porEstado = resumo.assinaturasPorEstado;
  const fatias = fatiasDistribuicao(porEstado);
  const descricao = `Assinaturas: ${ORDEM_ESTADOS.map(
    (e) => `${porEstado[e]} ${ROTULOS_ESTADO[e].toLocaleLowerCase("pt-BR")}`
  ).join(", ")}.`;

  return (
    <div className="space-y-6">
      {cabecalho}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Numero rotulo="Estabelecimentos ativos" valor={resumo.tenantsAtivos} />
        <Numero rotulo="Estabelecimentos suspensos" valor={resumo.tenantsSuspensos} destaque />
        <Numero
          rotulo={`Agendamentos nos últimos ${DIAS_RESUMO_RESERVAS} dias`}
          valor={resumo.reservas30d}
        />
      </div>

      <Card className="space-y-4 p-5">
        <h2 className="font-titulo text-lg font-semibold text-gray-900">Assinaturas</h2>

        <div role="img" aria-label={descricao} className="flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-gray-100">
          {fatias.map((f) => (
            <span
              key={f.estado}
              className={`barra-cresce block h-full ${COR_ESTADO[f.estado]}`}
              style={{ flexGrow: f.fracao, flexBasis: 0 }}
            />
          ))}
        </div>
        {fatias.length === 0 && <p className="text-sm text-gray-500">Nenhuma assinatura ainda.</p>}

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
          {ORDEM_ESTADOS.map((estado) => (
            <div key={estado} className="rounded-forma-sm bg-gray-50 px-3 py-2.5">
              <p className="flex items-center gap-2 text-sm text-gray-600">
                <span aria-hidden="true" className={`h-2.5 w-2.5 shrink-0 rounded-[3px] ${COR_ESTADO[estado]}`} />
                {ROTULOS_ESTADO[estado]}
              </p>
              <p className="mt-0.5 font-titulo text-2xl font-semibold text-gray-900">
                <Rolante valor={porEstado[estado]} />
              </p>
            </div>
          ))}
        </div>
      </Card>
    </div>
  );
}
