import { findRuleSeverity, grain } from './vocabulary.js'
import { type Ledger } from './baseline.pure.ts'
import { type Finding } from './finding.shape.ts'

/** Находки, разложенные по строгости: ошибки валят гейт, предупреждения только видны. */
export type Split = { errors: Finding[]; warns: Finding[] }

export function deriveSplit(findings: Finding[]): Split {
  return {
    errors: findings.filter((finding) => findRuleSeverity(finding.rule) === 'error'),
    warns: findings.filter((finding) => findRuleSeverity(finding.rule) === 'warn'),
  }
}

/**
 * why: правило «только в новых файлах» держит планку для нового кода там, где
 * долг старого не гасится разумно. Старый файл по такому правилу не проверяется
 * вовсе — и не попадает в baseline.
 */
export function listScoped(findings: Finding[], newFiles: Set<string>): Finding[] {
  return findings.filter(
    (finding) => !grain.rulesNewOnly.has(finding.rule) || newFiles.has(finding.file),
  )
}

function countByPlace(findings: Finding[]): Map<string, Map<string, number>> {
  const counted = new Map<string, Map<string, number>>()
  for (const finding of findings) {
    const rules = counted.get(finding.file) ?? new Map<string, number>()
    rules.set(finding.rule, (rules.get(finding.rule) ?? 0) + 1)
    counted.set(finding.file, rules)
  }
  return counted
}

/**
 * Храповик: долг проверенного файла только уменьшается. Возвращает новый реестр,
 * если хоть одна строка стала меньше, иначе null — файл долга не трогаем.
 * safety: трогаем лишь файлы, которые проверялись целиком, — непроверенный файл
 * без находок выглядел бы погашенным.
 */
export function deriveRatchet(ledger: Ledger, errors: Finding[], checked: Set<string>): Ledger | null {
  const counted = countByPlace(errors)
  let wasLowered = false
  const next: Ledger = new Map()
  for (const [file, rules] of ledger) {
    const lowered = new Map<string, number>()
    for (const [rule, owed] of rules) {
      const actual = checked.has(file) ? (counted.get(file)?.get(rule) ?? 0) : owed
      wasLowered = wasLowered || actual < owed
      lowered.set(rule, Math.min(owed, actual))
    }
    next.set(file, lowered)
  }
  return wasLowered ? next : null
}

/** Сводка предупреждений по правилам — на полном прогоне построчный список бессмыслен. */
export function formatWarnSummary(warns: Finding[]): string {
  if (warns.length === 0) return ''
  const counted = new Map<string, number>()
  for (const warn of warns) counted.set(warn.rule, (counted.get(warn.rule) ?? 0) + 1)
  const rows = [...counted]
    .sort((one, other) => other[1] - one[1])
    .map(([rule, count]) => `    ${String(count).padStart(6)}  ${rule}`)
  return `\n  Warnings (do not fail the gate):\n${rows.join('\n')}\n`
}

const allowance = new RegExp(`${grain.commentEscape}\\s+([a-z0-9-]+)\\s+—\\s+\\S`, 'g')

function listAllowedRules(line: string): string[] {
  return [...line.matchAll(allowance)].map((match) => match[1] ?? '')
}

/**
 * Осознанное исключение: `grain:allow <правило> — <причина>` на строке находки
 * или строкой выше гасит ровно это правило в этом месте, и больше ничего.
 */
export function listUnallowed(findings: Finding[], readLines: (file: string) => string[]): Finding[] {
  return findings.filter((finding) => {
    const lines = readLines(finding.file)
    const around = [lines[finding.line - 1] ?? '', lines[finding.line - 2] ?? '']
    return !around.some((line) => listAllowedRules(line).includes(finding.rule))
  })
}
