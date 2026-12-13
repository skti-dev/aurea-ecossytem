import { Link } from "react-router-dom";
import { diasDeTesteRestantes, useAssinatura } from "../hooks/useAssinatura";

/**
 * Selo discreto da situação da assinatura, no cabeçalho (0005).
 *
 * Por que existe, se já há a `FaixaAssinatura`: são coisas diferentes. A faixa é um ALARME —
 * aparece só quando há algo a fazer (últimos dias do teste, tolerância, cobrança falhada), e a
 * 0004 decidiu de propósito que ela não fica permanente, porque aviso permanente vira paisagem
 * e deixa de ser lido justamente quando passa a importar.
 *
 * Isto aqui é INFORMAÇÃO, não alarme: durante os primeiros onze dias do teste o lojista não
 * tinha em lugar nenhum da tela como saber que está num teste, nem quanto tempo falta. Ele
 * descobria no dia 11, quando a faixa acendia. Um selo silencioso no cabeçalho resolve isso
 * sem gastar a atenção que a faixa precisa ter quando acender.
 *
 * Só aparece em `em_teste`. Nos outros estados quem fala é a faixa (graça, cobrança falhada)
 * ou o próprio paywall (vencida, encerrada) — e `ativa` não é notícia.
 */
export function SeloAssinatura() {
  const { data: assinatura } = useAssinatura();

  if (!assinatura || assinatura.estado !== "em_teste") {
    return null;
  }

  const dias = diasDeTesteRestantes(assinatura);
  const texto =
    dias === null
      ? "Em teste"
      : dias <= 0
        ? "Teste · último dia"
        : `Teste · ${dias} ${dias === 1 ? "dia" : "dias"}`;

  return (
    <Link
      to="/assinatura"
      title="Ver sua assinatura"
      className="rounded-full border border-primaria-100 bg-primaria-50 px-2.5 py-1 text-xs font-medium text-primaria-600 transition-colors hover:bg-primaria-100"
    >
      {texto}
    </Link>
  );
}
