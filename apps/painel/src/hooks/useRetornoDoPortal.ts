import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { MARCA_RETORNO_PORTAL } from "@aurea/contracts";

const [CHAVE, VALOR] = MARCA_RETORNO_PORTAL.split("=") as [string, string];
/** Quando reler depois da volta (ms): o webhook do Stripe pode chegar alguns segundos depois do redirect. */
const RELEITURAS_MS = [0, 3_000, 8_000, 15_000];

/**
 * Volta do portal do Stripe (agendamento/0044). A api devolve o lojista à tela de onde ele saiu, com `?portal=voltou`.
 * Aqui a assinatura (e as promoções, cuja situação depende do plano) é relida algumas vezes — sem isso o cache de 5 min
 * mostraria o plano antigo e o recurso continuaria travado. A marca sai da URL para um F5 não repetir.
 */
export function useRetornoDoPortal() {
  const [params, setParams] = useSearchParams();
  const qc = useQueryClient();
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const voltou = params.get(CHAVE) === VALOR;

  useEffect(() => {
    if (!voltou) return;
    const reler = () => {
      void qc.invalidateQueries({ queryKey: ["assinatura"], exact: true });
      void qc.invalidateQueries({ queryKey: ["agendamento", "promocoes"] });
    };
    timers.current.push(...RELEITURAS_MS.map((ms) => setTimeout(reler, ms)));
    const semMarca = new URLSearchParams(params);
    semMarca.delete(CHAVE);
    setParams(semMarca, { replace: true });
  }, [voltou, params, setParams, qc]);

  // As releituras sobrevivem à saída da marca (que muda `voltou`); só param se o layout sair da tela.
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
}
