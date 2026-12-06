/**
 * 抽出結果の検証・正規化モジュール（純粋関数中心）
 */

/**
 * 全角英数字・記号を半角へ正規化し、余分な改行・連続空白を除去する（純粋関数）。
 *
 * @param {string} value 対象文字列
 * @returns {string}
 */
function normalizeSingleLineText_(value) {
  return String(value === null || value === undefined ? "" : value)
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * 診療可否記号（○/×/−）の表記ゆれを統一する（純粋関数）。
 *
 * @param {string} symbol 記号文字列
 * @returns {string}
 */
function normalizeScheduleSymbol_(symbol) {
  return normalizeSingleLineText_(symbol)
    .replace(/〇/g, "○")
    .replace(/[✕✖✗]/g, "×")
    .replace(/^[‐‑‒–—―ー-]$/, "−");
}

/**
 * 電話番号を正規化し、市内局番のみ（例: 2937-3630）の場合は市外局番を補完する（純粋関数）。
 *
 * @param {string} rawPhone 抽出された電話番号
 * @param {string} [areaCodePrefix] 補完する市外局番（例: "04-"）
 * @returns {string}
 */
function normalizePhoneNumber_(rawPhone, areaCodePrefix) {
  const prefix =
    areaCodePrefix !== undefined && areaCodePrefix !== null
      ? String(areaCodePrefix).trim()
      : APP_CONFIG.DEFAULTS.AREA_CODE_PREFIX;

  // 全角数字→半角数字、各種ハイフン・長音→半角ハイフン
  const half = String(rawPhone || "")
    .replace(/[０-９]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xfee0);
    })
    .replace(/[ー―‐‑‒–—−－]/g, "-")
    .replace(/\s+/g, "")
    .trim();

  if (!half) {
    return "";
  }

  // すでに0始まり（市外局番あり）ならそのまま返す
  if (/^0\d/.test(half)) {
    return half;
  }

  // 市内局番のみ（例: 2937-3630）の場合は市外局番を補完
  if (/^\d{4}-\d{4}$/.test(half) && prefix) {
    return `${prefix}${half}`;
  }

  return half;
}

/**
 * 西暦 YYYY-MM から和暦号数ラベル（例: 令和8年12月号）を生成する（純粋関数）。
 *
 * @param {string} yearMonth YYYY-MM 形式
 * @returns {string}
 */
function formatIssueLabelFromYearMonth_(yearMonth) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(yearMonth || "").trim());
  if (!match) {
    return String(yearMonth || "");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year >= 2019) {
    return `令和${year - 2018}年${month}月号`;
  }
  return `${year}年${month}月号`;
}

/**
 * 広報ところざわPDFのURL（例: .../r8/12.files/16.pdf）から西暦年月を推定する（純粋関数）。
 * マッチしない場合は null を返す。
 *
 * @param {string} pdfUrl PDF URL
 * @returns {{ year: number, month: number, yearMonth: string }|null}
 */
function extractYearMonthFromKohoUrl_(pdfUrl) {
  const match = /\/r(\d+)\/(\d{1,2})\.files\//i.exec(String(pdfUrl || "").trim());
  if (!match) {
    return null;
  }
  const reiwaYear = Number(match[1]);
  const month = Number(match[2]);
  if (!Number.isInteger(reiwaYear) || reiwaYear < 1 || !Number.isInteger(month) || month < 1 || month > 12) {
    return null;
  }
  const year = 2018 + reiwaYear;
  const monthPadded = month < 10 ? "0" + month : String(month);
  return {
    year: year,
    month: month,
    yearMonth: `${year}-${monthPadded}`,
  };
}

/**
 * 確定対象年月（YYYY-MM）を決定する（純粋関数）。
 * 優先順位:
 *   1. URL内の月と fallbackYearMonth の月が一致する場合 → fallbackYearMonth（1〜3月の年度ディレクトリ揺れにも対応）
 *   2. URLから r{令和年}/{月}.files/ が抽出できる場合（過去号の手動URL指定など） → URL由来年月
 *   3. fallbackYearMonth（探索対象年月 / 手動指定年月）
 *   4. 上記いずれも取れない場合のみ AI 抽出値
 *
 * @param {string} pdfUrl PDF URL
 * @param {string} fallbackYearMonth 探索対象または手動指定の YYYY-MM
 * @param {string} aiYearMonth AI抽出の YYYY-MM
 * @returns {string}
 */
