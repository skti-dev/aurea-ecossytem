import { describe, expect, it, vi } from "vitest";
import type { NextFunction, Request, Response } from "express";
import { ensurePapel } from "./ensurePapel";
import { AppError } from "../../errors/AppError";

/** O portão de papel do lojista (core/0016). O papel vem do banco — ver o docstring. */

function chamar(mw: ReturnType<typeof ensurePapel>, user?: { role: string }) {
  const next = vi.fn() as unknown as NextFunction & ReturnType<typeof vi.fn>;
  const req = { user: user ? { id: "u1", tenantId: "t1", ...user } : undefined } as Request;
  mw(req, {} as Response, next);
  return next as unknown as ReturnType<typeof vi.fn>;
}

describe("ensurePapel", () => {
  it("papel permitido ⇒ segue sem erro", () => {
    const next = chamar(ensurePapel("owner"), { role: "owner" });
    expect(next).toHaveBeenCalledWith();
  });

  it.each(["admin", "operador"])("papel `%s` numa rota só de owner ⇒ 403 PAPEL_INSUFICIENTE", (role) => {
    const next = chamar(ensurePapel("owner"), { role });
    const erro = next.mock.calls[0]![0] as AppError;
    expect(erro).toBeInstanceOf(AppError);
    expect(erro.statusCode).toBe(403);
    expect(erro.code).toBe("PAPEL_INSUFICIENTE");
  });

  it("aceita mais de um papel", () => {
    expect(chamar(ensurePapel("owner", "admin"), { role: "admin" })).toHaveBeenCalledWith();
  });

  it("papel desconhecido (linha corrompida) ⇒ 403, nunca passa por omissão", () => {
    const next = chamar(ensurePapel("owner"), { role: "" });
    expect((next.mock.calls[0]![0] as AppError).statusCode).toBe(403);
  });

  it("sem `req.user` (montado antes do ensureAuthenticated) ⇒ 401, não passa", () => {
    const next = chamar(ensurePapel("owner"));
    const erro = next.mock.calls[0]![0] as AppError;
    expect(erro.statusCode).toBe(401);
    expect(erro.code).toBe("UNAUTHENTICATED");
  });
});
