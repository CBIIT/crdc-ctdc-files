const nodeFetch = require('node-fetch');
const mysql = require('mysql2');
const config = require('../config.js');
<<<<<<< Updated upstream
=======
const logger = require('../logger');
const archiver = require('archiver');
const pLimit = require('p-limit');
const { pipeline, finished } = require('stream');
const { promisify } = require('util');

const streamPipeline = promisify(pipeline);
const streamFinished = promisify(finished);
>>>>>>> Stashed changes


// Setting up a MySQL connection pool from the provided configurations.
// This pool will manage multiple database connections, allowing for efficient reuse and management of connections.
const connection = mysql.createPool({
    host: config.mysql_host,
    user: config.mysql_user,
    password: config.mysql_password,
    database: config.mysql_database,
    insecureAuth : false
});




const parseCookies = (cookieHeader) => {
    const list = {};
    cookieHeader && cookieHeader.split(';').forEach((cookie) => {
        const parts = cookie.split('=');
        list[parts.shift().trim()] = decodeURI(parts.join('='));
    });
    return list;
};



/**
 * Extracts the session ID from the cookies in the request.
 * Logs and returns the session ID if present, or null if not found.
 * @param {Object} req - The incoming HTTP request containing cookies.
 * @returns {String|null} The extracted session ID or null if not available.
 */
const getSessionIDFromCookie = (req) => {
    console.log("getSessionIDFromCookie");
    const cookies = parseCookies(req.headers.cookie);
     
    console.log(cookies["connect.sid"]);
    if (!cookies["connect.sid"]) {
        return null;
    }
    console.log(cookies["connect.sid"].match('.*[.]')[0].slice(4, -1));
    return cookies["connect.sid"].match('.*[.]')[0].slice(4, -1);
};


/**
 * Asynchronously gets a database connection from the connection pool.
 * Logs the attempt and result of getting a connection.
 * @param {Object} pool - The database connection pool.
 * @returns {Promise<Object>} A promise resolving with a database connection.
 */
const getDatabaseConnection = (pool) => new Promise((resolve, reject) => {
    pool.getConnection((err, connection) => {
        if (err) reject(err);
        else resolve(connection);
    });
});




/**
 * Performs a database query using an established connection.
 * Logs the query execution attempt and outcome.
 * @param {Object} connection - The database connection to use for the query.
 * @param {String} query - The SQL query string to execute.
 * @param {Array} values - Parameters to pass to the query for prepared statements.
 * @returns {Promise<Array|Object>} A promise resolving with the query results.
 */
const queryDatabase = (connection, query, values = []) => new Promise((resolve, reject) => {
    connection.query(query, values, (err, results) => {
        if (err) reject(err);
        else resolve(results);
    });
});



/**
 * Retrieves the DCF token from the database using the session ID obtained from the request cookie.
 * Logs the process of retrieving the token and any errors or issues encountered.
 * @param {Object} req - The incoming HTTP request to extract the session ID from.
 * @param {Object} pool - The database connection pool to use for queries.
 * @returns {String} A promise resolving with the DCF token or -1 in case of failure.
 */
const getDCFTokenFromDatabase = async (req, pool) => {
    console.log("getDCFTokenFromDatabase");
    try {
        const connection = await getDatabaseConnection(pool);
        try {
            const sessionID = getSessionIDFromCookie(req); // Example sessionID, replace with actual logic
            console.log("sessionID: ", sessionID)
            if (!sessionID || sessionID==null) throw new Error("No session ID found");
            const rows = await queryDatabase(connection, "SELECT * FROM ctdc.sessions WHERE session_id = ?", [sessionID]);
            if (!rows || !rows[0] || !rows[0].data) throw new Error("Session expires or not found");

            const output = JSON.parse(rows[0].data).tokens;
            return output;
        } finally {
            connection.release();
        }
    } catch (error) {
        console.error("Error in getDCFTokenFromDatabase:", error.message);
        return "NA";
    }
};


