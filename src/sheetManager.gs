/**
 * スプレッドシート操作・カスタムメニューUI・履歴管理モジュール
 */

const HISTORY_COLUMNS_ = Object.freeze({
  EXECUTED_AT: 1,  // A: 実行日時
  YEAR_MONTH: 2,   // B: 対象年月 (YYYY-MM)
  RUN_TYPE: 3,     // C: 実行種別 (自動/手動)
  PDF_URL: 4,      // D: 取得PDF_URL
  STATUS: 5,       // E: ステータス
  NOTIFIED_AT: 6,  // F: LINE通知日時
  NOTE: 7,         // G: 備考・エラー詳細
});

const META_LABELS_ = Object.freeze({
  YEAR_MONTH: "対象年月",
  ISSUE_LABEL: "広報号数",
  PDF_URL: "原本PDF_URL",
  UPDATED_AT: "更新日時",
  FACILITY_NAME: "施設名",
  ADDRESS: "所在地",
  PHONE: "電話番号",
  NOTES_SECTION: "【注記】",
});

/**
 * スプレッドシート起動時にカスタムメニューを追加する。
 */
function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("小児科休日診療")
    .addItem("① シートを初期化（設定・2表・履歴）", "menuInitializeSheets")
    .addSeparator()
    .addItem("② 最新号を取得・解析してシートへ保存（通知なし）", "menuFetchAndSaveOnly")
    .addItem("③ 最新号を取得・解析して全員へLINE通知（Broadcast）", "menuFetchAndNotify")
    .addItem("④ 保存済みの最新情報を管理者のみへテスト通知", "menuTestNotifyAdminOnly")
    .addItem("⑤ 保存済みの最新情報を全員へ再通知（Broadcast）", "menuResendLatestToLine")
    .addSeparator()
    .addItem("⑥ 毎月自動実行トリガーを設定", "menuSetupAutoTrigger")
    .addItem("⑦ 毎月自動実行トリガーを解除", "menuRemoveAutoTrigger")
    .addToUi();
}

/**
 * アクティブなスプレッドシートを取得する（null 時は明示的に例外送出）。
 *
 * @returns {GoogleAppsScript.Spreadsheet.Spreadsheet}
 */
function getActiveSpreadsheetOrThrow_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error(
      "アクティブなスプレッドシートを取得できませんでした。スプレッドシートにバインドされたGASプロジェクトとして実行してください。"
    );
  }
  return ss;
}

/**
 * 4シート（設定・日曜祝休日診療・小児急患診療・実行履歴）を初期化する。
 *
 * @param {boolean} overwriteSettings `設定` シートを初期値で上書きするか
 */
function initializeSheets_(overwriteSettings) {
  const ss = getActiveSpreadsheetOrThrow_();

  // 1. 設定シート
  let settingsSheet = ss.getSheetByName(APP_CONFIG.SHEETS.SETTINGS);
  if (!settingsSheet) {
    settingsSheet = ss.insertSheet(APP_CONFIG.SHEETS.SETTINGS);
  }
  if (overwriteSettings || settingsSheet.getLastRow() < 2) {
    setupSettingsSheet_(settingsSheet);
  }

  // 2. 日曜祝休日診療シート
  let sundaySheet = ss.getSheetByName(APP_CONFIG.SHEETS.SUNDAY_HOLIDAY);
  if (!sundaySheet) {
    sundaySheet = ss.insertSheet(APP_CONFIG.SHEETS.SUNDAY_HOLIDAY);
  }
  if (sundaySheet.getLastRow() === 0) {
    setupEmptySundayHolidaySheet_(sundaySheet);
  }

  // 3. 小児急患診療シート
  let emergencySheet = ss.getSheetByName(APP_CONFIG.SHEETS.EMERGENCY);
  if (!emergencySheet) {
    emergencySheet = ss.insertSheet(APP_CONFIG.SHEETS.EMERGENCY);
  }
  if (emergencySheet.getLastRow() === 0) {
    setupEmptyEmergencySheet_(emergencySheet);
  }

  // 4. 実行履歴シート
  let historySheet = ss.getSheetByName(APP_CONFIG.SHEETS.HISTORY);
  if (!historySheet) {
    historySheet = ss.insertSheet(APP_CONFIG.SHEETS.HISTORY);
  }
  if (historySheet.getLastRow() === 0) {
    setupHistorySheetHeader_(historySheet);
  }
}

