/**
 * Gemini API による広報ところざわPDF解析・構造化JSON抽出モジュール
 */

const GEMINI_RETRY_WAIT_MS_ = Object.freeze([5000, 10000]);

const GEMINI_RESPONSE_SCHEMA_ = Object.freeze({
  type: "OBJECT",
  properties: {
    issueYearMonth: {
      type: "STRING",
      description:
        "広報紙の対象年月（西暦 YYYY-MM 形式。例: 令和8年12月号なら 2026-12）。PDFから判別できない場合は空文字",
    },
    issueLabel: {
      type: "STRING",
      description: "広報紙の号数表記（例: 令和8年12月号）。記載がなければ空文字",
    },
    sundayHolidayClinics: {
      type: "ARRAY",
      description: "「小児科日曜日・祝休日診療」の表に記載された医療機関一覧（掲載順）",
      items: {
        type: "OBJECT",
        properties: {
          name: {
            type: "STRING",
            description: "医療機関名（改行は除去して1行にする）",
          },
          address: {
            type: "STRING",
            description: "所在地（改行は除去して1行にする）",
          },
          phone: {
            type: "STRING",
            description: "電話番号（PDF記載どおり。例: 2937-3630）",
          },
          sunAm: {
            type: "STRING",
            description: "日曜日・午前の記号および注記（例: ○、○(第2休)、×）",
          },
          sunPm: {
            type: "STRING",
            description: "日曜日・午後の記号および注記（例: ×、○※）",
          },
          holidayAm: {
            type: "STRING",
            description: "祝休日・午前の記号および注記（例: ○、×）",
          },
          holidayPm: {
            type: "STRING",
            description: "祝休日・午後の記号および注記（例: ×、○※）",
          },
        },
        required: ["name", "address", "phone", "sunAm", "sunPm", "holidayAm", "holidayPm"],
      },
    },
    sundayHolidayNotes: {
      type: "ARRAY",
      items: { type: "STRING" },
      description:
        "「小児科日曜日・祝休日診療」の表直下に記載された注記一覧（※、◎、その他の案内文を1項目ずつ省略せず抽出）",
    },
    emergencyCenter: {
      type: "OBJECT",
      description: "「小児急患診療（市民医療センター）」の情報",
      properties: {
        facilityName: {
          type: "STRING",
          description: "施設名（例: 市民医療センター）",
        },
        address: {
          type: "STRING",
          description: "所在地（例: 上安松1224-1）",
        },
        phone: {
          type: "STRING",
          description: "電話番号（PDF記載どおり。例: 2992-1151）",
        },
        services: {
          type: "ARRAY",
          description:
            "事業名・受付時間ごとの行一覧（同一事業名で受付時間が複数行に分かれる場合は別要素として出力し、事業名を各行に明記する）",
          items: {
            type: "OBJECT",
            properties: {
              serviceName: {
                type: "STRING",
                description:
                  "事業名（例: 夜間急患診療、深夜帯急患診療、日曜日・休日急患診療）",
              },
              receptionHours: {
                type: "STRING",
                description:
                  "受付時間（複数時間帯がある場合は「 / 」で連結。注記記号 ※2 等も含める）",
              },
              mon: {
                type: "STRING",
                description: "月曜の記号（○、×、−、○※1 等。日付列結合行は空文字）",
              },
              tue: { type: "STRING", description: "火曜の記号" },
              wed: { type: "STRING", description: "水曜の記号" },
              thu: { type: "STRING", description: "木曜の記号" },
              fri: { type: "STRING", description: "金曜の記号" },
              sat: { type: "STRING", description: "土曜の記号" },
              sun: { type: "STRING", description: "日曜の記号" },
              holiday: { type: "STRING", description: "祝休日の記号" },
              specificDates: {
                type: "STRING",
                description:
                  "曜日欄の代わりに具体的な実施日一覧が記載されている場合の文字列（例: 12月6日(日)・13日(日)・…）。該当しない行は空文字",
              },
            },
            required: [
              "serviceName",
              "receptionHours",
              "mon",
              "tue",
              "wed",
              "thu",
              "fri",
              "sat",
              "sun",
              "holiday",
              "specificDates",
            ],
          },
        },
        notes: {
          type: "ARRAY",
          items: { type: "STRING" },
          description:
            "「小児急患診療」の表直下に記載された注記一覧（※1、※2、◎ などを省略せず1項目ずつ抽出）",
        },
      },
      required: ["facilityName", "address", "phone", "services", "notes"],
    },
  },
  required: [
    "issueYearMonth",
    "issueLabel",
    "sundayHolidayClinics",
    "sundayHolidayNotes",
    "emergencyCenter",
  ],
});

