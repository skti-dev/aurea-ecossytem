import type { OpcaoCombobox } from "@aurea/ui";

/**
 * Fusos do seletor da Configuração (0004 → core/0012 → 0028).
 *
 * Até a 0028 eram só os 14 do Brasil, curados à mão. Agora são todas as zonas que o navegador
 * conhece (`Intl.supportedValuesOf("timeZone")`, 418 no Chrome), com os do Brasil primeiro e com
 * os rótulos de sempre. Quem garante que o fuso escolhido serve é o contrato, no servidor
 * (`fusoValido`): o navegador pode conhecer uma zona que o Node não conhece.
 *
 * ⚠️ O caro aqui não é renderizar, é ROTULAR. A medição da 0028 (ver a spec) deu ~40 ms para abrir
 * a lista com 418 itens e ~83 ms, no desktop, só para calcular o offset de cada zona — um
 * `Intl.DateTimeFormat` por zona, ~330 ms num celular intermediário, numa tarefa longa só. Por isso
 * a lista completa é montada em fatias, em tempo ocioso, uma vez por sessão.
 */

/** Os 14 do Brasil, na ordem de hoje (do mais usado ao menos usado). O offset é calculado. */
export const FUSOS: { tz: string; cidade: string; regiao: string }[] = [
  { tz: "America/Sao_Paulo", cidade: "Brasília", regiao: "SP, RJ, MG, Sul e Sudeste" },
  { tz: "America/Bahia", cidade: "Salvador", regiao: "Bahia" },
  { tz: "America/Fortaleza", cidade: "Fortaleza", regiao: "Ceará, RN, PB, PI, MA" },
  { tz: "America/Recife", cidade: "Recife", regiao: "Pernambuco" },
  { tz: "America/Maceio", cidade: "Maceió", regiao: "Alagoas, Sergipe" },
  { tz: "America/Belem", cidade: "Belém", regiao: "Pará, Amapá" },
  { tz: "America/Araguaina", cidade: "Araguaína", regiao: "Tocantins" },
  { tz: "America/Campo_Grande", cidade: "Campo Grande", regiao: "Mato Grosso do Sul" },
  { tz: "America/Cuiaba", cidade: "Cuiabá", regiao: "Mato Grosso" },
  { tz: "America/Manaus", cidade: "Manaus", regiao: "Amazonas (leste)" },
  { tz: "America/Boa_Vista", cidade: "Boa Vista", regiao: "Roraima" },
  { tz: "America/Porto_Velho", cidade: "Porto Velho", regiao: "Rondônia" },
  { tz: "America/Rio_Branco", cidade: "Rio Branco", regiao: "Acre" },
  { tz: "America/Noronha", cidade: "Fernando de Noronha", regiao: "PE (arquipélago)" }
];

/** Os 10 prefixos de região do runtime, em PT-BR. Um prefixo novo aparece como veio. */
export const REGIOES_PT: Record<string, string> = {
  Africa: "África",
  America: "América",
  Antarctica: "Antártida",
  Arctic: "Ártico",
  Asia: "Ásia",
  Atlantic: "Atlântico",
  Australia: "Austrália",
  Europe: "Europa",
  Indian: "Índico",
  Pacific: "Pacífico"
};

/**
 * Segmentos do meio dos ids de três partes (agendamento/0051, #131): "America/Argentina/Salta" → "Salta (Argentina,
 * América)". Um segmento novo aparece como veio, sem `_`.
 */
export const SUBREGIOES_PT: Record<string, string> = {
  Argentina: "Argentina",
  Indiana: "Indiana",
  Kentucky: "Kentucky",
  North_Dakota: "Dakota do Norte"
};

/**
 * Cidades com nome próprio em português (agendamento/0051, #131), pelo id COMPLETO — o resto fica com o nome do id.
 * Só exônimos de uso corrente: uma cidade que o português escreve igual não entra (o teste confere). Entram os ids
 * antigos que o Chrome lista (`Asia/Calcutta`) E os novos (`Asia/Kolkata`), que um fuso salvo pode ter.
 */
