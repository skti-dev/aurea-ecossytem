import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode
} from "react";
import { Button } from "./button.js";
import { BottomSheet } from "./bottom-sheet.js";

interface OpcoesConfirm {
  titulo: string;
  mensagem?: ReactNode;
  textoConfirmar?: string;
  textoCancelar?: string;
  /** Ação destrutiva → botão principal em vermelho. */
  perigo?: boolean;
}

type Confirmar = (opcoes: OpcoesConfirm) => Promise<boolean>;

const ConfirmCtx = createContext<Confirmar | null>(null);

/**
 * Provider de confirmações imperativas no estilo bottom sheet — substitui o
 * `window.confirm` nativo (feio e fora do padrão mobile). Uso:
 *   const confirmar = useConfirm();
 *   if (await confirmar({ titulo, mensagem })) { ...faz a ação... }
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [aberto, setAberto] = useState(false);
  const [opcoes, setOpcoes] = useState<OpcoesConfirm | null>(null);
  const resolverRef = useRef<((v: boolean) => void) | null>(null);

  const confirmar = useCallback<Confirmar>((opcoes) => {
    setOpcoes(opcoes);
    setAberto(true);
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  // Resolve a promise e fecha; as opções ficam até a próxima chamada para não
  // "piscar" vazio durante a animação de saída.
  const responder = useCallback((resultado: boolean) => {
    resolverRef.current?.(resultado);
    resolverRef.current = null;
    setAberto(false);
  }, []);

  return (
    <ConfirmCtx.Provider value={confirmar}>
      {children}
      <BottomSheet
        aberto={aberto}
        onFechar={() => responder(false)}
        titulo={opcoes?.titulo}
        rodape={
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="sm" onClick={() => responder(false)}>
              {opcoes?.textoCancelar ?? "Cancelar"}
            </Button>
            <Button
              size="sm"
              className={opcoes?.perigo ? "bg-red-600 hover:bg-red-700" : undefined}
              onClick={() => responder(true)}
            >
              {opcoes?.textoConfirmar ?? "Confirmar"}
            </Button>
          </div>
        }
      >
        {opcoes?.mensagem && (
          <p className="text-sm leading-relaxed text-gray-600">{opcoes.mensagem}</p>
        )}
      </BottomSheet>
    </ConfirmCtx.Provider>
  );
}

export function useConfirm() {
  const ctx = useContext(ConfirmCtx);
  if (!ctx) {
    throw new Error("useConfirm precisa estar dentro de <ConfirmProvider>.");
  }
  return ctx;
}
