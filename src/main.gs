/**
 * オーケストレーター・トリガー・手動メニュー・LINE Webhook（doPost）モジュール
 */

/**
 * 毎月1日〜5日の朝に時間トリガーから呼び出される自動実行エントリポイント。
 */
function runMonthlyAutoJob() {
  const jstNow = getJstDateParts_(new Date());

  // 1. 日付範囲外（6日〜末日）は即座に終了（外部通信なし）
  if (
    jstNow.day < APP_CONFIG.SCHEDULE.AUTO_RUN_START_DAY ||
    jstNow.day > APP_CONFIG.SCHEDULE.AUTO_RUN_END_DAY
  ) {
    console.log(`[main] 自動実行対象外の日付のためスキップします（${jstNow.yearMonth}-${jstNow.day}）`);
    return;
  }

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    console.log("[main] 他の処理が実行中のため自動実行をスキップします。");
    return;
  }

  let resolvedPdfUrl = "";
  try {
    let settings;
    try {
      settings = loadSettings_();
    } catch (err) {
      console.error(`[main] 設定読み込み失敗: ${err.message}`);
      notifyAdminErrorSafely_(jstNow.yearMonth, err.message);
      return;
    }

    if (!settings.autoRunEnabled) {
      console.log("[main] AUTO_RUN_ENABLED=FALSE のため自動実行をスキップします。");
      return;
    }

    // 2. 冪等性チェック：当月がすでに通知済みならスキップ
    if (isYearMonthAlreadyNotified_(jstNow.yearMonth)) {
      console.log(`[main] ${jstNow.yearMonth} は既に通知済みのためスキップします。`);
      return;
    }

    // 3. 自動探索 → 解析 → シート保存 → LINE通知
    const found = findLatestKohoPdf_(jstNow.year, jstNow.month);
    if (!found.found && found.reason === "NOT_PUBLISHED") {
      const isFinalRetryDay = jstNow.day >= APP_CONFIG.SCHEDULE.AUTO_RUN_END_DAY;
      if (!isFinalRetryDay) {
        appendExecutionHistory_({
          yearMonth: jstNow.yearMonth,
          runType: "自動",
          pdfUrl: "",
          status: APP_CONFIG.HISTORY_STATUS.WAITING_PUBLISH,
          note: `未公開のため翌日再試行（確認URL: ${found.triedUrls.join(", ")}）`,
        });
        console.log(`[main] ${jstNow.yearMonth} は未公開のため翌日再試行します。`);
        return;
      }

      // 5日（最終リトライ日）でも未公開ならエラー扱い＆管理者へ通知
      const notFoundMsg = `${jstNow.yearMonth} の広報ところざわ月別HTMLが見つかりませんでした（最終リトライ日）。確認URL: ${found.triedUrls.join(", ")}`;
      appendExecutionHistory_({
        yearMonth: jstNow.yearMonth,
        runType: "自動",
        pdfUrl: "",
        status: APP_CONFIG.HISTORY_STATUS.ERROR,
        note: notFoundMsg,
      });
      notifyAdminErrorSafely_(jstNow.yearMonth, notFoundMsg);
      return;
    }

    resolvedPdfUrl = found.pdfUrl;
    executePipeline_({
      pdfUrl: resolvedPdfUrl,
      fallbackYearMonth: jstNow.yearMonth,
      settings: settings,
      runType: "自動",
      shouldNotifyLine: true,
      notePrefix: `自動探索(${found.matchedBy})`,
    });
  } catch (err) {
    console.error(`[main] 自動実行エラー: ${err.message}`);
    appendExecutionHistory_({
      yearMonth: jstNow.yearMonth,
      runType: "自動",
      pdfUrl: resolvedPdfUrl,
      status: APP_CONFIG.HISTORY_STATUS.ERROR,
      note: err.message,
    });
    notifyAdminErrorSafely_(jstNow.yearMonth, err.message);
  } finally {
    lock.releaseLock();
  }
}

/**
 * メニュー①：シートを初期化する。
 */