export const NOMES_PT: Record<string, string> = {
  // África
  "Africa/Accra": "Acra",
  "Africa/Addis_Ababa": "Adis Abeba",
  "Africa/Algiers": "Argel",
  "Africa/Asmera": "Asmara",
  "Africa/Conakry": "Conacri",
  "Africa/Djibouti": "Djibuti",
  "Africa/El_Aaiun": "El Aiune",
  "Africa/Johannesburg": "Joanesburgo",
  "Africa/Khartoum": "Cartum",
  "Africa/Lome": "Lomé",
  "Africa/Mogadishu": "Mogadíscio",
  "Africa/Ndjamena": "N'Djamena",
  "Africa/Niamey": "Niamei",
  "Africa/Ouagadougou": "Uagadugu",
  "Africa/Porto-Novo": "Porto Novo",
  "Africa/Sao_Tome": "São Tomé",
  "Africa/Tripoli": "Trípoli",
  "Africa/Tunis": "Túnis",
  // América
  "America/Anguilla": "Anguila",
  "America/Antigua": "Antígua",
  "America/Argentina/Cordoba": "Córdoba",
  "America/Argentina/Tucuman": "Tucumán",
  "America/Asuncion": "Assunção",
  "America/Bahia_Banderas": "Bahía de Banderas",
  "America/Bogota": "Bogotá",
  "America/Cancun": "Cancún",
  "America/Cayenne": "Caiena",
  "America/Cayman": "Ilhas Cayman",
  "America/Ciudad_Juarez": "Ciudad Juárez",
  "America/Cordoba": "Córdoba",
  "America/Curacao": "Curaçao",
  "America/Eirunepe": "Eirunepé",
  "America/Godthab": "Nuuk",
  "America/Grenada": "Granada",
  "America/Guadeloupe": "Guadalupe",
  "America/Guyana": "Guiana",
  "America/Martinique": "Martinica",
  "America/Mazatlan": "Mazatlán",
  "America/Merida": "Mérida",
  "America/Mexico_City": "Cidade do México",
  "America/Montevideo": "Montevidéu",
  "America/New_York": "Nova York",
  "America/Panama": "Panamá",
  "America/Port-au-Prince": "Porto Príncipe",
  "America/Puerto_Rico": "Porto Rico",
  "America/Santarem": "Santarém",
  "America/Santo_Domingo": "São Domingos",
  "America/St_Barthelemy": "São Bartolomeu",
  "America/St_Johns": "St. John's",
  "America/St_Kitts": "São Cristóvão",
  "America/St_Lucia": "Santa Lúcia",
  "America/St_Thomas": "Saint Thomas",
  "America/St_Vincent": "São Vicente",
  // Ásia
  "Asia/Aden": "Áden",
  "Asia/Amman": "Amã",
  "Asia/Ashgabat": "Asgabate",
  "Asia/Baghdad": "Bagdá",
  "Asia/Bahrain": "Bahrein",
  "Asia/Bangkok": "Bangcoc",
  "Asia/Beirut": "Beirute",
  "Asia/Bishkek": "Bisqueque",
  "Asia/Calcutta": "Calcutá",
  "Asia/Damascus": "Damasco",
  "Asia/Dhaka": "Daca",
  "Asia/Dili": "Díli",
  "Asia/Dushanbe": "Duchambé",
  "Asia/Hebron": "Hebrom",
  "Asia/Ho_Chi_Minh": "Cidade de Ho Chi Minh",
  "Asia/Jakarta": "Jacarta",
  "Asia/Jerusalem": "Jerusalém",
  "Asia/Kabul": "Cabul",
  "Asia/Kathmandu": "Katmandu",
  "Asia/Kolkata": "Calcutá",
  "Asia/Muscat": "Mascate",
  "Asia/Nicosia": "Nicósia",
  "Asia/Qatar": "Catar",
  "Asia/Rangoon": "Rangum",
  "Asia/Riyadh": "Riad",
  "Asia/Saigon": "Cidade de Ho Chi Minh",
  "Asia/Samarkand": "Samarcanda",
  "Asia/Seoul": "Seul",
  "Asia/Shanghai": "Xangai",
  "Asia/Singapore": "Singapura",
  "Asia/Taipei": "Taipé",
  "Asia/Tashkent": "Tasquente",
  "Asia/Tehran": "Teerã",
  "Asia/Thimphu": "Timbu",
  "Asia/Tokyo": "Tóquio",
  "Asia/Ulaanbaatar": "Ulan Bator",
  "Asia/Vientiane": "Vienciana",
  "Asia/Yangon": "Rangum",
  "Asia/Yekaterinburg": "Ecaterimburgo",
  "Asia/Yerevan": "Erevan",
  // Atlântico
  "Atlantic/Azores": "Açores",
  "Atlantic/Bermuda": "Bermudas",
  "Atlantic/Canary": "Canárias",
  "Atlantic/Cape_Verde": "Cabo Verde",
  "Atlantic/Faeroe": "Ilhas Faroé",
  "Atlantic/Faroe": "Ilhas Faroé",
  "Atlantic/Reykjavik": "Reiquiavique",
  "Atlantic/South_Georgia": "Geórgia do Sul",
  "Atlantic/St_Helena": "Santa Helena",
  // Europa
  "Europe/Amsterdam": "Amsterdã",
  "Europe/Athens": "Atenas",
  "Europe/Belgrade": "Belgrado",
  "Europe/Berlin": "Berlim",
  "Europe/Brussels": "Bruxelas",
  "Europe/Bucharest": "Bucareste",
  "Europe/Budapest": "Budapeste",
  "Europe/Copenhagen": "Copenhague",
  "Europe/Helsinki": "Helsinque",
  "Europe/Isle_of_Man": "Ilha de Man",
  "Europe/Istanbul": "Istambul",
  "Europe/Kaliningrad": "Caliningrado",
  "Europe/Kyiv": "Kiev",
  "Europe/Lisbon": "Lisboa",
  "Europe/Ljubljana": "Liubliana",
  "Europe/London": "Londres",
  "Europe/Luxembourg": "Luxemburgo",
  "Europe/Monaco": "Mônaco",
  "Europe/Moscow": "Moscou",
  "Europe/Prague": "Praga",
  "Europe/Rome": "Roma",
  "Europe/Skopje": "Escópia",
  "Europe/Stockholm": "Estocolmo",
  "Europe/Tallinn": "Talim",
  "Europe/Tirane": "Tirana",
  "Europe/Vatican": "Vaticano",
  "Europe/Vienna": "Viena",
  "Europe/Vilnius": "Vílnius",
  "Europe/Warsaw": "Varsóvia",
  "Europe/Zurich": "Zurique",
  // Índico
  "Indian/Christmas": "Ilha Christmas",
  "Indian/Cocos": "Ilhas Cocos",
  "Indian/Comoro": "Comores",
  "Indian/Mahe": "Mahé",
  "Indian/Maldives": "Maldivas",
  "Indian/Mauritius": "Maurício",
  "Indian/Mayotte": "Maiote",
  "Indian/Reunion": "Reunião",
  // Pacífico
  "Pacific/Easter": "Ilha de Páscoa",
  "Pacific/Galapagos": "Galápagos",
  "Pacific/Noumea": "Nouméa",
  "Pacific/Tahiti": "Taiti"
};