/**
 * `設定` シートの初期行を構築する。
 * B列は自動日付変換（2026-12 → 2026/12/01）を防ぐためプレーンテキスト書式（@）を設定する。
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 */
function setupSettingsSheet_(sheet) {
  sheet.clear();
  const rows = [
    ["設定キー", "設定値", "説明"],
    [
      APP_CONFIG.SETTING_KEYS.AUTO_RUN_ENABLED,
      "TRUE",
      "毎月1日〜5日の自動実行を有効にするか（TRUE / FALSE）",
    ],
    [
      APP_CONFIG.SETTING_KEYS.GEMINI_MODEL,
      APP_CONFIG.DEFAULTS.GEMINI_MODEL,
      "使用する Gemini モデル名（例: gemini-3.8-flash / gemini-4-hydrogen）",
    ],
    [
      APP_CONFIG.SETTING_KEYS.AREA_CODE_PREFIX,
      APP_CONFIG.DEFAULTS.AREA_CODE_PREFIX,
      "市内局番のみの電話番号へ補完する市外局番（例: 04-）",
    ],
    [
      APP_CONFIG.SETTING_KEYS.MANUAL_PDF_URL,
      "",
      "手動リカバリ用のPDF直接URL（空欄時は市公式HPから自動探索）",
    ],
    [
      APP_CONFIG.SETTING_KEYS.MANUAL_YEAR_MONTH,
      "",
      "手動実行時の対象年月（YYYY-MM 形式。空欄時は当月またはPDFから自動判定）",
    ],
  ];

  // 先にB列をプレーンテキスト書式にしてから値を書き込む
  sheet.getRange(1, 2, rows.length, 1).setNumberFormat("@");
  sheet.getRange(1, 1, rows.length, 3).setValues(rows);
  sheet.getRange(1, 1, 1, 3).setFontWeight("bold").setBackground("#e8f0fe");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 210);
  sheet.setColumnWidth(2, 380);
  sheet.setColumnWidth(3, 440);
}

/**
 * `日曜祝休日診療` シートの空テンプレートを構築する。
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 */
function setupEmptySundayHolidaySheet_(sheet) {
  sheet.clear();
  const metaRows = [
    [META_LABELS_.YEAR_MONTH, ""],
    [META_LABELS_.ISSUE_LABEL, ""],
    [META_LABELS_.PDF_URL, ""],
    [META_LABELS_.UPDATED_AT, ""],
  ];
  sheet.getRange(1, 2, metaRows.length, 1).setNumberFormat("@");
  sheet.getRange(1, 1, metaRows.length, 2).setValues(metaRows);
  sheet.getRange(1, 1, metaRows.length, 1).setFontWeight("bold").setBackground("#f1f3f4");

  const headerRow = [
    "医療機関名",
    "所在地",
    "電話番号",
    "日曜_午前",
    "日曜_午後",
    "祝休日_午前",
    "祝休日_午後",
  ];
  sheet.getRange(6, 1, 1, headerRow.length).setValues([headerRow]);
  sheet.getRange(6, 1, 1, headerRow.length).setFontWeight("bold").setBackground("#e8f0fe");
}

