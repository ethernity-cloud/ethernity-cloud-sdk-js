'use strict';
// The form of a payload on a start that keeps saved state (etny_exec.js
// startStateRegistry): one call of a function of the backend's table, or of
// the SDK's result, fetch and read calls, with literal values; on a session,
// the assignment of a function of the table to the input handler's slot.
// The payload is parsed once, by acorn as a script, and its form is tested on
// the tree the parser gives of the text as it stands; nothing of the text is
// evaluated: payloadForm answers what to call, a function's name and the
// arguments as values built from the tree, and the executor makes the call
// (etny_exec.js). ecld-build and ecld-run hold a payload to the same form
// with this module and the names the backend file's text declares.

const acorn = require('acorn');

// The text of every refusal of the form, under code 5 (PAYLOAD_NOT_DEFINED).
const PAYLOAD_REFUSED_TEXT = 'PAYLOAD_NOT_DEFINED: the payload is not one call of a backend function with literal arguments';
// The most bytes of UTF-8 a payload holds, and the most brackets, braces and
// parentheses open at once in it, counted over its tokens.
const PAYLOAD_TEXT_MAX_BYTES = 65536;
const PAYLOAD_NESTING_MAX = 32;

// The SDK's calls, by what their arguments may be: the result functions, the
// fetch and the read calls. ecld.result and ecld.fetch are the members of
// the payload's handle ecld.
const RESULT_CALLS = Object.freeze(['___etny_result___', 'ecldResult', 'ecld.result']);
const FETCH_CALLS = Object.freeze(['esrFetch', 'ecld.fetch']);
const READ_CALLS = Object.freeze(['taskCaller', 'esrOwner', 'esrAcl', 'esrNonce']);
const SDK_CALLS = Object.freeze([...RESULT_CALLS, ...FETCH_CALLS, ...READ_CALLS]);

// The parser's options for a payload and for the backend's entry file.
const PAYLOAD_OPTIONS = Object.freeze({ ecmaVersion: 'latest', sourceType: 'script' });
const BACKEND_OPTIONS = Object.freeze({ ecmaVersion: 'latest', sourceType: 'script', allowReturnOutsideFunction: true });

// What literalOf answers for a node that is no literal of the form.
const NOT_LITERAL = Symbol('not a literal');

const isIdentifier = (node, name) => Boolean(node) && node.type === 'Identifier' && (name === undefined || node.name === name);

// `ecld.<name>` for a member of the Identifier ecld named by an Identifier
// after a dot, not computed, not optional; null for any other node.
function ecldMember(node) {
    if (!node || node.type !== 'MemberExpression' || node.computed || node.optional) return null;
    if (!isIdentifier(node.object, 'ecld') || node.property.type !== 'Identifier') return null;
    return `ecld.${node.property.name}`;
}

// Whether `node` is the payload's input by one of its names:
// ___etny_data_set___ or ecld.input.
const isInputName = (node) => isIdentifier(node, '___etny_data_set___') || ecldMember(node) === 'ecld.input';

// Whether `node` is a Literal that carries neither a regex nor a bigint.
const isPlainLiteral = (node) => node.type === 'Literal' && !('regex' in node) && !('bigint' in node);

