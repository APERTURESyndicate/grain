import { type Finding } from './finding.shape.ts'

// why: юнит монорепо — это apps/<svc> и packages/<pkg>; всё остальное живёт
// в общей зоне и считается одной кучей по первому сегменту
export function getUnit(file: string): string {
  const parts = file.split('/')
  const root = parts[0] ?? file
  return root === 'apps' || root === 'packages' ? parts.slice(0, 2).join('/') : root
}

/** Долг по юнитам: где стандарт ближе всего к тому, чтобы стать правдой. */
export function formatUnitStat(findings: Finding[]): string {
  const counted = new Map<string, Map<string, number>>()
  for (const finding of findings) {
    const rules = counted.get(getUnit(finding.file)) ?? new Map<string, number>()
    rules.set(finding.rule, (rules.get(finding.rule) ?? 0) + 1)
    counted.set(getUnit(finding.file), rules)
  }
  const rows = [...counted]
    .map(([unit, rules]) => {
      const total = [...rules.values()].reduce((sum, count) => sum + count, 0)
      const worst = [...rules]
        .sort((one, other) => other[1] - one[1])
        .slice(0, 3)
        .map(([rule, count]) => `${rule} ${String(count)}`)
        .join(', ')
      return { unit, total, worst }
    })
    .sort((one, other) => one.total - other.total)
  const shown = rows.map(
    (row) => `  ${String(row.total).padStart(6)}  ${row.unit.padEnd(34)}  ${row.worst}`,
  )
  return [...shown, '', 'Top rows are the closest to clean.'].join('\n')
}

const cliRules: Record<string, string> = {
  'file-role': 'File name: <domain>.<role>.ts, kebab-case (PascalCase in Kotlin/Swift, snake_case in Rust/SQL)',
  'no-dump-file': 'Dumping-ground files and directories: utils, helpers, common, shared, lib, types, index',
  'dir-depth': 'Directory depth inside src; a hierarchy dictated by the framework is not counted',
  'no-dead-export': 'An export nothing else in this repository mentions',
  'sql-name': 'Names of tables, indexes and constraints: snake_case, prefixes idx_/uq_/pk_/fk_/ck_',
  'sql-column': 'Columns: snake_case, _at for timestamps, is_/has_ for booleans, a unit for numbers',
  naming: 'Boolean prefixes and units of measure in Rust, Kotlin and Swift',
  'max-lines': 'File length: the file holds more than one role',
  'level-honesty': 'The declared level against what the repository actually holds',
  parse: 'The file did not parse — AST rules did not run on it',
  'secret-literal': 'A vendor key or token in the source — it belongs in env/secrets',
}

/** Что проверяет правило и куда идти за развёрнутым объяснением. */
export function formatExplain(rule: string, own: Record<string, string>, docs: string): string {
  const known = own[rule] ?? cliRules[rule]
  if (known === undefined) {
    const all = [...Object.keys(own), ...Object.keys(cliRules)].sort().join(' ')
    return `No rule "${rule}". Known: ${all}`
  }
  return `${rule}\n\n  ${known}\n\n  In full — ${docs}\n`
}

function countByUnit(rows: [string, number][]): Map<string, number> {
  const counted = new Map<string, number>()
  for (const [file, count] of rows) counted.set(getUnit(file), (counted.get(getUnit(file)) ?? 0) + count)
  return counted
}

function deriveMark(debtCount: number, overCount: number): string {
  if (overCount > 0) return 'red'
  return debtCount === 0 ? 'clean' : 'in debt'
}

/**
 * Сводка по юнитам: долг, новое сверх долга, предупреждения. Отсортирована от
 * самых чистых — видно, кого добить до нуля.
 */
export function formatStatus(
  owed: [string, number][],
  { excess, warns }: { excess: Finding[]; warns: Finding[] },
  version: string,
): string {
  const debt = countByUnit(owed)
  const over = countByUnit(excess.map((finding) => [finding.file, 1]))
  const warned = countByUnit(warns.map((finding) => [finding.file, 1]))
  const units = [...new Set([...debt.keys(), ...over.keys(), ...warned.keys()])]
  const rows = units
    .map((unit) => ({
      unit,
      debtCount: debt.get(unit) ?? 0,
      overCount: over.get(unit) ?? 0,
      warnCount: warned.get(unit) ?? 0,
    }))
    .sort(
      (one, other) =>
        one.debtCount + one.overCount - (other.debtCount + other.overCount) || one.unit.localeCompare(other.unit),
    )
    .map(
      (row) =>
        `| \`${row.unit}\` | ${deriveMark(row.debtCount, row.overCount)} | ${String(row.debtCount)} | ${String(row.overCount)} | ${String(row.warnCount)} |`,
    )
  return [
    `# GRAIN ${version} — state by unit`,
    '',
    '"Debt" is what baseline.synx accepts, "beyond" fails the gate, "warnings" do not.',
    '',
    '| Unit | Status | Debt | Beyond | Warnings |',
    '|---|---|---:|---:|---:|',
    ...rows,
    '',
  ].join('\n')
}
