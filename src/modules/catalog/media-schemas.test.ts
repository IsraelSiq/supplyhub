import { describe, expect, it } from "vitest";
import {
  attachProductMediaUrlSchema,
  getAuthorizedMediaHosts,
  moderateProductMediaSchema,
  updateProductMediaSchema,
  uploadProductMediaMetadataSchema,
  validateAuthorizedMediaUrl,
} from "./media-schemas";

describe("product media schemas and authorized URL validation", () => {
  it("accepts HTTPS URLs on allowlisted hosts and subdomains", () => {
    const allowed = ["cdn.supplyhub.com.br", "media.fabricante.com.br"];
    expect(
      validateAuthorizedMediaUrl(
        "https://cdn.supplyhub.com.br/products/a4.png",
        allowed,
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://cdn.supplyhub.com.br/products/a4.png",
    });
    expect(
      validateAuthorizedMediaUrl(
        "https://img.media.fabricante.com.br/cat/item.webp",
        allowed,
      ),
    ).toEqual({
      ok: true,
      normalizedUrl: "https://img.media.fabricante.com.br/cat/item.webp",
    });
  });

  it("rejects non-HTTPS, credentials, custom ports, IPs, localhost and unlisted hosts", () => {
    const allowed = ["cdn.supplyhub.com.br"];
    const invalid = [
      "http://cdn.supplyhub.com.br/foto.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "https://user:pass@cdn.supplyhub.com.br/foto.png",
      "https://cdn.supplyhub.com.br:8443/foto.png",
      "https://127.0.0.1/foto.png",
      "https://169.254.169.254/latest/meta-data",
      "https://localhost/foto.png",
      "https://evil.example.com/foto.png",
      "https://cdn.supplyhub.com.br.evil.com/foto.png",
    ];
    for (const url of invalid) {
      expect(validateAuthorizedMediaUrl(url, allowed).ok, url).toBe(false);
    }
  });

  it("parses authorized hosts from env ignoring IPs and blank entries", () => {
    expect(
      getAuthorizedMediaHosts(" CDN.Example.com, 10.0.0.1 , , assets.test.br "),
    ).toEqual(["cdn.example.com", "assets.test.br"]);
  });

  it("enforces required alt text, provenance, license, non-negative order and moderation note", () => {
    expect(
      uploadProductMediaMetadataSchema.safeParse({
        altText: "Foto frontal do produto",
        provenance: "Catálogo oficial do fabricante",
        license: "Autorização expressa do fabricante",
        sortOrder: 0,
      }).success,
    ).toBe(true);

    expect(
      uploadProductMediaMetadataSchema.safeParse({
        altText: "",
        provenance: "Origem",
        license: "Licença",
        sortOrder: -1,
      }).success,
    ).toBe(false);

    expect(
      attachProductMediaUrlSchema.safeParse({
        externalUrl: "https://cdn.supplyhub.com.br/spec.pdf",
        mime: "application/pdf",
        altText: "Ficha técnica em PDF",
        provenance: "Fabricante",
        license: "Uso comercial autorizado",
      }).success,
    ).toBe(true);

    expect(updateProductMediaSchema.safeParse({}).success).toBe(false);

    expect(
      moderateProductMediaSchema.safeParse({
        reviewStatus: "REJECTED",
      }).success,
    ).toBe(false);

    expect(
      moderateProductMediaSchema.safeParse({
        reviewStatus: "REMOVED",
        reviewNote: "Imagem sem licença comprovada.",
      }).success,
    ).toBe(true);
  });
});
