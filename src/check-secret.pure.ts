import { grain } from './vocabulary.js'
import { makeFinding, type Finding } from './finding.shape.ts'

// why: ключ в коде GitHub отзывает при пуше сам, а сервис остаётся без доступа —
// ловим до коммита во всех языках сразу, поэтому по тексту, а не по AST
const patterns = grain.secretPatterns.map((pattern: string) => new RegExp(`(?<![A-Za-z0-9_])${pattern}`))

/** Ключи и токены вендоров, зашитые в исходник. */
export function listSecretFindings(file: string, source: string): Finding[] {
  return source.split('\n').flatMap((line, index) =>
    patterns.some((pattern: RegExp) => pattern.test(line))
      ? [makeFinding([file, index + 1], 'secret-literal', 'looks like a key or a token — move it to env/secrets and rotate the exposed one')]
      : [],
  )
}
