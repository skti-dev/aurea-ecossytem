import { useQuery } from "@tanstack/react-query";
import { buscarResumo } from "../lib/api/resumo.js";

/** **L3** — a plataforma em números. */
export function useResumo() {
  return useQuery({
    queryKey: ["admin", "resumo"],
    queryFn: buscarResumo
  });
}
