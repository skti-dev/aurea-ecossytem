/**
 * Progresso de um fluxo em segmentos (core/0047): uma barra fina por passo, preenchida até o atual, com o nome do
 * passo e "N de M". `atual` é o índice (0-based); `atual >= passos.length` = fluxo concluído (tudo cheio, sem contador).
 */
export function ProgressoPassos({
  passos,
  atual,
  sobreCor = false
}: {
  passos: string[];
  atual: number;
  /**
   * core/0048: o progresso desenhado SOBRE a cor da loja (cabeçalho na Capa). Tudo na cor de texto calculada para o
   * 600 (`--cor-texto-primaria-600`, AA para qualquer cor). A trilha e o preenchimento usam estilo inline: o preset só
   * define `sobre-primaria-*` como cor de TEXTO, e um `bg-sobre-primaria-*` não geraria CSS nenhum. Sem a prop, as
   * classes são as de antes.
   */
  sobreCor?: boolean;
}) {
  const total = passos.length;
  const concluido = atual >= total;
  const indice = Math.max(0, Math.min(atual, total - 1));
  const nome = passos[indice] ?? "";
  if (sobreCor) {
    const corSobre = "var(--cor-texto-primaria-600, #ffffff)";
    return (
      <div
        role="group"
        aria-label={concluido ? "Concluído" : `Passo ${indice + 1} de ${total}: ${nome}`}
        className="flex flex-col gap-2"
      >
        <div aria-hidden="true" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
          {passos.map((p, i) => (
            <div key={p} className="relative h-1 overflow-hidden rounded-full">
              <div data-trilha className="absolute inset-0 opacity-30" style={{ backgroundColor: corSobre }} />
              <div
                data-cheio={concluido || i <= indice || undefined}
                className="relative h-full rounded-full transition-[width] duration-lenta ease-saida"
                style={{ width: concluido || i <= indice ? "100%" : "0%", backgroundColor: corSobre }}
              />
            </div>
          ))}
        </div>
        {!concluido && (
          <div aria-hidden="true" className="flex justify-between text-xs text-sobre-primaria-600">
            <span className="font-semibold">{nome}</span>
            <span className="tabular-nums opacity-90">
              {indice + 1} de {total}
            </span>
          </div>
        )}
      </div>
    );
  }
  return (
    <div
      role="group"
      aria-label={concluido ? "Concluído" : `Passo ${indice + 1} de ${total}: ${nome}`}
      className="flex flex-col gap-2"
    >
      <div aria-hidden="true" className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${total}, minmax(0, 1fr))` }}>
        {passos.map((p, i) => (
          <div key={p} className="h-1 overflow-hidden rounded-full bg-gray-200">
            <div
              data-cheio={concluido || i <= indice || undefined}
              className="h-full rounded-full bg-primaria-500 transition-[width] duration-lenta ease-saida"
              style={{ width: concluido || i <= indice ? "100%" : "0%" }}
            />
          </div>
        ))}
      </div>
      {!concluido && (
        <div aria-hidden="true" className="flex justify-between text-xs text-gray-500">
          <span className="font-semibold text-gray-800">{nome}</span>
          <span className="tabular-nums">
            {indice + 1} de {total}
          </span>
        </div>
      )}
    </div>
  );
}
