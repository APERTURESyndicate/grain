import { describe, expect, test } from 'bun:test'
import { RuleTester } from 'eslint'
import tsParser from '@typescript-eslint/parser'
import { grainPlugin } from '../src/public.js'
import { listSecretFindings } from '../src/check-secret.pure.ts'
import { formatLedger, parseBaseline } from '../src/baseline.pure.ts'
import { deriveRatchet, deriveSplit, listScoped, listUnallowed } from '../src/gate.pure.ts'
import { formatStatus } from '../src/report.pure.ts'
import { makeFinding } from '../src/finding.shape.ts'
import { findRuleSeverity } from '../src/vocabulary.js'

const tester = new RuleTester({
  languageOptions: { parser: tsParser, parserOptions: { ecmaFeatures: { jsx: true } } },
})
const errorCount = 1
// why: RuleTester требует ключи code и errors — собираем их здесь один раз, иначе
// каждый кейс читался бы GRAIN как код отказа и число без единицы
const makeInvalid = (code: string) => ({ code, errors: errorCount })

describe('contracts and flow (1.3)', () => {
  tester.run('collection-contract', grainPlugin.rules['collection-contract'], {
    valid: [
      'function listTracks(): Track[] { return [] }',
      'async function listTracks(): Promise<Map<string, Track>> { return new Map() }',
      'function listRatings(): Record<string, number> { return {} }',
      'function listTracks(): TrackList { return x }',
      'function countTracks(): number { return 0 }',
      'const countPlays = async (): Promise<number> => 0',
    ],
    invalid: [
      makeInvalid('function listNames(items: string[]): string { return "" }'),
      makeInvalid('function countPublished(): Promise<void> { return p }'),
      makeInvalid('function countIndex(): number | null { return null }'),
    ],
  })

  tester.run('promise-unhandled', grainPlugin.rules['promise-unhandled'], {
    valid: [
      'load().then(apply).catch(report)',
      'load().then(apply, report)',
      'void load().then(apply)',
      'await load().then(apply)',
    ],
    invalid: [makeInvalid('load().then(apply)'), makeInvalid('load().finally(stop)')],
  })

  tester.run('switch-exhaustive', grainPlugin.rules['switch-exhaustive'], {
    valid: [
      "switch (kind) { case 'a': break; case 'b': break; default: assertNever(kind) }",
      'switch (count) { case 1: break; case 2: break }',
    ],
    invalid: [makeInvalid("switch (kind) { case 'a': break; case 'b': break }")],
  })
})

describe('safety (1.3)', () => {
  tester.run('sql-unsafe', grainPlugin.rules['sql-unsafe'], {
    valid: ['sql.unsafe("select 1", [id])', 'sql.unsafe(`select 1`)'],
    invalid: [
      makeInvalid('sql.unsafe(`select * from t where id = ${id}`)'),
      makeInvalid('sql.unsafe("select * from t where id = " + id)'),
    ],
  })

  tester.run('raw-html', grainPlugin.rules['raw-html'], {
    valid: ['const a = <div dangerouslySetInnerHTML={{ __html: sanitizeHtml(body) }} />'],
    invalid: [makeInvalid('const a = <div dangerouslySetInnerHTML={{ __html: body }} />')],
  })

  test('secret-literal catches a vendor key and ignores look-alike names', () => {
    // safety: ключ собирается в рантайме — целиком он не должен лежать даже в тесте
    const key = ['sk', 'live', 'a1B2c3D4e5F6g7H8i9J0'].join('_')
    expect(listSecretFindings('a.ts', `const stripe = '${key}'`)).toHaveLength(1)
    expect(listSecretFindings('a.ts', 'const task_live_mode = true')).toHaveLength(0)
    expect(listSecretFindings('a.ts', 'const key = process.env.STRIPE_SECRET_KEY')).toHaveLength(0)
  })
})

describe('gate (1.3)', () => {
  const makeFound = (file: string, rule: string, line = 1) => makeFinding([file, line], rule, '')

  test('warn does not fail the gate and is not mixed with errors', () => {
    expect(findRuleSeverity('raw-html')).toBe('warn')
    const split = deriveSplit([makeFound('a.tsx', 'raw-html'), makeFound('a.tsx', 'verb-lexicon')])
    expect(split.errors.map((finding) => finding.rule)).toEqual(['verb-lexicon'])
    expect(split.warns.map((finding) => finding.rule)).toEqual(['raw-html'])
  })

  test('a new-files-only rule stays silent in an old file', () => {
    const findings = [makeFound('old.ts', 'switch-exhaustive'), makeFound('new.ts', 'switch-exhaustive')]
    expect(listScoped(findings, new Set(['new.ts'])).map((finding) => finding.file)).toEqual(['new.ts'])
  })

  test('grain:allow silences exactly its rule on its line', () => {
    const lines = ['// grain:allow verb-lexicon — name dictated by a foreign SDK', 'function handleTap() {}', 'function handleTop() {}']
    const findings = [makeFound('a.ts', 'verb-lexicon', 2), makeFound('a.ts', 'verb-lexicon', 3), makeFound('a.ts', 'unit-suffix', 2)]
    const left = listUnallowed(findings, () => lines)
    expect(left.map((finding) => `${finding.rule}:${String(finding.line)}`)).toEqual(['verb-lexicon:3', 'unit-suffix:2'])
  })

  test('the ratchet only lowers and leaves unchecked files alone', () => {
    const ledger = parseBaseline('a.ts verb-lexicon 3\nb.ts verb-lexicon 2\n')
    const lowered = deriveRatchet(ledger, [makeFound('a.ts', 'verb-lexicon')], new Set(['a.ts']))
    expect(lowered?.get('a.ts')?.get('verb-lexicon')).toBe(1)
    expect(lowered?.get('b.ts')?.get('verb-lexicon')).toBe(2)
    const unchanged = ['one', 'two', 'three'].map(() => makeFound('a.ts', 'verb-lexicon'))
    expect(deriveRatchet(ledger, unchanged, new Set(['a.ts']))).toBeNull()
    expect(formatLedger(lowered ?? ledger, '1.3')).toContain('a.ts verb-lexicon 1')
  })

  test('the unit summary shows red and puts the cleanest first', () => {
    const status = formatStatus([['apps/a/x.ts', 3]], { excess: [makeFound('apps/b/y.ts', 'verb-lexicon')], warns: [] }, '1.3')
    const rows = status.split('\n').filter((line) => line.startsWith('| `'))
    expect(rows[0]).toContain('`apps/b`')
    expect(rows[0]).toContain('red')
    expect(rows[1]).toContain('in debt')
  })
})