/**
 * `小児急患診療` シートの空テンプレートを構築する。
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 */
function setupEmptyEmergencySheet_(sheet) {
  sheet.clear();
  const metaRows = [
    [META_LABELS_.FACILITY_NAME, "市民医療センター"],
    [META_LABELS_.ADDRESS, ""],
    [META_LABELS_.PHONE, ""],
  ];
  sheet.getRange(1, 2, metaRows.length, 1).setNumberFormat("@");
  sheet.getRange(1, 1, metaRows.length, 2).setValues(metaRows);
  sheet.getRange(1, 1, metaRows.length, 1).setFontWeight("bold").setBackground("#f1f3f4");

  const headerRow = [
    "事業名",
    "受付時間",
    "月",
    "火",
    "水",
    "木",
    "金",
    "土",
    "日",
    "祝休日",
    "実施日・補足",
  ];
  sheet.getRange(5, 1, 1, headerRow.length).setValues([headerRow]);
  sheet.getRange(5, 1, 1, headerRow.length).setFontWeight("bold").setBackground("#e8f0fe");
}

/**
 * `実行履歴` シートのヘッダを構築する。
 *
 * @param {GoogleAppsScript.Spreadsheet.Sheet} sheet
 */
function setupHistorySheetHeader_(sheet) {
  sheet.clear();
  const header = [
    "実行日時",
    "対象年月",
    "実行種別",
    "取得PDF_URL",
    "ステータス",
    "LINE通知日時",
    "備考・エラー詳細",
  ];
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  sheet.getRange(1, 1, 1, header.length).setFontWeight("bold").setBackground("#e8f0fe");
  sheet.setFrozenRows(1);
  sheet.setColumnWidth(1, 155);
  sheet.setColumnWidth(2, 95);
  sheet.setColumnWidth(3, 80);
  sheet.setColumnWidth(4, 380);
  sheet.setColumnWidth(5, 100);
  sheet.setColumnWidth(6, 155);
  sheet.setColumnWidth(7, 360);
}

/**
 * 抽出・正規化済みの医療情報データを2つの表示シートへ保存する。
 *
 * @param {Object} data validateAndNormalizePediatricData_ の返却オブジェクト
 */
