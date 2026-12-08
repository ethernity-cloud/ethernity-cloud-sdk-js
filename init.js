const fs = require("fs");
const readline = require("readline");
const { spawn, execSync } = require("child_process");
const path = require("path");
const casConfig = require("./cas/config.js");
const execution = require("./execution.js");

// The prompt, opened by main.
let rl = null;

const writeEnv = (key, value) => {
  const envFile = ".env";
  let content = "";

  if (fs.existsSync(envFile)) {
    content = fs.readFileSync(envFile, "utf8");
    const regex = new RegExp(`^${key}=.*`, "m");
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content += `\n${key}=${value}`;
    }
  } else {
    content = `${key}=${value}`;
  }

  fs.writeFileSync(envFile, content, "utf8");
};

// The project name is the securelock's image name, and <name>-unsafe on an
// -unsafe network. ECImageRegistryV3 takes 1 to 128 of [0-9A-Za-z._-], so a
// project name is at most 121 of them; spaces are written as '_'. It also
// begins the securelock's session name, <name>_SECURELOCK_V3_..., which the
// SessionRegistry refuses when "_SECURELOCK_" occurs in it twice, so a project
// name does not contain "SECURELOCK".
const PROJECT_NAME_RULE = /^(?!.*SECURELOCK)[0-9A-Za-z._-]{1,121}$/;

// Where the publish adds the image and the dApp delivers its task artefacts.
// The first choice has the publish run its own IPFS node and the dApp use the
// bootnode's payload intake (IPFS_ENDPOINT empty); the second names an IPFS
// (Kubo) RPC API of the dApp's own, with the Authorization header value it
// takes. The public API, ipfs.ethernity.cloud, takes no adds or pins without
// a writer token.
const IPFS_OPTIONS = [
  "the publish's own IPFS node in docker (default)",
  "an IPFS (Kubo) RPC API of your own (URL, optional Authorization token)",
];

// The networks the prompt offers, in its order. The choice is written to .env
// as BLOCKCHAIN_NETWORK with its spaces as underscores.
const NETWORK_OPTIONS = [
  "Bloxberg Mainnet",
  "Bloxberg Testnet",
  "Polygon Mainnet",
  "Polygon Amoy Testnet",
  "IoTeX Testnet",
  "Ethereum Sepolia",
  "LitVM LiteForge",
  "Bloxberg Testnet Unsafe",
  "LitVM LiteForge Unsafe",
  "Ethereum Sepolia Unsafe",
  "Polygon Amoy Testnet Unsafe",
  "Bloxberg Testnet Pox10",
  "Polygon Amoy Pox10",
  "Bloxberg Testnet Pox10 Unsafe",
  "Polygon Amoy Pox10 Unsafe",
];

// TRUSTED_ZONE_IMAGE of a NETWORK_OPTIONS choice for a service type
// (Nodenithy, Pynithy): image_name of the network's entry in
// etny-{pynithy,nodenithy}/v3/networks.yaml. A choice outside the list takes
// the bloxberg testnet's.
const trustedZoneImageFor = (blockchainNetwork, serviceType) => {
  const svc = serviceType.toLowerCase();
  const imageByNetwork = {
    "Bloxberg Mainnet": `etny-${svc}`,
    "Bloxberg Testnet": `etny-${svc}-testnet`,
    "Polygon Mainnet": `ecld-${svc}`,
    "Polygon Amoy Testnet": `ecld-${svc}-amoy`,
    "IoTeX Testnet": `ecld-${svc}-iotex-testnet`,
    "Ethereum Sepolia": `ecld-${svc}-ethereum-sepolia`,
    "LitVM LiteForge": `ecld-${svc}-litvm-testnet`,
    "Bloxberg Testnet Unsafe": `etny-${svc}-testnet-unsafe`,
    "LitVM LiteForge Unsafe": `ecld-${svc}-litvm-testnet-unsafe`,
    "Ethereum Sepolia Unsafe": `ecld-${svc}-ethereum-sepolia-unsafe`,
    "Polygon Amoy Testnet Unsafe": `ecld-${svc}-amoy-unsafe`,
    "Bloxberg Testnet Pox10": `etny-${svc}-testnet-pox10`,
    "Polygon Amoy Pox10": `ecld-${svc}-amoy-pox10`,
    "Bloxberg Testnet Pox10 Unsafe": `etny-${svc}-testnet-pox10-unsafe`,
    "Polygon Amoy Pox10 Unsafe": `ecld-${svc}-amoy-pox10-unsafe`,
  };
  return imageByNetwork[blockchainNetwork] || `etny-${svc}-testnet`;
};

