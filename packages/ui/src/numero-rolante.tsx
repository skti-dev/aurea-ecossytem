import { cn } from "./cn.js";

/** Altura da linha de cada dígito, em em. Todo filho usa a MESMA (o "R$" desalinhado do laboratório era isso). */
const ALTURA = 1.15;

/**
 * Número que rola (core/0047): cada dígito é uma coluna 0–9 que desliza até o valor novo. Mostra que o total mudou
 * sem chamar atenção demais. Mesmo formato (mesmas posições de dígito) ⇒ anima; formato diferente ("R$ 9,00" →
 * "R$ 10,00") ⇒ remonta no lugar, sem animar. O leitor de tela lê o valor inteiro; as colunas são decorativas.
 */
export function NumeroRolante({ valor, className }: { valor: string; className?: string }) {
  const formato = valor.replace(/\d/g, "0");
  return (
    <span className={cn("inline-flex", className)}>
      <span className="sr-only">{valor}</span>
      <span
        key={formato}
        aria-hidden="true"
        className="inline-flex items-start tabular-nums"
        style={{ lineHeight: `${ALTURA}em` }}
      >
        {[...valor].map((c, i) =>
          /\d/.test(c) ? (
            <span key={i} data-digito="" className="block overflow-hidden" style={{ height: `${ALTURA}em` }}>
              <span
                className="flex flex-col transition-transform duration-rola ease-saida motion-reduce:transition-none"
                style={{ transform: `translateY(-${Number(c) * ALTURA}em)` }}
              >
                {Array.from({ length: 10 }, (_, d) => (
                  <span key={d} className="block" style={{ height: `${ALTURA}em` }}>
                    {d}
                  </span>
                ))}
              </span>
            </span>
          ) : (
            <span key={i} className="block whitespace-pre" style={{ height: `${ALTURA}em` }}>
              {c}
            </span>
          )
        )}
      </span>
    </span>
  );
}