function savePediatricDataToSheets_(data) {
  const ss = getActiveSpreadsheetOrThrow_();
  const nowStr = formatJstTimestamp_(new Date());

  // 1. 日曜祝休日診療シート
  let sundaySheet = ss.getSheetByName(APP_CONFIG.SHEETS.SUNDAY_HOLIDAY);
  if (!sundaySheet) {
    sundaySheet = ss.insertSheet(APP_CONFIG.SHEETS.SUNDAY_HOLIDAY);
  }
  sundaySheet.clear();

  const sundayMeta = [
    [META_LABELS_.YEAR_MONTH, data.issueYearMonth || ""],
    [META_LABELS_.ISSUE_LABEL, data.issueLabel || ""],
    [META_LABELS_.PDF_URL, data.pdfUrl || ""],
    [META_LABELS_.UPDATED_AT, nowStr],
  ];
  sundaySheet.getRange(1, 2, sundayMeta.length, 1).setNumberFormat("@");
  sundaySheet.getRange(1, 1, sundayMeta.length, 2).setValues(sundayMeta);
  sundaySheet.getRange(1, 1, sundayMeta.length, 1).setFontWeight("bold").setBackground("#f1f3f4");

  const clinicHeader = [
    "医療機関名",
    "所在地",
    "電話番号",
    "日曜_午前",
    "日曜_午後",
    "祝休日_午前",
    "祝休日_午後",
  ];
  const clinicStartRow = 6;
  sundaySheet.getRange(clinicStartRow, 1, 1, clinicHeader.length).setValues([clinicHeader]);
  sundaySheet
    .getRange(clinicStartRow, 1, 1, clinicHeader.length)
    .setFontWeight("bold")
    .setBackground("#e8f0fe");

  const clinicRows = (data.sundayHolidayClinics || []).map(function (c) {
    return [c.name, c.address, c.phone, c.sunAm, c.sunPm, c.holidayAm, c.holidayPm];
  });
  if (clinicRows.length > 0) {
    const clinicRange = sundaySheet.getRange(
      clinicStartRow + 1,
      1,
      clinicRows.length,
      clinicHeader.length
    );
    clinicRange.setNumberFormat("@");
    clinicRange.setValues(clinicRows);
  }

  const sundayNotesStartRow = clinicStartRow + 1 + clinicRows.length + 1;
  sundaySheet.getRange(sundayNotesStartRow, 1).setValue(META_LABELS_.NOTES_SECTION).setFontWeight("bold");
  const sundayNotes = data.sundayHolidayNotes || [];
  if (sundayNotes.length > 0) {
    const noteValues = sundayNotes.map(function (n) {
      return [n];
    });
    sundaySheet
      .getRange(sundayNotesStartRow + 1, 1, noteValues.length, 1)
      .setNumberFormat("@")
      .setValues(noteValues);
  }
  sundaySheet.setColumnWidth(1, 220);
  sundaySheet.setColumnWidth(2, 260);
  sundaySheet.setColumnWidth(3, 130);

  // 2. 小児急患診療シート
  let emergencySheet = ss.getSheetByName(APP_CONFIG.SHEETS.EMERGENCY);
  if (!emergencySheet) {
    emergencySheet = ss.insertSheet(APP_CONFIG.SHEETS.EMERGENCY);
  }
  emergencySheet.clear();

  const ec = data.emergencyCenter || {};
  const emergencyMeta = [
    [META_LABELS_.FACILITY_NAME, ec.facilityName || "市民医療センター"],
    [META_LABELS_.ADDRESS, ec.address || ""],
    [META_LABELS_.PHONE, ec.phone || ""],
  ];
  emergencySheet.getRange(1, 2, emergencyMeta.length, 1).setNumberFormat("@");
  emergencySheet.getRange(1, 1, emergencyMeta.length, 2).setValues(emergencyMeta);
  emergencySheet
    .getRange(1, 1, emergencyMeta.length, 1)
    .setFontWeight("bold")
    .setBackground("#f1f3f4");

  const svcHeader = [
    "事業名",
    "受付時間",
    "月",
    "火",
    "水",
    "木",
    "金",
    "土",
    "日",
    "祝休日",
    "実施日・補足",
  ];
  const svcStartRow = 5;
  emergencySheet.getRange(svcStartRow, 1, 1, svcHeader.length).setValues([svcHeader]);
  emergencySheet
    .getRange(svcStartRow, 1, 1, svcHeader.length)
    .setFontWeight("bold")
    .setBackground("#e8f0fe");

  const svcRows = (ec.services || []).map(function (s) {
    return [
      s.serviceName,
      s.receptionHours,
      s.mon,
      s.tue,
      s.wed,
      s.thu,
      s.fri,
      s.sat,
      s.sun,
      s.holiday,
      s.specificDates,
    ];
  });
  if (svcRows.length > 0) {
    const svcRange = emergencySheet.getRange(
      svcStartRow + 1,
      1,
      svcRows.length,
      svcHeader.length
    );
    svcRange.setNumberFormat("@");
    svcRange.setValues(svcRows);
  }

  const emergencyNotesStartRow = svcStartRow + 1 + svcRows.length + 1;
  emergencySheet
    .getRange(emergencyNotesStartRow, 1)
    .setValue(META_LABELS_.NOTES_SECTION)
    .setFontWeight("bold");
  const emergencyNotes = ec.notes || [];
  if (emergencyNotes.length > 0) {
    const noteValues = emergencyNotes.map(function (n) {
      return [n];
    });
    emergencySheet
      .getRange(emergencyNotesStartRow + 1, 1, noteValues.length, 1)
      .setNumberFormat("@")
      .setValues(noteValues);
  }
  emergencySheet.setColumnWidth(1, 180);
  emergencySheet.setColumnWidth(2, 240);
  emergencySheet.setColumnWidth(11, 360);
}

