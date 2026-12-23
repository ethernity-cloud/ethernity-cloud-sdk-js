// The task codes the securelock ends a task, a session or a step with, each
// among the codes the trustedzone adopts from a securelock.
class TaskStatus {
    static SUCCESS = 0;
    static SYSTEM_ERROR = 1;
    static KEY_ERROR = 2;
    static SYNTAX_WARNING = 3;
    static BASE_EXCEPTION = 4;
    static PAYLOAD_NOT_DEFINED = 5;
    static PAYLOAD_CHECKSUM_ERROR = 6;
    static INPUT_CHECKSUM_ERROR = 7;
    // An object of the hand-over that does not open under its direction's
    // key, or is absent or outside its form where it has to be there.
    static SIGNATURE_ERROR = 20;
    // The serverless backend failed to load, so none of its functions exist.
    static IMPORT_ERROR = 28;
    // A required enclave config value is present but EMPTY (e.g. an ESR
    // address that was never baked into the sealed image). Reported eagerly
    // with the variable named, instead of a confusing downstream crash.
    static CONFIG_ERROR = 32;
    // A session input the session ended before the program answered it: a
    // step's code alone, never a result's (handover.json texts.notAnswered).
    static EXECUTION_TIMEOUT = 33;
    // A save past the commits or the new keys the purchase declares
    // (task.securelock; pox-smart-contract-litvm spec session-commits.json
    // faults.declared).
    static ESR_GAS_LIMIT_EXCEEDED = 34;
    // A state commit authorized under another caller than the task's
    // submitter: set by the securelock on a forged callerUsed.
    static SECURITY_VIOLATION = 35;
    // A save under an idempotency number that is not the next one
    // (session-commits.json idempotency).
    static ESR_NONCE_VIOLATION = 36;
    // The 257th save of a run (MAX_COMMITS_PER_TASK, ecld_state.js).
    static ESR_COMMIT_LIMIT_EXCEEDED = 38;
    // A save the program does not handle that would bring its envelope past
    // the bytes the trustedzone takes in, or a step whose envelope with its
    // data passes them (session-commits.json faults.bound).
    static CONTENT_TOO_LARGE = 61;
}

module.exports = {
    TaskStatus,
};
