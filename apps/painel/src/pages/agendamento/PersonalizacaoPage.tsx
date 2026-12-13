import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { useForm } from "react-hook-form";
import { Link } from "react-router-dom";
import { Button, Esqueleto, fundoEhCapa, fundoPreset, useConfirm, varsDaForma, varsDaRampa } from "@aurea/ui";
import { BarraSalvar } from "../../components/BarraSalvar";
import {
  artigoDefinido,
  Forma,
  FORMA_PADRAO,
  ICONE_PRESET_PADRAO,
  IconePreset,
  ROTULOS_PADRAO,
  resolverRotulos,
  type ChaveRotulo,
  type GeneroTermo,
  type Personalizacao,
  type PersonalizacaoInput
} from "@aurea/contracts";
import { Campo, Card, TituloSecao, inputClass } from "../../components/campos";
import {
  ConfirmarAlteracoesModal,
  type Mudanca
} from "../../components/ConfirmarAlteracoesModal";
import {
  usePersonalizacao,
  useAtualizarPersonalizacao,
  useSubirImagem,
  useRemoverImagem
} from "../../hooks/usePersonalizacao";
import { useToast } from "../../contexts/ToastContext";
import { useEstabelecimento } from "../../hooks/useEstabelecimento";
import { mensagemErro } from "../../lib/erros";

/** Chaves do dicionário, na ordem de exibição. */
const CHAVES = Object.keys(ROTULOS_PADRAO) as ChaveRotulo[];

/** Rótulo leigo de cada chave do dicionário (para o formulário). */
const ROTULO_LABEL: Record<ChaveRotulo, string> = {
  servico: 'Como chamar "serviço"',
  servicoPlural: 'No plural (serviços)',
  profissional: 'Como chamar "profissional"',
  profissionalPlural: 'No plural (profissionais)',
  agendarAcao: "Texto do botão de agendar"
};

/**
 * Onde cada texto aparece na página de agendamento — é o que o "?" de cada campo mostra.
 * O exemplo usa a própria palavra digitada, para o assinante ver o resultado final.
 */
function exemploRotulo(
  k: ChaveRotulo,
  termo: (c: ChaveRotulo) => string,
  artigoServico: string,
  artigoProfissional: string
): string {
  switch (k) {
    case "servico":
      return `Título do passo: “Escolha ${artigoServico} ${termo("servico")}”.`;
    case "servicoPlural":
      return `Resumo do pedido e avisos: “Sem ${termo("servicoPlural")} disponíveis”.`;
    case "profissional":
      return `Título do passo: “Escolha ${artigoProfissional} ${termo("profissional")}”.`;
    case "profissionalPlural":
      return `Aviso de lista vazia: “Sem ${termo("profissionalPlural")} disponíveis”.`;
    case "agendarAcao":
      return `Texto no topo da página e no botão que confirma: “${termo("agendarAcao")}”.`;
  }
}

/** Presets de fundo e seus nomes leigos. */
const PRESETS = IconePreset.options;
const PRESET_NOME: Record<string, string> = {
  aurea: "Limpo (padrão)",
  // core/0047: os fundos foram redesenhados; as chaves são as do contrato, os nomes seguem o desenho novo.
  ondas: "Capa",
  grade: "Arcos",
  bolhas: "Malha com grão"
};

/**
 * Formas da interface (core/0047), com o nome leigo e o que muda. A miniatura de cada botão desenha o canto de verdade
 * (pela mesma `varsDaForma` da página do cliente).
 */
const FORMAS = Forma.options;
const FORMA_NOME: Record<Forma, string> = {
  reta: "Reta",
  suave: "Suave (padrão)",
  redonda: "Redonda"
};

/** Termos que têm gênero configurável, com o rótulo leigo da pergunta. */
const TERMOS_GENERO = [
  { campo: "servicoGenero", label: "O serviço é…", chave: "servico" },
  { campo: "profissionalGenero", label: "O profissional é…", chave: "profissional" }
] as const;

interface FormValues {
  corPrimaria: string;
  iconePreset: IconePreset;
  forma: Forma;
  servicoGenero: GeneroTermo;
  profissionalGenero: GeneroTermo;
  /** Overrides do dicionário; "" = usar o padrão. */
  rotulos: Record<ChaveRotulo, string>;
}