// The .env values (IPFS_ENDPOINT, IPFS_TOKEN) of an IPFS_OPTIONS choice.
const ipfsSettings = (choice, url, token) =>
  choice === IPFS_OPTIONS[1]
    ? { IPFS_ENDPOINT: String(url || "").trim(), IPFS_TOKEN: String(token || "").trim() }
    : { IPFS_ENDPOINT: "", IPFS_TOKEN: "" };

const getProjectName = () => {
  return new Promise((resolve) => {
    const askProjectName = () => {
      rl.question("Choose a name for your project: ", (projectName) => {
        if (projectName.trim() === "") {
          console.log(
            "Project name cannot be blank. Please enter a valid name.",
          );
          askProjectName();
        } else if (!PROJECT_NAME_RULE.test(projectName.trim().replace(/ /g, "_"))) {
          console.log(
            "A project name is 1 to 121 letters, digits, '.', '-' or '_' (a space becomes '_'), and does not contain SECURELOCK. Please enter a valid name.",
          );
          askProjectName();
        } else {
          console.log(`You have chosen the project name: ${projectName}`);
          resolve(projectName);
        }
      });
    };
    askProjectName();
  });
};

const displayOptions = (options) => {
  options.forEach((option, index) => {
    console.log(`${index + 1}) ${option}`);
  });
};

const promptOptions = (message, options, defaultOption) => {
  return new Promise((resolve) => {
    const askOption = () => {
      displayOptions(options);
      rl.question(message, (reply) => {
        if (reply.trim() === "") {
          console.log(`No option selected. Defaulting to ${defaultOption}.`);
          resolve(defaultOption);
        } else if (!isNaN(reply) && reply >= 1 && reply <= options.length) {
          resolve(options[reply - 1]);
        } else {
          console.log(`Invalid option ${reply}. Please select a valid number.`);
          askOption();
        }
      });
    };
    askOption();
  });
};

// Opt-in Enclave State Registry step (ESR RFC §8). Skippable; defaults to off,
// so a project that never answers yes behaves exactly as it did before ESR.
// Env equivalents for unattended runs (RFC §9): ECLD_ESR_ENABLE,
// ECLD_ESR_CONTRACT. Values are persisted to .env, which is how this SDK
// carries project settings (the Python SDK uses .config.json for the same job).
const configureEsr = async () => {
  const enableEnv = process.env.ECLD_ESR_ENABLE;
  let enabled;
  if (enableEnv !== undefined) {
    enabled = /^(1|true|yes|y|on)$/i.test(String(enableEnv).trim());
    console.log(
      `Enable Enclave State Registry? [ECLD_ESR_ENABLE -> ${enabled ? "yes" : "no"}]`,
    );
  } else {
    const answer = await promptOptions(
      "Enable Enclave State Registry (persistent on-chain state)? (default is no): ",
      ["yes", "no"],
      "no",
    );
    enabled = answer === "yes";
  }

  if (!enabled) {
    // Only write an explicit disable when the env var asked for it; re-running
    // init must not silently switch off a previously configured ESR.
    if (enableEnv !== undefined) writeEnv("ESR_ENABLED", "false");
    return false;
  }

  let address = process.env.ECLD_ESR_CONTRACT;
  if (address === undefined) {
    address = await new Promise((resolve) =>
      rl.question("ESR registry contract address (0x...): ", resolve),
    );
  }
  address = String(address || "").trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(address)) {
    console.error(`ERROR: ESR contract address ${JSON.stringify(address)} is not a valid address.`);
    console.error("       Set a valid 0x… address (ECLD_ESR_CONTRACT) and re-run ecld-init.");
    process.exit(1);
  }

  writeEnv("ESR_ENABLED", "true");
  writeEnv("ESR_CONTRACT_ADDRESS", address);
  console.log(`ESR enabled: contract ${address}`);
  return true;
};