/**
 * UTC (agendamento/0051, #130): o runtime não lista (`supportedValuesOf` não traz `UTC` nem `Etc/*`), mas o contrato
 * aceita. Entra logo depois dos 14 do Brasil. Fixa, sem `Intl`: o offset é sempre zero.
 */
export const FUSO_UTC = "UTC";
const ROTULO_UTC = "UTC — Tempo Universal Coordenado";
const OPCAO_UTC: OpcaoCombobox = {
  chave: FUSO_UTC,
  rotulo: ROTULO_UTC,
  busca: `${ROTULO_UTC} GMT Etc/UTC`,
  detalhe: "GMT"
};

/** Fatia da montagem: ~8 ms no desktop, ~32 ms num celular — abaixo dos 50 ms de tarefa longa. */
const FATIA = 40;

/**
 * Offset do fuso num instante: "GMT-3", "GMT+5:30", "GMT". `""` se o navegador não souber
 * (`shortOffset` é Chrome 95+/Safari 15.4+) — a opção só fica sem o detalhe.
 *
 * ⚠️ É o offset DAQUELE instante: uma zona com horário de verão mostra outro número em outra época
 * do ano. É o que o lojista precisa para reconhecer o próprio fuso agora.
 */
export function offsetDe(tz: string, quando: Date): string {
  try {
    const partes = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      timeZoneName: "shortOffset"
    }).formatToParts(quando);
    return normalizarOffset(partes.find((p) => p.type === "timeZoneName")?.value ?? "");
  } catch {
    return "";
  }
}

