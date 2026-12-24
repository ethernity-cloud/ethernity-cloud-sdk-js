const fs = require('fs');
const { TaskStatus } = require('./task_status');
const { errorClass } = require('./log_text');
const payloadForm = require('./payload_form');

// The exports of ./serverless/backend, loaded once. The backend is copied
// next to this file by ecld-build (and staged the same way by ecld-test
// locally), so one code path serves both the enclave and local testing. On a
// start without saved state every export is in a script payload's scope; on
// a start that keeps saved state a payload calls a function of the backend's
// table (payload_form.js). A missing backend leaves only the SDK's calls,
// which is the stock-enclave behaviour.
let backendFunctions = {};
// If the backend fails to load, remember WHY: a missing npm module or a bad
// require inside backend.js is told as BACKEND IMPORT ERROR (28) instead of
// every task dying later with "X is not defined". Only a genuinely absent
// backend stays silent -- that is the stock-enclave configuration.
let backendImportError = null;
try {
    backendFunctions = { ...require('./serverless/backend') };
} catch (e) {
    backendFunctions = {};
    // MODULE_NOT_FOUND messages embed the whole require stack (which always
    // mentions serverless/backend.js), so parse out WHICH module is missing:
    // only a missing backend module itself means "no backend shipped".
    const m = /Cannot find module '([^']+)'/.exec(e.message || '');
    const missingBackendItself =
        e.code === 'MODULE_NOT_FOUND' && m && /serverless[\\/]backend/.test(m[1]);
    if (!missingBackendItself) {
        backendImportError = `${e.name || 'Error'}: ${(e.message || '').split('\n')[0]}`;
    }
}

/**
 * Automatic encoding for task results (single code path for all results):
 * JSON-serializable values ride as JSON, strings as text, bytes-like as
 * base64. Anything else is JSON-stringified with a String() fallback -- a
 * task result never fails on encoding. NaN and the infinities are null, as
 * JSON.stringify writes them.
 */
function encodeResultData(data) {
    if (Buffer.isBuffer(data) || data instanceof Uint8Array) {
        return ['base64', Buffer.from(data).toString('base64')];
    }
    if (typeof data === 'string') {
        return ['text', data];
    }
    try {
        JSON.stringify(data);
        return ['json', data === undefined ? null : data];
    } catch (e) {
        try {
            return ['json', JSON.parse(JSON.stringify(data, (k, v) =>
                typeof v === 'bigint' || typeof v === 'function' ? String(v) : v))];
        } catch (e2) {
            return ['text', String(data)];
        }
    }
}

/**
 * The end of a program that ecld.result makes, the one end that is a
 * result: `text` the result's text, `value` the data it was made of. A value
 * of a class of its own, no Error: a value or an error of any other class,
 * an array of 0 and a string or an error whose args[0][0] is 0 among them, is
 * no result.
 */
class ProgramResult {
    constructor(text, value) {
        this.text = text;
        this.value = value;
    }
}

/**
 * Return a task result (THE way to end a task).
 *
 * Builds the structured result envelope:
 *   { ecld: 1, type: 'json'|'text'|'base64', data: ..., esr: ... }
 *
 * - `data` is encoded automatically (see encodeResultData).
 * - `state: true` (default) attaches the ESR state of every key this task
 *   touched; `state: 'meta'` attaches {key, version, cid} without the state
 *   payload; `state: false` attaches nothing.
 * - `keys: [...]` restricts the attachment to those keys (already-touched
 *   only -- to attach an untouched key, use the async esrFetch helper).
 *
 * ESR attachment is best-effort: an ESR-disabled build (or any attachment
 * error) yields esr: null, never a failed task. In a session's input
 * handler ecld.result(x) answers what `return x` answers.
 */
