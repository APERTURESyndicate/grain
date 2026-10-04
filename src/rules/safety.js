export const sqlUnsafe = {
  meta: {
    type: 'problem',
    docs: { description: 'unsafe() without values spliced into the query text' },
    schema: [],
    messages: {
      interpolated:
        'GRAIN: a value is spliced into the unsafe() text — SQL injection; pass it as a parameter: unsafe(sql, [value]) or a tagged template.',
    },
  },
  create(context) {
    const isGlued = (node) =>
      (node.type === 'TemplateLiteral' && node.expressions.length > 0) ||
      (node.type === 'BinaryExpression' && node.operator === '+')
    return {
      CallExpression(node) {
        const callee = node.callee
        const name = callee.type === 'MemberExpression' ? callee.property.name : callee.name
        if (name !== 'unsafe' || node.arguments[0] === undefined) return
        if (isGlued(node.arguments[0])) context.report({ node, messageId: 'interpolated' })
      },
    }
  },
}

// why: санитайзеры зовутся по-разному (sanitize-html, DOMPurify, свой escape) —
// узнаём по слову в выражении, а не по конкретному импорту
const cleaned = /sanitize|purify|escape/i

export const rawHtml = {
  meta: {
    type: 'suggestion',
    docs: { description: 'dangerouslySetInnerHTML only with a sanitizer' },
    schema: [],
    messages: {
      raw: 'GRAIN: raw HTML without a sanitizer — XSS; pass it through sanitize-html / DOMPurify.',
    },
  },
  create(context) {
    return {
      JSXAttribute(node) {
        if (node.name.name !== 'dangerouslySetInnerHTML' || node.value === null) return
        if (cleaned.test(context.sourceCode.getText(node.value))) return
        context.report({ node, messageId: 'raw' })
      },
    }
  },
}
