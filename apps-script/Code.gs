/**
 * Skillwill card scanner: the only code that writes to the registration sheet.
 *
 * This must be a STANDALONE script project (not bound to the sheet), so that
 * people who can edit the sheet cannot change this code or the staff list.
 *
 * Script properties (Project Settings > Script properties):
 *   SPREADSHEET_ID      the ID from the sheet's URL
 *   SHEET_NAME          the tab name
 *   ALLOWED_STAFF       full staff email addresses, separated by commas or new lines
 *   WRITES_ENABLED      "true" to allow saving; anything else blocks every write
 *
 * Only functions without a trailing underscore can be called from outside:
 * checkAccess, saveCard and saveReviewedCard.
 *
 * Nothing here logs or returns student details.
 */

var HEADERS = ['სახელი და გვარი', 'პროგრამა', 'მარცხენა ნომერი', 'მარჯვენა კოდი'];
var FIELDS = ['name', 'program', 'left', 'right'];
var MAX_LENGTH = 200;
var LOCK_WAIT_MS = 20000;
var EMAIL_PATTERN = /^[^\s@*,;]+@[^\s@*,;]+\.[^\s@*,;]+$/;

/** Lets the scanner confirm that this account may save, before any card is scanned. */
function checkAccess() {
  try {
    if (!isAuthorised_()) return { status: 'unauthorized' };
    var properties = PropertiesService.getScriptProperties();
    if (!properties.getProperty('SPREADSHEET_ID') || !properties.getProperty('SHEET_NAME')) {
      return { status: 'not_configured' };
    }
    if (properties.getProperty('WRITES_ENABLED') !== 'true') return { status: 'writes_disabled' };
    return { status: 'ok' };
  } catch (error) {
    console.error('checkAccess failed: ' + safeName_(error));
    return { status: 'unauthorized' };
  }
}

function saveCard(payload) {
  return save_(payload, false);
}

/** Used after staff confirm that a same-name, same-program row is a different card. */
function saveReviewedCard(payload) {
  return save_(payload, true);
}

/** One pipeline for both entry points: reviewed only skips the same-name warning. */
function save_(payload, reviewed) {
  try {
    if (!isAuthorised_()) return { status: 'unauthorized' };

    var properties = PropertiesService.getScriptProperties();
    if (properties.getProperty('WRITES_ENABLED') !== 'true') return { status: 'writes_disabled' };
    var spreadsheetId = properties.getProperty('SPREADSHEET_ID');
    var sheetName = properties.getProperty('SHEET_NAME');
    if (!spreadsheetId || !sheetName) return { status: 'not_configured' };

    var row = validate_(payload);
    if (!row) return { status: 'bad_payload' };

    var lock = LockService.getScriptLock();
    if (!lock.tryLock(LOCK_WAIT_MS)) return { status: 'busy' };
    try {
      return { status: writeRow_(spreadsheetId, sheetName, row, reviewed) };
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    // The message may quote cell values, so only the error type is recorded.
    console.error('save failed: ' + safeName_(error));
    throw new Error('save failed');
  }
}

/**
 * Exact-email staff list. Fails closed: an unknown identity, a missing or
 * malformed list, or any error means no access. Domains are never accepted.
 */
function isAuthorised_() {
  try {
    var email = String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
    if (!email) return false;
    var raw = PropertiesService.getScriptProperties().getProperty('ALLOWED_STAFF');
    if (!raw) return false;
    var allowed = raw.split(/[\s,;]+/).filter(Boolean).map(function (entry) {
      return entry.toLowerCase();
    });
    var wellFormed = allowed.length > 0 && allowed.every(function (entry) {
      return EMAIL_PATTERN.test(entry);
    });
    return wellFormed && allowed.indexOf(email) !== -1;
  } catch (error) {
    return false;
  }
}

/** Accepts exactly the four text fields and nothing else. */
function validate_(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  var keys = Object.keys(payload);
  if (keys.length !== FIELDS.length) return null;
  var row = [];
  for (var i = 0; i < FIELDS.length; i++) {
    var value = payload[FIELDS[i]];
    if (typeof value !== 'string') return null;
    var text = value.normalize('NFC').trim();
    if (!text || text.length > MAX_LENGTH || /[\u0000-\u001f\u007f]/.test(text)) return null;
    row.push(text);
  }
  return row;
}

function writeRow_(spreadsheetId, sheetName, row, reviewed) {
  var sheet = "'" + sheetName.replace(/'/g, "''") + "'";
  var values = Sheets.Spreadsheets.Values.get(spreadsheetId, sheet + '!A:D').values || [];
  var headers = values[0] || [];
  if (headers.length !== HEADERS.length || HEADERS.some(function (h, i) { return headers[i] !== h; })) {
    return 'bad_headers';
  }

  var rows = values.slice(1).map(function (r) {
    return [String(r[0] || ''), String(r[1] || ''), String(r[2] || ''), String(r[3] || '')];
  });
  var sameDetails = function (r) { return r[0] === row[0] && r[1] === row[1]; };

  if (rows.some(function (r) { return sameDetails(r) && r[2] === row[2] && r[3] === row[3]; })) return 'already_saved';
  // An older row kept one number only, in either format, so it is matched against both.
  var older = rows.filter(function (r) { return !r[3] && (r[2] === row[2] || r[2] === row[3]); });
  if (older.length && older.every(sameDetails)) return 'already_saved_other_format';
  // Either number on any other row means this is not a new card.
  if (rows.some(function (r) {
    return r[2] === row[2] || r[2] === row[3] || (r[3] && (r[3] === row[3] || r[3] === row[2]));
  })) return 'conflict';

  if (!reviewed && rows.some(sameDetails)) return 'possible_duplicate';

  // RAW keeps leading zeros, commas and a leading "=" exactly as text.
  Sheets.Spreadsheets.Values.append({ values: [row] }, spreadsheetId, sheet + '!A:D', {
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
  });
  return 'saved';
}

function safeName_(error) {
  return error && /^[A-Za-z]{1,30}$/.test(error.name) ? error.name : 'Error';
}
