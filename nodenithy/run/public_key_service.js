// The publish's client of publickey.ethernity.cloud, the certificate
// extraction service: queues the image and polls for its certificate.
//
// An image registered on chain first (--chain-registered, the two-step
// registries) is queued by the service's registry watcher from the
// ImageRegistered event, with this publish's IPFS peer; the hash is posted to
// /api/addHash only when that row has not appeared within
// CHAIN_ROW_GRACE_SECONDS, or when the service holds a failed extraction of
// the image. Other images are posted at once.
const axios = require('axios');
const fs = require('fs');
const { Command } = require('commander');

const BASE_URL = "https://publickey.ethernity.cloud";
// The watcher polls the registries every 30 s.
const CHAIN_ROW_GRACE_SECONDS = 180;
const POLL_SECONDS = 10;
// How long one request to the service may take to connect and answer; a
// request that stalls is given up and the loop polls again, instead of the
// publish hanging on it.
const REQUEST_TIMEOUT_MS = 30000;
// A failed extraction is recorded against the hash with publicKey -1 and a
// reason, and a new submission of the hash runs it again. The service answers
// the old record for a moment after a submission, so a failed answer is taken
// as the outcome only once this long has passed since this publish submitted.
const RESUBMIT_GRACE_SECONDS = 60;

// The service's record of an extraction that failed.
const failed = (answer) => answer !== null && answer.publicKey === -1;

// The finished extraction `answer` by its members (pox-smart-contract-litvm
// spec key-set.json harvest.readerRule): `publicKey` the certificate,
// `suite2Key` the harvest's SUITE2_KEY:0051: line as the enclave printed it,
// absent where its output held none, and `esrWalletAddress`. Neither is read
// out of the other.
const answerOf = (answer) => ({
    certificate: typeof answer.publicKey === 'string' ? answer.publicKey : '',
    keyLine: typeof answer.suite2Key === 'string' ? answer.suite2Key : '',
    esrWalletAddress: typeof answer.esrWalletAddress === 'string' ? answer.esrWalletAddress : '',
});

async function submitIpfsHash(hash, enclaveName, protocolVersion, network, templateVersion, dockerComposerHash) {
    const url = `${BASE_URL}/api/addHash`;
    const payload = {
        hash: hash,
        enclave_name: enclaveName,
        protocol_version: protocolVersion,
        network: network,
        template_version: templateVersion,
        docker_composer_hash: dockerComposerHash,
    };
    try {
        const response = await axios.post(url, payload, { timeout: REQUEST_TIMEOUT_MS });
        return response.data;
    } catch (error) {
        console.error("Error:", error.response ? error.response.data : error.message);
        process.exit(1);
    }
}

// The service's answer for the hash, or null while the service does not
// know the hash yet (404) or while the request does not reach it or stalls
// (REQUEST_TIMEOUT_MS): the poll loop asks again after POLL_SECONDS.
async function checkIpfsHashStatus(hash) {
    const url = `${BASE_URL}/api/checkHash/${hash}`;
    try {
        const response = await axios.get(url, { timeout: REQUEST_TIMEOUT_MS });
        return response.data;
    } catch (error) {
        if (!error.response) return null;
        if (error.response.status === 404) return null;
        console.error("Error:", error.response.data);
        process.exit(1);
    }
}

// Queues the image as described above and returns the service's first answer
// for it (`answer`, null right after a submission) and whether this publish
// posted the hash (`submitted`). `submit`, `check`, `sleep` and `now` are the
// functions above and the clock, replaceable for tests.
async function queueImage({ hash, chainRegistered, submitArgs, submit = submitIpfsHash, check = checkIpfsHashStatus,
    sleep = (s) => new Promise((resolve) => setTimeout(resolve, s * 1000)), now = () => Date.now() / 1000,
    log = console.log, graceSeconds = CHAIN_ROW_GRACE_SECONDS, pollSeconds = POLL_SECONDS }) {
    if (chainRegistered) {
        const deadline = now() + graceSeconds;
        while (true) {
            const answer = await check(hash);
            if (failed(answer)) {
                log(`The service's previous extraction of this image failed (${answer.reason || "no reason reported"}); submitting the hash again`);
                break;
            }
            if (answer !== null) return { answer, submitted: false };
            if (now() >= deadline) {
                log(`The certificate service has not picked the registration up from the chain in ${graceSeconds} s; submitting the hash`);
                break;
            }
            log("Waiting for the certificate service to pick the registration up from the chain...");
            await sleep(pollSeconds);
        }
    }
    const submitResponse = await submit(hash, ...submitArgs);
    log("Submit IPFS Hash Response:", submitResponse);
    return { answer: null, submitted: true };
}