function resolveTargetYearMonth_(pdfUrl, fallbackYearMonth, aiYearMonth) {
  const ymRegex = /^\d{4}-(0[1-9]|1[0-2])$/;
  const cleanFallback = normalizeSingleLineText_(fallbackYearMonth);
  const hasValidFallback = ymRegex.test(cleanFallback);
  const urlYm = extractYearMonthFromKohoUrl_(pdfUrl);

  if (urlYm && hasValidFallback) {
    const fallbackMonth = Number(cleanFallback.slice(5, 7));
    if (urlYm.month === fallbackMonth) {
      return cleanFallback;
    }
    return urlYm.yearMonth;
  }
  if (urlYm) {
    return urlYm.yearMonth;
  }
  if (hasValidFallback) {
    return cleanFallback;
  }

  const cleanAi = normalizeSingleLineText_(aiYearMonth);
  return ymRegex.test(cleanAi) ? cleanAi : "";
}

/**
 * Gemini 抽出結果を検証・正規化し、後続のシート保存・LINE通知用オブジェクトを返す（純粋関数）。
 *
 * @param {Object} rawData Gemini API から返却されたJSONオブジェクト
 * @param {{
 *   fallbackYearMonth?: string,
 *   pdfUrl?: string,
 *   areaCodePrefix?: string
 * }} [options] オプション
 * @returns {{
 *   issueYearMonth: string,
 *   issueLabel: string,
 *   pdfUrl: string,
 *   sundayHolidayClinics: Array<Object>,
 *   sundayHolidayNotes: string[],
 *   emergencyCenter: Object,
 *   warnings: string[]
 * }}
 */
