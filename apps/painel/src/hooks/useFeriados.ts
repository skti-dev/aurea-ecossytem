import { useQuery } from "@tanstack/react-query";

export interface Feriado {
  /** "YYYY-MM-DD" */
  date: string;
  name: string;
  type: string;
}

/**
 * Feriados nacionais via BrasilAPI (grátis, sem auth), buscados no cliente APENAS
 * para a prévia da agenda. A aplicação oficial dos feriados na disponibilidade
 * (com cache no backend) é da feature 0002 — aqui é só sinalização visual.
 */
async function buscarFeriados(ano: number): Promise<Feriado[]> {
  const r = await fetch(`https://brasilapi.com.br/api/feriados/v1/${ano}`);
  if (!r.ok) throw new Error("Falha ao buscar feriados.");
  return r.json();
}

export function useFeriados(ano: number) {
  return useQuery({
    queryKey: ["feriados", ano],
    queryFn: () => buscarFeriados(ano),
    staleTime: 1000 * 60 * 60 * 24, // 1 dia
    retry: 1
  });
}
