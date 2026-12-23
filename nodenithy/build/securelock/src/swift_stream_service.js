const Minio = require('minio');
const http = require('http');
const fs = require("fs");

// One request to the store ends once this long passed without a byte of it,
// sent or read.
const STORE_IDLE_SECONDS = 30;

// The outcomes of a store call other than its answer (StoreError's
// `type`): an answer that says the object is not there ("no such key", the
// one absence), an answer that refuses, bytes out of form, no answer. A
// StoreError's message names the call and the failure's code, never a byte
// of the store's answer; `cause` is the client's error it was made of.
const TYPES = Object.freeze({ absent: 'absent', refused: 'refused', outOfForm: 'out-of-form', noAnswer: 'no-answer' });

class StoreError extends Error {
    constructor(type, call, detail, cause) {
        super(`store ${call}: ${type}${detail ? ` (${detail})` : ''}`, cause === undefined ? undefined : { cause });
        this.name = 'StoreError';
        this.type = type;
        this.code = type === TYPES.absent ? 'NoSuchKey' : undefined;
    }
}

// The StoreError of an error of the minio client: an S3 error answer
// (minio's S3Error, its `code` read from the answer) is absent for
// NoSuchKey and NotFound (a HEAD's 404) and refused otherwise; node's HTTP
// parser's (HPE_*) and minio's XML parser's (InvalidXMLError) are out of
// form; every other one (a socket's, the resolver's, a time-out without a
// byte) is no answer. minio's error classes are told by their names (minio
// sets each error's name to its class's).
function storeError(call, error) {
    if (error instanceof StoreError) return error;
    const name = error && error.name;
    if (name === 'S3Error') {
        const absent = error.code === 'NoSuchKey' || error.code === 'NotFound';
        return new StoreError(absent ? TYPES.absent : TYPES.refused, call, error.code ? String(error.code) : name, error);
    }
    if (/^HPE_/.test(String(error && error.code)) || name === 'InvalidXMLError') {
        return new StoreError(TYPES.outOfForm, call, error.code || name, error);
    }
    return new StoreError(TYPES.noAnswer, call, (error && (error.code || name)) || '', error);
}

// The transport of the minio client: node's http with one connection per
// request (no keep-alive: a connection the server has closed while this
// process computed between two requests fails the next request with
// ECONNRESET), and a request whose socket goes STORE_IDLE_SECONDS without
// a byte, sent or read, the body of a get read in pieces among them,
// destroyed as no answer.
const TRANSPORT = Object.freeze({
    request(options, callback) {
        const req = http.request({ ...options, agent: false }, callback);
        req.setTimeout(STORE_IDLE_SECONDS * 1000, () => {
            req.destroy(new StoreError(TYPES.noAnswer, `${options.method} ${options.path}`, `${STORE_IDLE_SECONDS} s without a byte`));
        });
        return req;
    },
});

// The store's client: one attempt a request, on a connection of its own,
// ended once STORE_IDLE_SECONDS pass without a byte. The securelock makes a
// call again (answered.js); the client repeats none.
class SwiftStreamService {
    constructor(endpoint, port, accessKey, secretKey) {
        this.client = new Minio.Client({
            endPoint: endpoint,
            port: port,
            accessKey: accessKey,
            secretKey: secretKey,
            useSSL: false,
            transport: TRANSPORT,
        });
    }

    // Each call below rejects with the StoreError of its failure (typed).
    createBucket(bucketName) {
        return typed('createBucket', new Promise((resolve, reject) => {
            this.client.bucketExists(bucketName, (err, exists) => {
                if (err) {
                    return reject(err);
                }

                if (!exists) {
                    this.client.makeBucket(bucketName, (err) => {
                        if (err) {
                            reject(err);
                        } else {
                            resolve(`Bucket ${bucketName} successfully created!`);
                        }
                    });
                } else {
                    resolve(`Bucket ${bucketName} already exists!`);
                }
            });
        }));
    }

    getFileContentBytes(bucketName, fileName) {
        return typed('getFileContentBytes', new Promise((resolve, reject) => {
            const chunks = [];
            this.client.getObject(bucketName, fileName, (err, dataStream) => {
                if (err) {
                    return reject(err);
                }

                dataStream.on('data', (chunk) => {
                    chunks.push(chunk);
                });

                dataStream.on('end', () => {
                    const fileData = Buffer.concat(chunks);
                    resolve(fileData);
                });

                dataStream.on('error', (err) => {
                    reject(err);
                });

                // A body the connection ended before it was whole.
                dataStream.on('close', () => {
                    if (dataStream.complete === false) reject(new StoreError(TYPES.noAnswer, 'getFileContentBytes', 'the body ended before it was whole'));
                });
            });
        }));
    }

    getFileContent(bucketName, fileName) {
        return this.getFileContentBytes(bucketName, fileName)
            .then((fileData) => {
                return fileData.toString('utf-8');
            });
    }

    putFileContent(bucketName, objectName, objectPath, objectData = null) {
        return typed('putFileContent', new Promise((resolve, reject) => {
            this.client.bucketExists(bucketName, (err, exists) => {
                if (err) {
                    return reject(err);
                }

                if (!exists) {
                    this.createBucket(bucketName)
                        .then(() => {
                            if (objectData) {
                                this.client.putObject(bucketName, objectName, objectData, (err) => {
                                    if (err) {
                                        reject(err);
                                    } else {
                                        resolve(`${objectName} is successfully uploaded to bucket ${bucketName}.`);
                                    }
                                });
                            } else {
                                const fileStat = fs.statSync(objectPath);
                                const fileStream = fs.createReadStream(objectPath);

                                this.client.putObject(bucketName, objectName, fileStream, fileStat.size, (err) => {
                                    if (err) {
                                        reject(err);
                                    } else {
                                        resolve(`${objectName} is successfully uploaded to bucket ${bucketName}.`);
                                    }
                                });
                            }
                        })
                        .catch((err) => {
                            reject(err);
                        });
                } else {
                    if (objectData) {
                        this.client.putObject(bucketName, objectName, objectData, (err) => {
                            if (err) {
                                reject(err);
                            } else {
                                resolve(`${objectName} is successfully uploaded to bucket ${bucketName}.`);
                            }
                        });
                    } else {
                        const fileStat = fs.statSync(objectPath);
                        const fileStream = fs.createReadStream(objectPath);

                        this.client.putObject(bucketName, objectName, fileStream, fileStat.size, (err) => {
                            if (err) {
                                reject(err);
                            } else {
                                resolve(`${objectName} is successfully uploaded to bucket ${bucketName}.`);
                            }
                        });
                    }
                }
            });
        }));
    }

    // [stat, true] for an object there, [undefined, false] for the store's
    // answer that it is not (a HEAD's 404, NotFound).
    isObjectInBucket(bucketName, objectName) {
        return typed('isObjectInBucket', new Promise((resolve, reject) => {
            this.client.statObject(bucketName, objectName, (err, stat) => {
                if (err && err.code === 'NotFound') {
                    resolve([stat, false]);
                } else if (err) {
                    reject(err);
                } else {
                    resolve([stat, true]);
                }
            });
        }));
    }

}

// `promise`, its rejection the StoreError of the failure of `call`.
function typed(call, promise) {
    return promise.catch((error) => {
        throw storeError(call, error);
    });
}

module.exports = SwiftStreamService;
module.exports.STORE_IDLE_SECONDS = STORE_IDLE_SECONDS;
module.exports.StoreError = StoreError;
module.exports.STORE_TYPES = TYPES;
module.exports.TRANSPORT = TRANSPORT;
module.exports.storeError = storeError;