function menuInitializeSheets() {
  const ui = SpreadsheetApp.getUi();
  try {
    const ss = getActiveSpreadsheetOrThrow_();
    const existing = ss.getSheetByName(APP_CONFIG.SHEETS.SETTINGS);
    let overwriteSettings = true;

    if (existing && existing.getLastRow() >= 2) {
      const res = ui.alert(
        "確認",
        `「${APP_CONFIG.SHEETS.SETTINGS}」シートは既に存在します。初期値で上書きしてもよろしいですか？（「いいえ」を選ぶと設定は保持し、不足シートのみ作成します）`,
        ui.ButtonSet.YES_NO_CANCEL
      );
      if (res === ui.Button.CANCEL) {
        return;
      }
      overwriteSettings = res === ui.Button.YES;
    }

    initializeSheets_(overwriteSettings);
    ui.alert(
      "完了",
      "シートの初期化が完了しました。スクリプトプロパティ（GEMINI_API_KEY / LINE_CHANNEL_ACCESS_TOKEN / LINE_TARGET_ID）を設定のうえ実行してください。",
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert("エラー", err.message, ui.ButtonSet.OK);
  }
}

/**
 * メニュー②：最新号を取得・解析してシートへ保存（LINE通知なし・確認用）。
 */
function menuFetchAndSaveOnly() {
  runManualMenuPipeline_(false);
}

/**
 * メニュー③：最新号を取得・解析してシートへ保存＆全員へLINE一斉配信（Broadcast）。
 */
function menuFetchAndNotify() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.alert(
    "確認",
    "最新号を取得・解析し、公式アカウントの友だち全員へ LINE 一斉配信（Broadcast）します。よろしいですか？\n（※自分だけで確認したい場合は「② シートへ保存」→「④ 管理者のみへテスト通知」を使用してください）",
    ui.ButtonSet.YES_NO
  );
  if (res !== ui.Button.YES) {
    return;
  }
  runManualMenuPipeline_(true);
}

/**
 * メニュー④：シート保存済みの最新情報を管理者（LINE_TARGET_ID の先頭1件目）のみへテスト通知する。
 * ステータスは「解析済」のまま記録し、月次自動実行の「通知済」判定には影響させない。
 */
function menuTestNotifyAdminOnly() {
  const ui = SpreadsheetApp.getUi();
  try {
    const latestData = loadLatestPediatricDataFromSheets_();
    if (!latestData) {
      throw new Error(
        "シートに保存済みの最新データが見つかりません。先に「② 最新号を取得・解析してシートへ保存」を実行してください。"
      );
    }
    sendTestNotificationToAdmin_(latestData);
    const nowStr = formatJstTimestamp_(new Date());

    appendExecutionHistory_({
      yearMonth: latestData.issueYearMonth || "",
      runType: "手動",
      pdfUrl: latestData.pdfUrl || "",
      status: APP_CONFIG.HISTORY_STATUS.PARSED_ONLY,
      notifiedAt: nowStr,
      note: "管理者のみテスト通知（Push）",
    });

    ui.alert("完了", "管理者のみへのテスト通知（LINE Push）が完了しました。", ui.ButtonSet.OK);
  } catch (err) {
    ui.alert("エラー", err.message, ui.ButtonSet.OK);
  }
}

/**
 * メニュー⑤：シート保存済みの最新情報を友だち全員へ再通知（Broadcast）する。
 */
function menuResendLatestToLine() {
  const ui = SpreadsheetApp.getUi();
  try {
    const latestData = loadLatestPediatricDataFromSheets_();
    if (!latestData) {
      throw new Error(
        "シートに保存済みの最新データが見つかりません。先に「② 最新号を取得・解析してシートへ保存」を実行してください。"
      );
    }

    const res = ui.alert(
      "確認",
      "シート保存済みの最新情報を、公式アカウントの友だち全員へ LINE 一斉配信（Broadcast）します。よろしいですか？",
      ui.ButtonSet.YES_NO
    );
    if (res !== ui.Button.YES) {
      return;
    }

    sendMonthlyNotificationToAll_(latestData);
    const nowStr = formatJstTimestamp_(new Date());

    appendExecutionHistory_({
      yearMonth: latestData.issueYearMonth || "",
      runType: "手動",
      pdfUrl: latestData.pdfUrl || "",
      status: APP_CONFIG.HISTORY_STATUS.NOTIFIED,
      notifiedAt: nowStr,
      note: "全員へ再通知（Broadcast）",
    });

    ui.alert("完了", "友だち全員への LINE 再通知（Broadcast）が完了しました。", ui.ButtonSet.OK);
  } catch (err) {
    ui.alert("エラー", err.message, ui.ButtonSet.OK);
  }
}

/**
 * メニュー⑤：毎月自動実行トリガー（毎日朝9時チェック）を設定する。
 */
