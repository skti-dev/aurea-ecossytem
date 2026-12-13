import { describe, expect, it } from "vitest";
import { diasDeHoje, janelaParaDia, lerLinkAgenda, resolverPendente } from "./linkAgenda";

const HOJE = new Date(2026, 9, 5, 15, 30); // 5 out 2026, 15:30 local
const UUID = "33333333-3333-3333-3333-333333333333";
const params = (q: string) => new URLSearchParams(q);

describe("lerLinkAgenda (0032, D11)", () => {
  it("lê dia e reserva válidos", () => {
    expect(lerLinkAgenda(params(`dia=2026-10-12&reserva=${UUID}`), HOJE)).toEqual({ dia: "2026-10-12", reservaId: UUID });
  });

  it.each(["2026-02-30", "2026-13-01", "12/10/2026", "2026-10-12T00:00", "", "2028-01-01"])(
    "ignora o dia inválido ou longe demais: %s",
    (dia) => {
      expect(lerLinkAgenda(params(`dia=${dia}`), HOJE).dia).toBeUndefined();
    }
  );

  it.each(["abc", "33333333-3333-3333-3333-33333333333", `${UUID}x`, "<script>"])("ignora a reserva inválida: %s", (r) => {
    expect(lerLinkAgenda(params(`reserva=${encodeURIComponent(r)}`), HOJE).reservaId).toBeUndefined();
  });

  it("sem parâmetros ⇒ vazio (a Agenda abre como sempre)", () => {
    expect(lerLinkAgenda(params(""), HOJE)).toEqual({});
  });
});

describe("janelaParaDia (0032 — folga de fuso)", () => {
  const base = { diasAntes: 7, diasDepois: 30 };

  it("dia dentro da janela padrão ⇒ janela padrão", () => {
    expect(janelaParaDia("2026-10-12", HOJE, base)).toEqual(base);
  });

  it("dia exatamente na ponta (hoje + 30) ganha 1 dia de folga", () => {
    expect(janelaParaDia("2026-11-04", HOJE, base)).toEqual({ diasAntes: 7, diasDepois: 31 });
  });

  it("dia distante no futuro e no passado alarga a ponta certa", () => {
    expect(janelaParaDia("2027-03-01", HOJE, base).diasDepois).toBe(diasDeHoje("2027-03-01", HOJE) + 1);
    expect(janelaParaDia("2026-09-01", HOJE, base)).toEqual({ diasAntes: 35, diasDepois: 30 });
  });
});

describe("resolverPendente (0032)", () => {
  it("espera a primeira resposta", () => {
    expect(resolverPendente(UUID, undefined, true)).toBe("esperar");
    expect(resolverPendente(UUID, [], true)).toBe("esperar");
  });

  it("abre quando a reserva está na lista; descarta na primeira resposta que não a traz", () => {
    expect(resolverPendente(UUID, [{ id: "x" }, { id: UUID }], false)).toBe("abrir");
    expect(resolverPendente(UUID, [{ id: "x" }], false)).toBe("descartar");
  });
});
