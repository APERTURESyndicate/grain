import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { findToolchain, makeVerifyConfig } from './check-eslint.wire.ts'

// why: переименовываем только там, где замена однозначна; fetch → read или load,
// validate → assert или parse — это решение автора, а не механика
const renames: Record<string, string> = {
  calculate: 'derive',
  compute: 'derive',
  generate: 'make',
  build: 'make',
  prepare: 'make',
  determine: 'resolve',
}

/** Механические правки ESLint: временная переменная, else после return и т.п. */
export async function applyEslintFixes(files: string[], levelIndex: number): Promise<string[]> {
  const loaded = await findToolchain(levelIndex)
  if (loaded === null) return []
  const linter = new loaded.Linter()
  const config = makeVerifyConfig(loaded)
  return files.filter((file) => {
    const source = readFileSync(file, 'utf-8')
    const { fixed, output } = linter.verifyAndFix(source, config, file)
    if (fixed && output !== source) writeFileSync(file, output, 'utf-8')
    return fixed && output !== source
  })
}

type Ts = typeof import('typescript')
type TsNode = import('typescript').Node
type Service = import('typescript').LanguageService
type Edit = { file: string; startIndex: number; endIndex: number; text: string }
type Target = { name: string; startIndex: number }

function findTsconfig(file: string): string | null {
  let dir = dirname(resolve(file))
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'tsconfig.json'))) return join(dir, 'tsconfig.json')
    dir = dirname(dir)
  }
  return null
}

function makeService(ts: Ts, tsconfig: string): Service {
  const parsed = ts.parseJsonConfigFileContent(ts.readConfigFile(tsconfig, ts.sys.readFile).config, ts.sys, dirname(tsconfig))
  const host = {
    getScriptFileNames: () => parsed.fileNames,
    getScriptVersion: () => '0',
    getScriptSnapshot: (name: string) =>
      existsSync(name) ? ts.ScriptSnapshot.fromString(readFileSync(name, 'utf-8')) : undefined,
    getCurrentDirectory: () => dirname(tsconfig),
    getCompilationSettings: () => parsed.options,
    getDefaultLibFileName: ts.getDefaultLibFilePath,
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory: ts.sys.readDirectory,
    directoryExists: ts.sys.directoryExists,
    getDirectories: ts.sys.getDirectories,
  }
  return ts.createLanguageService(host, ts.createDocumentRegistry())
}

function findFunctionName(ts: Ts, node: TsNode): TsNode | null {
  if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) return node.name ?? null
  if (!ts.isVariableDeclaration(node) || node.initializer === undefined) return null
  const isFunction = ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)
  return isFunction ? node.name : null
}

function listRenameTargets(ts: Ts, node: TsNode, source: import('typescript').SourceFile): Target[] {
  const named = findFunctionName(ts, node)
  const own = named !== null && ts.isIdentifier(named) ? [{ name: named.text, startIndex: named.getStart(source) }] : []
  const children: TsNode[] = []
  ts.forEachChild(node, (child) => {
    children.push(child)
  })
  return [...own, ...children.flatMap((child) => listRenameTargets(ts, child, source))]
}

function deriveNewName(name: string): string | null {
  const match = /^([a-z]+)([A-Z].*)$/.exec(name)
  const replacement = match === null ? undefined : renames[match[1] ?? '']
  return replacement === undefined || match === null ? null : `${replacement}${match[2] ?? ''}`
}

function applyEdits(edits: Edit[]): string[] {
  const byFile = new Map<string, Edit[]>()
  // why: у перегрузок и реэкспортов одно и то же место приходит дважды —
  // повторная замена по тем же смещениям испортила бы файл
  const unique = new Map(edits.map((edit) => [`${edit.file}:${String(edit.startIndex)}`, edit]))
  for (const edit of unique.values()) byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit])
  for (const [file, list] of byFile) {
    const sorted = [...list].sort((one, other) => other.startIndex - one.startIndex)
    const output = sorted.reduce(
      (text, edit) => text.slice(0, edit.startIndex) + edit.text + text.slice(edit.endIndex),
      readFileSync(file, 'utf-8'),
    )
    writeFileSync(file, output, 'utf-8')
  }
  return [...byFile.keys()]
}

function listFileEdits(ts: Ts, service: Service, file: string): Edit[] {
  const text = readFileSync(file, 'utf-8')
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  return listRenameTargets(ts, source, source).flatMap((target) => {
    const next = deriveNewName(target.name)
    // safety: новое имя уже есть в файле — коллизию решает автор, не машина
    if (next === null || new RegExp(`\\b${next}\\b`).test(text)) return []
    const places =
      service.findRenameLocations(resolve(file), target.startIndex, false, false, {
        providePrefixAndSuffixTextForRename: true,
      }) ?? []
    return places
      .filter((place) => !place.fileName.includes('node_modules'))
      .map((place) => ({
        file: relative(process.cwd(), place.fileName),
        startIndex: place.textSpan.start,
        endIndex: place.textSpan.start + place.textSpan.length,
        text: `${place.prefixText ?? ''}${next}${place.suffixText ?? ''}`,
      }))
  })
}

/**
 * Запрещённый глагол с однозначной заменой переименовывается вместе со всеми
 * ссылками проекта — через LanguageService TypeScript, как «Rename» в редакторе.
 * TypeScript в зависимости не входит: нет его в проекте — переименование пропускается.
 */
export async function applyVerbRenames(files: string[]): Promise<string[]> {
  const ts: Ts | null = await import('typescript').then((loaded) => (loaded.default ?? loaded) as Ts).catch(() => null)
  if (ts === null) return []
  const services = new Map<string, Service>()
  const edits = files
    .filter((name) => /\.(ts|tsx)$/.test(name))
    .flatMap((file) => {
      const tsconfig = findTsconfig(file)
      if (tsconfig === null) return []
      const service = services.get(tsconfig) ?? makeService(ts, tsconfig)
      services.set(tsconfig, service)
      return listFileEdits(ts, service, file)
    })
  return applyEdits(edits)
}