/**
 * Offset zero sempre como "GMT". O ICU 78 (Node 26) passou a escrever "GMT+0" onde o ICU antigo e
 * os navegadores escrevem "GMT" — o mesmo fuso não pode mudar de rótulo conforme o runtime.
 */
export function normalizarOffset(offset: string): string {
  return /^GMT[+-]0{1,2}(?::00)?$/.test(offset) ? "GMT" : offset;
}

/** "GMT+5:30" → 330; "GMT-3" → -180; "GMT" → 0. Texto que não é offset → 0. */
export function minutosDoOffset(offset: string): number {
  const m = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(offset);
  if (!m) return 0;
  const minutos = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === "-" ? -minutos : minutos;
}

const curado = (tz: string) => FUSOS.find((f) => f.tz === tz);

interface PartesDoId {
  /** Em português quando há exônimo (`NOMES_PT`); senão o do id, sem `_`. */
  cidade: string;
  cidadeOriginal: string;
  regiao: string;
  regiaoOriginal: string;
  /** O segmento do meio dos ids de três partes, em português; `null` nos de duas. */
  subregiao: string | null;
  subregiaoOriginal: string | null;
}

const semSublinhado = (s: string) => s.replace(/_/g, " ");

/** Partes de um id IANA: "America/Argentina/Cordoba" → Córdoba, Argentina, América (e as originais). */
function partesDoId(tz: string): PartesDoId | null {
  const segmentos = tz.split("/");
  if (segmentos.length < 2) return null;
  const regiaoOriginal = segmentos[0]!;
  const cidadeOriginal = semSublinhado(segmentos[segmentos.length - 1]!);
  const meio = segmentos.length > 2 ? segmentos.slice(1, -1).join("/") : null;
  return {
    cidade: NOMES_PT[tz] ?? cidadeOriginal,
    cidadeOriginal,
    regiao: REGIOES_PT[regiaoOriginal] ?? regiaoOriginal,
    regiaoOriginal,
    subregiao: meio === null ? null : (SUBREGIOES_PT[meio] ?? semSublinhado(meio)),
    subregiaoOriginal: meio === null ? null : semSublinhado(meio)
  };
}

/**
 * Rótulo de um fuso: os do Brasil como sempre ("Brasília — SP, RJ, MG, Sul e Sudeste"); UTC por extenso; os demais
 * "Lisboa (Europa)" ou, com três partes, "Salta (Argentina, América)"; um id sem região, como veio. Serve à lista e
 * ao diff de confirmação.
 */
export function rotuloFuso(tz: string): string {
  const f = curado(tz);
  if (f) return `${f.cidade} — ${f.regiao}`;
  if (tz === FUSO_UTC) return ROTULO_UTC;
  const p = partesDoId(tz);
  if (!p) return tz;
  return p.subregiao ? `${p.cidade} (${p.subregiao}, ${p.regiao})` : `${p.cidade} (${p.regiao})`;
}

/**
 * Um fuso no formato do `Combobox` (core/0012). A busca casa com cidade e região, em português e no original, offset
 * e id — "lisboa", "lisbon" e "europe/lisbon" acham a mesma zona.
 */
export function opcaoDoFuso(tz: string, quando: Date): OpcaoCombobox {
  if (tz === FUSO_UTC) return OPCAO_UTC;
  const offset = offsetDe(tz, quando);
  const f = curado(tz);
  const p = partesDoId(tz);
  const termos = f
    ? [f.cidade, f.regiao]
    : p
      ? [
          ...new Set([
            p.cidade,
            p.cidadeOriginal,
            ...(p.subregiao ? [p.subregiao] : []),
            ...(p.subregiaoOriginal ? [p.subregiaoOriginal] : []),
            p.regiao,
            p.regiaoOriginal
          ])
        ]
      : [];
  return {
    chave: tz,
    rotulo: rotuloFuso(tz),
    busca: [...termos, offset, tz].join(" "),
    ...(offset ? { detalhe: offset } : {})
  };
}