// The value of the literal `node`, as the language gives it, an object built
// as JSON.parse builds one (every key an own property, the last of two equal
// keys standing); NOT_LITERAL where it is none: a string, a finite number,
// true, false or null; a minus before a finite number; a template with no
// expression; an array and an object of such literals.
function literalOf(node) {
    switch (node.type) {
        case 'Literal': {
            if (!isPlainLiteral(node)) return NOT_LITERAL;
            const { value } = node;
            if (typeof value === 'string' || typeof value === 'boolean' || value === null) return value;
            return typeof value === 'number' && Number.isFinite(value) ? value : NOT_LITERAL;
        }
        case 'UnaryExpression': {
            const { argument } = node;
            if (node.operator !== '-' || !node.prefix || !isPlainLiteral(argument)) return NOT_LITERAL;
            return typeof argument.value === 'number' && Number.isFinite(argument.value) ? -argument.value : NOT_LITERAL;
        }
        case 'TemplateLiteral': {
            if (node.expressions.length !== 0) return NOT_LITERAL;
            const { cooked } = node.quasis[0].value;
            return typeof cooked === 'string' ? cooked : NOT_LITERAL;
        }
        case 'ArrayExpression': {
            const values = [];
            for (const element of node.elements) {
                if (element === null || element.type === 'SpreadElement') return NOT_LITERAL;
                const value = literalOf(element);
                if (value === NOT_LITERAL) return NOT_LITERAL;
                values.push(value);
            }
            return values;
        }
        case 'ObjectExpression': {
            const object = {};
            for (const property of node.properties) {
                if (property.type !== 'Property' || property.kind !== 'init' || property.computed || property.method || property.shorthand) {
                    return NOT_LITERAL;
                }
                let key;
                if (property.key.type === 'Identifier') key = property.key.name;
                else if (isPlainLiteral(property.key) && typeof property.key.value === 'string') key = property.key.value;
                else return NOT_LITERAL;
                const value = literalOf(property.value);
                if (value === NOT_LITERAL) return NOT_LITERAL;
                Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
            }
            return object;
        }
        default:
            return NOT_LITERAL;
    }
}

// An argument of a call: { value } of a literal, { input: true } of the
// input's name where `input`; null for any other node.
function valueArgument(node, { input }) {
    if (input && isInputName(node)) return { input: true };
    const value = literalOf(node);
    return value === NOT_LITERAL ? null : { value };
}

// An argument of a fetch: { value } of a string Literal or of a template
// with no expression; null for any other node.
function keyArgument(node) {
    const value = node.type === 'Literal' || node.type === 'TemplateLiteral' ? literalOf(node) : NOT_LITERAL;
    return typeof value === 'string' ? { value } : null;
}

// The kind of the callee `name` (an Identifier's name, or ecld.result or
// ecld.fetch) where `callable` is the backend's table: 'backend' for a name
// the table holds, which stands first, else 'result', 'fetch' or 'read' for
// the SDK's calls; null for any other.
function kindOf(name, callable) {
    if (!name.startsWith('ecld.') && callable.has(name)) return 'backend';
    if (RESULT_CALLS.includes(name)) return 'result';
    if (FETCH_CALLS.includes(name)) return 'fetch';
    if (READ_CALLS.includes(name)) return 'read';
    return null;
}

// The call `node` of the form: { callee, kind, args }; null where it is
// none. A CallExpression, not optional, whose callee is an Identifier or
// ecld.result or ecld.fetch of an admitted kind, with no spread argument: a
// backend function's arguments each a literal or the input's name; a result
// function's the same, or its first one call of a function of the table or
// of a read call where `inner` is false; a fetch's each a string; a read
// call's each a literal. An inner call is of a function of the table or a
// read call alone.
function callOf(node, callable, inner) {
    if (node.type !== 'CallExpression' || node.optional) return null;
    const name = node.callee.type === 'Identifier' ? node.callee.name : ecldMember(node.callee);
    if (name === null || (name.startsWith('ecld.') && name !== 'ecld.result' && name !== 'ecld.fetch')) return null;
    const kind = kindOf(name, callable);
    if (kind === null || (inner && kind !== 'backend' && kind !== 'read')) return null;
    const args = [];
    for (const [i, argument] of node.arguments.entries()) {
        if (argument.type === 'SpreadElement') return null;
        let made;
        if (kind === 'fetch') made = keyArgument(argument);
        else if (kind === 'read') made = valueArgument(argument, { input: false });
        else if (kind === 'result' && i === 0 && !inner && argument.type === 'CallExpression') {
            const call = callOf(argument, callable, true);
            made = call === null ? null : { call };
        } else made = valueArgument(argument, { input: true });
        if (made === null) return null;
        args.push(made);
    }
    return { callee: name, kind, args };
}

