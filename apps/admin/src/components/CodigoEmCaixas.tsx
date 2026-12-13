import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from "react";
import { aplicarDigitos, apagarParaTras } from "../lib/visual.js";

const POSICOES = [0, 1, 2, 3, 4, 5] as const;

/**
 * O código do autenticador em seis caixas (core/0049, C19). A lógica mora em `aplicarDigitos`/`apagarParaTras`
 * (`lib/visual.ts`, com teste); aqui só os eventos e o foco.
 *
 * - O `valor` tem sempre 6 posições, a vazia é espaço (`CODIGO_VAZIO`). Quem envia usa `codigoParaEnvio`.
 * - Só a primeira caixa tem `autocomplete="one-time-code"` e `maxLength={6}`: o preenchimento automático (gerenciador
 *   de senha, iOS) entra inteiro nela e é distribuído. As outras têm `maxLength={2}`, para a troca caber.
 * - O foco seleciona o conteúdo, então digitar numa caixa cheia troca o dígito.
 * - Colar é interceptado (`preventDefault`), senão o texto entraria duas vezes (colar e depois mudar).
 * - `focarPrimeiraEm` é um contador: quando muda, o foco volta à primeira caixa (o código recusado pela api).
 */
export function CodigoEmCaixas({
  valor,
  aoMudar,
  desabilitado = false,
  autoFoco = false,
  idBase,
  focarPrimeiraEm = 0
}: {
  valor: string;
  aoMudar: (v: string) => void;
  desabilitado?: boolean;
  autoFoco?: boolean;
  idBase: string;
  focarPrimeiraEm?: number;
}) {
  const caixas = useRef<(HTMLInputElement | null)[]>([]);
  const [pulou, setPulou] = useState<number | null>(null);

  useEffect(() => {
    if (focarPrimeiraEm > 0) caixas.current[0]?.focus();
  }, [focarPrimeiraEm]);

  function focar(i: number) {
    const el = caixas.current[i];
    if (!el) return;
    el.focus();
    el.select();
  }

  function aplicar(r: { valor: string; foco: number }, marcar: number | null) {
    aoMudar(r.valor);
    setPulou(marcar);
    // Depois do React gravar o valor novo, para o `select()` pegar o dígito certo.
    window.requestAnimationFrame(() => focar(r.foco));
  }

  function aoColar(i: number, e: ClipboardEvent<HTMLInputElement>) {
    e.preventDefault();
    aplicar(aplicarDigitos(valor, i, e.clipboardData.getData("text"), true), null);
  }

  function aoTeclar(i: number, e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Backspace") {
      e.preventDefault();
      aplicar(apagarParaTras(valor, i), null);
    } else if (e.key === "ArrowLeft" && i > 0) {
      e.preventDefault();
      focar(i - 1);
    } else if (e.key === "ArrowRight" && i < 5) {
      e.preventDefault();
      focar(i + 1);
    }
  }

  return (
    <div role="group" aria-label="Código de 6 dígitos" className="flex gap-1.5">
      {POSICOES.map((i) => {
        const digito = valor[i] && valor[i] !== " " ? valor[i] : "";
        return (
          <input
            key={i}
            id={`${idBase}-${i}`}
            ref={(el) => {
              caixas.current[i] = el;
            }}
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            autoComplete={i === 0 ? "one-time-code" : "off"}
            maxLength={i === 0 ? 6 : 2}
            autoFocus={autoFoco && i === 0}
            disabled={desabilitado}
            aria-label={`Dígito ${i + 1} de 6`}
            value={digito}
            onFocus={(e) => e.target.select()}
            onChange={(e) => aplicar(aplicarDigitos(valor, i, e.target.value), e.target.value ? i : null)}
            onPaste={(e) => aoColar(i, e)}
            onKeyDown={(e) => aoTeclar(i, e)}
            onAnimationEnd={() => setPulou(null)}
            className={`h-12 w-full min-w-0 max-w-11 flex-1 rounded-forma-sm border border-gray-300 bg-white text-center font-titulo text-xl font-semibold text-gray-900 transition-colors duration-rapida focus:border-primaria-500 focus:outline-none focus:ring-2 focus:ring-primaria-400 disabled:bg-gray-100 disabled:text-gray-500 ${
              digito ? "border-primaria-300" : ""
            } ${pulou === i ? "motion-safe:animate-pulso" : ""}`}
          />
        );
      })}
    </div>
  );
}
