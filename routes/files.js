const express = require('express');
const router = express.Router();
const config = require('../config');
const getURL = require('../connectors');
const logger = require('../logger');


//const {storeDownloadEvent} = require("../neo4j/neo4j-operations");

/* GET ping-ping for health checking. */
router.get('/ping', function(req, res, next) {
  console.log(config);
  res.send(`pong`);
});

/* GET version for health checking and version checking. */
router.get('/version', function(req, res, next) {
  res.json({
    version: config.version,
    date: config.date
  });
});

router.get('/config', function(req, res, next) {
  console.log(config);
  res.send(`done`);
});

router.post('/download-all', async function(req, res, next) {
  const body = req.body || {};
  const hasGuids = Object.prototype.hasOwnProperty.call(body, 'guids');
  const hasData = Object.prototype.hasOwnProperty.call(body, 'data');
  if ((hasGuids && hasData) ||
      (body.errors !== undefined && (!Array.isArray(body.errors) || body.errors.length > 0))) {
    logger.warn({ event_type: 'bulk_download_invalid_request', path: req.originalUrl });
    return res.status(400).json({
      message: 'Provide either a GUID list or a GraphQL response without errors, not both.',
    });
  }
  const guids = hasGuids
    ? body.guids
    : (Array.isArray(body.data?.fileOverview)
      ? body.data.fileOverview.map(file => file?.data_file_uuid)
      : undefined);
  if (!Array.isArray(guids) || guids.length === 0 ||
      !guids.every(guid => typeof guid === 'string' && guid.trim() !== '' &&
        !guid.includes('\\') && !guid.includes('\0') &&
        !guid.split('/').some(part => part === '.' || part === '..' || part === ''))) {
    logger.warn({ event_type: 'bulk_download_invalid_request', path: req.originalUrl });
    return res.status(400).json({
      message: 'Provide a nonempty guids array or data.fileOverview array with a valid data_file_uuid for every file.',
    });
  }

  if (typeof getURL.downloadMultipleFiles !== 'function') {
    logger.warn({ event_type: 'bulk_download_unsupported', source: config.source });
    return res.status(501).json({ message: 'Bulk download is not supported by this source.' });
  }

  logger.info({ event_type: 'bulk_download_start', file_count: guids.length });
  try {
    await getURL.downloadMultipleFiles(guids, req, res);
  } catch (error) {
    logger.error({ event_type: 'bulk_download_error', message: error.message });
    if (res.headersSent) {
      res.destroy(error);
      return;
    }
    next(error);
  }
});

/* Endpoint to accept GUID with the following format: /dg.4DFC/{rest_of_id} */
router.get('/:prefix/:fileId', async function(req, res, next) {
  await getFile(req.params.prefix+"/"+req.params.fileId, req, res, next);
});

/* GET file's location based on fileId. */
router.get('/:fileId', async function(req, res, next) {
  await getFile(req.params.fileId, req, res, next);
});




async function getFile(fileId, req, res, next) {
  console.log(fileId)
  try {
    const response = config.source === config.sourceNames.DCF
      ? await getURL(fileId, req, res)
      : await getURL(fileId, req.headers.cookie);
    if (config.source === config.sourceNames.DCF) {
      res.status(response.status).send(response.message);
    } else {
      res.send(response);
    }
  } catch (e) {
    console.error(e);
    let status = 400;
    if (e.statusCode) {
      status = e.statusCode;
    }
    let message = `Error retrieving data for ${fileId}`
    if (e.message) {
      message = e.message;
    }
    res.status(status).send(message);
  }
};





module.exports = router;