// The session's handler of `node`: { slot, handler } for the assignment, by
// =, of an Identifier that names a function of the table to ecld.onInput or
// to ___etny_on_input___; null for any other node.
function handlerOf(node, callable) {
    if (node.type !== 'AssignmentExpression' || node.operator !== '=') return null;
    let slot = null;
    if (ecldMember(node.left) === 'ecld.onInput') slot = 'ecld.onInput';
    else if (isIdentifier(node.left, '___etny_on_input___')) slot = '___etny_on_input___';
    if (slot === null || !isIdentifier(node.right) || !callable.has(node.right.name)) return null;
    return { slot, handler: node.right.name };
}

// Whether no more than PAYLOAD_NESTING_MAX brackets, braces and parentheses
// are open at once in `payload`, counted over acorn's tokens: one in a
// string, in a template's text or in a comment is no token.
function withinNesting(payload) {
    let open = 0;
    for (const token of acorn.tokenizer(payload, PAYLOAD_OPTIONS)) {
        const { label } = token.type;
        if (label === '(' || label === '[' || label === '{' || label === '${') {
            open += 1;
            if (open > PAYLOAD_NESTING_MAX) return false;
        } else if (label === ')' || label === ']' || label === '}') {
            open -= 1;
        }
    }
    return true;
}

/**
 * The form of `payload` for the backend's table `names` (a Map or Set whose
 * keys, or an array whose items, are the names of the table), a session's
 * where `session`: { call: { callee, kind, args } } for a plain task, each
 * argument { value }, { input: true } or { call }; { handler: { slot,
 * handler } } for a session; null where the payload is outside the form. A
 * payload that is no text, holds more than PAYLOAD_TEXT_MAX_BYTES bytes of
 * UTF-8 or more than PAYLOAD_NESTING_MAX brackets open at once (no tree
 * built for either), does not parse, or holds other than one expression
 * statement is outside it; so is every error raised while it is read.
 */
function payloadForm(payload, names, { session = false } = {}) {
    try {
        if (typeof payload !== 'string') return null;
        if (Buffer.byteLength(payload, 'utf8') > PAYLOAD_TEXT_MAX_BYTES) return null;
        if (!withinNesting(payload)) return null;
        const callable = names instanceof Map || names instanceof Set ? names : new Set(names);
        const { body } = acorn.parse(payload, PAYLOAD_OPTIONS);
        if (body.length !== 1 || body[0].type !== 'ExpressionStatement') return null;
        if (session) {
            const handler = handlerOf(body[0].expression, callable);
            return handler === null ? null : { handler };
        }
        const call = callOf(body[0].expression, callable, false);
        return call === null ? null : { call };
    } catch (e) {
        return null;
    }
}

// The names a binding pattern binds.
function patternNames(pattern, names = []) {
    if (!pattern) return names;
    if (pattern.type === 'Identifier') names.push(pattern.name);
    else if (pattern.type === 'ObjectPattern') {
        for (const property of pattern.properties) patternNames(property.type === 'RestElement' ? property.argument : property.value, names);
    } else if (pattern.type === 'ArrayPattern') {
        for (const element of pattern.elements) patternNames(element, names);
    } else if (pattern.type === 'AssignmentPattern') patternNames(pattern.left, names);
    else if (pattern.type === 'RestElement') patternNames(pattern.argument, names);
    return names;
}

