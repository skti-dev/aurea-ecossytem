import type { CSSProperties } from "react";
import { Button, BottomSheet } from "@aurea/ui";

export interface Mudanca {
  rotulo: string;
  de: string;
  para: string;
  /**
   * Quando presentes (hex), o modal mostra um quadradinho colorido junto de cada valor —
   * deixa a mudança de cor legível para leigo (não só o código hex).
   */
  corDe?: string;
  corPara?: string;
}

/** Quadradinho de amostra de cor (só quando a mudança carrega um hex). */
function Amostra({ cor }: { cor?: string }) {
  if (!cor) return null;
  return (
    <span
      className="inline-block h-3 w-3 shrink-0 rounded-sm border border-black/10 align-middle"
      style={{ backgroundColor: cor }}
      aria-hidden="true"
    />
  );
}

/**
 * Bottom sheet de confirmação que mostra, campo a campo, o que vai mudar
 * (de → para) antes de salvar. Usado nas telas de configuração para evitar salvar
 * sem querer.
 */
export function ConfirmarAlteracoesModal({
  aberto,
  titulo = "Confirmar alterações",
  mudancas,
  salvando,
  onConfirmar,
  onCancelar
}: {
  aberto: boolean;
  titulo?: string;
  mudancas: Mudanca[];
  salvando: boolean;
  onConfirmar: () => void;
  onCancelar: () => void;
}) {
  return (
    <BottomSheet
      aberto={aberto}
      onFechar={onCancelar}
      titulo={titulo}
      subtitulo="Revise o que será alterado antes de salvar."
      fecharAoTocarFora={!salvando}
      rodape={
        <div className="flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onCancelar} disabled={salvando}>
            Cancelar
          </Button>
          {/* core/0048 (C21): enquanto salva, uma barra fina avança devagar no botão (a espera parece menor). */}
          <Button size="sm" onClick={onConfirmar} disabled={salvando} className="relative overflow-hidden">
            {salvando ? "Salvando…" : "Confirmar e salvar"}
            {salvando && (
              <i
                aria-hidden="true"
                className="absolute bottom-0 left-0 h-0.5 bg-current opacity-50 motion-safe:animate-progresso-lento"
              />
            )}
          </Button>
        </div>
      }
    >
      <div className="space-y-2">
        {mudancas.map((m, i) => (
          <div
            key={i}
            // core/0048 (C21): as linhas do "de → para" entram em cascata.
            style={{ "--i": i } as CSSProperties}
            className="cascata-item min-w-0 rounded-forma-md border border-gray-200 p-2.5 text-sm"
          >
            <p className="text-xs font-medium uppercase tracking-wide text-gray-400">
              {m.rotulo}
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="inline-flex max-w-full items-center gap-1 break-words rounded bg-gray-100 px-1.5 py-0.5 text-gray-500 line-through">
                <Amostra cor={m.corDe} />
                {m.de}
              </span>
              <span className="text-gray-400">→</span>
              <span className="inline-flex max-w-full items-center gap-1 break-words rounded bg-green-50 px-1.5 py-0.5 font-medium text-green-700">
                <Amostra cor={m.corPara} />
                {m.para}
              </span>
            </div>
          </div>
        ))}
      </div>
    </BottomSheet>
  );
}
