const SPREADSHEET_ID = "1Pz10URPZq3egiTeA1WtHVw062WDB2SurD8IJ0315pXg";
const SHEET_NAME = "UserResponses";

const TASK_IDS = [
  "1.1", "1.2", "1.3", "1.4", "1.5",
  "2.1", "2.2", "2.3", "2.4", "2.5",
  "3.1", "3.2", "3.3", "3.4", "3.5",
  "4.1", "4.2", "4.3", "4.4", "4.5",
  "5.1", "5.2", "5.3", "5.4", "5.5"
];

const ALLOWED_EXECUTIONS = ["Đã thực hiện", "Đã thực hiện một phần", "Chưa thực hiện"];
const PARTICIPANT_TYPES = ["Học sinh THPT", "Sinh viên đại học"];
const HIGH_SCHOOL_GRADES = ["Lớp 10", "Lớp 11", "Lớp 12"];
const UNIVERSITY_YEARS = ["Năm 1", "Năm 2", "Năm 3", "Năm 4", "Năm 5 trở lên"];

function setupResponses() {
  const spreadsheet = SpreadsheetApp.openById(SPREADSHEET_ID);
  let sheet = spreadsheet.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = spreadsheet.insertSheet(SHEET_NAME);

  // Remove columns from the previous schema while preserving all remaining data.
  if (sheet.getLastColumn() > 0 && sheet.getLastRow() > 0) {
    const oldHeaders = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
    const obsolete = oldHeaders
      .map((header, index) => ({ header: String(header), index: index + 1 }))
      .filter(({ header }) => header === "rule_version" || header === "consent_version" || header === "skipped_count" || header.endsWith("_skipped"))
      .map(({ index }) => index)
      .sort((a, b) => b - a);
    for (const column of obsolete) sheet.deleteColumn(column);
  }

  const headers = ["submission_id", "received_at", "full_name"];
  for (const id of TASK_IDS) {
    const prefix = "T" + id.replace(".", "_");
    headers.push(prefix + "_id", prefix + "_execution", prefix + "_confidence", prefix + "_obstacle");
  }
  // Các cột mới được thêm ở cuối để không làm lệch dữ liệu đã lưu trước đây.
  headers.push(
    "answered_count", "is_complete",
    "participant_type", "high_school_grade", "university_year", "university_name", "major"
  );

  if (sheet.getMaxColumns() < headers.length) {
    sheet.insertColumnsAfter(sheet.getMaxColumns(), headers.length - sheet.getMaxColumns());
  }
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight("bold");
  sheet.setFrozenRows(1);
  sheet.getRange("B:B").setNumberFormat("yyyy-mm-dd hh:mm:ss");
}

function sheet_() {
  const sheet = SpreadsheetApp.openById(SPREADSHEET_ID).getSheetByName(SHEET_NAME);
  if (!sheet) throw new Error("Run setupResponses first");
  return sheet;
}

function output_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function validId_(id) {
  return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}

function find_(sheet, id) {
  const lastRow = sheet.getLastRow();
  if (lastRow <= 1) return null;
  return sheet.getRange(2, 1, lastRow - 1, 1).createTextFinder(id).matchEntireCell(true).matchCase(true).useRegularExpression(false).findNext();
}

function text_(value, limit) {
  if (typeof value !== "string" || value.length > limit) throw new Error("Invalid text");
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "");
  return /^\s*[=+\-@]/.test(cleaned) ? "'" + cleaned : cleaned;
}

function validateParticipant_(participant) {
  if (!participant || !PARTICIPANT_TYPES.includes(participant.type)) throw new Error("Invalid participant type");
  if (participant.type === "Học sinh THPT") {
    if (!HIGH_SCHOOL_GRADES.includes(participant.highSchoolGrade)) throw new Error("Invalid high-school grade");
    if (participant.universityYear || participant.universityName || participant.major) throw new Error("Unexpected university data");
  } else {
    if (!UNIVERSITY_YEARS.includes(participant.universityYear)) throw new Error("Invalid university year");
    if (typeof participant.universityName !== "string" || !participant.universityName.trim()) throw new Error("University is required");
    if (typeof participant.major !== "string" || !participant.major.trim()) throw new Error("Major is required");
    if (participant.highSchoolGrade) throw new Error("Unexpected high-school data");
  }
}

