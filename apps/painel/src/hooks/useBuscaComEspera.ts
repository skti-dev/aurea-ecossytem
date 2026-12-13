import { useEffect, useState } from "react";
import { buscaEfetiva } from "../lib/clientes";

/**
 * O termo efetivo de uma busca de clientes, depois que a digitação para (0048, P4 da crítica — a mesma regra da tela de
 * clientes, 0043 A11): `null` abaixo do mínimo; "ana" → "ana " não muda o termo nem refaz a consulta.
 */
export function useBuscaComEspera(texto: string, esperaMs = 300): string | null {
  const [busca, setBusca] = useState<string | null>(null);
  useEffect(() => {
    const efetiva = buscaEfetiva(texto);
    if (efetiva === busca) return;
    const t = setTimeout(() => setBusca(efetiva), esperaMs);
    return () => clearTimeout(t);
  }, [texto, busca, esperaMs]);
  return busca;
}
