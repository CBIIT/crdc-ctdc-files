# Bento Files service

[![Codacy Badge](https://api.codacy.com/project/badge/Grade/84ffdedd0c534383a52ca5157a0b79dc)](https://app.codacy.com/gh/CBIIT/bento-files?utm_source=github.com&utm_medium=referral&utm_content=CBIIT/bento-files&utm_campaign=Badge_Grade_Settings)

## Bulk downloads

`POST /api/files/download-all` accepts a JSON body containing a nonempty `guids`
array, for example `{"guids":["dg.4DFC/example-1","dg.4DFC/example-2"]}`.
Alternatively, send a GraphQL response directly:

```json
{
  "data": {
    "fileOverview": [
      { "data_file_uuid": "dg.4DFC/example-1" },
      { "data_file_uuid": "dg.4DFC/example-2" }
    ]
  }
}
```

All entries in `data.fileOverview` are downloaded using `data_file_uuid`; other
fields are ignored. Send only the desired files in that list. Empty lists,
invalid or missing identifiers, responses containing GraphQL errors, and bodies
containing both `guids` and `data` return HTTP 400 before any download starts.
This endpoint consumes a GraphQL response; it does not execute a GraphQL query.

With the DCF connector, it streams `ctdc_data_bundle.zip`, using GUIDs as entry
paths and processing up to five files concurrently. Existing single-file routes
are unchanged. Other connectors return HTTP 501 for bulk requests.

The endpoint requires a valid DCF token in the session database and
`URL_SRC=DCF` and `DCF_FILE_URL` configuration. Without `URL_SRC`, the service
uses the existing DUMMY connector, which does not support bulk downloads.
The DCF connector currently queries `ctdc.sessions`; the configured MySQL user
must have access to that schema. DCF authorizes each requested file. Files whose
lookup or content request fails before ZIP insertion are omitted and logged;
failures during an entry's stream terminate the download rather than returning
a misleading complete archive. A manifest and skipped-file report are not yet
implemented.

Run `npm test -- --runInBand` for the regression suite. Bulk-download tests mock
DCF and MySQL and inspect actual ZIP bytes; they do not prove live DCF access.
Start the service with `npm start` and check `GET /api/files/ping` on port 4000
(or the configured `PORT`). A live download also requires a matching session
cookie and DCF token. The existing application ACL middleware is single-file
oriented and still requires bulk-aware integration before enabling application
ACL authorization for this route.

## Environmental Variables
Following environmental variables are needed

- VERSION : version number
- DATE : build date
- URL_SRC : source for signed URL, can be one of DCF, INDEXD, CLOUD_FRONT, SIGNED_S3 or DUMMY (default)
- BACKEND_URL : URL of bento GraphQL backend
- AUTH_ENABLED: set to "true" to enable authentication
- AUTHORIZATION_ENABLED: set to "true" to enable file acl authentication
- PROJECT : can be one of ICDC, BENTO, GMB or C3DC 
- FAKE : set to "true" will bypass CLOUD_FRONT calls, it's only used for local testing
- MYSQL_SESSION_ENABLED: set to "true" to enabled to enable MYSQL session storage

# Following variable is only needed when MYSQL_SESSION_ENABLED is set to true
- MYSQL_HOST : The host URL of the MYSQL database
- MYSQL_PORT : The port of the MYSQL database
- MYSQL_USER : The service user of the MYSQL database
- MYSQL_PASSWORD : The password for the service user of the MYSQL database
- MYSQL_DATABASE : The MYSQL database name
- COOKIE_SECRET : secret used to sign cookies
- SESSION_TIMEOUT : session timeout in seconds, default is 30 minutes

Following variable is only needed when AUTH_ENABLED is set to true
- AUTH_URL : URL of bento-auth service

Following variables are only needed for specific source

### INDEXD 
- INDEXD_URL : URL of IndexD service

### CLOUD_FRONT
- CF_URL : URL of CloudFront service
- CF_KEY_PAIR_ID
- CF_PRIVATE_KEY
- URL_EXPIRES_IN_SECONDS : expiration for signed URL

### SIGNED_S3
- URL_EXPIRES_IN_SECONDS : expiration for signed URL