function menuSetupAutoTrigger() {
  const ui = SpreadsheetApp.getUi();
  try {
    removeAutoTriggers_();
    ScriptApp.newTrigger(APP_CONFIG.SCHEDULE.TRIGGER_HANDLER_NAME)
      .timeBased()
      .everyDays(1)
      .atHour(APP_CONFIG.SCHEDULE.TRIGGER_HOUR)
      .inTimezone("Asia/Tokyo")
      .create();

    ui.alert(
      "完了",
      `自動実行トリガーを設定しました（毎日 ${APP_CONFIG.SCHEDULE.TRIGGER_HOUR}時台に起動し、毎月${APP_CONFIG.SCHEDULE.AUTO_RUN_START_DAY}日〜${APP_CONFIG.SCHEDULE.AUTO_RUN_END_DAY}日の未通知時のみ実行します）。`,
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert("エラー", err.message, ui.ButtonSet.OK);
  }
}

/**
 * メニュー⑥：毎月自動実行トリガーを解除する。
 */
function menuRemoveAutoTrigger() {
  const ui = SpreadsheetApp.getUi();
  try {
    const removedCount = removeAutoTriggers_();
    ui.alert(
      "完了",
      `自動実行トリガーを解除しました（削除件数: ${removedCount}件）。`,
      ui.ButtonSet.OK
    );
  } catch (err) {
    ui.alert("エラー", err.message, ui.ButtonSet.OK);
  }
}

/**
 * 手動メニュー（②・③）の共通実行処理。
 *
 * @param {boolean} shouldNotifyLine LINE通知を行うか
 */
function runManualMenuPipeline_(shouldNotifyLine) {
  const ui = SpreadsheetApp.getUi();
  const jstNow = getJstDateParts_(new Date());

  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) {
    ui.alert("実行中", "他の処理が実行中です。少し時間をおいてから再実行してください。", ui.ButtonSet.OK);
    return;
  }

  let resolvedYearMonth = jstNow.yearMonth;
  let resolvedPdfUrl = "";

  try {
    const settings = loadSettings_();
    const targetYm = settings.manualYearMonth
      ? parseYearMonth_(settings.manualYearMonth)
      : { year: jstNow.year, month: jstNow.month, yearMonth: jstNow.yearMonth };
    resolvedYearMonth = targetYm.yearMonth;

    let pdfUrl = settings.manualPdfUrl;
    let notePrefix = "手動URL指定";

    if (!pdfUrl) {
      const found = findLatestKohoPdf_(targetYm.year, targetYm.month);
      if (!found.found) {
        throw new Error(
          `${targetYm.yearMonth} の広報ところざわ月別HTMLが見つかりませんでした（確認URL: ${found.triedUrls.join(", ")}）。公開前かURL変更の可能性があります。設定シートの MANUAL_PDF_URL で直接指定できます。`
        );
      }
      pdfUrl = found.pdfUrl;
      notePrefix = `自動探索(${found.matchedBy})`;
    }
    resolvedPdfUrl = pdfUrl;

    const result = executePipeline_({
      pdfUrl: resolvedPdfUrl,
      fallbackYearMonth: resolvedYearMonth,
      settings: settings,
      runType: "手動",
      shouldNotifyLine: shouldNotifyLine,
      notePrefix: notePrefix,
    });

    const summaryLines = [
      `対象号: ${result.data.issueLabel || result.data.issueYearMonth}`,
      `日曜・祝休日診療: ${result.data.sundayHolidayClinics.length}件`,
      `小児急患診療: ${result.data.emergencyCenter.services.length}行`,
      `原本PDF: ${result.data.pdfUrl}`,
    ];
    if (shouldNotifyLine && result.lineResult) {
      summaryLines.push("LINE通知: 友だち全員へ一斉配信（Broadcast）完了");
    }
    if (result.data.warnings.length > 0) {
      summaryLines.push(`警告: ${result.data.warnings.join(" / ")}`);
    }

    ui.alert("完了", summaryLines.join("\n"), ui.ButtonSet.OK);
  } catch (err) {
    appendExecutionHistory_({
      yearMonth: resolvedYearMonth,
      runType: "手動",
      pdfUrl: resolvedPdfUrl,
      status: APP_CONFIG.HISTORY_STATUS.ERROR,
      note: err.message,
    });
    ui.alert("エラー", err.message, ui.ButtonSet.OK);
  } finally {
    lock.releaseLock();
  }
}

/**
 * PDF取得 → Gemini解析 → 検証・正規化 → シート保存 →（任意）LINE通知の一連パイプラインを実行する。
 *
 * @param {{
 *   pdfUrl: string,
 *   fallbackYearMonth: string,
 *   settings: Object,
 *   runType: string,
 *   shouldNotifyLine: boolean,
 *   notePrefix: string
 * }} params パラメータ
 * @returns {{ data: Object, lineResult: Object|null }}
 */
