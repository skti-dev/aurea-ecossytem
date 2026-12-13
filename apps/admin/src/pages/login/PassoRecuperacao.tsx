import { useState, type FormEvent } from "react";
import { Button } from "@aurea/ui";
import type { AdminSessao } from "@aurea/contracts";
import { entrarComRecuperacao } from "../../lib/api/auth.js";
import { pedeRecomecar, textoDoErro, travaTentativas } from "../../lib/textosErro.js";
import { Aviso, Campo, inputClass } from "../../components/campos.js";
import { TempoDoDesafio } from "./TempoDoDesafio.js";

interface Props {
  desafioToken: string;
  /** Quando a resposta da senha chegou: o mesmo desafio do passo anterior, o prazo não renova (core/0049). */
  recebidoEm: number;
  aoConcluir: (sessao: AdminSessao) => void;
  aoExpirarDesafio: () => void;
  aoVoltar: () => void;
}

/**
 * O quebra-vidro: um dos 10 códigos de recuperação, para quem perdeu o telefone.
 *
 * ⚠️ **Reusa o MESMO `desafioToken`** do passo do TOTP — não volta ao passo da senha. Quem
 * chegou aqui já provou a senha, e o código de recuperação é o segundo fator alternativo, não
 * um atalho que dispensa o primeiro.
 *
 * ⚠️ **Cada código serve uma vez só.** A api o apaga dentro da mesma transação que emite a
 * sessão, então não existe desfecho "código gasto, sessão não emitida".
 */
export function PassoRecuperacao({ desafioToken, recebidoEm, aoConcluir, aoExpirarDesafio, aoVoltar }: Props) {
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [travado, setTravado] = useState(false);
  const [enviando, setEnviando] = useState(false);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    setEnviando(true);
    try {
      aoConcluir(await entrarComRecuperacao({ desafioToken, codigo: codigo.trim() }));
    } catch (erroApi) {
      if (pedeRecomecar(erroApi)) {
        aoExpirarDesafio();
        return;
      }
      if (travaTentativas(erroApi)) {
        setTravado(true);
      }
      setErro(textoDoErro(erroApi));
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-600">
        Use um dos códigos de recuperação que você guardou quando ativou o app autenticador.
        Cada código serve uma única vez.
      </p>

      <TempoDoDesafio recebidoEm={recebidoEm} />

      <form onSubmit={enviar} className="space-y-4" noValidate>
        <Campo label="Código de recuperação">
          <input
            autoComplete="off"
            autoFocus
            required
            disabled={travado}
            className={`${inputClass} font-mono`}
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
          />
        </Campo>

        {erro && <Aviso tom="erro">{erro}</Aviso>}

        <Button type="submit" className="w-full" disabled={enviando || travado || !codigo.trim()}>
          {enviando ? "Verificando…" : "Entrar"}
        </Button>
      </form>

      <button
        type="button"
        onClick={aoVoltar}
        className="w-full text-center text-sm text-primaria-600 hover:underline"
      >
        Voltar e usar o app autenticador
      </button>
    </div>
  );
}