// The prompt of each EXEC_* key, in execution.js ENV_KEYS order. The session
// keys are asked in mode session, the ESR key with ESR enabled; a key not
// asked keeps its default.
const EXECUTION_PROMPTS = {
  EXEC_MODE: "Execution mode: task (one payload run per order) or session (the order stays open for inputs)",
  EXEC_DURATION_HOURS: "Order duration in hours (1-65535)",
  EXEC_PARALLELISM: "Orders opened at once, each a request with its own enclave (1 or more)",
  EXEC_MAX_GFLOPS: "Largest node paid for, in GFLOPS (one CU is 100 GFLOPS; 0 = any node)",
  EXEC_HEADROOM_PERCENT: "Margin over the quoted price when the runner sizes the price per CU-hour, in percent (0-100)",
  EXEC_SESSION_EXPECTED_INPUTS: "Inputs the dApp expects to send in a session (1-256)",
  EXEC_SESSION_KEEP_OPEN: "Keep the session open until the dApp closes it instead of after the expected inputs? (true/false)",
  EXEC_SESSION_RENEW: "Open a new order on another node when the session expires with inputs pending? (true/false)",
  EXEC_SESSION_MAX_RENEWALS: "Renewals allowed (1 or more when renewing)",
  EXEC_ESR_EXPECTED_COMMITS: "State commits the dApp expects to relay per order (0-100)",
};

// Asks the EXEC_* keys one by one through ask(prompt) -> Promise<string>; an
// empty answer keeps the default and an answer execution.js refuses is asked
// again with its message. An answer of true to EXEC_SESSION_RENEW sets
// EXEC_SESSION_MAX_RENEWALS to 1 (execution.js refuses a renewing session
// with none), which the next prompt shows as its default.
const promptExecution = async (withEsr, ask) => {
  let answers = {};
  let current = execution.validate({});
  for (const [name] of execution.ENV_KEYS) {
    if (name.startsWith("EXEC_SESSION_") && current.mode !== "session") continue;
    if (name === "EXEC_ESR_EXPECTED_COMMITS" && !withEsr) continue;
    const shown = execution.toEnv(current)[name];
    for (;;) {
      const reply = (await ask(`${EXECUTION_PROMPTS[name]} [${shown}]: `)).trim();
      if (reply === "") break;
      const candidate = { ...answers, [name]: reply };
      if (name === "EXEC_SESSION_RENEW" && execution.fromEnv(candidate).session.renew === true) {
        candidate.EXEC_SESSION_MAX_RENEWALS = "1";
      }
      try {
        current = execution.validate(execution.fromEnv(candidate));
        answers = candidate;
        break;
      } catch (e) {
        console.log(e.message);
      }
    }
  }
  return current;
};

// A .env line that sets a variable carrying the execution prefix, with the
// variable's name as group 1.
const EXECUTION_LINE = new RegExp(`^\\s*(?:export\\s+)?(${execution.ENV_PREFIX}[\\w.-]*)\\s*=`);

// Writes every EXEC_* key of the execution object to .env and removes every
// other line that sets a variable carrying the execution prefix, so the .env
// holds exactly the execution keys of execution.ENV_KEYS.
const writeExecution = (exec) => {
  const strings = execution.toEnv(exec);
  if (fs.existsSync(".env")) {
    const lines = fs.readFileSync(".env", "utf8").split("\n");
    const kept = lines.filter((line) => {
      const m = EXECUTION_LINE.exec(line);
      return !m || m[1] in strings;
    });
    if (kept.length !== lines.length) fs.writeFileSync(".env", kept.join("\n"), "utf8");
  }
  for (const [name, value] of Object.entries(strings)) writeEnv(name, value);
};

