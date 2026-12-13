import { useEffect, useMemo, useState } from "react";
import { Combobox } from "@aurea/ui";
import { PAISES, separarE164, type Pais } from "../lib/telefone";
import { CAMPO } from "./fluxo/estilo";

/**
 * Entrada de telefone com seleção internacional (padrão Brasil), para a tela pública (0003).
 * Emite o valor já em **E.164** (`+<código do país><dígitos>`) — o formato que o contrato
 * `ConfirmarReservaInput.telefone` espera. A máscara é só visual; o que sai é canônico.
 */

const somenteDigitos = (v: string) => v.replace(/\D/g, "");

/** Máscara visual brasileira: (99) 99999-9999 (ou 8 dígitos: (99) 9999-9999). */
function mascararBR(digitos: string): string {
  const d = digitos.slice(0, 11);
  if (d.length <= 2) return d;
  const ddd = d.slice(0, 2);
  const resto = d.slice(2);
  if (resto.length <= 4) return `(${ddd}) ${resto}`;
  const corte = resto.length >= 9 ? 5 : 4; // celular (9) x fixo (8)
  return `(${ddd}) ${resto.slice(0, corte)}-${resto.slice(corte)}`;
}

/** Agrupamento genérico (não-BR): só espaça a cada 3-4 dígitos para legibilidade. */
function mascararGenerico(digitos: string): string {
  return digitos.replace(/(\d{1,4})(?=(\d{4})+$)/g, "$1 ").trim();
}

interface Props {
  /** Callback com o E.164 quando válido, ou `null` enquanto incompleto. */
  onChange: (e164: string | null) => void;
  id?: string;
  /**
   * E.164 lembrado do consumidor com sessão (0023, D12). Lido SÓ na montagem: quem usa remonta o
   * componente (`key`) quando o valor chega depois. É emitido UMA vez por `onChange` na montagem,
   * para o formulário (que guarda o telefone em estado próprio) enxergar o campo preenchido. Fora
   * da lista de países, o campo fica vazio em Brasil (`separarE164`) e nada é emitido.
   */
  valorInicial?: string | null;
}

export function TelefoneInput({ onChange, id = "telefone", valorInicial }: Props) {
  const [inicial] = useState(() => separarE164(valorInicial));
  const [isoPais, setIsoPais] = useState(inicial?.iso ?? "BR");
  const [nacional, setNacional] = useState(inicial?.nacional ?? "");

  // 0023: o valor lembrado vale como se tivesse sido digitado. Só na montagem, de propósito.
  useEffect(() => {
    const p = inicial && PAISES.find((x) => x.iso === inicial.iso);
    if (p) emitir(inicial.nacional, p);
  }, []);

  const pais = useMemo(
    () => PAISES.find((p) => p.iso === isoPais) ?? PAISES[0]!,
    [isoPais]
  );

  /**
   * 🔴 A guarda que a 0012 acrescentou, e o unico ajuste de logica permitido neste arquivo.
   *
   * Enquanto o seletor era um `<select>`, o `iso` so podia vir de uma `<option>` que o proprio
   * componente emitiu — o laco era fechado e o `?? PAISES[0]` nunca disparava. Um
   * `onSelecionar(chave: string)` generico, vindo de outro pacote, ABRE esse laco: uma chave
   * fora da lista cairia silenciosamente em Brasil e emitiria um E.164 sintaticamente perfeito
   * e semanticamente falso (ex.: numero dos EUA virando `+55...`), que o regex do servidor nao
   * tem como distinguir. Superficie publica e anonima: ignorar a troca e a resposta certa.
   */
  const paisPorIso = (iso: string) => PAISES.find((p) => p.iso === iso) ?? null;

  function emitir(digitos: string, p: Pais) {
    const valido = p.digitos.includes(digitos.length);
    onChange(valido ? `+${p.ddi}${digitos}` : null);
  }

  function aoDigitar(v: string) {
    const max = Math.max(...pais.digitos);
    const digitos = somenteDigitos(v).slice(0, max);
    setNacional(digitos);
    emitir(digitos, pais);
  }

  function aoTrocarPais(iso: string) {
    const p = paisPorIso(iso);
    if (!p) return; // chave desconhecida: mantem o pais atual em vez de virar Brasil.
    setIsoPais(iso);
    const digitos = somenteDigitos(nacional).slice(0, Math.max(...p.digitos));
    setNacional(digitos);
    emitir(digitos, p);
  }

  const exibido =
    pais.iso === "BR" ? mascararBR(nacional) : mascararGenerico(nacional);

  return (
    <div className="flex gap-2">
      <label className="sr-only" htmlFor={`${id}-pais`}>
        País
      </label>
      <Combobox
        // 🔴 O `id` pousa no GATILHO, e e por isso que o `<label htmlFor>` acima continua
        // valendo — ele e um dos dois unicos `htmlFor` do monorepo, e o unico do `agendar`.
        id={`${id}-pais`}
        // 🔴 `chave: p.iso`, nunca `p.ddi`: e o que `aoTrocarPais` resolve. Ver a guarda la.
        opcoes={PAISES.map((p) => ({
          chave: p.iso,
          // O nome do pais entra na OPCAO (o ganho real: hoje a lista so mostra bandeira e
          // DDI, e achar Portugal exige reconhecer a bandeira). O gatilho segue curto, que a
          // linha divide espaco com o campo do numero e nao pode estourar em 360px.
          rotulo: `${p.bandeira} ${p.nome} +${p.ddi}`,
          rotuloCurto: `${p.bandeira} +${p.ddi}`,
          busca: `${p.nome} ${p.iso} ${p.ddi}`
        }))}
        selecionado={isoPais}
        onSelecionar={aoTrocarPais}
        variante="telaCheia"
        className="h-12 shrink-0 rounded-forma-sm border border-gray-300 bg-white px-2.5 text-sm"
        rotuloAcessivel="Código do país"
        textoVazio="Nenhum país disponível."
        textoSemResultado="Nenhum país encontrado."
      />
      <input
        id={id}
        type="tel"
        inputMode="numeric"
        autoComplete="tel-national"
        required
        value={exibido}
        onChange={(e) => aoDigitar(e.target.value)}
        placeholder={pais.iso === "BR" ? "(11) 99999-9999" : "número"}
        className={`min-w-0 flex-1 ${CAMPO}`}
      />
    </div>
  );
}
