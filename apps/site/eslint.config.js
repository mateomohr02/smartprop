import base from "@smartprop/config/eslint/next";

// `.next-b` es la copia del build que usa la corrida E2E para la cache de ISR del tenant B.
export default [...base, { ignores: [".next-b/**", ".next-f/**", ".next-a/**"] }];