/**
 * PDF解析用プロンプトを構築する（純粋関数）。
 *
 * @returns {string}
 */
function buildPediatricPrompt_() {
  return [
    "あなたは日本の自治体が発行する広報紙PDFから医療情報を正確に構造化する専門家です。",
    "添付された「広報ところざわ」の1ページPDFから、以下の2つのセクションのみを抽出し、指定JSONスキーマに従って出力してください。",
    "",
    "【抽出対象】",
    "1. 「小児科日曜日・祝休日診療」の表およびその直下の注記",
    "2. 「小児急患診療」（市民医療センター）の表およびその直下の注記",
    "",
    "【抽出対象外（絶対に混ぜないこと）】",
    "- ページ上部の「休日急患当番医」の表や、医療以外の記事（市民カメラマン等）は含めないこと。",
    "",
    "【厳守ルール】",
    "1. 表記の忠実な再現と改行の除去：",
    "   - 医療機関名・所在地・注記文の途中にあるレイアウト上の改行は除去し、自然な1行テキストにすること。",
    "   - 電話番号はハイフンを含めてPDFの記載どおりに抽出すること（勝手に市外局番を推測しないこと）。",
    "2. セル内注記・記号の厳密な保持：",
    "   - 「○」「×」「−」「○(第2休)」「○※」「○※1」などの記号と注記マークを絶対に省略しないこと。",
    "   - 特に「×」と「−」を取り違えないこと。",
    "3. 結合セルの明示展開（「小児急患診療」表）：",
    "   - 「夜間急患診療」のように1つの事業名に対して受付時間が2行に分かれている場合は、`services` 配列に2要素として出力し、どちらの要素にも `serviceName` に「夜間急患診療」を設定すること。",
    "   - 「日曜日・休日急患診療」のように月〜祝休日の列が結合されて具体的な実施日が書かれている行は、`mon`〜`holiday` をすべて空文字 `\"\"` にし、実施日テキスト全体をそのまま `specificDates` に格納すること。",
    "4. 表直下の注記（重要）：",
    "   - 年末年始の休診・特別診療（◎）、受付時間変更（※・※1）、要事前問い合わせ（※2）など、表の直下にある注記は1文字も要約・省略せず配列へ格納すること。",
    "   - 2つの表それぞれの注記を混同せず、`sundayHolidayNotes` と `emergencyCenter.notes` に正しく振り分けること。",
    "5. 対象年月の和暦→西暦変換（推測禁止）：",
    "   - ページ内に号数・年号が明記されている場合のみ `issueYearMonth`（例：`2026-12`）と `issueLabel`（例：`令和8年12月号`）を出力すること。カレンダーの曜日並びから年を推測せず、明記がなければ必ず空文字 `\"\"` にすること。",
  ].join("\n");
}

/**
 * Gemini API へのリクエストペイロードを構築する（純粋関数）。
 *
 * @param {string} pdfBase64 Base64エンコード済みPDF
 * @returns {Object}
 */
function buildGeminiRequestPayload_(pdfBase64) {
  return {
    contents: [
      {
        role: "user",
        parts: [
          {
            text: buildPediatricPrompt_(),
          },
          {
            inlineData: {
              mimeType: "application/pdf",
              data: pdfBase64,
            },
          },
        ],
      },
    ],
    generationConfig: {
      temperature: 0.1,
      thinkingConfig: {
        thinkingLevel: "low",
      },
      responseMimeType: "application/json",
      responseSchema: GEMINI_RESPONSE_SCHEMA_,
    },
  };
}

