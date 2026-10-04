function listChain(node) {
  const chain = []
  let current = node
  while (current?.type === 'CallExpression' && current.callee.type === 'MemberExpression') {
    chain.push(current)
    current = current.callee.object
  }
  return chain
}

const getMethod = (call) => call.callee.property.name

export const promiseUnhandled = {
  meta: {
    type: 'problem',
    docs: { description: 'A .then chain without a rejection handler' },
    schema: [],
    messages: {
      unhandled:
        'GRAIN: nobody catches this promise rejection — add .catch(), await it in a try, or an explicit void if the rejection truly does not matter.',
    },
  },
  create(context) {
    return {
      ExpressionStatement(node) {
        const chain = listChain(node.expression)
        const tail = chain[0]
        if (tail === undefined || !['then', 'finally'].includes(getMethod(tail))) return
        const isHandled = chain.some(
          (call) => getMethod(call) === 'catch' || (getMethod(call) === 'then' && call.arguments.length >= 2),
        )
        if (!isHandled) context.report({ node, messageId: 'unhandled' })
      },
    }
  },
}

const isLabel = (test) =>
  test !== null &&
  ((test.type === 'Literal' && typeof test.value === 'string') || test.type === 'MemberExpression')

export const switchExhaustive = {
  meta: {
    type: 'suggestion',
    docs: { description: 'A switch over an enumeration is closed by default' },
    schema: [],
    messages: {
      open: 'GRAIN: switch over variants without a default — a new variant would pass silently; default: assertNever(value).',
    },
  },
  create(context) {
    return {
      SwitchStatement(node) {
        if (node.cases.length < 2 || node.cases.some((item) => item.test === null)) return
        if (!node.cases.every((item) => isLabel(item.test))) return
        context.report({ node, messageId: 'open' })
      },
    }
  },
}