function validateAnswer_(answer, expectedId) {
  if (!answer || typeof answer !== "object" || answer.id !== expectedId) throw new Error("Invalid task: " + expectedId);
  if (!ALLOWED_EXECUTIONS.includes(answer.execution)) throw new Error("Invalid execution: " + expectedId);
  if (!Number.isInteger(answer.confidence) || answer.confidence < 1 || answer.confidence > 5) throw new Error("Invalid confidence: " + expectedId);
  if (typeof answer.obstacle !== "string" || answer.obstacle.length > 1000) throw new Error("Invalid obstacle: " + expectedId);
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    const raw = String(e && e.parameter && e.parameter.payload || "");
    if (!raw || raw.length > 50000) throw new Error("Invalid payload size");
    const payload = JSON.parse(raw);

    if (!validId_(payload.id)) throw new Error("Invalid submission ID");
    if (typeof payload.fullName !== "string" || !payload.fullName.trim()) throw new Error("Invalid full name value");
    validateParticipant_(payload.participant);
    if (!Array.isArray(payload.answers) || payload.answers.length !== TASK_IDS.length) throw new Error("Expected 25 tasks");

    const answerMap = new Map();
    for (const answer of payload.answers) {
      if (!answer || typeof answer.id !== "string" || answerMap.has(answer.id)) throw new Error("Invalid or duplicate task ID");
      answerMap.set(answer.id, answer);
    }

    const row = [
      payload.id,
      new Date(),
      text_(payload.fullName.trim(), 80),
    ];

    let answeredCount = 0;
    for (const taskId of TASK_IDS) {
      const answer = answerMap.get(taskId);
      validateAnswer_(answer, taskId);
      answeredCount++;
      row.push(
        text_(answer.id, 20),
        text_(answer.execution, 50),
        answer.confidence,
        text_(answer.obstacle, 1000),
      );
    }
    if (answerMap.size !== TASK_IDS.length || answeredCount !== TASK_IDS.length) throw new Error("Submission is incomplete");

    const participant = payload.participant;
    row.push(
      answeredCount,
      true,
      text_(participant.type, 50),
      text_(participant.type === "Học sinh THPT" ? participant.highSchoolGrade : "", 30),
      text_(participant.type === "Sinh viên đại học" ? participant.universityYear : "", 30),
      text_(participant.type === "Sinh viên đại học" ? participant.universityName.trim() : "", 160),
      text_(participant.type === "Sinh viên đại học" ? participant.major.trim() : "", 160)
    );

    lock.waitLock(20000);
    const sheet = sheet_();
    const existing = find_(sheet, payload.id);
    if (existing) {
      sheet.getRange(existing.getRow(), 1, 1, row.length).setValues([row]);
    } else {
      sheet.getRange(sheet.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    }
    SpreadsheetApp.flush();
    return output_({ ok: true });
  } catch (error) {
    console.error(error && error.stack ? error.stack : String(error));
    return output_({ ok: false });
  } finally {
    if (lock.hasLock()) lock.releaseLock();
  }
}

function doGet(e) {
  const callback = String(e && e.parameter && e.parameter.callback || "");
  if (callback && !/^rspcb_[a-zA-Z0-9_]+$/.test(callback)) return output_({ ok: false });
  let result = { ok: false, saved: false };
  try {
    const id = String(e && e.parameter && e.parameter.id || "");
    if (validId_(id)) result = { ok: true, saved: Boolean(find_(sheet_(), id)) };
  } catch (error) {
    console.error(error && error.stack ? error.stack : String(error));
  }
  if (!callback) return output_(result);
  return ContentService.createTextOutput(callback + "(" + JSON.stringify(result) + ");").setMimeType(ContentService.MimeType.JAVASCRIPT);
}
