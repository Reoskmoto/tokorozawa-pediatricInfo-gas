/**
 * PDF取得・形式検証モジュール
 */

/**
 * 指定URLからPDFを取得し、形式・サイズを検証してBase64文字列を返す。
 *
 * @param {string} pdfUrl 取得対象のPDF URL
 * @returns {{
 *   base64Data: string,
 *   byteLength: number,
 *   contentType: string,
 *   url: string
 * }}
 */
function fetchPdfAsBase64_(pdfUrl) {
  const normalizedUrl = String(pdfUrl || "").trim();
  if (!/^https?:\/\/\S+$/i.test(normalizedUrl)) {
    throw new Error(`有効なURLを指定してください（指定値: ${normalizedUrl}）。`);
  }

  let response;
  try {
    response = UrlFetchApp.fetch(normalizedUrl, {
      method: "get",
      followRedirects: true,
      muteHttpExceptions: true,
    });
  } catch (err) {
    throw new Error(`PDFの取得に失敗しました（URL接続エラー）: ${err.message}`);
  }

  const statusCode = response.getResponseCode();
  if (statusCode !== 200) {
    throw new Error(
      `PDFの取得に失敗しました（HTTPステータス: ${statusCode}）。URLが正しいか確認してください（URL: ${normalizedUrl}）。`
    );
  }

  // Content-Length ヘッダによる事前サイズチェック（巨大ファイル展開の防止）
  const headers = response.getHeaders ? response.getHeaders() : {};
  const contentLengthHeader = findHeaderIgnoreCase_(headers, "content-length");
  if (contentLengthHeader) {
    const declaredBytes = Number(contentLengthHeader);
    if (Number.isFinite(declaredBytes) && declaredBytes > APP_CONFIG.LIMITS.MAX_PDF_BYTES) {
      const sizeMb = (declaredBytes / (1024 * 1024)).toFixed(2);
      const maxMb = (APP_CONFIG.LIMITS.MAX_PDF_BYTES / (1024 * 1024)).toFixed(0);
      throw new Error(
        `PDFファイルサイズ（${sizeMb}MB）が上限（${maxMb}MB）を超えています。単体ページのPDFを指定してください。`
      );
    }
  }

  const blob = response.getBlob();
  const contentType = String(blob.getContentType() || "").toLowerCase();
  const bytes = blob.getBytes();

  if (!bytes || bytes.length === 0) {
    throw new Error("取得したPDFファイルが空（0バイト）でした。");
  }

  if (bytes.length > APP_CONFIG.LIMITS.MAX_PDF_BYTES) {
    const sizeMb = (bytes.length / (1024 * 1024)).toFixed(2);
    const maxMb = (APP_CONFIG.LIMITS.MAX_PDF_BYTES / (1024 * 1024)).toFixed(0);
    throw new Error(
      `PDFファイルサイズ（${sizeMb}MB）が上限（${maxMb}MB）を超えています。単体ページのPDFを指定してください。`
    );
  }

  if (!isPdfContent_(contentType, bytes)) {
    throw new Error(
      `指定されたURLは有効なPDFファイルではありません（Content-Type: ${contentType || "不明"}、先頭マジックバイト不一致）。PDFへの直接リンクを指定してください。`
    );
  }

  return {
    base64Data: Utilities.base64Encode(bytes),
    byteLength: bytes.length,
    contentType: "application/pdf",
    url: normalizedUrl,
  };
}

/**
 * レスポンスヘッダから大文字・小文字を区別せず値を取得する（純粋関数）。
 *
 * @param {Object} headers ヘッダオブジェクト
 * @param {string} targetName 検索するヘッダ名
 * @returns {string}
 */
function findHeaderIgnoreCase_(headers, targetName) {
  if (!headers || typeof headers !== "object") {
    return "";
  }
  const lowerTarget = String(targetName || "").toLowerCase();
  const keys = Object.keys(headers);
  for (let i = 0; i < keys.length; i++) {
    if (keys[i].toLowerCase() === lowerTarget) {
      return String(headers[keys[i]] || "").trim();
    }
  }
  return "";
}

/**
 * 先頭マジックバイト（%PDF-）により有効なPDFかを判定する（純粋関数）。
 * 誤った Content-Type: application/pdf でHTMLエラーページが返された場合の通過を防ぐため、
 * マジックバイト一致を必須とする。
 *
 * @param {string} _contentType Content-Type（互換性維持のため引数保持）
 * @param {number[]|Uint8Array} bytes バイト配列
 * @returns {boolean}
 */
function isPdfContent_(_contentType, bytes) {
  return (
    Boolean(bytes) &&
    typeof bytes.length === "number" &&
    bytes.length >= 5 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  );
}
