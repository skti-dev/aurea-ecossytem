import type { ReactNode } from "react";
import type {
  EstadoAssinatura,
  EstadoContaRecebimento,
  ResultadoAuditoria,
  TenantStatus
} from "@aurea/contracts";

/**
 * Selos de estado — um componente por conceito, reusados pela lista, pelo detalhe e pela trilha.
 *
 * ⚠️ Cores de `gray`/`green`/`amber`/`red`, **não** da rampa `primaria-*`. Dois motivos: o app
 * não tem tenant, então não há cor de marca a respeitar; e o modificador de opacidade não
 * funciona sobre a rampa (achado #27), que é exatamente o que se usaria para um fundo suave.
 */

const base = "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium";

/**
 * O selo de base (core/0049): pílula com um ponto na cor do estado, antes do rótulo. O ponto é decorativo (quem diz o
 * estado é o texto). `ponto={false}` para o que não é estado ("Sem assinatura").
 */
export function Selo({
  cores,
  ponto = true,
  title,
  children
}: {
  cores: string;
  ponto?: boolean;
  title?: string;
  children: ReactNode;
}) {
  return (
    <span className={`${base} ${cores}`} title={title}>
      {ponto && <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-80" />}
      {children}
    </span>
  );
}

const CORES_TENANT: Record<TenantStatus, string> = {
  ativo: "bg-green-100 text-green-800",
  suspenso: "bg-red-100 text-red-800"
};

const ROTULOS_TENANT: Record<TenantStatus, string> = {
  ativo: "Ativo",
  suspenso: "Suspenso"
};

export function SeloStatusTenant({ status }: { status: TenantStatus }) {
  return <Selo cores={CORES_TENANT[status]}>{ROTULOS_TENANT[status]}</Selo>;
}

/**
 * O estado da assinatura vem de `derivarEstadoAssinatura` — a **mesma** função que o
 * `EntitlementsService` usa para decidir o 402 e que o painel usa para rotular a tela. Não há
 * segunda implementação da regra: se houvesse, o admin veria "ativa" onde o gate diz "vencida",
 * e agiria sobre uma verdade que não é a do sistema.
 */
const CORES_ASSINATURA: Record<EstadoAssinatura, string> = {
  ativa: "bg-green-100 text-green-800",
  em_teste: "bg-blue-100 text-blue-800",
  em_graca: "bg-amber-100 text-amber-900",
  vencida: "bg-red-100 text-red-800",
  encerrada: "bg-gray-200 text-gray-700"
};

const ROTULOS_ASSINATURA: Record<EstadoAssinatura, string> = {
  ativa: "Ativa",
  em_teste: "Em teste",
  em_graca: "Em carência",
  vencida: "Vencida",
  encerrada: "Encerrada"
};

export function SeloAssinatura({ estado }: { estado: EstadoAssinatura }) {
  return <Selo cores={CORES_ASSINATURA[estado]}>{ROTULOS_ASSINATURA[estado]}</Selo>;
}

/**
 * Estado da conta de recebimento (core/0043, #133) — o de `derivarEstadoContaRecebimento`, a mesma regra
 * do painel. Rótulos do OPERADOR da SeabraTech, próprios deste app (o admin não importa do painel).
 */
const CORES_RECEBIMENTO: Record<EstadoContaRecebimento, string> = {
  nao_conectada: "bg-gray-100 text-gray-500",
  cadastro_pendente: "bg-amber-100 text-amber-900",
  em_analise: "bg-blue-100 text-blue-800",
  ativa: "bg-green-100 text-green-800",
  com_pendencias: "bg-amber-100 text-amber-900",
  recusada: "bg-red-100 text-red-800",
  desconectada: "bg-red-100 text-red-800"
};

const ROTULOS_RECEBIMENTO: Record<EstadoContaRecebimento, string> = {
  nao_conectada: "Não criada",
  cadastro_pendente: "Cadastro pendente",
  em_analise: "Em análise",
  ativa: "Ativa",
  com_pendencias: "Com pendências",
  recusada: "Recusada",
  desconectada: "Desconectada"
};

export function SeloRecebimento({ estado }: { estado: EstadoContaRecebimento }) {
  return <Selo cores={CORES_RECEBIMENTO[estado]}>{ROTULOS_RECEBIMENTO[estado]}</Selo>;
}

/** Sem assinatura do módulo. O dado manda — não deveria acontecer, mas acontece. */
export function SeloSemAssinatura() {
  return (
    <Selo cores="bg-gray-100 text-gray-500" ponto={false}>
      Sem assinatura
    </Selo>
  );
}

const CORES_RESULTADO: Record<ResultadoAuditoria, string> = {
  aplicado: "bg-green-100 text-green-800",
  sem_efeito: "bg-gray-200 text-gray-700",
  recusado: "bg-red-100 text-red-800"
};

const ROTULOS_RESULTADO: Record<ResultadoAuditoria, string> = {
  aplicado: "Aplicado",
  sem_efeito: "Sem efeito",
  recusado: "Recusado"
};

export function SeloResultado({ resultado }: { resultado: ResultadoAuditoria }) {
  return (
    <Selo cores={CORES_RESULTADO[resultado]}>{ROTULOS_RESULTADO[resultado]}</Selo>
  );
}
