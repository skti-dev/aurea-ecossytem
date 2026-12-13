import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode
} from "react";

type Tipo = "sucesso" | "erro" | "info";

interface Toast {
  id: number;
  tipo: Tipo;
  msg: string;
  /** core/0049: esmaecendo antes de sair da lista. */
  saindo?: boolean;
}

interface ToastAPI {
  sucesso: (msg: string) => void;
  erro: (msg: string) => void;
  info: (msg: string) => void;
}

const ToastCtx = createContext<ToastAPI | null>(null);

const cores: Record<Tipo, string> = {
  sucesso: "bg-green-600 text-white",
  erro: "bg-red-600 text-white",
  info: "bg-gray-800 text-white"
};

/** Quanto o toast fica na tela, em ms (a linha de tempo embaixo mostra o que falta). */
const DURACAO_TOAST = 3800;
/** Quanto dura o esmaecer da saída, em ms (`duration-rapida`). */
const DURACAO_SAIDA = 160;

/**
 * Provider de notificações efêmeras (toasts). Auto-dismiss e clicável para fechar.
 *
 * core/0049 (C7): o mesmo desenho do painel da 0048, sem a parte da barra de baixo (o admin não tem): canto de baixo à
 * direita, entra subindo, sai esmaecendo, e uma linha mostra o tempo que falta. Abaixo de `sm`, ocupa a largura.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const idRef = useRef(0);

  // Esmaece e só então tira da lista. Chamar duas vezes (clique + tempo) é inofensivo.
  const remover = useCallback((id: number) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, saindo: true } : x)));
    window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), DURACAO_SAIDA);
  }, []);

  const push = useCallback(
    (tipo: Tipo, msg: string) => {
      const id = (idRef.current += 1);
      setToasts((t) => [...t, { id, tipo, msg }]);
      window.setTimeout(() => remover(id), DURACAO_TOAST);
    },
    [remover]
  );

  const api = useMemo<ToastAPI>(
    () => ({
      sucesso: (m) => push("sucesso", m),
      erro: (m) => push("erro", m),
      info: (m) => push("info", m)
    }),
    [push]
  );

  return (
    <ToastCtx.Provider value={api}>
      {children}
      <div className="pointer-events-none fixed inset-x-3 bottom-3 z-[100] flex flex-col gap-2 sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-full sm:max-w-xs">
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            onClick={() => remover(t.id)}
            className={`toast-entra pointer-events-auto relative cursor-pointer overflow-hidden rounded-xl px-4 py-3 text-sm font-medium shadow-lg transition-opacity duration-rapida ease-entrada ${
              t.saindo ? "opacity-0" : "opacity-100"
            } ${cores[t.tipo]}`}
          >
            {t.msg}
            {/* Quanto falta para sumir (parada com movimento reduzido). Cor fixa, não a rampa. */}
            <i aria-hidden="true" className="toast-tempo absolute inset-x-0 bottom-0 h-0.5 origin-left bg-white/45" />
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastCtx);
  if (!ctx) throw new Error("useToast precisa estar dentro de <ToastProvider>.");
  return ctx;
}
