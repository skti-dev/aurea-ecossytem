import { avaliarForcaSenha, type NivelSenha } from "@aurea/contracts";

interface Props {
  senha: string;
  /** Outros dados do cadastro — senha derivada deles é recusada. */
  contexto: string[];
}

/**
 * Indicador de força da senha (0006).
 *
 * ⚠️ Não reimplementa regra nenhuma: chama `avaliarForcaSenha` de `@aurea/contracts`, a MESMA
 * função que a API usa para recusar. Se este componente tivesse a própria noção de "forte", a
 * tela diria "forte" para algo que o servidor rejeita — ou pior, o contrário.
 */

const ROTULO: Record<NivelSenha, string> = {
  muito_fraca: "Muito fraca",
  fraca: "Fraca",
  razoavel: "Razoável",
  forte: "Forte"
};

const COR: Record<NivelSenha, string> = {
  muito_fraca: "bg-red-500",
  fraca: "bg-orange-500",
  razoavel: "bg-yellow-500",
  forte: "bg-green-600"
};

const COR_TEXTO: Record<NivelSenha, string> = {
  muito_fraca: "text-red-600",
  fraca: "text-orange-600",
  razoavel: "text-yellow-700",
  forte: "text-green-700"
};

export function MedidorSenha({ senha, contexto }: Props) {
  if (!senha) return null;

  const { nivel, pontos, motivos } = avaliarForcaSenha(senha, contexto);

  return (
    <div className="space-y-1" aria-live="polite">
      <div className="flex gap-1" role="presentation">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className={`h-1 flex-1 rounded-full ${i <= pontos ? COR[nivel] : "bg-gray-200"}`}
          />
        ))}
      </div>
      <p className={`text-xs font-medium ${COR_TEXTO[nivel]}`}>
        Força da senha: {ROTULO[nivel]}
      </p>
      {/*
        Enquanto a senha não passa no piso, `motivos` são as RECUSAS (o que falta para ser
        aceita). Depois que passa, são DICAS de melhoria. Os dois casos ajudam quem digita, e
        por isso a lista é a mesma — o que muda é o rótulo acima dela.
      */}
      {motivos.length > 0 && (
        <ul className="space-y-0.5 text-xs text-gray-500">
          {motivos.map((m) => (
            <li key={m}>• {m}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
