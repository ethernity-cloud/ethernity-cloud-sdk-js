'use strict';
// The bytes a text leaves the securelock as (pox-smart-contract-litvm spec
// output-seal.json writer.envelope, a result's bytes), the form in which both
// trustedzones write a result's bytes: its UTF-8 encoding, a code point UTF-8
// does not encode (a lone surrogate) written as its backslash escape, a
// backslash, u and four lower-case hex digits; a value that is no string as
// its string form.

// A UTF-16 code unit of a surrogate that is not one half of a pair.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const LONE_SURROGATES = new RegExp(LONE_SURROGATE.source, 'g');

function resultBytes(text) {
    const escaped = String(text).replace(LONE_SURROGATES, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);
    return Buffer.from(escaped, 'utf8');
}

module.exports = { LONE_SURROGATE, resultBytes };