/**
 * Base64 PDF を Gemini API へ送信し、構造化JSONオブジェクトを取得する。
 * 一時エラー（429 / 500 / 503）は指数バックオフで最大2回リトライする。
 *
 * @param {string} pdfBase64 Base64エンコード済みPDF
 * @param {{ geminiModel: string }} settings 設定オブジェクト
 * @returns {Object} 抽出された構造化JSON
 */
function parsePediatricPdfWithGemini_(pdfBase64, settings) {
  const apiKey = getGeminiApiKey_();
  const modelName = String(
    (settings && settings.geminiModel) || APP_CONFIG.DEFAULTS.GEMINI_MODEL
  ).trim();
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent`;

  const payloadStr = JSON.stringify(buildGeminiRequestPayload_(pdfBase64));
  const maxAttempts = GEMINI_RETRY_WAIT_MS_.length + 1;
  let lastError = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (attempt > 1) {
      const waitMs = GEMINI_RETRY_WAIT_MS_[attempt - 2];
      console.log(
        `[geminiParser] 一時エラーのため ${waitMs}ms 待機後にリトライします（attempt=${attempt}/${maxAttempts}）`
      );
      Utilities.sleep(waitMs);
    }

    let response;
    try {
      response = UrlFetchApp.fetch(endpoint, {
        method: "post",
        contentType: "application/json",
        headers: {
          "x-goog-api-key": apiKey,
        },
        payload: payloadStr,
        muteHttpExceptions: true,
      });
    } catch (err) {
      lastError = new Error(`Gemini API 接続エラー: ${err.message}`);
      continue;
    }

    const statusCode = response.getResponseCode();
    const bodyText = response.getContentText();
    console.log(
      `[geminiParser] attempt=${attempt} model=${modelName} status=${statusCode}`
    );

    if (statusCode === 200) {
      return extractJsonFromGeminiResponse_(bodyText);
    }

    const detail = extractGeminiErrorDetail_(bodyText);
    const isRetryable = statusCode === 429 || statusCode === 500 || statusCode === 503;
    lastError = new Error(
      statusCode === 429
        ? `Gemini API レート制限（HTTP 429）: ${detail}`
        : `Gemini API エラー（HTTP ${statusCode}）: ${detail}`
    );

    if (!isRetryable) {
      throw lastError;
    }
  }

  throw lastError || new Error("Gemini API の呼び出しに失敗しました。");
}

/**
 * Gemini API レスポンス本文から構造化JSONを取り出す（純粋関数）。
 *
 * @param {string} bodyText レスポンス本文
 * @returns {Object}
 */
function extractJsonFromGeminiResponse_(bodyText) {
  let apiJson;
  try {
    apiJson = JSON.parse(bodyText);
  } catch (err) {
    throw new Error(`Gemini API レスポンスのJSON解析に失敗しました: ${err.message}`);
  }

  const candidate =
    apiJson && Array.isArray(apiJson.candidates) ? apiJson.candidates[0] : null;
  if (!candidate || !candidate.content || !Array.isArray(candidate.content.parts)) {
    throw new Error("Gemini API から有効な解析結果が返却されませんでした。");
  }

  if (candidate.finishReason && candidate.finishReason !== "STOP") {
    throw new Error(
      `Gemini API の出力が途中で終了しました（finishReason: ${candidate.finishReason}）。`
    );
  }

  const rawText = candidate.content.parts
    .filter(function (part) {
      return part && !part.thought && typeof part.text === "string";
    })
    .map(function (part) {
      return part.text;
    })
    .join("")
    .trim();

  if (!rawText) {
    throw new Error("Gemini API の出力テキストが空でした。");
  }

  try {
    return JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Gemini API 出力の医療情報JSON解析に失敗しました: ${err.message}`);
  }
}

/**
 * Gemini API エラーレスポンスから詳細メッセージを抽出する（純粋関数）。
 *
 * @param {string} bodyText レスポンス本文
 * @returns {string}
 */
function extractGeminiErrorDetail_(bodyText) {
  try {
    const errJson = JSON.parse(bodyText);
    if (errJson && errJson.error && errJson.error.message) {
      return errJson.error.message;
    }
  } catch (_ignore) {
    // JSONでない場合は生テキストを返す
  }
  return String(bodyText || "").slice(0, 500);
}