/**
 * スプレッドシートに保存済みの最新2表データを復元する（再通知・Reply用）。
 * 未登録の場合は null を返す。
 *
 * @returns {Object|null}
 */
function loadLatestPediatricDataFromSheets_() {
  const ss = getActiveSpreadsheetOrThrow_();
  const sundaySheet = ss.getSheetByName(APP_CONFIG.SHEETS.SUNDAY_HOLIDAY);
  const emergencySheet = ss.getSheetByName(APP_CONFIG.SHEETS.EMERGENCY);
  if (!sundaySheet || !emergencySheet) {
    return null;
  }

  const sundayLastRow = sundaySheet.getLastRow();
  const emergencyLastRow = emergencySheet.getLastRow();
  if (sundayLastRow < 7 || emergencyLastRow < 6) {
    return null;
  }

  const sundayValues = sundaySheet.getRange(1, 1, sundayLastRow, 7).getDisplayValues();
  const emergencyValues = emergencySheet.getRange(1, 1, emergencyLastRow, 11).getDisplayValues();
  return parsePediatricDataFromSheetValues_(sundayValues, emergencyValues);
}

/**
 * 2シートの2次元配列から医療情報オブジェクトを復元する（純粋関数）。
 *
 * @param {string[][]} sundayValues `日曜祝休日診療` シートの表示値配列
 * @param {string[][]} emergencyValues `小児急患診療` シートの表示値配列
 * @returns {Object|null}
 */
function parsePediatricDataFromSheetValues_(sundayValues, emergencyValues) {
  if (!Array.isArray(sundayValues) || !Array.isArray(emergencyValues)) {
    return null;
  }

  const meta = {};
  for (let i = 0; i < Math.min(4, sundayValues.length); i++) {
    const key = String(sundayValues[i][0] || "").trim();
    const val = String(sundayValues[i][1] || "").trim();
    if (key) {
      meta[key] = val;
    }
  }

  const clinics = [];
  const sundayNotes = [];
  let inSundayNotes = false;
  for (let r = 6; r < sundayValues.length; r++) {
    const col0 = String(sundayValues[r][0] || "").trim();
    if (col0 === META_LABELS_.NOTES_SECTION) {
      inSundayNotes = true;
      continue;
    }
    if (inSundayNotes) {
      if (col0) {
        sundayNotes.push(col0);
      }
      continue;
    }
    if (!col0) {
      continue;
    }
    clinics.push({
      name: col0,
      address: String(sundayValues[r][1] || "").trim(),
      phone: String(sundayValues[r][2] || "").trim(),
      sunAm: String(sundayValues[r][3] || "").trim(),
      sunPm: String(sundayValues[r][4] || "").trim(),
      holidayAm: String(sundayValues[r][5] || "").trim(),
      holidayPm: String(sundayValues[r][6] || "").trim(),
    });
  }

  if (clinics.length === 0) {
    return null;
  }

  const ecMeta = {};
  for (let i = 0; i < Math.min(3, emergencyValues.length); i++) {
    const key = String(emergencyValues[i][0] || "").trim();
    const val = String(emergencyValues[i][1] || "").trim();
    if (key) {
      ecMeta[key] = val;
    }
  }

  const services = [];
  const emergencyNotes = [];
  let inEmergencyNotes = false;
  for (let r = 5; r < emergencyValues.length; r++) {
    const col0 = String(emergencyValues[r][0] || "").trim();
    if (col0 === META_LABELS_.NOTES_SECTION) {
      inEmergencyNotes = true;
      continue;
    }
    if (inEmergencyNotes) {
      if (col0) {
        emergencyNotes.push(col0);
      }
      continue;
    }
    if (!col0) {
      continue;
    }
    services.push({
      serviceName: col0,
      receptionHours: String(emergencyValues[r][1] || "").trim(),
      mon: String(emergencyValues[r][2] || "").trim(),
      tue: String(emergencyValues[r][3] || "").trim(),
      wed: String(emergencyValues[r][4] || "").trim(),
      thu: String(emergencyValues[r][5] || "").trim(),
      fri: String(emergencyValues[r][6] || "").trim(),
      sat: String(emergencyValues[r][7] || "").trim(),
      sun: String(emergencyValues[r][8] || "").trim(),
      holiday: String(emergencyValues[r][9] || "").trim(),
      specificDates: String(emergencyValues[r][10] || "").trim(),
    });
  }

  if (services.length === 0) {
    return null;
  }

  return {
    issueYearMonth: meta[META_LABELS_.YEAR_MONTH] || "",
    issueLabel: meta[META_LABELS_.ISSUE_LABEL] || "",
    pdfUrl: meta[META_LABELS_.PDF_URL] || "",
    sundayHolidayClinics: clinics,
    sundayHolidayNotes: sundayNotes,
    emergencyCenter: {
      facilityName: ecMeta[META_LABELS_.FACILITY_NAME] || "市民医療センター",
      address: ecMeta[META_LABELS_.ADDRESS] || "",
      phone: ecMeta[META_LABELS_.PHONE] || "",
      services: services,
      notes: emergencyNotes,
    },
    warnings: [],
  };
}

