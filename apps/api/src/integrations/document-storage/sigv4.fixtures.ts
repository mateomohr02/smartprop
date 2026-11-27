/**
 * Vectores de prueba OFICIALES de AWS Signature Version 4, transcriptos de la documentacion publica de AWS
 * (credenciales de ejemplo de la documentacion, no son reales):
 *  - "Signature Calculations for the Authorization Header" (Amazon S3 API Reference): GET Object con `Range`, PUT Object,
 *    GET Bucket Lifecycle y GET Bucket (List Objects).
 *  - "Authenticating Requests: Using Query Parameters" (Amazon S3 API Reference): URL prefirmada de GET.
 *  - Suite de pruebas de SigV4 de AWS (`get-vanilla`), con el servicio de ejemplo `service`.
 * Si `sign` o `presignQuery` dejan de dar estas firmas, la firma contra R2 deja de ser valida.
 */

import { sha256Hex, type SignInput } from "./sigv4.js";

const S3_CREDENTIALS = {
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
};
const S3_DATE = new Date("2013-05-24T00:00:00Z");
const EMPTY_SHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export const SIGV4_HEADER_VECTORS: ReadonlyArray<{
  name: string;
  input: SignInput;
  signature: string;
}> = [
  {
    name: "suite de AWS: get-vanilla",
    input: {
      method: "GET",
      path: "/",
      headers: { host: "example.amazonaws.com", "x-amz-date": "20150830T123600Z" },
      payloadHash: EMPTY_SHA,
      region: "us-east-1",
      service: "service",
      credentials: {
        accessKeyId: "AKIDEXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      },
      date: new Date("2015-08-30T12:36:00Z"),
    },
    signature: "5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31",
  },
  {
    name: "S3: GET Object con Range",
    input: {
      method: "GET",
      path: "/test.txt",
      headers: {
        host: "examplebucket.s3.amazonaws.com",
        range: "bytes=0-9",
        "x-amz-content-sha256": EMPTY_SHA,
        "x-amz-date": "20130524T000000Z",
      },
      payloadHash: EMPTY_SHA,
      region: "us-east-1",
      service: "s3",
      credentials: S3_CREDENTIALS,
      date: S3_DATE,
    },
    signature: "f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41",
  },
  {
    name: "S3: PUT Object (ruta con `$`, cabecera x-amz-storage-class)",
    input: {
      method: "PUT",
      path: "/test$file.text",
      headers: {
        date: "Fri, 24 May 2013 00:00:00 GMT",
        host: "examplebucket.s3.amazonaws.com",
        "x-amz-content-sha256": sha256Hex("Welcome to Amazon S3."),
        "x-amz-date": "20130524T000000Z",
        "x-amz-storage-class": "REDUCED_REDUNDANCY",
      },
      payloadHash: sha256Hex("Welcome to Amazon S3."),
      region: "us-east-1",
      service: "s3",
      credentials: S3_CREDENTIALS,
      date: S3_DATE,
    },
    signature: "98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd",
  },
  {
    name: "S3: GET Bucket Lifecycle (parametro sin valor)",
    input: {
      method: "GET",
      path: "/",
      query: [["lifecycle", ""]],
      headers: {
        host: "examplebucket.s3.amazonaws.com",
        "x-amz-content-sha256": EMPTY_SHA,
        "x-amz-date": "20130524T000000Z",
      },
      payloadHash: EMPTY_SHA,
      region: "us-east-1",
      service: "s3",
      credentials: S3_CREDENTIALS,
      date: S3_DATE,
    },
    signature: "fea454ca298b7da1c68078a5d1bdbfbbe0d65c699e0f91ac7a200a0136783543",
  },
  {
    name: "S3: GET Bucket (List Objects, parametros que se reordenan)",
    input: {
      method: "GET",
      path: "/",
      query: [
        ["prefix", "J"],
        ["max-keys", "2"],
      ],
      headers: {
        host: "examplebucket.s3.amazonaws.com",
        "x-amz-content-sha256": EMPTY_SHA,
        "x-amz-date": "20130524T000000Z",
      },
      payloadHash: EMPTY_SHA,
      region: "us-east-1",
      service: "s3",
      credentials: S3_CREDENTIALS,
      date: S3_DATE,
    },
    signature: "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7",
  },
];

/** URL prefirmada de GET del ejemplo de AWS: `https://examplebucket.s3.amazonaws.com/test.txt`, vence a las 24 h. */
export const SIGV4_PRESIGN_VECTOR = {
  input: {
    method: "GET",
    host: "examplebucket.s3.amazonaws.com",
    path: "/test.txt",
    expiresInSeconds: 86400,
    region: "us-east-1",
    service: "s3",
    credentials: S3_CREDENTIALS,
    date: S3_DATE,
  },
  signature: "aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
} as const;
