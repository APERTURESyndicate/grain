import { grain, splitWords } from '../vocabulary.js'

/** Текст аннотации возвращаемого типа, включая раскрытый Promise<...>. */
function readReturnType(node, sourceCode) {
  if (node.returnType === undefined || node.returnType === null) return null
  return sourceCode.getText(node.returnType.typeAnnotation)
}

const mentionsNothing = (text) => /\bnull\b|\bundefined\b|\bvoid\b/.test(text)

export const findGetContract = {
  meta: {
    type: 'problem',
    docs: { description: 'find* admits null, get* does not' },
    schema: [],
    messages: {
      findNotNullable:
        'GRAIN: find* must admit null in its type. If the value is guaranteed, this is get{{tail}}.',
      getNullable:
        'GRAIN: get* must guarantee a value. If it may be missing, this is find{{tail}}.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    const check = (node, name) => {
      const [verb, ...rest] = splitWords(name)
      if (verb !== 'find' && verb !== 'get') return
      const returnType = readReturnType(node, sourceCode)
      if (returnType === null) return
      const tail = name.slice(verb.length)
      const nullable = mentionsNothing(returnType)
      if (verb === 'find' && !nullable) {
        context.report({ node, messageId: 'findNotNullable', data: { tail: tail || 'X' } })
      }
      if (verb === 'get' && nullable && rest.length > 0) {
        context.report({ node, messageId: 'getNullable', data: { tail: tail || 'X' } })
      }
    }
    return {
      FunctionDeclaration(node) {
        if (node.id !== null) check(node, node.id.name)
      },
      VariableDeclarator(node) {
        const kind = node.init?.type
        if (kind !== 'ArrowFunctionExpression' && kind !== 'FunctionExpression') return
        if (node.id.type === 'Identifier') check(node.init, node.id.name)
      },
    }
  },
}

// why: имя алиаса (TrackList) без проверки типов не раскрыть — судим только
// по явной форме, чтобы не шуметь на своих типах
const isAlias = (text) => /^(Promise<)?\s*[A-Z][A-Za-z0-9_.]*\s*>?$/.test(text)
const isCollection = (text) => /\[\]|\b(Array|ReadonlyArray|Set|ReadonlySet|Map|ReadonlyMap|Record|Iterable|AsyncIterable|Generator|AsyncGenerator)</.test(text)
const isCount = (text) => /\b(number|bigint)\b/.test(text)

export const collectionContract = {
  meta: {
    type: 'problem',
    docs: { description: 'list* returns a collection, count* a number' },
    schema: [],
    messages: {
      list: 'GRAIN: list* must return a collection (an empty one is not an error). A single value is get/find.',
      count: 'GRAIN: count* must return a number, never null.',
    },
  },
  create(context) {
    const verifyReturn = (node, name) => {
      const [verb] = splitWords(name)
      if (verb !== 'list' && verb !== 'count') return
      const returnType = readReturnType(node, context.sourceCode)
      if (returnType === null || isAlias(returnType)) return
      if (verb === 'list' && !isCollection(returnType)) context.report({ node, messageId: 'list' })
      if (verb === 'count' && (!isCount(returnType) || mentionsNothing(returnType))) {
        context.report({ node, messageId: 'count' })
      }
    }
    return {
      FunctionDeclaration(node) {
        if (node.id !== null) verifyReturn(node, node.id.name)
      },
      VariableDeclarator(node) {
        const kind = node.init?.type
        if (kind !== 'ArrowFunctionExpression' && kind !== 'FunctionExpression') return
        if (node.id.type === 'Identifier') verifyReturn(node.init, node.id.name)
      },
    }
  },
}

export const failCode = {
  meta: {
    type: 'problem',
    docs: { description: 'A domain failure code is domain.subject.reason' },
    schema: [],
    messages: {
      shape: 'GRAIN: code "{{code}}" is not shaped domain.subject.reason (for example auth.token.expired).',
    },
  },
  create(context) {
    return {
      Property(node) {
        if (node.computed) return
        const key = node.key.type === 'Identifier' ? node.key.name : node.key.value
        if (key !== 'code' && key !== 'failCode') return
        if (node.value.type !== 'Literal' || typeof node.value.value !== 'string') return
        if (grain.failCodePattern.test(node.value.value)) return
        context.report({ node: node.value, messageId: 'shape', data: { code: node.value.value } })
      },
    }
  },
}

export const catchMustAct = {
  meta: {
    type: 'problem',
    docs: { description: 'catch either rethrows or returns a failure' },
    schema: [],
    messages: {
      empty: 'GRAIN: an empty catch hides the failure. Rethrow or return a typed failure.',
      logOnly:
        'GRAIN: a catch that only logs and continues turns a failure into silence. Rethrow or return a failure.',
    },
  },
  create(context) {
    // why: ветвление само по себе не действие — catch, где `if` только пишет в лог,
    // гасит отказ ровно так же, как пустой
    const isEscaping = (node) => {
      if (node === null || typeof node !== 'object') return false
      if (Array.isArray(node)) return node.some(isEscaping)
      if (node.type === 'ThrowStatement' || node.type === 'ReturnStatement') return true
      if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') return false
      if (node.type === 'ArrowFunctionExpression') return false
      return Object.entries(node).some(
        ([key, child]) => key !== 'parent' && key !== 'loc' && key !== 'range' && isEscaping(child),
      )
    }
    const isAction = (statement) =>
      statement.type === 'ThrowStatement' ||
      statement.type === 'ReturnStatement' ||
      statement.type === 'TryStatement' ||
      ((statement.type === 'IfStatement' || statement.type === 'SwitchStatement') &&
        isEscaping(statement))
    return {
      CatchClause(node) {
        const body = node.body.body
        if (body.length === 0) {
          context.report({ node, messageId: 'empty' })
          return
        }
        if (body.some(isAction)) return
        context.report({ node, messageId: 'logOnly' })
      },
    }
  },
}

export const noRedundantTemp = {
  meta: {
    type: 'suggestion',
    docs: { description: 'A variable declared only to be returned' },
    schema: [],
    fixable: 'code',
    messages: {
      temp: 'GRAIN: "{{name}}" lives for one line — return the expression directly.',
    },
  },
  create(context) {
    const sourceCode = context.sourceCode
    const check = (body) => {
      if (body.length < 2) return
      const beforeLast = body[body.length - 2]
      const last = body[body.length - 1]
      if (last.type !== 'ReturnStatement' || last.argument?.type !== 'Identifier') return
      if (beforeLast.type !== 'VariableDeclaration' || beforeLast.declarations.length !== 1) return
      const [declared] = beforeLast.declarations
      if (declared.id.type !== 'Identifier' || declared.id.name !== last.argument.name) return
      if (declared.init === null) return
      context.report({
        node: beforeLast,
        messageId: 'temp',
        data: { name: declared.id.name },
        fix: (fixer) =>
          fixer.replaceTextRange(
            [beforeLast.range[0], last.range[1]],
            `return ${sourceCode.getText(declared.init)}`,
          ),
      })
    }
    return {
      BlockStatement(node) {
        check(node.body)
      },
    }
  },
}

export const noDefaultExport = {
  meta: {
    type: 'problem',
    docs: { description: 'Named exports only' },
    schema: [],
    messages: {
      named: 'GRAIN: named exports only — the name must be the same on both ends.',
    },
  },
  create(context) {
    return {
      ExportDefaultDeclaration(node) {
        context.report({ node, messageId: 'named' })
      },
    }
  },
}