function ecldResult(data = null, { state = true, keys = null } = {}) {
    const [type, encoded] = encodeResultData(data);
    const envelope = { ecld: 1, type, data: encoded, esr: null };
    if (state || keys) {
        try {
            // eslint-disable-next-line global-require
            const ecldState = require('./ecld_state');
            envelope.esr = ecldState.ledgerSnapshot(state === true, keys);
        } catch (e) {
            envelope.esr = null;
        }
    }
    return new ProgramResult(JSON.stringify(envelope), data);
}

/** Legacy alias: same builder, ESR attachment off. */
function ___etny_result___(data) {
    return ecldResult(data, { state: false });
}

/**
 * Standard state-fetch task body: awaits the reads (populating the task
 * ledger), then attaches them. The runner's cache-gated read submits this on
 * a cache miss: `esrFetch('profile-7')`. What a read throws (a key the
 * caller may not read, a read of the chain or of the store that fails, a
 * build without the state registry) is thrown: the program's failure.
 */
async function esrFetch(...keys) {
    // eslint-disable-next-line global-require
    const { StateRegistry } = require('./ecld_state');
    const reg = new StateRegistry();
    for (const k of keys) {
        // eslint-disable-next-line no-await-in-loop
        await reg.get(k);
    }
    return ecldResult(null, { keys: keys.length ? keys : null });
}

// The state registry the start names: the value of ESR_CONTRACT_ADDRESS in
// the process's environment, the white space at its ends removed, read the
// first time it is asked and the same answer at every later ask of the
// process. A start keeps saved state where it is not empty: the state module
// is configured with it, the identity key is held past the start's first
// lines (securelock.js) and the payload is held to its form (runInForm); a
// start without saved state reads no identity key and runs its payload as a
// script (exec).
let startRegistry = null;

function startStateRegistry() {
    if (startRegistry === null) startRegistry = String(process.env.ESR_CONTRACT_ADDRESS || '').trim();
    return startRegistry;
}

// Names of *_ADDRESS-style enclave config vars that are set but EMPTY.
// The enclave is sealed: env can only come from the image, so a present-but-
// empty required value is always a build/render defect, never a runtime
// choice. ESR_* vars only exist when the project enabled ESR at build time.
function emptyRequiredConfig() {
    const required = ['ESR_CONTRACT_ADDRESS'];
    return required.filter(
        (name) => name in process.env && !String(process.env[name]).trim()
    );
}

// The backend's table of a start that keeps saved state
// (payload_form.backendTable): built once, from the entry file of the
// backend loaded above (the file require.resolve('./serverless/backend')
// names) and its exports; empty where no backend is shipped.
let backendTable = null;

function tableOfBackend() {
    if (backendTable === null) {
        let source = null;
        try {
            source = fs.readFileSync(require.resolve('./serverless/backend'), 'utf8');
        } catch (e) {
            source = null;
        }
        backendTable = payloadForm.backendTable(source, backendFunctions);
    }
    return backendTable;
}

// The function of the SDK's call `name` (payload_form.SDK_CALLS), the one
// sessionBaseScope binds under that name.
function sdkFunction(name) {
    if (name === '___etny_result___') return ___etny_result___;
    if (name === 'ecldResult' || name === 'ecld.result') return ecldResult;
    if (name === 'esrFetch' || name === 'ecld.fetch') return esrFetch;
    // eslint-disable-next-line global-require
    return require('./ecld_state')[name];
}

// The value of the call `call` of a payload's form (payload_form.payloadForm)
// with `input` as the input's value: its function, the backend's of `table`
// or the SDK's, called with `this` undefined and the arguments' values, an
// inner call's value awaited first.
async function madeCall(call, table, input) {
    const args = [];
    for (const argument of call.args) {
        if (argument.call) args.push(await madeCall(argument.call, table, input));
        else if (argument.input) args.push(input);
        else args.push(argument.value);
    }
    const fn = call.kind === 'backend' ? table.get(call.callee) : sdkFunction(call.callee);
    return Reflect.apply(fn, undefined, args);
}

