import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AuthError } from "./errors";
import { assertSameOrigin } from "./http";

function request(headers: HeadersInit) {
  return new Request("http://localhost:3000/api/auth/login", {
    method: "POST",
    headers,
  });
}

describe("origem das requisições", () => {
  beforeEach(() => vi.stubEnv("AUTH_ORIGIN", undefined));
  afterEach(() => vi.unstubAllEnvs());

  it("aceita o IP público enviado em Host mesmo com uma URL interna diferente", () => {
    expect(() =>
      assertSameOrigin(
        request({
          origin: "http://192.0.2.10:3000",
          host: "192.0.2.10:3000",
        }),
      ),
    ).not.toThrow();
  });

  it("usa o host e protocolo externos quando há um proxy", () => {
    const headers = {
      host: "localhost:3000",
      "x-forwarded-host": "supplyhub.example",
      "x-forwarded-proto": "https",
    };
    expect(() =>
      assertSameOrigin(
        request({
          ...headers,
          origin: "https://supplyhub.example",
        }),
      ),
    ).not.toThrow();
    expect(() =>
      assertSameOrigin(
        request({
          ...headers,
          origin: "http://localhost:3000",
        }),
      ),
    ).toThrow(AuthError);
    expect(() => assertSameOrigin(request(headers))).toThrow(AuthError);
  });

  it("respeita a origem configurada em vez dos cabeçalhos encaminhados", () => {
    vi.stubEnv("AUTH_ORIGIN", "https://supplyhub.example");
    const headers = {
      "x-forwarded-host": "external.example",
      "x-forwarded-proto": "https",
    };
    expect(() =>
      assertSameOrigin(
        request({
          ...headers,
          origin: "https://supplyhub.example",
        }),
      ),
    ).not.toThrow();
    expect(() =>
      assertSameOrigin(
        request({
          ...headers,
          origin: "https://external.example",
        }),
      ),
    ).toThrow(AuthError);
  });
});
