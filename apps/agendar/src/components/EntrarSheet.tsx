import { useEffect, useRef, useState } from "react";
import { BottomSheet, Button } from "@aurea/ui";
import { EntrarConsumidorInput, SEGUNDOS_ENTRE_CODIGOS, SolicitarCodigoInput } from "@aurea/contracts";
import { useEntrar, useSolicitarCodigo } from "../hooks/useConsumidor";
import { limparCodigo } from "../lib/codigoAcesso";
import { mensagemDeErro } from "../lib/format";
import { BOTAO_TEXTO_IOS } from "./VoltarIOS";
import { CAMPO } from "./fluxo/estilo";

/**
 * Entrar com um código enviado por e-mail (0023). Dois passos, na MESMA aba (decisão P2: no
 * celular um link abriria no navegador embutido do app de e-mail, longe do carrinho).
 *
 * - **E-mail:** a mensagem depois de enviar é SEMPRE a mesma, porque a api responde igual exista
 *   ou não cadastro (e aqui ainda nem existe: ele nasce ao confirmar o código).
 * - **Código:** aceita colar "123 456" do e-mail (`limparCodigo`); o erro vem pelo `code` da api
 *   (`CODIGO_INVALIDO`), nunca pelo status.
 *
 * A validação local é a do contrato — UX. A barreira é a api.
 */
export function EntrarSheet({
  slug,
  aberto,
  onFechar
}: {
  slug: string;
  aberto: boolean;
  onFechar: () => void;
}) {
  const [passo, setPasso] = useState<"email" | "codigo">("email");
  const [email, setEmail] = useState("");
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [espera, setEspera] = useState(0);
  const solicitar = useSolicitarCodigo(slug);
  const entrar = useEntrar(slug);
  const campoCodigo = useRef<HTMLInputElement>(null);

  // Recomeça limpo a cada abertura.
  useEffect(() => {
    if (aberto) {
      setPasso("email");
      setCodigo("");
      setErro(null);
    }
  }, [aberto]);

  // Contagem do "Reenviar": a api ignora (em silêncio) pedidos a menos de 60 s.
  useEffect(() => {
    if (espera <= 0) return;
    const id = window.setTimeout(() => setEspera((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [espera]);

  useEffect(() => {
    if (passo === "codigo") campoCodigo.current?.focus();
  }, [passo]);

  async function pedirCodigo(e?: React.FormEvent) {
    e?.preventDefault();
    setErro(null);
    const validado = SolicitarCodigoInput.safeParse({ email });
    if (!validado.success) {
      setErro(validado.error.issues[0]?.message ?? "Informe um e-mail válido.");
      return;
    }
    try {
      await solicitar.mutateAsync(validado.data);
      setEmail(validado.data.email);
      setPasso("codigo");
      setEspera(SEGUNDOS_ENTRE_CODIGOS);
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  async function confirmar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    const validado = EntrarConsumidorInput.safeParse({ email, codigo });
    if (!validado.success) {
      setErro("O código tem 6 números.");
      return;
    }
    try {
      await entrar.mutateAsync(validado.data);
      onFechar();
    } catch (err) {
      setErro(mensagemDeErro(err));
    }
  }

  return (
    <BottomSheet
      arrastavel
      aberto={aberto}
      onFechar={onFechar}
      titulo="Entrar"
      subtitulo="Seu e-mail fica preenchido e confirmado nas próximas reservas."
    >
      {passo === "email" ? (
        <form noValidate onSubmit={pedirCodigo} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm" htmlFor="entrar-email">
            E-mail
            <input
              id="entrar-email"
              type="email"
              inputMode="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-describedby={erro ? "entrar-erro" : undefined}
              className={CAMPO}
              placeholder="voce@exemplo.com"
            />
          </label>
          {erro && <Erro texto={erro} />}
          <Button type="submit" size="lg" disabled={solicitar.isPending}>
            {solicitar.isPending ? "Enviando…" : "Enviar código"}
          </Button>
        </form>
      ) : (
        <form noValidate onSubmit={confirmar} className="flex flex-col gap-3">
          {/* A MESMA frase em qualquer desfecho: a api não diz se o e-mail tem cadastro. */}
          <p className="text-sm text-gray-600">
            Se o e-mail <strong className="break-all">{email}</strong> estiver certo, você recebe
            um código em instantes.
          </p>
          <label className="flex flex-col gap-1 text-sm" htmlFor="entrar-codigo">
            Código de 6 números
            <input
              ref={campoCodigo}
              id="entrar-codigo"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              value={codigo}
              onChange={(e) => setCodigo(limparCodigo(e.target.value))}
              aria-describedby={erro ? "entrar-erro" : undefined}
              className={`${CAMPO} h-14 text-center font-mono text-2xl tracking-[0.4em]`}
              placeholder="000000"
            />
          </label>
          {erro && <Erro texto={erro} />}
          <Button type="submit" size="lg" disabled={entrar.isPending}>
            {entrar.isPending ? "Entrando…" : "Entrar"}
          </Button>
          <div className="flex items-center justify-between text-sm">
            <button
              type="button"
              className={`${BOTAO_TEXTO_IOS} text-gray-600`}
              onClick={() => {
                setPasso("email");
                setErro(null);
              }}
            >
              Trocar e-mail
            </button>
            <button
              type="button"
              className={`${BOTAO_TEXTO_IOS} disabled:text-gray-400`}
              disabled={espera > 0 || solicitar.isPending}
              onClick={() => void pedirCodigo()}
            >
              {espera > 0 ? `Reenviar em ${espera}s` : "Reenviar código"}
            </button>
          </div>
        </form>
      )}
    </BottomSheet>
  );
}

function Erro({ texto }: { texto: string }) {
  return (
    <p id="entrar-erro" className="rounded-forma-md bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-700 ring-1 ring-red-100" role="alert">
      {texto}
    </p>
  );
}
