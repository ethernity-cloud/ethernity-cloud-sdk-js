import './App.css';
import EthernityCloudRunner from "@ethernity-cloud/runner";
import { ECStatus } from "@ethernity-cloud/runner/enums.js";

// Filled in from the project's .env by src/preStart.mjs on `npm start`: the
// securelock this dApp is published as, the trustedzone it was built against,
// the network's token address and chain id, the -unsafe network when the dApp
// runs without a CAS (null otherwise), the IPFS API of the dApp's own the
// task's files go to ('' where .env names none), and the order's execution
// object from the EXEC_* keys ecld-init wrote (the defaults below where .env
// has none).
const PROJECT_NAME = "";
const TRUSTED_ZONE_IMAGE = "";
const NETWORK_ADDRESS = "";
const CHAIN_ID = null;
const UNSAFE_NETWORK = null;
const IPFS_ENDPOINT = "";
const EXECUTION = {"mode":"task","durationHours":1,"parallelism":1,"maxGflops":0,"headroomPercent":25,"session":{"expectedInputs":1,"keepOpen":false,"renew":false,"maxRenewals":0},"esr":{"expectedCommits":0,"expectedNewKeys":0}};

// The refusal of a task where .env names no IPFS API.
const NO_IPFS_ENDPOINT = "IPFS_ENDPOINT is not set: a task's files go to an IPFS API you name. Set IPFS_ENDPOINT in .env to a Kubo RPC API URL, e.g. http://127.0.0.1:5001, and run npm start again. Nothing was sent.";

// A call into src/serverless/backend.js; its return value is the task result.
const code = `hello("World");`;

// A line below the buttons.
const show = (text) => {
    const line = document.createElement("p");
    line.textContent = text;
    document.body.appendChild(line);
};

function App() {
    const executeTask = async () => {
        // The task's files go to the IPFS API of the dApp's own; without one
        // no task is started.
        if (!IPFS_ENDPOINT) {
            console.error(NO_IPFS_ENDPOINT);
            show(NO_IPFS_ENDPOINT);
            return;
        }
        // The browser wallet (MetaMask) signs and pays for the order.
        const runner = new EthernityCloudRunner(NETWORK_ADDRESS, {}, CHAIN_ID || undefined);
        if (UNSAFE_NETWORK) {
            await runner.setNetwork(...UNSAFE_NETWORK);
        }
        await runner.initializeStorage(IPFS_ENDPOINT);

        // Events are named by task status; detail is { message, status, progress }.
        runner.addEventListener(ECStatus.DEFAULT, (e) => {
            console.log(`[${e.detail.progress}] ${e.detail.message}`);
        });
        runner.addEventListener(ECStatus.ERROR, (e) => {
            console.error(e.detail.message);
        });
        runner.addEventListener(ECStatus.SUCCESS, async () => {
            const result = await runner.getResult();
            console.log(`Task Result: ${result}`);
            show(`Task Result: ${result}`);
        });

        // The request's resources and the order's execution object; without
        // a bid the runner bids the quote's price and the execution's
        // headroomPercent of it.
        const resources = { cpu: 1, memory: 1, storage: 10, bandwidth: 1, execution: EXECUTION };
        await runner.run(resources, PROJECT_NAME, code, '', TRUSTED_ZONE_IMAGE);
    };

    const connectWallet = async () => {
        if (!window.ethereum) {
            console.log('Please install MetaMask!');
            return;
        }
        try {
            await window.ethereum.request({ method: 'eth_requestAccounts' });
            console.log("Wallet connected");
        } catch (error) {
            console.error("User denied account access");
        }
    };

    return (
        <div className="container">
            <button className="centeredButton" onClick={executeTask}>Execute Task</button>
            <button className="centeredButton" onClick={connectWallet}>Connect Wallet</button>
        </div>
    );
}
export default App;