function executePipeline_(params) {
  const pdf = fetchPdfAsBase64_(params.pdfUrl);
  const rawJson = parsePediatricPdfWithGemini_(pdf.base64Data, params.settings);
  const data = validateAndNormalizePediatricData_(rawJson, {
    fallbackYearMonth: params.fallbackYearMonth,
    pdfUrl: pdf.url,
    areaCodePrefix: params.settings.areaCodePrefix,
  });

  // 自動実行の冪等性担保のため、探索対象年月とAI抽出年月が異なる場合は警告を記録し、履歴キーには探索対象年月を使用する
  const historyYearMonth =
    params.runType === "自動"
      ? params.fallbackYearMonth
      : data.issueYearMonth || params.fallbackYearMonth;
  if (
    params.runType === "自動" &&
    data.issueYearMonth &&
    data.issueYearMonth !== params.fallbackYearMonth
  ) {
    data.warnings.push(
      `AI抽出年月(${data.issueYearMonth})と探索対象年月(${params.fallbackYearMonth})が不一致のため探索対象年月で履歴管理しました。`
    );
  }

  savePediatricDataToSheets_(data);

  const noteParts = [params.notePrefix];
  if (data.warnings.length > 0) {
    noteParts.push(`警告: ${data.warnings.join(" / ")}`);
  }

  let lineResult = null;
  let status = APP_CONFIG.HISTORY_STATUS.PARSED_ONLY;
  let notifiedAt = "";

  if (params.shouldNotifyLine) {
    lineResult = sendMonthlyNotificationToAll_(data);
    status = APP_CONFIG.HISTORY_STATUS.NOTIFIED;
    notifiedAt = formatJstTimestamp_(new Date());
    noteParts.push("LINE一斉配信(Broadcast)");
  }

  appendExecutionHistory_({
    yearMonth: historyYearMonth,
    runType: params.runType,
    pdfUrl: pdf.url,
    status: status,
    notifiedAt: notifiedAt,
    note: noteParts.join(" | "),
  });

  return { data: data, lineResult: lineResult };
}

/**
 * 既存の自動実行トリガーをすべて削除する。
 *
 * @returns {number} 削除件数
 */
function removeAutoTriggers_() {
  const triggers = ScriptApp.getProjectTriggers();
  let removed = 0;
  for (let i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === APP_CONFIG.SCHEDULE.TRIGGER_HANDLER_NAME) {
      ScriptApp.deleteTrigger(triggers[i]);
      removed++;
    }
  }
  return removed;
}

/**
 * 管理者へのエラー通知を安全に実行する（通知自体の失敗で例外を漏らさない）。
 *
 * @param {string} yearMonth 対象年月
 * @param {string} errorMessage エラー内容
 */
function notifyAdminErrorSafely_(yearMonth, errorMessage) {
  try {
    sendErrorNotificationToAdmin_(yearMonth, errorMessage);
  } catch (notifyErr) {
    console.error(`[main] 管理者へのエラー通知送信に失敗しました: ${notifyErr.message}`);
  }
}

/**
 * Date を JST の年・月・日・YYYY-MM へ分解する。
 *
 * @param {Date} date 日時
 * @returns {{ year: number, month: number, day: number, yearMonth: string }}
 */
function getJstDateParts_(date) {
  const y = Number(Utilities.formatDate(date, "Asia/Tokyo", "yyyy"));
  const m = Number(Utilities.formatDate(date, "Asia/Tokyo", "MM"));
  const d = Number(Utilities.formatDate(date, "Asia/Tokyo", "dd"));
  const ym = Utilities.formatDate(date, "Asia/Tokyo", "yyyy-MM");
  return { year: y, month: m, day: d, yearMonth: ym };
}

/**
 * （Want）LINE Webhook 受信エンドポイント（GAS Webアプリ用）。
 * トークからの問い合わせに対し、スプレッドシート保存済みの最新データを Reply API で即返信する。
 *
 * @param {GoogleAppsScript.Events.DoPost} e POSTイベント
 * @returns {GoogleAppsScript.Content.TextOutput}
 */
function doPost(e) {
  try {
    const rawBody = e && e.postData && e.postData.contents ? e.postData.contents : "";
    if (!rawBody) {
      return ContentService.createTextOutput("OK");
    }

    const webhookJson = JSON.parse(rawBody);
    const latestData = loadLatestPediatricDataFromSheets_();
    const replies = buildLineWebhookReplies_(webhookJson, latestData);

    for (let i = 0; i < replies.length; i++) {
      sendLineReplyMessages_(replies[i].replyToken, replies[i].messages);
    }
  } catch (err) {
    console.error(`[main] doPost エラー: ${err.message}`);
  }
  // LINE Webhook は常に HTTP 200 を返す仕様
  return ContentService.createTextOutput("OK");
}