// The execution step: the order's execution object (execution.js), written
// to .env as the EXEC_* keys ecld-run, ecld-info and the template read. Env
// equivalents for unattended runs: the same keys with the ECLD_ prefix
// (ECLD_EXEC_MODE, ECLD_EXEC_DURATION_HOURS, ...); when any is set the
// prompts are skipped, the set keys are taken and the rest default. An
// ECLD_EXEC_* variable outside those keys ends the init with its message.
const configureExecution = async (withEsr) => {
  let exec = null;
  try {
    const fromEnvVars = execution.fromEnv(process.env, "ECLD_");
    if (Object.keys(fromEnvVars).length) exec = execution.validate(fromEnvVars);
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    console.error("       Set valid ECLD_EXEC_* values and re-run ecld-init.");
    process.exit(1);
  }
  if (exec) {
    console.log(`Execution [ECLD_EXEC_* -> ${JSON.stringify(exec)}]`);
  } else {
    const answer = await promptOptions(
      "Configure the order's execution (mode, duration, parallelism, price headroom)? (default is no: the defaults): ",
      ["yes", "no"],
      "no",
    );
    exec = answer === "yes"
      ? await promptExecution(withEsr, (prompt) => new Promise((resolve) => rl.question(prompt, resolve)))
      : execution.validate({});
  }
  writeExecution(exec);
  console.log(`Execution: ${JSON.stringify(exec)}`);
};

const printIntro = () => {
  const intro = `
    ╔───────────────────────────────────────────────────────────────────────────────────────────────────────────────╗
    │                                                                                                               │
    │        .... -+++++++. ....                                                                                    │
    │     -++++++++-     .++++++++.      _____ _   _                     _ _             ____ _                 _   │
    │   .++-     ..    .++-     .++-    | ____| |_| |__   ___ _ __ _ __ (_) |_ _   _    / ___| | ___  _   _  __| |  │
    │  --++----      .++-         ...   |  _| | __| '_ \\ / _ \\ '__| '_ \\| | __| | | |  | |   | |/ _ \\| | | |/ _\` |  │
    │  --++----    .++-.          ...   | |___| |_| | | |  __/ |  | | | | | |_| |_| |  | |___| | (_) | |_| | (_| |  │
    │   .++-     .+++.    .     .--.    |_____|\\__|_| |_|\\___|_|  |_| |_|_|\\__|\\__, |   \\____|_|\\___/ \\__,_|\\__,_|  │
    │     -++++++++.    .---------.                                            |___/                                │
    │        .... .-------. ....                                                                                    │
    │                                                                                                               │
    ╚───────────────────────────────────────────────────────────────────────────────────────────────────────────────╝
                                          Welcome to the Ethernity Cloud SDK

       The Ethernity Cloud SDK is a comprehensive toolkit designed to facilitate the development and management of
      decentralized applications (dApps) and serverless binaries on the Ethernity Cloud ecosystem. Geared towards
      developers proficient in Python or Node.js, this toolkit aims to help you effectively harness the key features
      of the ecosystem, such as data security, decentralized processing, and blockchain-driven transparency and
      trustless model for real-time data processing.
      `;
  console.log(intro);
};

