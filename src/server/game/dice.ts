import { randomInt } from 'node:crypto';

export type RandomInt = (minimum: number, maximumExclusive: number) => number;

export const secureRandomInt: RandomInt = (minimum, maximumExclusive) =>
  randomInt(minimum, maximumExclusive);

export function rollDie(sides: number, source: RandomInt = secureRandomInt): number {
  if (!Number.isInteger(sides) || sides < 2 || sides > 100) {
    throw new RangeError('O dado deve ter entre 2 e 100 faces.');
  }

  const result = source(1, sides + 1);
  if (!Number.isInteger(result) || result < 1 || result > sides) {
    throw new RangeError('A fonte aleatória retornou um resultado inválido.');
  }

  return result;
}
