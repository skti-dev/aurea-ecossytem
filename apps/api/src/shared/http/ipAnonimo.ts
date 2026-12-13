import { createHash } from "crypto";
import { isIPv6 } from "net";

/**
 * O IP de quem chega anônimo, agrupado para os tetos (agendamento/0029 e 0036; levado a `shared/` pela core/0026).
 *
 * Servem os limitadores da superfície pública do agendamento E os das rotas anônimas do núcleo (login, recuperação de
 * senha, cadastro, login/desafio do admin): um cliente IPv6 recebe uma rede /64 inteira e, em geral, uma delegação /56;
 * contar por endereço deixaria cada um trocar de endereço a cada requisição.
 *
 * ⚠️ **Não mude a saída destas funções.** `hashIpAgrupado` entra em chaves PERSISTENTES no Redis (os tetos do hold,
 * `modules/agendamento/publicRoutes.ts`): mudar o formato zera esses contadores no deploy. O `ipAnonimo.spec.ts` fixa os
 * hashes de referência.
 */

/** Teto do agregado /56 = este fator × o da rede /64 (agendamento/0036, D1; core/0026, D2). */
export const FATOR_AGREGADO_56 = 4;

/** Hash curto do IP para o anti-abuso (não persiste; só p/ o contador Redis). */
export function hashIp(ip: string | undefined): string {
  return createHash("sha256").update(ip ?? "desconhecido").digest("hex").slice(0, 16);
}

/**
 * Como `hashIp`, mas com o IPv6 agrupado pelo prefixo /64 (agendamento/0029, achado 2 do guard): um
 * cliente IPv6 recebe um /64 inteiro e roda por endereços à vontade dentro dele, e o teto de pagamentos
 * por IP viraria enfeite. IPv4 (inclusive o mapeado `::ffff:a.b.c.d`) segue o endereço inteiro.
 */
export function hashIpAgrupado(ip: string | undefined, prefixo: 64 | 56 = 64): string {
  return hashIp(grupoDoIp(ip, prefixo));
}

/**
 * O grupo do IP para os tetos anônimos: IPv4 (inclusive o mapeado) inteiro; IPv6 pela rede /64 ou, com `prefixo` 56, pelo
 * bloco /56 — a delegação residencial típica (agendamento/0036, D1: o balde agregado contra quem roda por redes /64
 * dentro da própria delegação).
 */
export function grupoDoIp(ip: string | undefined, prefixo: 64 | 56 = 64): string | undefined {
  if (!ip) return ip;
  const semZona = ip.split("%")[0]!;
  if (!isIPv6(semZona)) return semZona;
  if (/^::ffff:\d+\.\d+\.\d+\.\d+$/i.test(semZona)) return semZona.slice(7);
  const grupos = expandirIpv6(semZona);
  if (prefixo === 64) return `${grupos.slice(0, 4).join(":")}::/64`;
  // /56: os 3 primeiros grupos e o byte alto do 4º.
  const quarto = `${grupos[3]!.padStart(4, "0").slice(0, 2)}00`.replace(/^0+(?=.)/, "");
  return `${[...grupos.slice(0, 3), quarto].join(":")}::/56`;
}

/** O que as chaves leem da requisição (o `Request` do Express serve; os testes passam só `{ ip }`). */
export interface RequisicaoComIp {
  ip?: string;
  headers?: Record<string, unknown>;
  app?: { get(nome: string): unknown };
}

/** Chave dos limitadores anônimos (agendamento/0036, core/0026): a rede /64 (IPv4: o endereço). */
export function chaveDoIp(req: RequisicaoComIp): string {
  conferirProxy(req);
  return grupoDoIp(req.ip) ?? "desconhecido";
}

/** Chave dos limitadores AGREGADOS (agendamento/0036, core/0026): o bloco /56 (IPv4: o endereço). */
export function chaveDoIp56(req: RequisicaoComIp): string {
  conferirProxy(req);
  return grupoDoIp(req.ip, 56) ?? "desconhecido";
}

let avisouXff = false;
let avisouPermissivo = false;

/**
 * O diagnóstico do `trust proxy` (core/0026, D4). O `express-rate-limit` só confere isto no gerador de chave PADRÃO; com
 * `keyGenerator` próprio em todo limitador anônimo, o aviso do túnel sem `TRUST_PROXY` — que é como se descobre a api
 * contando todo mundo num balde só — sumiria. Mesmas duas condições e mesmos códigos da lib, uma vez por processo cada.
 *
 * Diferente da lib, "desligado" é `false` OU `0` (o `env.ts` transforma `"0"` no número `0`), e a conferência vale até o
 * primeiro aviso, não só na primeira requisição. Só avisa: nunca recusa nem muda a chave. Sem IP nem cabeçalho no texto.
 */
function conferirProxy(req: RequisicaoComIp): void {
  if (!req.app) return;
  const confia = req.app.get("trust proxy");
  if (!avisouPermissivo && confia === true) {
    avisouPermissivo = true;
    console.warn(
      "[rate-limit] ERR_ERL_PERMISSIVE_TRUST_PROXY: TRUST_PROXY=true confia em qualquer X-Forwarded-For; use o número de saltos (ex.: 1)."
    );
  }
  if (!avisouXff && !confia && req.headers?.["x-forwarded-for"]) {
    avisouXff = true;
    console.warn(
      "[rate-limit] ERR_ERL_UNEXPECTED_X_FORWARDED_FOR: X-Forwarded-For presente com TRUST_PROXY desligado; atrás do túnel, todo mundo divide um balde (defina TRUST_PROXY=1)."
    );
  }
}

/** Só para testes: os avisos são uma vez por processo. */
export function reiniciarAvisosDoProxyParaTestes(): void {
  avisouXff = false;
  avisouPermissivo = false;
}

function expandirIpv6(ip: string): string[] {
  const [esq, dir] = ip.split("::") as [string, string | undefined];
  const a = esq ? esq.split(":") : [];
  const b = dir !== undefined && dir !== "" ? dir.split(":") : [];
  const meio = dir === undefined ? [] : new Array(8 - a.length - b.length).fill("0");
  return [...a, ...meio, ...b].map((g) => g.toLowerCase().replace(/^0+(?=.)/, ""));
}
