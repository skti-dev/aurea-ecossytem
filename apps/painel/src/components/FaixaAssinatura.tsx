import { Link } from "react-router-dom";
import { AlertTriangle, Sparkles } from "lucide-react";
import { useAssinatura } from "../hooks/useAssinatura";
import { faixaDaAssinatura } from "../lib/faixaAssinatura";

/**
 * Faixa de aviso do topo do painel (0004, 0005, 0013; refeita na core/0036).
 *
 * Só renderiza: QUANDO aparecer e O QUE dizer mora em `faixaDaAssinatura` (`lib/faixaAssinatura.ts`), que
 * é pura e testada com o relógio fixo. Lá está também por que o aviso antigo de "fim do teste" nunca
 * aparecia dentro do teste, e o convite a escolher o plano que o substituiu.
 *
 * Vencida não ganha faixa: nesse ponto as telas já estão bloqueadas e o 402 leva direto à página de
 * assinatura, então uma faixa seria redundante.
 */
export function FaixaAssinatura() {
  const { data: assinatura } = useAssinatura();
  const faixa = faixaDaAssinatura(assinatura);

  if (!faixa) {
    return null;
  }

  const Icone = faixa.tom === "convite" ? Sparkles : AlertTriangle;

  return (
    <div
      role="status"
      className={`flex items-center gap-2 border-b px-4 py-2 text-sm ${
        faixa.tom === "alerta"
          ? "border-amber-200 bg-amber-50 text-amber-900"
          : "border-primaria-100 bg-primaria-50 text-primaria-600"
      }`}
    >
      <Icone className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{faixa.texto}</span>
      <Link to="/assinatura" className="shrink-0 font-medium underline">
        {faixa.acao}
      </Link>
    </div>
  );
}