/**
 * Fetches a DCF file using the provided file ID and access token.
 * Logs the request attempt, any errors encountered, and the success state.
 * @param {String} file_id - The ID of the file to fetch.
 * @param {String} accessToken - The access token required for authentication.
 * @returns { Object } 
 */
const fetchDCFFile = async (file_id, accessToken, signal) => {
    const url = `${config.DCF_File_URL}/${file_id}`;
    console.log(`Fetching DCF file from URL: ${url}`);
    console.log(`token :  ${accessToken}`)
    try {
        const response = await nodeFetch(url, {
            method: 'GET',
            signal,
            headers: { 'Authorization': `Bearer ${accessToken}` }
        });
        if (!response.ok) {
            console.error('auth fails')
            console.error(response.status);
            console.error(response.statusText);
            return {
                status: response.status,
                message: `File not found: ${response.status} (${response.statusText})`
            };
            // throw new Error(`HTTP error! status: ${response.status}`);
        }
        console.log("DCF file fetched successfully");

        const signed_url= await response.json();

        console.log("signed_url: ", signed_url);
        return {
            status: 200,
            message: signed_url
        };
    } catch (error) {
        console.error("Failed to fetch DCF file:", error.message);
        return {
            status: 500,
            message: "Failed to fetch DCF file:"+ error.message
        };
    }
};


/**
 * The main function that orchestrates the retrieval of a DCF token and fetching of a file.
 * Logs the process and handles any failures encountered along the way.
 * @param {String} file_id - The ID of the file to be fetched.
 * @param {Object} req - The request object, used to retrieve the session ID and DCF token.
 */
module.exports = async (file_id, req) => {
    console.log("This is DCF Connector ");
    const connectionPool = connection;
    console.log("MYSQL Connection Completed ");

    const token = await getDCFTokenFromDatabase(req, connectionPool);

    console.log("Access Token: ", token);
    if (token == "NA") {
         return {
            status: 500,
            message: "Failed to retrieve valid token, cannot proceed with file fetch"
        }
    } else {
        return fetchDCFFile(file_id, token);
    }
};

// Ported from poc/multi-download; file-level failures are logged until manifest support is added.
const downloadMultipleFiles = async (fileIds, req, res) => {
    const token = await getDCFTokenFromDatabase(req, connection);
    if (!token || token === 'NA') {
        return res.status(401).send('Failed to retrieve valid token');
    }
    if (!config.DCF_File_URL) {
        const error = new Error('DCF_FILE_URL is not configured');
        error.status = 500;
        throw error;
    }

    const limit = pLimit(5);
    const controller = new AbortController();
    const archive = archiver('zip', { zlib: { level: 5 } });
    archive.on('warning', error => archive.destroy(error));
    res.attachment('ctdc_data_bundle.zip');

    const transfer = streamPipeline(archive, res);
    const production = (async () => {
        const tasks = fileIds.map(file_id => limit(async () => {
            if (controller.signal.aborted) {
                return;
            }
            let body;
            try {
                const response = await fetchDCFFile(file_id, token, controller.signal);
                if (response.status !== 200 || !response.message?.url) {
                    throw new Error(`DCF file lookup failed (${response.status})`);
                }
                const content = await nodeFetch(response.message.url, {
                    signal: controller.signal,
                });
                if (!content.ok || !content.body) {
                    if (content.body) content.body.destroy();
                    throw new Error(`File content request failed (${content.status})`);
                }
                body = content.body;
            } catch (error) {
                if (controller.signal.aborted) {
                    throw error;
                }
                logger.error({
                    event_type: 'bulk_download_file_skipped',
                    file_id,
                    message: error.message,
                });
                return;
            }

            const completed = streamFinished(body);
            archive.append(body, { name: file_id });
            // Once emitted, a partial ZIP entry cannot safely be skipped.
            await completed;
        }));
        await Promise.all(tasks);
        await archive.finalize();
    })();

    try {
        await Promise.all([transfer, production]);
    } catch (error) {
        controller.abort();
        archive.destroy(error);
        await Promise.allSettled([transfer, production]);
        throw error;
    }
};

module.exports.downloadMultipleFiles = downloadMultipleFiles;
