#!/usr/bin/env node
const fs = require("fs");
const readline = require("readline");
const { spawn, execSync } = require("child_process");
const path = require("path");
const casConfig = require("./cas/config.js");
const execution = require("./execution.js");
const networks = require("./networks.js");
const { exitOnHelp } = require("./commandHelp.js");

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

// Where the publish adds the image and the dApp delivers its task's files.
// The first choice has the publish run its own IPFS node and leaves
// IPFS_ENDPOINT empty, on which the Nodenithy template starts no task; the
// second names an IPFS (Kubo) RPC API of the dApp's own, with the
// Authorization header value it takes. The public API, ipfs.ethernity.cloud,
// takes no adds or pins without a writer token.
const IPFS_OPTIONS = [
  "the publish's own IPFS node in docker (default)",
  "an IPFS (Kubo) RPC API of your own (URL, optional Authorization token)",
];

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
// On a row that holds a state registry no address is asked: the row's is
// written, and ecld-build bakes the row's alone (buildTarget.js).
const configureEsr = async (row) => {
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
  if (address === undefined && row.stateRegistry) {
    address = row.stateRegistry;
  } else if (address === undefined) {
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
// keys are asked in mode session, the commits with saved state on, the new
// keys with saved state on and commits above 0; a key not asked keeps its
// default.
const EXECUTION_PROMPTS = {
  EXEC_MODE: "Execution mode: task (one payload run per order) or session (the order stays open for inputs)",
  EXEC_DURATION_HOURS: "Order duration in hours (1-65535)",
  EXEC_PARALLELISM: "Orders opened at once, each a request with its own enclave (1 or more)",
  EXEC_MAX_GFLOPS: "Largest node paid for, in GFLOPS (one CU is 100 GFLOPS; 0 = any node)",
  EXEC_HEADROOM_PERCENT: "Per cent on top of the quote's price that the runner bids where no bid is given (0-100)",
  EXEC_SESSION_EXPECTED_INPUTS: "Inputs the dApp expects to send in a session (1-256)",
  EXEC_SESSION_KEEP_OPEN: "Keep the session open until the dApp closes it instead of after the expected inputs? (true/false)",
  EXEC_SESSION_RENEW: "Open a new order on another node when the session expires with inputs pending? (true/false)",
  EXEC_SESSION_MAX_RENEWALS: "Renewals allowed (1 or more when renewing)",
  EXEC_ESR_EXPECTED_COMMITS: "State commits the dApp makes per order (0-256)",
  EXEC_ESR_EXPECTED_NEW_KEYS: "Of those commits, the first commits of a state key (0 to the commits)",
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
    if (name.startsWith("EXEC_ESR_") && !withEsr) continue;
    if (name === "EXEC_ESR_EXPECTED_NEW_KEYS" && current.esr.expectedCommits === 0) continue;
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

// Copies each file under `templateDir` to the same path under `destDir`
// where no file stands there; a file that stands is kept as it is. Answers
// { written, kept }: the paths below `destDir`, with /, in order.
const copyTemplateFiles = (templateDir, destDir) => {
  const written = [];
  const kept = [];
  const walk = (relative) => {
    const entries = fs.readdirSync(path.join(templateDir, relative), { withFileTypes: true })
      .filter((entry) => entry.name !== "__pycache__")
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      const rel = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        walk(rel);
        continue;
      }
      const target = path.join(destDir, rel);
      if (fs.existsSync(target)) {
        kept.push(rel);
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(templateDir, rel), target);
      written.push(rel);
    }
  };
  walk("");
  return { written, kept };
};

// VERSION is written where none stands and kept where one does: it names the
// securelock's session, and a version made again would register another body
// under a name the running image holds.
const keepVersion = () => {
  const stands = fs.existsSync(".env") && /^VERSION=.*$/m.exec(fs.readFileSync(".env", "utf8"));
  if (stands) {
    console.log(`VERSION ${stands[0].slice("VERSION=".length)} kept: ecld-build counts on from it`);
    return;
  }
  writeEnv("VERSION", "v1");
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
  exitOnHelp("ecld-init", process.argv.slice(2));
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
  // Every row of the table is offered, those without contracts too:
  // ecld-build and ecld-publish refuse them (poxCheck.js).
  const blockchainNetwork = await promptOptions(
    "On which Blockchain network do you want to have the app set up, as a starting point? (default is Bloxberg Testnet): ",
    networks.ROWS.map((row) => row.displayName),
    "Bloxberg Testnet",
  );
  console.log();
  const row = networks.ROWS.find((r) => r.displayName === blockchainNetwork);
  const network = row.name;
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

  // The name's owner is read where the row holds an image registry; a row
  // without one has no owner to read before its cut. A name another wallet
  // owns and an owner that cannot be read end the init with status 1, after
  // the sentence image_registry.js prints.
  if (row.imageRegistry) {
    console.log(
      `Checking if the project name (image name ${imageName}) is available on the ${network} network and ownership...`,
    );
    const scriptPath = path.resolve(__dirname, "nodenithy/run/image_registry.js");
    const status = await new Promise((resolve) => {
      const child = spawn(process.execPath, [scriptPath, network, imageName, "v3"]);
      child.stdout.on("data", (data) => {
        console.log(`${data}`.replace("duplicate definition - constructor", ""));
      });
      child.on("close", (code) => resolve(code));
    });
    if (status !== 0) {
      rl.close();
      process.exit(1);
    }
  } else {
    console.log(`${row.displayName} holds no image registry yet: the name ${imageName} is read at its first build and publish.`);
  }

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
    if (serviceType === "Nodenithy" || serviceType === "Pynithy") {
      // Each file of the template is written where no file stands; a file
      // that stands is kept as it is.
      const road = serviceType.toLowerCase();
      for (const dir of ["src", "public"]) {
        const { written, kept } = copyTemplateFiles(path.join(__dirname, road, dir), dir);
        for (const file of written) console.log(`  ${dir}/${file} written`);
        for (const file of kept) console.log(`  ${dir}/${file} kept: the file stands, init leaves it as it is`);
      }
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
  // The row's trustedzone of the template, which ecld-run names; ecld-build
  // writes it again from the row at every build.
  if (row.trustedzones[serviceType]) writeEnv("TRUSTED_ZONE_IMAGE", networks.trustedzoneOf(row, serviceType));
  writeEnv("BLOCKCHAIN_NETWORK", network);
  writeEnv("IPFS_ENDPOINT", ipfs.IPFS_ENDPOINT);
  writeEnv("IPFS_TOKEN", ipfs.IPFS_TOKEN);
  console.log();
  const withEsr = await configureEsr(row);
  console.log();
  await configureExecution(withEsr);
  keepVersion();
  console.log();
  console.log(
    "You can proceed to run ecld-build, once you set up the serverless functions or directly if you want to test with the provided template.",
  );
  rl.close();
};

if (require.main === module) main();

module.exports = { IPFS_OPTIONS, ipfsSettings, writeEnv, writeExecution, promptExecution, copyTemplateFiles, keepVersion };
