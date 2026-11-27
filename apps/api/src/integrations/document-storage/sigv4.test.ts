import { describe, expect, it } from "vitest";
import {
  amzDates,
  authorizationHeader,
  canonicalPath,
  canonicalQueryString,
  presignQuery,
  sign,
  uriEncode,
} from "./sigv4.js";
import { SIGV4_HEADER_VECTORS, SIGV4_PRESIGN_VECTOR } from "./sigv4.fixtures.js";

describe("SigV4 contra los vectores oficiales de AWS", () => {
  it.each(SIGV4_HEADER_VECTORS)("$name", ({ input, signature }) => {
    expect(sign(input).signature).toBe(signature);
    expect(authorizationHeader(input)).toContain(`Signature=${signature}`);
  });

  it("URL prefirmada de GET (S3, 24 h)", () => {
    const query = presignQuery(SIGV4_PRESIGN_VECTOR.input);
    expect(query).toContain(`X-Amz-Signature=${SIGV4_PRESIGN_VECTOR.signature}`);
    expect(query).toContain(
      "X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request",
    );
    expect(query).toContain("X-Amz-Expires=86400");
  });

  it("cambiar cualquier dato cambia la firma", () => {
    const base = SIGV4_PRESIGN_VECTOR.input;
    const sig = (q: string) => /X-Amz-Signature=([0-9a-f]+)/.exec(q)?.[1];
    const original = sig(presignQuery(base));
    expect(sig(presignQuery({ ...base, path: "/otro.txt" }))).not.toBe(original);
    expect(sig(presignQuery({ ...base, expiresInSeconds: 60 }))).not.toBe(original);
    expect(sig(presignQuery({ ...base, date: new Date("2013-05-24T00:00:01Z") }))).not.toBe(
      original,
    );
    expect(
      sig(
        presignQuery({
          ...base,
          credentials: { ...base.credentials, secretAccessKey: "otra" },
        }),
      ),
    ).not.toBe(original);
  });
});

describe("piezas de SigV4", () => {
  it("codificacion RFC 3986 y ruta canonica", () => {
    expect(uriEncode("a b/c!'()*~-_.")).toBe("a%20b%2Fc%21%27%28%29%2A~-_.");
    expect(canonicalPath("/bucket/tenants/x y/documents/id")).toBe(
      "/bucket/tenants/x%20y/documents/id",
    );
    expect(canonicalPath("/")).toBe("/");
  });

  it("query canonica: ordenada por clave codificada", () => {
    expect(
      canonicalQueryString([
        ["b", "2"],
        ["a", "x y"],
        ["a", "1"],
      ]),
    ).toBe("a=1&a=x%20y&b=2");
  });

  it("fechas amz en UTC sin milisegundos", () => {
    expect(amzDates(new Date("2026-11-27T03:04:05.678Z"))).toEqual({
      amzDate: "20261127T030405Z",
      dateStamp: "20261127",
    });
  });
});
