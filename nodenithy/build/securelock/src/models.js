class Order {
    constructor(req, order_id) {
        this.id = order_id;
        this.do_owner = req[0];
        this.dproc = req[1];
        this.do_req = req[2];
        this.dp_req = req[3];
        this.status = req[4];
    }
}

// The suite a DO request's payload or input string names
// (pox-smart-contract-litvm spec reserved-prefixes.json suitePrefix): first
// bytes `v`, a digit 3 to 9, then `:` or `s:` name the suite of the digit
// less 2, a session with `s:`; any other first bytes name suite 1 and no
// session. The bytes are compared as they are: case-sensitive, nothing
// trimmed or decoded.
const SUITE_PREFIX = /^v([3-9])(s?):/;

function suiteOf(text) {
    const m = SUITE_PREFIX.exec(String(text));
    return m === null ? { suite: 1, session: false } : { suite: Number(m[1]) - 2, session: m[2] === 's' };
}

// The one suite the factories take: a PoX 2.0 network admits suite 2 alone
// (MATCHING-DESIGN.md D306).
const SERVED_SUITE = 2;

class MetadataBase {
    constructor(metadata, version) {
        this.metadata = metadata;
        this._version = version;
    }

    get version() {
        return this._version;
    }

    get ipfs_hash() {
        throw new Error("Subclass must implement this method");
    }

    checksum() {
        throw new Error("Subclass must implement this method");
    }

    // True when the metadata records a checksum the content is validated
    // against.
    get has_checksum() {
        return this.checksum != null;
    }
}

// The checksum of a suite-2 string (pox-smart-contract-litvm spec
// reserved-prefixes.json requestStrings.checksum): the string's third field
// as it stands, nothing trimmed, where the whole field is 64 hex digits of
// either case, 0x before them or not.
const CHECKSUM_FORM = /^(?:0x)?([0-9a-fA-F]{64})$/;

// A payload or input string of suite 2: `v4:<ipfs hash>:<checksum>`, or
// `v4s:` and the same fields for an input that opens a session. The
// checksum is the 64 digits of a third field of CHECKSUM_FORM, lower-cased;
// any other text, a field that is not there among them, is none (null).
class Suite2Metadata extends MetadataBase {
    constructor(metadata) {
        const fields = metadata.split(":");
        super(metadata, fields[0]);
        const form = fields.length > 2 ? CHECKSUM_FORM.exec(fields[2]) : null;
        this._checksum = form === null ? null : form[1].toLowerCase();
        this._ipfs_hash = fields[1];
        this._session = suiteOf(metadata).session;
    }

    get ipfs_hash() {
        return this._ipfs_hash;
    }

    get checksum() {
        return this._checksum;
    }

    // Whether the string opens a session (`v4s:`).
    get session() {
        return this._session;
    }
}

// The metadata of a payload string of suite 2; a string of any other suite
// throws.
class PayloadFactory {
    static create_payload_metadata(metadata) {
        if (suiteOf(metadata).suite !== SERVED_SUITE) {
            throw new Error("Invalid payload metadata type");
        }
        return new Suite2Metadata(metadata);
    }
}

// The metadata of an input string of suite 2, of a session or not; a string
// of any other suite throws.
class InputFactory {
    static create_input_metadata(metadata) {
        if (suiteOf(metadata).suite !== SERVED_SUITE) {
            throw new Error("Invalid input metadata type");
        }
        return new Suite2Metadata(metadata);
    }
}

class DOReqMetadata {
    constructor(req, do_req) {
        this._do_req_id = do_req;
        this._do_owner = req[0];
        this._metadata1 = req[1];
        this._metadata2 = req[2];
        this._metadata3 = req[3];
        this._metadata4 = req[4];
        this._payload_metadata_obj = PayloadFactory.create_payload_metadata(this.payload_metadata);
        this._input_metadata_obj = InputFactory.create_input_metadata(this.input_metadata);
    }

    get do_req_id() {
        return this._do_req_id;
    }

    get do_owner() {
        return this._do_owner;
    }

    get image_metadata() {
        return this._metadata1;
    }

    get public_key() {
        return this.image_metadata.split(':')[5];
    }

    get image_hash() {
        return this.image_metadata.split(':')[1];
    }

    get payload_metadata() {
        return this._metadata2;
    }

    get payload_metadata_obj() {
        return this._payload_metadata_obj;
    }

    get input_metadata_obj() {
        return this._input_metadata_obj;
    }

    get input_metadata() {
        return this._metadata3;
    }

    // Whether the order is a session: told by the request's input string
    // alone, which the node cannot change.
    get session() {
        return this._input_metadata_obj.session;
    }

    get node_address() {
        return this._metadata4;
    }
}

module.exports = {
    CHECKSUM_FORM,
    Order,
    MetadataBase,
    Suite2Metadata,
    PayloadFactory,
    InputFactory,
    DOReqMetadata,
    suiteOf,
}