const main = async () => {
  rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  printIntro();
  const projectName = await getProjectName();
  console.log();
  const serviceTypeOptions = ["Nodenithy", "Pynithy", "Custom"];
  const serviceType = await promptOptions(
    "Select the type of code to be ran during the compute layer (default is Nodenithy): ",
    serviceTypeOptions,
    "Nodenithy",
  );

  let dockerRepoUrl, dockerLogin, dockerPassword, baseImageTag;
  if (serviceType === "Custom") {
    dockerRepoUrl = await new Promise((resolve) =>
      rl.question("Enter Docker repository URL: ", resolve),
    );
    dockerLogin = await new Promise((resolve) =>
      rl.question("Enter Docker Login (username): ", resolve),
    );
    dockerPassword = await new Promise((resolve) =>
      rl.question("Enter Password: ", resolve),
    );
    baseImageTag = await new Promise((resolve) =>
      rl.question("Enter the image tag: ", resolve),
    );
  }
  console.log();
  const blockchainNetwork = await promptOptions(
    "On which Blockchain network do you want to have the app set up, as a starting point? (default is Bloxberg Testnet): ",
    NETWORK_OPTIONS,
    "Bloxberg Testnet",
  );
  console.log();
  const network = blockchainNetwork.replace(/ /g, "_");
  if (casConfig.isPox10TestnetNetwork(network)) {
    console.log(`${blockchainNetwork} is the PoX 1.0 network of its testnet: a copy of the mainnet's PoX 1.0 contracts, beside the`);
    console.log("testnet's PoX 2.0 network. Your dApp is built and published for it as for that mainnet: its enclaves are");
    console.log("production-signed and provisioned by the Scontain CAS.");
    console.log();
  }
  if (casConfig.isUnsafeNetwork(network)) {
    const sibling = casConfig.UNSAFE_NETWORKS[network].replace(/_/g, " ");
    console.log(`${blockchainNetwork} runs your dApp WITHOUT a CAS, on the chain and contracts of ${sibling},`);
    console.log("for SGX platforms the CAS cannot attest (EPID-only, SGX1). Its enclaves are debug-signed and");
    console.log("sign their own certificates from their measurement: a result proves which image ran, not that");
    console.log(`an enclave ran it. The securelock is registered as <project>-unsafe; choose ${sibling} for`);
    console.log("a CAS-attested run.");
    console.log();
  }
  const imageName = casConfig.nameOnNetwork(projectName.replace(/ /g, "-"), network);

  console.log(
    `Checking if the project name (image name ${imageName}) is available on the ${network} network and ownership...`,
  );
  // const { execSync } = require('child_process');
  // execSync(`python $(pwd)/node_modules/@ethernity-cloud/sdk-js/nodenithy/run/image_registry.py "${blockchainNetwork.replace(/ /g, "_")}" "${projectName.replace(/ /g, "-")}" v3`);
  const scriptPath = path.resolve(__dirname, "nodenithy/run/image_registry.js");
  // Spawn a new process to run the image_registry.js script
  const runChildProcess = () =>
    new Promise((resolve, reject) => {
      const child = spawn("node", [
        scriptPath,
        network,
        imageName,
        "v3",
      ]);
      // Handle stdout data
      child.stdout.on("data", (data) => {
        console.log(
          `${data}`.replace("duplicate definition - constructor", ""),
        );
      });
      child.on("close", (code) => {
        if (code === 0) {
          resolve();
        } else {
          reject();
        }
      });
    });
  await runChildProcess();

  // // Handle stderr data
  // child.stderr.on('data', (data) => {
  //     console.error(`stderr: ${data}`);
  // });

  // Handle process exit
  // child.on('close', (code) => {
  //     console.log(`child process exited with code ${code}`);
  // });

  console.log();
  const ipfsService = await promptOptions(
    "Which IPFS API do the publish and the dApp write through? (default is 1): ",
    IPFS_OPTIONS,
    IPFS_OPTIONS[0],
  );

  let ipfsUrl, ipfsToken;
  if (ipfsService === IPFS_OPTIONS[1]) {
    ipfsUrl = await new Promise((resolve) =>
      rl.question(
        "Enter the URL of the IPFS RPC API (e.g. http://127.0.0.1:5001): ",
        resolve,
      ),
    );
    ipfsToken = await new Promise((resolve) =>
      rl.question(
        "Enter its Authorization header value (empty for none): ",
        resolve,
      ),
    );
  }
  const ipfs = ipfsSettings(ipfsService, ipfsUrl, ipfsToken);

  fs.mkdirSync("src/serverless", { recursive: true });

  console.log();
  const appTemplateOptions = ["yes", "no"];
  const useAppTemplate = await promptOptions(
    "Do you want a 'Hello World' app template as a starting point? (default is yes): ",
    appTemplateOptions,
    "yes",
  );

  if (useAppTemplate === "yes") {
    console.log("Bringing Frontend/Backend templates...");
    if (serviceType === "Nodenithy") {
      console.log("  src/serverless/backend.js (Hello World function)");
      console.log(
        "  src/ec_helloworld_example.js (Hello World function call - Frontend)",
      );
      // Simulate copying files
      fs.cpSync("node_modules/@ethernity-cloud/sdk-js/nodenithy/src/", "src/", {
        recursive: true,
      });
      fs.cpSync(
        "node_modules/@ethernity-cloud/sdk-js/nodenithy/public/",
        "public/",
        { recursive: true },
      );
    } else if (serviceType === "Pynithy") {
      console.log("  src/serverless/backend.py (Hello World function)");
      console.log(
        "  src/ec_helloworld_example.js (Hello World function call - Frontend)",
      );
      // Simulate copying files
      fs.cpSync("node_modules/@ethernity-cloud/sdk-js/pynithy/src/", "src/", {
        recursive: true,
      });
      fs.cpSync(
        "node_modules/@ethernity-cloud/sdk-js/pynithy/public/",
        "public/",
        { recursive: true },
      );
    }
    console.log("Installing required packages...");
    // The app runs on the runner at the range this SDK depends on; the spec is
    // quoted because cmd.exe treats a bare ^ as its escape character.
    const runnerSpec = `@ethernity-cloud/runner@${require("./package.json").dependencies["@ethernity-cloud/runner"]}`;
    execSync(
      `npm install "${runnerSpec}" @testing-library/jest-dom@5.17.0 @testing-library/react@13.4.0 @testing-library/user-event@13.5.0 react@18.3.1 react-dom@18.3.1 react-scripts@5.0.1 web-vitals@2.1.4 dotenv@16.4.5`,
      { stdio: "inherit" },
    );
  } else {
    console.log(
      "Define backend functions in src/serverless to be available for Frontend interaction.",
    );
  }

  writeEnv("PROJECT_NAME", projectName.replace(/ /g, "_"));
  writeEnv("SERVICE_TYPE", serviceType);
  if (serviceType === "Custom") {
    writeEnv("BASE_IMAGE_TAG", baseImageTag || "");
    writeEnv("DOCKER_REPO_URL", dockerRepoUrl);
    writeEnv("DOCKER_LOGIN", dockerLogin);
    writeEnv("DOCKER_PASSWORD", dockerPassword);
  } else if (serviceType === "Nodenithy") {
    writeEnv("BASE_IMAGE_TAG", "");
    writeEnv("DOCKER_REPO_URL", "");
    writeEnv("DOCKER_LOGIN", "");
    writeEnv("DOCKER_PASSWORD", "");
  } else if (serviceType === "Pynithy") {
    writeEnv("BASE_IMAGE_TAG", "");
    writeEnv("DOCKER_REPO_URL", "");
    writeEnv("DOCKER_LOGIN", "");
    writeEnv("DOCKER_PASSWORD", "");
  }
  writeEnv("TRUSTED_ZONE_IMAGE", trustedZoneImageFor(blockchainNetwork, serviceType));


  writeEnv("BLOCKCHAIN_NETWORK", network);
  writeEnv("IPFS_ENDPOINT", ipfs.IPFS_ENDPOINT);
  writeEnv("IPFS_TOKEN", ipfs.IPFS_TOKEN);
  console.log();
  const withEsr = await configureEsr();
  console.log();
  await configureExecution(withEsr);
  writeEnv("VERSION", "v1");
  console.log();
  console.log(
    "You can proceed to run ecld-build, once you set up the serverless functions or directly if you want to test with the provided template.",
  );
  rl.close();
};

if (require.main === module) main();

module.exports = {
  IPFS_OPTIONS, ipfsSettings, writeEnv, writeExecution, promptExecution, NETWORK_OPTIONS, trustedZoneImageFor,
};