/** Personalização (resolvida) → valores do formulário (override vazio quando = padrão). */
function paraForm(p: Personalizacao): FormValues {
  const rotulos = {} as Record<ChaveRotulo, string>;
  for (const k of CHAVES) {
    rotulos[k] = p.rotulos[k] === ROTULOS_PADRAO[k] ? "" : p.rotulos[k];
  }
  return {
    corPrimaria: p.corPrimaria,
    iconePreset: p.iconePreset,
    forma: p.forma,
    servicoGenero: p.servicoGenero,
    profissionalGenero: p.profissionalGenero,
    rotulos
  };
}

/** Valores do formulário → contrato de entrada (só overrides reais viram chave). */
function paraInput(v: FormValues): PersonalizacaoInput {
  const rotulos: PersonalizacaoInput["rotulos"] = {};
  for (const k of CHAVES) {
    const t = v.rotulos[k]?.trim();
    if (t && t !== ROTULOS_PADRAO[k]) rotulos[k] = t;
  }
  return {
    corPrimaria: v.corPrimaria.toUpperCase(),
    iconePreset: v.iconePreset,
    forma: v.forma,
    servicoGenero: v.servicoGenero,
    profissionalGenero: v.profissionalGenero,
    rotulos
  };
}

function diffPersonalizacao(base: Personalizacao, v: FormValues): Mudanca[] {
  const novo = paraInput(v);
  const novosRotulos = resolverRotulos(novo.rotulos);
  const out: Mudanca[] = [];

  if (novo.corPrimaria.toUpperCase() !== base.corPrimaria.toUpperCase()) {
    out.push({
      rotulo: "Cor principal",
      de: base.corPrimaria,
      para: novo.corPrimaria,
      corDe: base.corPrimaria,
      corPara: novo.corPrimaria
    });
  }
  if (novo.iconePreset !== base.iconePreset) {
    out.push({
      rotulo: "Fundo da página",
      de: PRESET_NOME[base.iconePreset] ?? base.iconePreset,
      para: PRESET_NOME[novo.iconePreset] ?? novo.iconePreset
    });
  }
  const formaNova = novo.forma ?? FORMA_PADRAO;
  if (formaNova !== base.forma) {
    out.push({ rotulo: "Forma", de: FORMA_NOME[base.forma], para: FORMA_NOME[formaNova] });
  }
  const genLabel = (g: GeneroTermo) => (g === "f" ? "Feminino" : "Masculino");
  if (novo.servicoGenero !== base.servicoGenero) {
    out.push({
      rotulo: 'Gênero de "serviço"',
      de: genLabel(base.servicoGenero),
      para: genLabel(novo.servicoGenero)
    });
  }
  if (novo.profissionalGenero !== base.profissionalGenero) {
    out.push({
      rotulo: 'Gênero de "profissional"',
      de: genLabel(base.profissionalGenero),
      para: genLabel(novo.profissionalGenero)
    });
  }
  for (const k of CHAVES) {
    if (novosRotulos[k] !== base.rotulos[k]) {
      out.push({ rotulo: ROTULO_LABEL[k], de: base.rotulos[k], para: novosRotulos[k] });
    }
  }
  return out;
}

/**
 * CSS vars da rampa (escopadas ao container de preview — não afetam o painel). O mesmo
 * helper que o tema das duas apps usa: a prévia mostra a rampa INTEIRA, igual à tela real.
 * A cópia à mão que morava aqui setava 4 das 5 vars — o `--cor-primaria-100` ficava para
 * trás e o tint da prévia mentia.
 */
function varsDaCor(cor: string, forma: Forma): CSSProperties {
  return { ...varsDaRampa(cor), ...varsDaForma(forma) } as CSSProperties;
}

