// ecld-init's and ecld-publish's actions on the network's image registry
// (imageRegistry.js at the package's root holds them):
//   node image_registry.js <network> <name> <version> <action>
// The publishing wallet's key comes from PRIVATE_KEY of the environment
// alone: a command line is visible to other processes and is printed when
// the command fails.
require('dotenv').config();
require('../../imageRegistry.js').main(process.argv.slice(2), process.env);
