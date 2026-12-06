/**
 * アプリケーション全体の設定・定数・スクリプトプロパティ管理
 */

const APP_CONFIG = Object.freeze({
  SHEETS: Object.freeze({
    SETTINGS: "設定",
    SUNDAY_HOLIDAY: "日曜祝休日診療",
    EMERGENCY: "小児急患診療",
    HISTORY: "実行履歴",
  }),
  SETTING_KEYS: Object.freeze({
    AUTO_RUN_ENABLED: "AUTO_RUN_ENABLED",
    GEMINI_MODEL: "GEMINI_MODEL",
    AREA_CODE_PREFIX: "AREA_CODE_PREFIX",
    MANUAL_PDF_URL: "MANUAL_PDF_URL",
    MANUAL_YEAR_MONTH: "MANUAL_YEAR_MONTH",
  }),
  PROP_KEYS: Object.freeze({
    GEMINI_API_KEY: "GEMINI_API_KEY",
    LINE_CHANNEL_ACCESS_TOKEN: "LINE_CHANNEL_ACCESS_TOKEN",
    LINE_TARGET_ID: "LINE_TARGET_ID",
  }),
  DEFAULTS: Object.freeze({
    AUTO_RUN_ENABLED: true,
    GEMINI_MODEL: "gemini-3.8-flash",
    AREA_CODE_PREFIX: "04-",
    MANUAL_PDF_URL: "",
    MANUAL_YEAR_MONTH: "",
  }),
  KOHO: Object.freeze({
    BASE_URL: "https://www.city.tokorozawa.saitama.jp/tokoronews/koho/koho_pdf_23",
    PRIORITY_KEYWORDS: Object.freeze(["休日急患当番医", "小児", "急患"]),
  }),
  SCHEDULE: Object.freeze({
    AUTO_RUN_START_DAY: 1,
    AUTO_RUN_END_DAY: 5,
    TRIGGER_HOUR: 9,
    TRIGGER_HANDLER_NAME: "runMonthlyAutoJob",
  }),
  HISTORY_STATUS: Object.freeze({
    NOTIFIED: "通知済",
    PARSED_ONLY: "解析済",
    WAITING_PUBLISH: "未公開待機",
    ERROR: "エラー",
  }),
  LIMITS: Object.freeze({
    // Gemini API inlineData (20MB上限) に対しBase64膨張(約1.33倍)を考慮して15MBを上限とする
    MAX_PDF_BYTES: 15 * 1024 * 1024,
    // LINE テキストメッセージ上限(5,000文字)に対し安全マージンを取る
    LINE_MAX_TEXT_LENGTH: 4500,
    LINE_MAX_BUBBLES: 5,
  }),
});

/**
 * スクリプトプロパティから Gemini API キーを取得する。
 *
 * @returns {string}
 */
function getGeminiApiKey_() {
  const apiKey = PropertiesService.getScriptProperties().getProperty(
    APP_CONFIG.PROP_KEYS.GEMINI_API_KEY
  );
  if (!apiKey || !apiKey.trim()) {
    throw new Error(
      "GEMINI_API_KEY が未設定です。Apps Script エディタの「プロジェクトの設定 ＞ スクリプト プロパティ」に GEMINI_API_KEY を登録してください。"
    );
  }
  return apiKey.trim();
}

/**
 * スクリプトプロパティから LINE チャネルアクセストークンを取得する。
 *
 * @returns {string}
 */
function getLineChannelAccessToken_() {
  const token = PropertiesService.getScriptProperties().getProperty(
    APP_CONFIG.PROP_KEYS.LINE_CHANNEL_ACCESS_TOKEN
  );
  if (!token || !token.trim()) {
    throw new Error(
      "LINE_CHANNEL_ACCESS_TOKEN が未設定です。Apps Script エディタの「プロジェクトの設定 ＞ スクリプト プロパティ」に LINE_CHANNEL_ACCESS_TOKEN を登録してください。"
    );
  }
  return token.trim();
}

/**
 * スクリプトプロパティから LINE 送信先ID一覧を取得する（カンマ区切り対応）。
 *
 * @returns {string[]} 送信先IDの配列（1件以上）
 */
function getLineTargetIds_() {
  const raw = PropertiesService.getScriptProperties().getProperty(
    APP_CONFIG.PROP_KEYS.LINE_TARGET_ID
  );
  const ids = parseTargetIds_(raw);
  if (ids.length === 0) {
    throw new Error(
      "LINE_TARGET_ID が未設定です。Apps Script エディタの「プロジェクトの設定 ＞ スクリプト プロパティ」に LINE_TARGET_ID（userId または groupId、複数時はカンマ区切り）を登録してください。"
    );
  }
  return ids;
}

/**
 * エラー通知用の管理者 LINE ID（LINE_TARGET_ID の先頭1件目）を取得する。
 *
 * @returns {string} 管理者の送信先ID
 */