export function PersonalizacaoPage() {
  const { data: atual, isLoading } = usePersonalizacao();
  const salvar = useAtualizarPersonalizacao();
  const subirImg = useSubirImagem();
  const removerImg = useRemoverImagem();
  // Nome real na prévia (core/0016). Declarado ANTES do `return` antecipado abaixo.
  const { data: estabelecimento } = useEstabelecimento();
  const toast = useToast();
  const pedirConfirmacao = useConfirm();
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { isDirty }
  } = useForm<FormValues>();
  const [pendente, setPendente] = useState<FormValues | null>(null);

  useEffect(() => {
    if (atual) reset(paraForm(atual));
  }, [atual, reset]);

  if (isLoading) return <Esqueleto linhas={3} altura={120} rotulo="Carregando a personalização…" />;

  const cor = watch("corPrimaria") || "#6366F1";
  const presetSel = watch("iconePreset") ?? ICONE_PRESET_PADRAO;
  const formaSel = watch("forma") ?? FORMA_PADRAO;
  const servicoGenero = watch("servicoGenero") ?? "m";
  const profissionalGenero = watch("profissionalGenero") ?? "m";
  // Rótulos para o preview: override digitado ou o padrão.
  const rotuloPreview = (k: ChaveRotulo) => watch(`rotulos.${k}`)?.trim() || ROTULOS_PADRAO[k];

  function onSubmit(v: FormValues) {
    if (!atual) return;
    const mudancas = diffPersonalizacao(atual, v);
    if (!mudancas.length) {
      toast.info("Nenhuma alteração para salvar.");
      return;
    }
    setPendente(v);
  }

  function confirmar() {
    if (!pendente) return;
    salvar.mutate(paraInput(pendente), {
      onSuccess: () => {
        toast.sucesso("Personalização salva.");
        setPendente(null);
      },
      onError: (e) => toast.erro(mensagemErro(e))
    });
  }

  // Logo: envio/remoção são IMEDIATOS (endpoint próprio), fora do salvamento diferido.
  function onEscolherLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    e.target.value = ""; // permite reenviar o mesmo arquivo
    if (!arquivo) return;
    subirImg.mutate(
      { tipo: "logo", arquivo },
      {
        onSuccess: () => toast.sucesso("Logo atualizado."),
        onError: (err) => toast.erro(mensagemErro(err))
      }
    );
  }
  async function onRemoverLogo() {
    const ok = await pedirConfirmacao({
      titulo: "Remover o logo?",
      mensagem: "A imagem será apagada. Você poderá enviar outra depois.",
      textoConfirmar: "Remover",
      textoCancelar: "Voltar",
      perigo: true
    });
    if (!ok) return;
    removerImg.mutate("logo", {
      onSuccess: () => toast.sucesso("Logo removido."),
      onError: (err) => toast.erro(mensagemErro(err))
    });
  }

  const salvarPeloAtalho = handleSubmit(onSubmit);
  // core/0048 (C20): a barra fixa de salvar (só no celular) — com alteração, sem o modal aberto.
  const barraVisivel = isDirty && !pendente;
  const nomeEstabelecimento = estabelecimento?.nome || "Seu estabelecimento";

  return (
    <section className={barraVisivel ? "pb-24 sm:pb-0" : undefined}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <TituloSecao>Personalização</TituloSecao>
        {isDirty && (
          <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800 motion-safe:animate-pulso">
            ● Alterações não salvas
          </span>
        )}
      </div>
      <p className="mb-3 text-sm text-gray-500">
        Deixe a página de agendamento com a cara do seu negócio. Sem mexer em nada, ela já
        vem bonita no padrão Aurea.
      </p>

      {/* O nome do estabelecimento mudou para a tela Conta (core/0040, #78): fora do paywall. A
          prévia abaixo continua com o nome real (`useEstabelecimento`). */}
      <p className="mb-4 text-sm text-gray-500">
        O nome do estabelecimento fica em{" "}
        <Link to="/conta" className="font-medium text-gray-700 underline">
          Conta
        </Link>
        .
      </p>

      {/* core/0048 (C17): a prévia vem ANTES do formulário no celular (quem muda a cor vê o efeito); no `lg` ela fica
          ao lado e gruda ao rolar (a casca usa `overflow-x-clip`, que não vira contêiner de rolagem). */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
        <div className="lg:sticky lg:top-4 lg:order-2 lg:self-start">
          <p className="mb-2 text-sm font-medium text-gray-700">Prévia</p>
          <PreviaAgendar
            cor={cor}
            forma={formaSel}
            preset={presetSel}
            logoUrl={atual?.logoUrl ?? null}
            nome={nomeEstabelecimento}
            olho={rotuloPreview("agendarAcao")}
            frase={
              <>
                Escolha {artigoDefinido(servicoGenero)}{" "}
                <span className="font-medium text-primaria-600">{rotuloPreview("servico")}</span> e{" "}
                {artigoDefinido(profissionalGenero)}{" "}
                <span className="font-medium text-primaria-600">{rotuloPreview("profissional")}</span>.
              </>
            }
          />
          <p className="mt-2 text-xs text-gray-400">
            É só uma amostra — a página real do cliente pode ter mais detalhes.
          </p>
        </div>

        <Card
          className={`transition-shadow duration-base ease-saida lg:order-1 ${isDirty ? "ring-2 ring-amber-300" : ""}`}
        >
          <form onSubmit={salvarPeloAtalho} className="space-y-5">
            {/* Ordem = do mais visual ao mais textual: logo → cor → fundo → forma → textos → gênero. */}
            <Campo
              label="Logo"
              dica="Aparece no topo da página de agendamento. PNG, JPG ou WebP, até 2 MB. É salvo na hora."
            >
              <div className="flex items-center gap-3">
                {atual?.logoUrl ? (
                  <img
                    src={atual.logoUrl}
                    alt="Logo atual"
                    className="h-12 w-12 rounded-forma-sm border object-contain"
                  />
                ) : (
                  <div className="flex h-12 w-12 items-center justify-center rounded-forma-sm border border-dashed text-[10px] text-gray-400">
                    sem logo
                  </div>
                )}
                <label className="inline-flex h-10 cursor-pointer items-center rounded-forma-botao border border-gray-300 px-3 text-sm font-medium hover:bg-gray-50">
                  {subirImg.isPending ? "Enviando…" : "Enviar imagem"}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="hidden"
                    disabled={subirImg.isPending}
                    onChange={onEscolherLogo}
                  />
                </label>
                {atual?.logoUrl && (
                  <button
                    type="button"
                    onClick={onRemoverLogo}
                    disabled={removerImg.isPending}
                    className="text-sm text-red-600 hover:underline disabled:opacity-50"
                  >
                    Remover
                  </button>
                )}
              </div>
            </Campo>

            <Campo
              label="Cor principal"
              dica="A cor que pinta os botões e destaques da sua página de agendamento."
            >
              <div className="flex items-center gap-3">
                <input
                  type="color"
                  aria-label="Escolher cor principal"
                  className="h-11 w-14 shrink-0 cursor-pointer rounded-forma-sm border border-gray-300 bg-white p-1"
                  value={cor}
                  onChange={(e) =>
                    setValue("corPrimaria", e.target.value.toUpperCase(), {
                      shouldDirty: true
                    })
                  }
                />
                <input
                  type="text"
                  className={`${inputClass} h-11 font-mono uppercase`}
                  value={cor}
                  onChange={(e) =>
                    setValue("corPrimaria", e.target.value.toUpperCase(), {
                      shouldDirty: true
                    })
                  }
                  spellCheck={false}
                />
              </div>
            </Campo>

            <Campo
              label="Fundo da página"
              dica="Um desenho no topo da página de agendamento, na sua cor. 'Limpo' deixa sem desenho."
            >
              {/* core/0048 (C18): a miniatura mostra o resultado. */}
              <div className="grid grid-cols-4 gap-2">
                {PRESETS.map((p) => {
                  const ativo = presetSel === p;
                  return (
                    <button
                      key={p}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => setValue("iconePreset", p, { shouldDirty: true })}
                      className={`flex min-w-0 flex-col items-center gap-1.5 rounded-forma-md border p-1.5 text-xs font-semibold transition-[border-color,box-shadow] duration-rapida ease-saida ${
                        ativo
                          ? "border-primaria-500 text-primaria-700 ring-2 ring-primaria-100"
                          : "border-gray-200 text-gray-600 hover:border-gray-300"
                      }`}
                    >
                      <MiniaturaFundo preset={p} cor={cor} />
                      <span className="w-full truncate text-center">{PRESET_NOME[p] ?? p}</span>
                    </button>
                  );
                })}
              </div>
            </Campo>

            <Campo
              label="Forma"
              dica="O jeito dos cantos na página de agendamento: cartões, campos e botões. 'Reta' é mais sóbria; 'Redonda', mais leve."
            >
              <div className="grid grid-cols-3 gap-2">
                {FORMAS.map((f) => {
                  const ativo = formaSel === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      aria-pressed={ativo}
                      onClick={() => setValue("forma", f, { shouldDirty: true })}
                      className={`flex flex-col items-center gap-1.5 rounded-forma-md border px-2 pb-2 pt-3 text-xs font-semibold transition-[border-color,box-shadow] duration-rapida ease-saida ${
                        ativo
                          ? "border-primaria-500 text-primaria-700 ring-2 ring-primaria-100"
                          : "border-gray-200 text-gray-600 hover:border-gray-300"
                      }`}
                    >
                      {/* Miniatura: o canto de um cartão nessa forma. */}
                      <span
                        aria-hidden="true"
                        style={varsDaForma(f) as CSSProperties}
                        className="block h-7 w-12 rounded-tl-forma-lg border-l-2 border-t-2 border-current"
                      />
                      {FORMA_NOME[f]}
                    </button>
                  );
                })}
              </div>
            </Campo>

            <div className="space-y-3">
              <p className="text-sm font-medium text-gray-700">Textos customizados</p>
              <p className="-mt-1 text-xs text-gray-500">
                Deixe em branco para usar o texto padrão (mostrado em cinza). O “?” de cada
                campo mostra onde ele aparece.
              </p>
              {CHAVES.map((k) => (
                <Campo
                  key={k}
                  label={ROTULO_LABEL[k]}
                  dica={exemploRotulo(
                    k,
                    rotuloPreview,
                    artigoDefinido(servicoGenero),
                    artigoDefinido(profissionalGenero)
                  )}
                >
                  <input
                    type="text"
                    className={inputClass}
                    placeholder={ROTULOS_PADRAO[k]}
                    maxLength={40}
                    {...register(`rotulos.${k}`)}
                  />
                </Campo>
              ))}
            </div>

            <Campo
              label="Gênero das palavras"
              dica="Para o artigo aparecer certo na página (ex.: 'a consulta', 'o atendimento')."
            >
              <div className="space-y-2">
                {TERMOS_GENERO.map((t) => {
                  const val = watch(t.campo) ?? "m";
                  const termo = rotuloPreview(t.chave) || ROTULOS_PADRAO[t.chave];
                  return (
                    <div key={t.campo} className="flex items-center justify-between gap-3">
                      <span className="text-sm text-gray-600">{termo}</span>
                      <div className="flex overflow-hidden rounded-forma-sm border border-gray-300">
                        {(["m", "f"] as const).map((g) => (
                          <button
                            key={g}
                            type="button"
                            onClick={() => setValue(t.campo, g, { shouldDirty: true })}
                            className={`px-3 py-1.5 text-sm transition-colors duration-rapida ${
                              val === g
                                ? "bg-primaria-500 font-medium text-sobre-primaria"
                                : "bg-white text-gray-600 hover:bg-gray-50"
                            }`}
                          >
                            {g === "f" ? `a ${termo}` : `o ${termo}`}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </Campo>

            <div className="flex justify-end">
              <Button type="submit" disabled={!isDirty || salvar.isPending}>
                Salvar
              </Button>
            </div>
          </form>
        </Card>
      </div>

      <BarraSalvar
        visivel={barraVisivel}
        desabilitado={salvar.isPending}
        onSalvar={() => void salvarPeloAtalho()}
      />

      <ConfirmarAlteracoesModal
        aberto={!!pendente}
        titulo="Confirmar personalização"
        mudancas={atual && pendente ? diffPersonalizacao(atual, pendente) : []}
        salvando={salvar.isPending}
        onConfirmar={confirmar}
        onCancelar={() => setPendente(null)}
      />
    </section>
  );
}

/**
 * A prévia da página de agendamento (core/0048, C17/C23). As CSS vars da cor e da forma ficam SÓ neste contêiner (o
 * resto do painel não muda). Espelha o cabeçalho do agendar (`components/fluxo/CabecalhoMarca.tsx`): em cartão, com o
 * nome em `text-gray-900`; na Capa, sobre a faixa na cor da loja, com o logo num fundo branco e o texto na cor
 * calculada para o 600. Altura fixa: compacta no celular, maior no `lg`.
 */
function PreviaAgendar({
  cor,
  forma,
  preset,
  logoUrl,
  nome,
  olho,
  frase
}: {
  cor: string;
  forma: Forma;
  preset: IconePreset;
  logoUrl: string | null;
  nome: string;
  olho: string;
  frase: ReactNode;
}) {
  const capa = fundoEhCapa(preset);
  return (
    <div
      style={varsDaCor(cor, forma)}
      className="h-60 overflow-hidden rounded-xl border bg-white shadow-sm lg:h-[28rem]"
    >
      <div className="h-full space-y-3 p-4 transition-colors duration-base" style={fundoPreset(preset)}>
        {capa ? (
          <div className="flex items-center gap-3 px-1 pt-1 text-sobre-primaria-600">
            {logoUrl && (
              <img src={logoUrl} alt="" className="h-11 w-11 shrink-0 rounded-forma-md bg-white object-contain p-1" />
            )}
            <div className="min-w-0">
              <p className="text-xs font-semibold uppercase tracking-wide">{olho}</p>
              <p className="truncate font-titulo text-lg font-bold">{nome}</p>
            </div>
          </div>
        ) : (
          <div className="rounded-forma-lg border border-gray-100 bg-white p-3 shadow-sm">
            <div className="flex items-center gap-3">
              {logoUrl && <img src={logoUrl} alt="" className="h-12 w-12 shrink-0 rounded-forma-md object-contain" />}
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wide text-primaria-600">{olho}</p>
                <p className="truncate font-titulo text-lg font-bold text-gray-900">{nome}</p>
              </div>
            </div>
          </div>
        )}
        <div className="space-y-3 rounded-forma-lg border border-gray-100 bg-white p-3 shadow-sm">
          <p className="text-sm text-gray-600">{frase}</p>
          <button
            type="button"
            tabIndex={-1}
            className="w-full rounded-forma-botao bg-primaria-500 py-2 text-sm font-medium text-sobre-primaria transition-colors duration-base hover:bg-primaria-600 hover:text-sobre-primaria-600"
          >
            {olho}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * Miniatura de um fundo (core/0048, C18): a página desenhada em TAMANHO REAL (360×480) e reduzida por escala — os
 * fundos são ancorados em px, e desenhados direto numa caixa pequena ficariam lisos e iguais.
 */
function MiniaturaFundo({ preset, cor }: { preset: IconePreset; cor: string }) {
  const capa = fundoEhCapa(preset);
  return (
    <span aria-hidden="true" className="relative block h-24 w-[4.5rem] overflow-hidden rounded-forma-sm border border-gray-100">
      <span
        className="absolute left-0 top-0 block h-[480px] w-[360px] origin-top-left scale-[0.2] space-y-5 bg-gray-50 p-5"
        style={{ ...(varsDaRampa(cor) as CSSProperties), ...fundoPreset(preset) }}
      >
        <span
          className={`block h-24 rounded-[28px] ${capa ? "" : "bg-white shadow-sm"}`}
          style={capa ? undefined : undefined}
        >
          <span className="flex h-full items-center gap-5 px-5">
            <span className={`block h-14 w-14 rounded-2xl ${capa ? "bg-white" : "bg-primaria-500"}`} />
            <span
              className="block h-6 w-40 rounded-full opacity-80"
              style={{ backgroundColor: capa ? "var(--cor-texto-primaria-600, #ffffff)" : "#111827" }}
            />
          </span>
        </span>
        <span className="block h-24 rounded-[28px] bg-white shadow-sm" />
        <span className="block h-24 rounded-[28px] bg-white shadow-sm" />
      </span>
    </span>
  );
}