async function main() {
    const program = new Command();
    program
        .requiredOption('--enclave_name <enclaveName>', 'Enclave name')
        .requiredOption('--protocol_version <protocolVersion>', 'Protocol version')
        .requiredOption('--network <network>', 'Network')
        .requiredOption('--template_version <templateVersion>', 'Template version')
        .option('--chain-registered', 'the image is registered on chain; wait for the service to queue it from the event before posting the hash');
    program.parse(process.argv);

    const options = program.opts();
    const enclaveName = options.enclave_name;
    const protocolVersion = options.protocol_version;
    const network = options.network.toLowerCase().split("_")[1];
    const templateVersion = options.template_version;

    const hhash = fs.readFileSync('IPFS_HASH.ipfs', 'utf8').trim();
    const dockerComposerHash = fs.readFileSync('IPFS_DOCKER_COMPOSE_HASH.ipfs', 'utf8').trim();

    console.log("IPFS Hash:", hhash);
    console.log("Enclave Name:", enclaveName);
    console.log("Protocol Version:", protocolVersion);
    console.log("Network:", network);
    console.log("Template Version:", templateVersion);
    console.log("Docker Composer Hash:", dockerComposerHash);

    const queued = await queueImage({
        hash: hhash, chainRegistered: Boolean(options.chainRegistered),
        submitArgs: [enclaveName, protocolVersion, network, templateVersion, dockerComposerHash],
    });
    let checkResponse = queued.answer;
    const submittedAt = queued.submitted ? Date.now() / 1000 : null;

    // The service answers publicKey 0 while the image is queued or running
    // (with status, percent and queuePosition), -1 when the extraction failed
    // (with reason) and the certificate when done.
    while (true) {
        if (checkResponse === null) {
            await new Promise(resolve => setTimeout(resolve, POLL_SECONDS * 1000));
            checkResponse = await checkIpfsHashStatus(hhash);
            continue;
        }
        if ("publicKey" in checkResponse) {
            if (checkResponse.publicKey === 0) {
                if (checkResponse.status === "running") {
                    console.log(`Public key extraction running, ${checkResponse.percent || 0}% done`);
                } else {
                    console.log(`Public key not available yet. Queue position: ${checkResponse.queuePosition ?? 'Unknown'}`);
                }
            } else if (failed(checkResponse)) {
                if (submittedAt !== null && Date.now() / 1000 - submittedAt < RESUBMIT_GRACE_SECONDS) {
                    // The record of the run before this publish's submission.
                    console.log("The service still answers its previous record; waiting for the new run");
                } else {
                    console.log(`Public key extraction failed: ${checkResponse.reason || "reason not reported by the service"}`);
                    console.log("Fix the cause (keep the image pinned, build with the current SDK) and publish again: a new submission of the same hash runs the extraction again.");
                    process.exit(1);
                }
            } else {
                const answer = answerOf(checkResponse);
                console.log("Public Key:", answer.certificate);
                // The certificate, the suite-2 key's line as the harvest
                // printed it (absent where the output held none) and the ESR
                // wallet's address, each in a file of its own the publish reads.
                fs.writeFileSync('PUBLIC_KEY.txt', answer.certificate);
                if (answer.keyLine) fs.writeFileSync('SUITE2_KEY.txt', answer.keyLine);
                if (answer.esrWalletAddress) {
                    console.log("ESR Wallet Address:", answer.esrWalletAddress);
                    fs.writeFileSync('ESR_WALLET_ADDRESS.txt', answer.esrWalletAddress);
                }
                break;
            }
        } else {
            console.log("Unexpected response:", checkResponse);
            process.exit(1);
        }

        await new Promise(resolve => setTimeout(resolve, POLL_SECONDS * 1000));
        checkResponse = await checkIpfsHashStatus(hhash);
    }
}

if (require.main === module) main();

module.exports = { queueImage, checkIpfsHashStatus, answerOf, CHAIN_ROW_GRACE_SECONDS, POLL_SECONDS, RESUBMIT_GRACE_SECONDS, REQUEST_TIMEOUT_MS };
