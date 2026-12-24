// Preloaded with --require into run/public_key_service.js: the certificate
// extraction service stood in for. GET /api/checkHash/<hash> is answered
// with the JSON of ECLD_SERVICE_ANSWER, POST /api/addHash with an empty
// object. Nothing reaches a network.
'use strict';

const path = require('path');
const axios = require(path.join(__dirname, '..', '..', 'node_modules', 'axios'));

axios.get = async (url) => {
  if (/\/api\/checkHash\/[^/]+$/.test(url)) return { data: JSON.parse(process.env.ECLD_SERVICE_ANSWER) };
  throw new Error(`the stand-in answers no GET ${url}`);
};
axios.post = async (url) => {
  if (/\/api\/addHash$/.test(url)) return { data: {} };
  throw new Error(`the stand-in answers no POST ${url}`);
};