// The log line of a payload outside the form: nothing of its text and
// nothing of the parser's message.
const PAYLOAD_REFUSED_LOG = 'payload refused: it is not one call of a backend function with literal arguments';

/**
 * [code, text] of the run of `payload` on a start that keeps saved state,
 * held to its form (payload_form.payloadForm) with the backend's table: a
 * plain task's where `scope` is null, its call made by the executor
 * (madeCall) with `input`, where it is not empty, else null, as the input's
 * value, its end programEnd's; a session's first run where `scope` is the
 * session's, the slot the payload names set in it to the table's function,
 * the run ending 0. A payload outside the form ends under
 * PAYLOAD_NOT_DEFINED over PAYLOAD_REFUSED_TEXT, nothing of it run.
 */
async function runInForm(payload, input, scope) {
    const table = tableOfBackend();
    const form = payloadForm.payloadForm(payload, table, { session: scope !== null });
    if (form === null) {
        console.log(PAYLOAD_REFUSED_LOG);
        return [TaskStatus.PAYLOAD_NOT_DEFINED, payloadForm.PAYLOAD_REFUSED_TEXT];
    }
    if (form.handler) {
        const handler = table.get(form.handler.handler);
        return programEnd(() => {
            if (form.handler.slot === 'ecld.onInput') scope.ecld.onInput = handler;
            else scope['___etny_on_input___'] = handler;
            return handler;
        });
    }
    const value = input && input !== '' ? input : null;
    return programEnd(() => madeCall(form.call, table, value));
}

/**
 * [code, text] of a run of the payload, a task's or a session's first, in
 * `globals`, the session's scope, or a task's own (sessionBaseScope) where
 * null. A required config value that is empty ends it under CONFIG_ERROR,
 * and a backend that did not load under IMPORT_ERROR, before the payload is
 * looked at. On a start that keeps saved state the payload is held to its
 * form and the executor makes its call (runInForm); on a start without, it
 * runs as a script (exec).
 */
async function executeTask(payload, input, globals = null) {
    const missing = emptyRequiredConfig();
    if (missing.length) {
        return [
            TaskStatus.CONFIG_ERROR,
            'ENCLAVE CONFIG ERROR: required value(s) empty inside the enclave: ' +
            missing.join(', ') +
            ' | The enclave is sealed, so this value had to be baked at build' +
            ' time and was not. Re-run ecld-build (it validates ESR config)' +
            ' and republish.'
        ];
    }
    if (backendImportError !== null) {
        return [
            TaskStatus.IMPORT_ERROR,
            'BACKEND IMPORT ERROR: ' + backendImportError +
            ' | The serverless backend failed to load inside the enclave, so none of its' +
            ' functions are available. Common causes: a module missing from the enclave' +
            ' image dependencies, or a bad require() inside backend.js.'
        ];
    }
    if (startStateRegistry() !== '') return runInForm(payload, input, globals);
    return exec(payload, input, globals === null ? sessionBaseScope() : globals);
}

