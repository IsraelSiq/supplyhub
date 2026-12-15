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

  it("aceita a origem do navegador quando o proxy reescreve o endereço", () => {
    expect(() =>
      assertSameOrigin(
        request({
          origin: "https://supplyhub.preview.example",
          host: "localhost:3000",
          "x-forwarded-host": "proxy.internal",
          "x-forwarded-proto": "http",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).not.toThrow();
  });

  it.each(["cross-site", "same-site"])(
    "rejeita Sec-Fetch-Site %s mesmo quando Origin corresponde ao host encaminhado",
    (fetchSite) => {
      expect(() =>
        assertSameOrigin(
          request({
            origin: "https://supplyhub.example",
            "x-forwarded-host": "supplyhub.example",
            "x-forwarded-proto": "https",
            "sec-fetch-site": fetchSite,
          }),
        ),
      ).toThrow(AuthError);
    },
  );

  it.each([undefined, "null", "https://supplyhub.example/path"])(
    "rejeita Origin %s mesmo com Sec-Fetch-Site same-origin",
    (origin) => {
      const headers = new Headers({ "sec-fetch-site": "same-origin" });
      if (origin !== undefined) headers.set("origin", origin);
      expect(() => assertSameOrigin(request(headers))).toThrow(AuthError);
    },
  );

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
    expect(() =>
      assertSameOrigin(
        request({
          ...headers,
          origin: "https://external.example",
          "sec-fetch-site": "same-origin",
        }),
      ),
    ).toThrow(AuthError);
  });
});