/**
 * `実行履歴` シートに指定年月の `通知済` レコードが既に存在するかを判定する（冪等性担保）。
 *
 * @param {string} yearMonth YYYY-MM 形式
 * @returns {boolean}
 */
function isYearMonthAlreadyNotified_(yearMonth) {
  const targetYm = String(yearMonth || "").trim();
  if (!targetYm) {
    return false;
  }
  const ss = getActiveSpreadsheetOrThrow_();
  const sheet = ss.getSheetByName(APP_CONFIG.SHEETS.HISTORY);
  if (!sheet || sheet.getLastRow() < 2) {
    return false;
  }

  const rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 5).getDisplayValues();
  for (let i = 0; i < rows.length; i++) {
    const ym = String(rows[i][HISTORY_COLUMNS_.YEAR_MONTH - 1] || "").trim();
    const status = String(rows[i][HISTORY_COLUMNS_.STATUS - 1] || "").trim();
    if (ym === targetYm && status === APP_CONFIG.HISTORY_STATUS.NOTIFIED) {
      return true;
    }
  }
  return false;
}

/**
 * `実行履歴` シートへ1レコード追記する。
 *
 * @param {{
 *   yearMonth: string,
 *   runType: string,
 *   pdfUrl: string,
 *   status: string,
 *   notifiedAt?: string,
 *   note?: string
 * }} entry 履歴エントリ
 */
function appendExecutionHistory_(entry) {
  const ss = getActiveSpreadsheetOrThrow_();
  let sheet = ss.getSheetByName(APP_CONFIG.SHEETS.HISTORY);
  if (!sheet) {
    sheet = ss.insertSheet(APP_CONFIG.SHEETS.HISTORY);
    setupHistorySheetHeader_(sheet);
  } else if (sheet.getLastRow() === 0) {
    setupHistorySheetHeader_(sheet);
  }

  const row = [
    formatJstTimestamp_(new Date()),
    String(entry.yearMonth || ""),
    String(entry.runType || ""),
    String(entry.pdfUrl || ""),
    String(entry.status || ""),
    String(entry.notifiedAt || ""),
    String(entry.note || ""),
  ];
  const nextRow = sheet.getLastRow() + 1;
  sheet.getRange(nextRow, 1, 1, row.length).setNumberFormat("@").setValues([row]);
}

/**
 * Date を JST の `YYYY-MM-DD HH:mm:ss` 文字列へ整形する。
 *
 * @param {Date} date 日時
 * @returns {string}
 */
function formatJstTimestamp_(date) {
  return Utilities.formatDate(date, "Asia/Tokyo", "yyyy-MM-dd HH:mm:ss");
}