function validateAndNormalizePediatricData_(rawData, options) {
  if (!rawData || typeof rawData !== "object") {
    throw new Error("解析結果が空または不正なオブジェクト形式です。");
  }

  const opts = options || {};
  const areaCodePrefix =
    opts.areaCodePrefix !== undefined
      ? opts.areaCodePrefix
      : APP_CONFIG.DEFAULTS.AREA_CODE_PREFIX;
  const warnings = [];

  // 1. 対象年月・号数ラベルの決定（URL・システム探索年月を優先し、AIの年号誤推測を防止）
  const issueYearMonth = resolveTargetYearMonth_(
    opts.pdfUrl,
    opts.fallbackYearMonth,
    rawData.issueYearMonth
  );
  const issueLabel = issueYearMonth
    ? formatIssueLabelFromYearMonth_(issueYearMonth)
    : normalizeSingleLineText_(rawData.issueLabel);

  // 2. 表1: 小児科日曜日・祝休日診療
  const rawClinics = Array.isArray(rawData.sundayHolidayClinics)
    ? rawData.sundayHolidayClinics
    : [];
  if (rawClinics.length === 0) {
    throw new Error(
      "「小児科日曜日・祝休日診療」の医療機関データが0件でした。誤ったページのPDFを取得した可能性があります。"
    );
  }

  const sundayHolidayClinics = [];
  let clinicHasFootMark = false;
  for (let i = 0; i < rawClinics.length; i++) {
    const item = rawClinics[i];
    if (!item || typeof item !== "object") {
      continue;
    }
    const name = normalizeSingleLineText_(item.name);
    if (!name) {
      throw new Error(`医療機関リストの ${i + 1} 行目で医療機関名が空でした。`);
    }
    const clinic = {
      name: name,
      address: normalizeSingleLineText_(item.address),
      phone: normalizePhoneNumber_(item.phone, areaCodePrefix),
      sunAm: normalizeScheduleSymbol_(item.sunAm),
      sunPm: normalizeScheduleSymbol_(item.sunPm),
      holidayAm: normalizeScheduleSymbol_(item.holidayAm),
      holidayPm: normalizeScheduleSymbol_(item.holidayPm),
    };
    if (
      clinic.sunAm.indexOf("※") !== -1 ||
      clinic.sunPm.indexOf("※") !== -1 ||
      clinic.holidayAm.indexOf("※") !== -1 ||
      clinic.holidayPm.indexOf("※") !== -1
    ) {
      clinicHasFootMark = true;
    }
    sundayHolidayClinics.push(clinic);
  }

  if (sundayHolidayClinics.length === 0) {
    throw new Error("有効な医療機関データを抽出できませんでした。");
  }

  const sundayHolidayNotes = normalizeNotesList_(rawData.sundayHolidayNotes);
  if (clinicHasFootMark && sundayHolidayNotes.length === 0) {
    warnings.push("「小児科日曜日・祝休日診療」表内に ※ 記号がありますが、注記リストが空です。");
  }

  // 3. 表2: 小児急患診療（市民医療センター）
  const rawEmergency =
    rawData.emergencyCenter && typeof rawData.emergencyCenter === "object"
      ? rawData.emergencyCenter
      : null;
  if (!rawEmergency) {
    throw new Error("「小児急患診療（市民医療センター）」のデータが抽出できませんでした。");
  }

  const rawServices = Array.isArray(rawEmergency.services) ? rawEmergency.services : [];
  if (rawServices.length === 0) {
    throw new Error(
      "「小児急患診療（市民医療センター）」の診療事業データが0件でした。誤ったページのPDFを取得した可能性があります。"
    );
  }

  const services = [];
  let emergencyHasFootMark = false;
  let lastServiceName = "";
  for (let j = 0; j < rawServices.length; j++) {
    const svc = rawServices[j];
    if (!svc || typeof svc !== "object") {
      continue;
    }
    let serviceName = normalizeSingleLineText_(svc.serviceName);
    if (!serviceName) {
      if (lastServiceName) {
        serviceName = lastServiceName;
      } else {
        serviceName = "急患診療";
        warnings.push(`小児急患診療の ${j + 1} 行目で事業名が空だったため「急患診療」で補完しました。`);
      }
    } else {
      lastServiceName = serviceName;
    }
    const serviceObj = {
      serviceName: serviceName,
      receptionHours: normalizeSingleLineText_(svc.receptionHours),
      mon: normalizeScheduleSymbol_(svc.mon),
      tue: normalizeScheduleSymbol_(svc.tue),
      wed: normalizeScheduleSymbol_(svc.wed),
      thu: normalizeScheduleSymbol_(svc.thu),
      fri: normalizeScheduleSymbol_(svc.fri),
      sat: normalizeScheduleSymbol_(svc.sat),
      sun: normalizeScheduleSymbol_(svc.sun),
      holiday: normalizeScheduleSymbol_(svc.holiday),
      specificDates: normalizeSingleLineText_(svc.specificDates),
    };
    const combinedSvcText = [
      serviceObj.receptionHours,
      serviceObj.mon,
      serviceObj.tue,
      serviceObj.wed,
      serviceObj.thu,
      serviceObj.fri,
      serviceObj.sat,
      serviceObj.sun,
      serviceObj.holiday,
    ].join(" ");
    if (combinedSvcText.indexOf("※") !== -1) {
      emergencyHasFootMark = true;
    }
    services.push(serviceObj);
  }

  if (services.length === 0) {
    throw new Error("有効な小児急患診療データを抽出できませんでした。");
  }

  const emergencyNotes = normalizeNotesList_(rawEmergency.notes);
  if (emergencyHasFootMark && emergencyNotes.length === 0) {
    warnings.push("「小児急患診療」表内に ※ 記号がありますが、注記リストが空です。");
  }

  const emergencyCenter = {
    facilityName: normalizeSingleLineText_(rawEmergency.facilityName) || "市民医療センター",
    address: normalizeSingleLineText_(rawEmergency.address),
    phone: normalizePhoneNumber_(rawEmergency.phone, areaCodePrefix),
    services: services,
    notes: emergencyNotes,
  };

  return {
    issueYearMonth: issueYearMonth,
    issueLabel: issueLabel,
    pdfUrl: normalizeSingleLineText_(opts.pdfUrl),
    sundayHolidayClinics: sundayHolidayClinics,
    sundayHolidayNotes: sundayHolidayNotes,
    emergencyCenter: emergencyCenter,
    warnings: warnings,
  };
}

/**
 * 注記文字列配列をトリム・空要素除去して正規化する（純粋関数）。
 *
 * @param {string[]} rawNotes 生の注記配列
 * @returns {string[]}
 */
function normalizeNotesList_(rawNotes) {
  if (!Array.isArray(rawNotes)) {
    return [];
  }
  const result = [];
  for (let i = 0; i < rawNotes.length; i++) {
    const text = normalizeSingleLineText_(rawNotes[i]);
    if (text) {
      result.push(text);
    }
  }
  return result;
}