function getLineAdminTargetId_() {
  return getLineTargetIds_()[0];
}

/**
 * カンマ区切りの送信先ID文字列をトリム・重複除去して配列化する（純粋関数）。
 *
 * @param {string|null|undefined} rawValue 生の文字列
 * @returns {string[]}
 */
function parseTargetIds_(rawValue) {
  const text = String(rawValue || "").trim();
  if (!text) {
    return [];
  }
  const parts = text.split(/[,\n\r]+/);
  const result = [];
  for (let i = 0; i < parts.length; i++) {
    const id = parts[i].trim();
    if (id && result.indexOf(id) === -1) {
      result.push(id);
    }
  }
  return result;
}

/**
 * 真偽値設定の文字列を boolean へ変換する（純粋関数）。
 *
 * @param {string|boolean|null|undefined} value 設定値
 * @param {boolean} defaultValue 空欄時のデフォルト値
 * @returns {boolean}
 */
function parseBooleanSetting_(value, defaultValue) {
  if (typeof value === "boolean") {
    return value;
  }
  const normalized = String(value === null || value === undefined ? "" : value)
    .trim()
    .toUpperCase();
  if (!normalized) {
    return Boolean(defaultValue);
  }
  if (normalized === "TRUE" || normalized === "1" || normalized === "ON" || normalized === "YES") {
    return true;
  }
  if (normalized === "FALSE" || normalized === "0" || normalized === "OFF" || normalized === "NO") {
    return false;
  }
  throw new Error(
    `AUTO_RUN_ENABLED の値が不正です（現在値: ${value}）。TRUE または FALSE を指定してください。`
  );
}

/**
 * YYYY-MM 形式の年月文字列を検証し、年・月数値を返す（純粋関数）。
 *
 * @param {string} ym 年月文字列（例: 2026-12）
 * @returns {{ year: number, month: number, yearMonth: string }}
 */
function parseYearMonth_(ym) {
  const normalized = String(ym || "").trim();
  const match = /^(\d{4})-(\d{2})$/.exec(normalized);
  if (!match) {
    throw new Error(
      `MANUAL_YEAR_MONTH は YYYY-MM 形式（例: 2026-12）で指定してください（現在値: ${normalized}）。`
    );
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 2019 || year > 2100 || month < 1 || month > 12) {
    throw new Error(
      `MANUAL_YEAR_MONTH の年月が範囲外です（現在値: ${normalized}）。`
    );
  }
  return { year, month, yearMonth: normalized };
}

/**
 * `設定` シートから設定値を読み込んで検証する。
 *
 * @returns {{
 *   autoRunEnabled: boolean,
 *   geminiModel: string,
 *   areaCodePrefix: string,
 *   manualPdfUrl: string,
 *   manualYearMonth: string
 * }}
 */
function loadSettings_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) {
    throw new Error(
      "アクティブなスプレッドシートを取得できませんでした。スプレッドシートにバインドされたGASプロジェクトとして実行してください。"
    );
  }
  const sheet = ss.getSheetByName(APP_CONFIG.SHEETS.SETTINGS);
  if (!sheet) {
    throw new Error(
      `「${APP_CONFIG.SHEETS.SETTINGS}」シートが見つかりません。メニューから「① シートを初期化」を実行してください。`
    );
  }

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    throw new Error(`「${APP_CONFIG.SHEETS.SETTINGS}」シートに設定値が入力されていません。`);
  }

  const rows = sheet.getRange(2, 1, lastRow - 1, 2).getDisplayValues();
  const map = {};
  for (let i = 0; i < rows.length; i++) {
    const key = String(rows[i][0] || "").trim();
    const value = String(rows[i][1] || "").trim();
    if (key) {
      map[key] = value;
    }
  }

  const autoRunEnabled = parseBooleanSetting_(
    map.AUTO_RUN_ENABLED,
    APP_CONFIG.DEFAULTS.AUTO_RUN_ENABLED
  );
  const geminiModel = map.GEMINI_MODEL || APP_CONFIG.DEFAULTS.GEMINI_MODEL;
  const areaCodePrefix =
    map.AREA_CODE_PREFIX !== undefined && map.AREA_CODE_PREFIX !== ""
      ? map.AREA_CODE_PREFIX
      : APP_CONFIG.DEFAULTS.AREA_CODE_PREFIX;
  const manualPdfUrl = map.MANUAL_PDF_URL || "";
  const manualYearMonth = map.MANUAL_YEAR_MONTH || "";

  if (manualPdfUrl && !/^https?:\/\/\S+$/i.test(manualPdfUrl)) {
    throw new Error(
      `MANUAL_PDF_URL が有効なURL形式ではありません（現在値: ${manualPdfUrl}）。`
    );
  }
  if (manualYearMonth) {
    parseYearMonth_(manualYearMonth);
  }

  return {
    autoRunEnabled,
    geminiModel,
    areaCodePrefix,
    manualPdfUrl,
    manualYearMonth,
  };
}