// The eval scope a script payload's run receives, on a start without saved
// state. Public so the session executor (etny_session_exec) builds ONE
// persistent scope and keeps handler/state alive across streamed inputs; on
// a start that keeps saved state the scope's one use is its handler slot
// (runInForm). ___etny_on_input___ is PRE-SEEDED so a payload assignment to
// that bare name lands in the scope (with-semantics) instead of leaking to
// the global object.
// Build the single dApp-facing `ecld` handle: a namespaced front door over
// the same primitives a payload used to reach by bare magic names, chosen to
// read like a contract object to Web3 devs:
//
//   ecld.result(value)      // end the task with a result (+ESR state)
//   ecld.input              // the request payload (was ___etny_data_set___)
//   ecld.caller             // the data owner's wallet (msg.sender-style)
//   ecld.onInput = fn       // session input handler (was ___etny_on_input___)
//   ecld.state.get(k) / .commit(k, v) / .grant(...) / ...   // ESR
//   ecld.fetch('k1', 'k2')  // standard state-fetch task body
//
// Every legacy name still works unchanged; this adds a coherent surface
// without removing anything. `input` and `onInput` are populated per-run.
function buildEcld(ecldState) {
    const ecld = {
        result: ecldResult,
        fetch: esrFetch,
        input: null,      // set by exec() when input is present
        onInput: null,    // session handler slot; payload assigns it
        state: null,      // StateRegistry handle if ESR present
    };
    // `caller` is a LIVE getter -> reads the attested caller at access time
    // (msg.sender-style), or null in a non-ESR build / local test.
    Object.defineProperty(ecld, 'caller', {
        enumerable: true,
        get() {
            try {
                return ecldState && typeof ecldState.taskCaller === 'function'
                    ? ecldState.taskCaller() : null;
            } catch (e) { return null; }
        },
    });
    if (ecldState) {
        try { ecld.state = new ecldState.StateRegistry(); } catch (e) { ecld.state = null; }
    }
    return ecld;
}

function sessionBaseScope() {
    let ecldState = null;
    try {
        // eslint-disable-next-line global-require
        ecldState = require('./ecld_state');
    } catch (e) { /* non-ESR build */ }

    const scope = {
        '___etny_result___': ___etny_result___,   // legacy alias (no ESR)
        'ecldResult': ecldResult,                 // the result API (bare)
        'esrFetch': esrFetch,                     // standard state-fetch task
        '___etny_on_input___': null,              // legacy session handler slot
        'ecld': buildEcld(ecldState),             // the namespaced handle
        ...backendFunctions,
    };
    // State ownership / ACL API (present only in ESR-enabled builds). Enforced
    // inside ecld_state against the trustedzone-attested caller.
    if (ecldState) {
        for (const name of ['taskCaller', 'esrGrant', 'esrRevoke',
            'esrSetPublicRead', 'esrTransfer', 'esrOwner', 'esrAcl', 'esrNonce']) {
            if (!(name in scope)) scope[name] = ecldState[name];
        }
    }
    return scope;
}

// The session input handler, from EITHER the namespaced `ecld.onInput` /
// `ecld.on_input` or the legacy bare `___etny_on_input___`. The namespaced
// name wins; returns null if none is a function (handler-less payload).
function resolveSessionHandler(scope) {
    const ecld = scope && scope.ecld;
    if (ecld) {
        if (typeof ecld.onInput === 'function') return ecld.onInput;
        if (typeof ecld.on_input === 'function') return ecld.on_input;
    }
    const legacy = scope && scope['___etny_on_input___'];
    return typeof legacy === 'function' ? legacy : null;
}

/**
 * [code, text] of the run of the script payload `payload` with `input` in
 * `globals` (programEnd), on a start without saved state: `input` as
 * ___etny_data_set___ and ecld.input where it is not empty, every backend
 * function and the result API by bare name through `with`;
 * PAYLOAD_NOT_DEFINED where there is no payload. An async payload's value is
 * awaited.
 */
async function exec(payload, input, globals = null) {
    if (!payload) {
        return [TaskStatus.PAYLOAD_NOT_DEFINED, 'Could not find the source file to execute'];
    }
    const scope = globals || {};
    if (input && input !== "") {
        scope['___etny_data_set___'] = input;   // legacy name
        if (scope.ecld) scope.ecld.input = input;   // ecld.input
    }
    return programEnd(() => {
        with (scope) {
            return eval(payload);
        }
    });
}

/**
 * A step's answer of the value its handler returned or ended with
 * (ecld.result): the empty text for null and undefined, a string as it
 * stands, any other value its JSON (NaN and the infinities null, a BigInt its
 * decimal), a value JSON has no form for its string form.
 */