// The names a statement of the file's top declares or assigns to, but by a
// FunctionDeclaration that is no generator's: a generator's declaration, a
// class's, a variable's, and an expression statement whose expression, or
// an expression of its sequence, assigns to a name or updates it.
function otherBindings(statement) {
    if (statement.type === 'FunctionDeclaration') return statement.generator ? [statement.id.name] : [];
    if (statement.type === 'ClassDeclaration') return [statement.id.name];
    if (statement.type === 'VariableDeclaration') return statement.declarations.flatMap((d) => patternNames(d.id));
    if (statement.type !== 'ExpressionStatement') return [];
    const { expression } = statement;
    const expressions = expression.type === 'SequenceExpression' ? expression.expressions : [expression];
    return expressions.flatMap((e) => {
        if (e.type === 'AssignmentExpression') return patternNames(e.left);
        if (e.type === 'UpdateExpression' && e.argument.type === 'Identifier') return [e.argument.name];
        return [];
    });
}

const isModuleExports = (node) => node.type === 'MemberExpression' && !node.computed && !node.optional
    && isIdentifier(node.object, 'module') && isIdentifier(node.property, 'exports');

// The names a statement of the file's top exports under their own names:
// module.exports = { name } or { name: name } (the key an Identifier or a
// string literal), module.exports.name = name and exports.name = name.
function exportedNames(statement) {
    if (statement.type !== 'ExpressionStatement') return [];
    const { expression } = statement;
    if (expression.type !== 'AssignmentExpression' || expression.operator !== '=') return [];
    const { left, right } = expression;
    if (isModuleExports(left) && right.type === 'ObjectExpression') {
        return right.properties.filter((p) => p.type === 'Property' && p.kind === 'init' && !p.computed && !p.method
            && isIdentifier(p.value)
            && ((p.key.type === 'Identifier' && p.key.name === p.value.name) || (isPlainLiteral(p.key) && p.key.value === p.value.name)))
            .map((p) => p.value.name);
    }
    if (left.type === 'MemberExpression' && !left.computed && !left.optional && left.property.type === 'Identifier'
        && (isModuleExports(left.object) || isIdentifier(left.object, 'exports')) && isIdentifier(right, left.property.name)) {
        return [left.property.name];
    }
    return [];
}

/**
 * The names the backend's entry file `source` declares callable, in the
 * order of their declarations: a name one statement of the file's top
 * declares as a function or an async function, no generator's, that one
 * statement of the top exports under its own name, that does not begin with
 * _, and that no other statement of the top declares or assigns to. Throws
 * the parser's SyntaxError (its loc the line and the column) for a text it
 * refuses.
 */
function declaredFunctions(source) {
    const { body } = acorn.parse(source, BACKEND_OPTIONS);
    const declared = new Map();
    const exported = new Set();
    const bound = new Set();
    for (const statement of body) {
        if (statement.type === 'FunctionDeclaration' && !statement.generator) {
            const { name } = statement.id;
            declared.set(name, (declared.get(name) || 0) + 1);
        }
        for (const name of otherBindings(statement)) bound.add(name);
        for (const name of exportedNames(statement)) exported.add(name);
    }
    return [...declared.entries()]
        .filter(([name, count]) => count === 1 && exported.has(name) && !bound.has(name) && !name.startsWith('_'))
        .map(([name]) => name);
}

/**
 * The backend's table: each name the entry file `source` declares callable
 * (declaredFunctions) whose own property of the loaded backend `loaded` is a
 * function of that name, to that function. Empty where `source` is no text
 * or the parser refuses it.
 */
function backendTable(source, loaded) {
    const table = new Map();
    if (typeof source !== 'string' || loaded === null || typeof loaded !== 'object') return table;
    let names;
    try {
        names = declaredFunctions(source);
    } catch (e) {
        return table;
    }
    for (const name of names) {
        if (!Object.prototype.hasOwnProperty.call(loaded, name)) continue;
        const fn = loaded[name];
        if (typeof fn === 'function' && fn.name === name) table.set(name, fn);
    }
    return table;
}

module.exports = {
    PAYLOAD_REFUSED_TEXT,
    PAYLOAD_TEXT_MAX_BYTES,
    PAYLOAD_NESTING_MAX,
    RESULT_CALLS,
    FETCH_CALLS,
    READ_CALLS,
    SDK_CALLS,
    payloadForm,
    declaredFunctions,
    backendTable,
};