/** As zonas que o navegador conhece; `[]` onde não há `supportedValuesOf` (Safari < 15.4). */
export function zonasDoRuntime(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (chave: "timeZone") => string[] };
  try {
    return intl.supportedValuesOf?.("timeZone") ?? [];
  } catch {
    return [];
  }
}

/**
 * Os 14 do Brasil e o UTC (0051) — a lista enquanto a completa não fica pronta, e a de navegador antigo. Como a
 * completa começa por ela, o UTC também sai do resto lá (sem duplicar a chave).
 */
export function opcoesIniciais(quando: Date): OpcaoCombobox[] {
  return [...FUSOS.map((f) => opcaoDoFuso(f.tz, quando)), OPCAO_UTC];
}

/**
 * Garante o fuso salvo na lista (0028, C5): se ele não estiver — um id que o navegador não lista,
 * como o `Asia/Kolkata` no Chrome (que lista o antigo `Asia/Calcutta`), ou navegador sem a lista —,
 * entra no TOPO. Se já estiver, a lista volta intacta: a chave é o `key` do `Combobox`, e duplicar
 * quebraria a lista.
 */
export function comSelecionado(
  lista: OpcaoCombobox[],
  selecionado: string | null | undefined,
  quando: Date
): OpcaoCombobox[] {
  if (!selecionado || lista.some((o) => o.chave === selecionado)) return lista;
  return [opcaoDoFuso(selecionado, quando), ...lista];
}

/** Dá a vez ao navegador entre uma fatia e outra. */
export type Agendar = (proxima: () => void) => void;

/**
 * A lista completa: os 14 do Brasil primeiro e o resto (sem repetir) por offset e depois por
 * rótulo. Montada em fatias de `fatia` zonas, com `agendar` entre elas, para nunca criar uma
 * tarefa longa. Pura nas entradas — os testes injetam `zonas`, `quando` e `agendar`.
 */
export async function montarOpcoesFuso({
  zonas,
  quando,
  agendar,
  fatia = FATIA
}: {
  zonas: string[];
  quando: Date;
  agendar: Agendar;
  fatia?: number;
}): Promise<OpcaoCombobox[]> {
  const iniciais = opcoesIniciais(quando);
  const jaListadas = new Set(iniciais.map((o) => o.chave));
  const resto = zonas.filter((tz) => !jaListadas.has(tz));

  const outras: { opcao: OpcaoCombobox; minutos: number }[] = [];
  for (let i = 0; i < resto.length; i += fatia) {
    if (i > 0) await new Promise<void>((r) => agendar(r));
    for (const tz of resto.slice(i, i + fatia)) {
      const opcao = opcaoDoFuso(tz, quando);
      outras.push({ opcao, minutos: minutosDoOffset(opcao.detalhe ?? "") });
    }
  }
  outras.sort(
    (a, b) => a.minutos - b.minutos || a.opcao.rotulo.localeCompare(b.opcao.rotulo, "pt-BR")
  );
  return [...iniciais, ...outras.map((o) => o.opcao)];
}

/** `requestIdleCallback` com prazo (sem ele o callback pode nunca vir); `setTimeout` no Safari. */
const agendarOcioso: Agendar = (proxima) => {
  const w = globalThis as typeof globalThis & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (w.requestIdleCallback) w.requestIdleCallback(() => proxima(), { timeout: 500 });
  else setTimeout(proxima, 0);
};

let daSessao: Promise<OpcaoCombobox[]> | null = null;

/**
 * A lista completa, montada uma vez por sessão. A promessa guardada NUNCA rejeita: uma falha cai
 * nos 14 do Brasil, em vez de deixar a sessão sem lista até recarregar.
 */
export function opcoesFusoDaSessao(): Promise<OpcaoCombobox[]> {
  if (!daSessao) {
    const quando = new Date();
    daSessao = montarOpcoesFuso({ zonas: zonasDoRuntime(), quando, agendar: agendarOcioso }).catch(
      () => opcoesIniciais(quando)
    );
  }
  return daSessao;
}
