import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  chaveDoIp,
  chaveDoIp56,
  grupoDoIp,
  hashIp,
  hashIpAgrupado,
  reiniciarAvisosDoProxyParaTestes
} from "./ipAnonimo";

describe("IP anônimo (0029)", () => {
  it("IPv4 fica inteiro, inclusive o mapeado em IPv6", () => {
    expect(grupoDoIp("203.0.113.9")).toBe("203.0.113.9");
    expect(grupoDoIp("::ffff:203.0.113.9")).toBe("203.0.113.9");
  });

  it("IPv6 agrupa pelo /64: endereços do mesmo /64 dão o mesmo hash", () => {
    expect(hashIpAgrupado("2001:db8:abcd:12::1")).toBe(hashIpAgrupado("2001:db8:abcd:12:ffff::9"));
    expect(hashIpAgrupado("2001:db8:abcd:12::1")).not.toBe(hashIpAgrupado("2001:db8:abcd:13::1"));
    expect(grupoDoIp("2001:DB8:0:0:1::1")).toBe("2001:db8:0:0::/64");
    expect(grupoDoIp("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
  });

  it("0036: o hold passa ao hash agrupado, e no IPv4 ele é o MESMO do hashIp (o contador é herdado no deploy)", () => {
    expect(hashIpAgrupado("203.0.113.9")).toBe(hashIp("203.0.113.9"));
    expect(hashIpAgrupado("203.0.113.9", 56)).toBe(hashIp("203.0.113.9"));
    expect(hashIp("203.0.113.9")).toHaveLength(16);
    expect(hashIp(undefined)).toBe(hashIp(undefined));
  });
});

describe("bloco /56 (0036, D1)", () => {
  it("IPv6: os 3 primeiros grupos e o byte alto do 4º", () => {
    expect(grupoDoIp("2001:db8:abcd:12ff::1", 56)).toBe("2001:db8:abcd:1200::/56");
    expect(grupoDoIp("2001:db8:abcd:1200::1", 56)).toBe("2001:db8:abcd:1200::/56");
    expect(grupoDoIp("2001:db8:abcd:ab::1", 56)).toBe("2001:db8:abcd:0::/56");
    expect(grupoDoIp("2001:DB8:ABCD:FFFF::1", 56)).toBe("2001:db8:abcd:ff00::/56");
  });

  it("redes /64 diferentes do mesmo /56 caem no mesmo bloco; outro /56, não", () => {
    expect(grupoDoIp("2001:db8:abcd:1201::1", 56)).toBe(grupoDoIp("2001:db8:abcd:12fe::9", 56));
    expect(grupoDoIp("2001:db8:abcd:1201::1", 56)).not.toBe(grupoDoIp("2001:db8:abcd:1301::1", 56));
    expect(grupoDoIp("2001:db8:abcd:1201::1")).not.toBe(grupoDoIp("2001:db8:abcd:12fe::9"));
  });

  it("IPv4 (e o mapeado) fica inteiro também no /56", () => {
    expect(grupoDoIp("203.0.113.9", 56)).toBe("203.0.113.9");
    expect(grupoDoIp("::ffff:203.0.113.9", 56)).toBe("203.0.113.9");
  });
});

describe("chave dos limitadores (0036, D1)", () => {
  it("a rede /64 e o bloco /56; sem IP, 'desconhecido'", () => {
    expect(chaveDoIp({ ip: "2001:db8:abcd:12::1" })).toBe("2001:db8:abcd:12::/64");
    expect(chaveDoIp56({ ip: "2001:db8:abcd:12::1" })).toBe("2001:db8:abcd:0::/56");
    expect(chaveDoIp({ ip: "::ffff:127.0.0.1" })).toBe("127.0.0.1");
    expect(chaveDoIp56({ ip: "127.0.0.1" })).toBe("127.0.0.1");
    expect(chaveDoIp({})).toBe("desconhecido");
    expect(chaveDoIp56({ ip: undefined })).toBe("desconhecido");
  });
});

/**
 * core/0026 (D1, E4): o arquivo saiu do agendamento para `shared/` SEM mudar uma saída. `hashIpAgrupado` entra nas chaves
 * persistentes dos tetos do hold no Redis; estes valores foram calculados com o código de `staging` ANTES do `git mv` — se
 * este teste quebrar, o deploy zeraria aqueles contadores.
 */
describe("hashes de referência (core/0026)", () => {
  it("IPv4, rede /64 e bloco /56 dão exatamente os hashes de antes da mudança", () => {
    expect(hashIpAgrupado("203.0.113.9")).toBe("d861b7e91033ebc1");
    expect(hashIpAgrupado("2001:db8:abcd:12::1")).toBe("21791e53a515520f");
    expect(hashIpAgrupado("2001:db8:abcd:12::1", 56)).toBe("b9e20006c2f584ed");
  });
});

/** core/0026 (D4, E5): o aviso do `trust proxy` que o gerador padrão do `express-rate-limit` dava, agora na chave. */
describe("aviso do trust proxy (core/0026)", () => {
  const IP = "2001:db8:abcd:12::1";
  const req = (confia: unknown, xff?: string) => ({
    ip: IP,
    headers: xff ? { "x-forwarded-for": xff } : {},
    app: { get: (n: string) => (n === "trust proxy" ? confia : undefined) }
  });
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    reiniciarAvisosDoProxyParaTestes();
    warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });
  afterEach(() => warn.mockRestore());

  const textos = () => warn.mock.calls.map((c) => c.join(" "));

  it("X-Forwarded-For com trust proxy desligado ⇒ um aviso por processo, sem o IP", () => {
    chaveDoIp(req(false, IP));
    chaveDoIp56(req(false, IP));
    expect(warn).toHaveBeenCalledTimes(1);
    expect(textos()[0]).toContain("ERR_ERL_UNEXPECTED_X_FORWARDED_FOR");
    expect(textos()[0]).not.toContain("2001:db8");
  });

  it("TRUST_PROXY=0 (o env o transforma no número 0) também é desligado", () => {
    chaveDoIp(req(0, IP));
    expect(textos()).toEqual([expect.stringContaining("ERR_ERL_UNEXPECTED_X_FORWARDED_FOR")]);
  });

  it("trust proxy === true ⇒ o aviso de configuração permissiva, uma vez", () => {
    chaveDoIp(req(true, IP));
    chaveDoIp(req(true));
    expect(textos()).toEqual([expect.stringContaining("ERR_ERL_PERMISSIVE_TRUST_PROXY")]);
  });

  it("número de saltos com X-Forwarded-For, ou sem o cabeçalho, ou só `{ ip }` ⇒ nenhum aviso e a chave de sempre", () => {
    expect(chaveDoIp(req(1, IP))).toBe("2001:db8:abcd:12::/64");
    expect(chaveDoIp(req(false))).toBe("2001:db8:abcd:12::/64");
    expect(chaveDoIp56({ ip: IP })).toBe("2001:db8:abcd:0::/56");
    expect(warn).not.toHaveBeenCalled();
  });

  it("o aviso não muda a chave", () => {
    expect(chaveDoIp(req(false, "203.0.113.9"))).toBe("2001:db8:abcd:12::/64");
  });
});