function render(value) {
    if (value === null || value === undefined) return '';
    if (typeof value === 'string') return value;
    let text;
    try {
        text = JSON.stringify(value, (key, v) => (typeof v === 'bigint' ? String(v) : v));
    } catch (e) {
        text = undefined;
    }
    if (text !== undefined) return text;
    try {
        return String(value);
    } catch (e) {
        return errorClass(value);
    }
}

/**
 * [code, text] of the end of call(), a run of the program: the one function
 * of a task's run and of a session's first run (exec) and of a session's step
 * (`step`). A result is what ecld.result makes alone (ProgramResult), the
 * value call() resolves to or throws: code 0 and its text; a step's text is
 * the answer `render` gives of its value, the answer a return of that value
 * gives. Any other value call() resolves to is a task's result of that value
 * (___etny_result___) and a step's answer of it. Every other error is the
 * program's failure (failure).
 */
async function programEnd(call, step = false) {
    let value;
    try {
        value = await call();
    } catch (error) {
        if (!(error instanceof ProgramResult)) return failure(error);
        value = error;
    }
    if (value instanceof ProgramResult) return [TaskStatus.SUCCESS, step ? render(value.value) : value.text];
    return [TaskStatus.SUCCESS, step ? render(value) : ___etny_result___(value).text];
}

// The text an error carries: its stack or its message, its string form where
// it holds neither, its class where that throws.
function described(error) {
    try {
        return (error && (error.stack || error.message)) || String(error);
    } catch (e) {
        return errorClass(error);
    }
}

// The text of an error's message, its string form where it holds none.
function ownText(error) {
    try {
        return error && error.message !== undefined ? String(error.message) : String(error);
    } catch (e) {
        return errorClass(error);
    }
}

/**
 * [code, text] of the program's failure `error`, an error that is no result,
 * under the code of its class, the state registry's refusals of a save told
 * by their class's name so that a build without the state registry needs no
 * require: StateNonceError ESR_NONCE_VIOLATION, StateDeclaredError
 * ESR_GAS_LIMIT_EXCEEDED and StateBoundError CONTENT_TOO_LARGE over their
 * messages, the texts of the specification; StateLimitError
 * ESR_COMMIT_LIMIT_EXCEEDED over its message after that name;
 * ReferenceError SYSTEM_ERROR, EvalError KEY_ERROR, SyntaxError
 * SYNTAX_WARNING, every other BASE_EXCEPTION, each over its stack. The log
 * names the error's class alone: its message and stack can quote the
 * payload, the input and what they computed.
 */
function failure(error) {
    const name = errorClass(error);
    if (name === 'StateNonceError') return [TaskStatus.ESR_NONCE_VIOLATION, ownText(error)];
    if (name === 'StateDeclaredError') return [TaskStatus.ESR_GAS_LIMIT_EXCEEDED, ownText(error)];
    if (name === 'StateBoundError') return [TaskStatus.CONTENT_TOO_LARGE, ownText(error)];
    if (name === 'StateLimitError') {
        return [TaskStatus.ESR_COMMIT_LIMIT_EXCEEDED, 'ESR_COMMIT_LIMIT_EXCEEDED: ' + ownText(error)];
    }
    const detail = described(error);
    console.error(`Error in payload execution: ${name}`);
    if (error instanceof ReferenceError) {
        return [TaskStatus.SYSTEM_ERROR, 'SYSTEM_ERROR (ReferenceError): ' + detail];
    } else if (error instanceof EvalError) {
        return [TaskStatus.KEY_ERROR, 'KEY_ERROR (EvalError): ' + detail];
    } else if (error instanceof SyntaxError) {
        return [TaskStatus.SYNTAX_WARNING, 'SYNTAX_WARNING (SyntaxError): ' + detail];
    }
    return [TaskStatus.BASE_EXCEPTION, 'BASE_EXCEPTION: ' + detail];
}

module.exports = {
    ProgramResult,
    startStateRegistry,
    executeTask,
    exec,
    programEnd,
    render,
    sessionBaseScope,
    resolveSessionHandler
};
