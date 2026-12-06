/**
 * 広報ところざわ（所沢市公式HP）URL 自動探索モジュール
 *
 * 1. 年月（西暦）から月別HTMLページの候補URLを生成（暦年／年度・ゼロ埋め有無の揺れを吸収）
 * 2. 取得したHTMLから単体ページPDFリンクを抽出し、全ページ統合PDF（例: 1-16.pdf）を除外
 * 3. 優先キーワード（「休日急患当番医」「小児」「急患」）一致 → フォールバックで最大ページ番号のPDFを特定
 */

/**
 * 対象年月（西暦）から所沢市公式HPの月別HTML候補URLリストを生成する（純粋関数）。
 * 令和年計算: 2019年 = 令和1年（r1）、2026年 = 令和8年（r8）。
 *
 * @param {number} year 西暦年（例: 2026）
 * @param {number} month 月（1〜12）
 * @param {string} [baseUrl] ベースURL（省略時は APP_CONFIG.KOHO.BASE_URL）
 * @returns {string[]} 重複除去済みの候補URL配列
 */
function buildKohoHtmlCandidateUrls_(year, month, baseUrl) {
  if (!Number.isInteger(year) || year < 2019 || !Number.isInteger(month) || month < 1 || month > 12) {
    throw new Error(`対象年月が不正です（year=${year}, month=${month}）。`);
  }

  const base = String(baseUrl || APP_CONFIG.KOHO.BASE_URL).replace(/\/+$/, "");
  const reiwaCalendar = year - 2018;
  const reiwaFiscal = (month >= 4 ? year : year - 1) - 2018;
  const monthStr = String(month);
  const monthPadded = month < 10 ? "0" + monthStr : monthStr;

  const rawCandidates = [
    `${base}/r${reiwaCalendar}/${monthStr}.html`,
    `${base}/r${reiwaCalendar}/${monthPadded}.html`,
  ];

  if (reiwaFiscal >= 1) {
    rawCandidates.push(`${base}/r${reiwaFiscal}/${monthStr}.html`);
    rawCandidates.push(`${base}/r${reiwaFiscal}/${monthPadded}.html`);
  }

  const unique = [];
  for (let i = 0; i < rawCandidates.length; i++) {
    if (unique.indexOf(rawCandidates[i]) === -1) {
      unique.push(rawCandidates[i]);
    }
  }
  return unique;
}

/**
 * 相対URLまたはルート相対URLを基準URLに対して絶対URLへ解決する（純粋関数）。
 *
 * @param {string} baseUrl 基準となるHTMLの絶対URL
 * @param {string} href 抽出した href 属性値
 * @returns {string} 解決後の絶対URL
 */
function resolveRelativeUrl_(baseUrl, href) {
  const cleanHref = String(href || "").trim();
  if (!cleanHref) {
    return "";
  }
  if (/^https?:\/\//i.test(cleanHref)) {
    return cleanHref;
  }

  const baseWithoutSuffix = String(baseUrl || "").trim().split(/[?#]/)[0];
  const originMatch = /^(https?:\/\/[^/]+)(\/.*)?$/i.exec(baseWithoutSuffix);
  if (!originMatch) {
    throw new Error(`基準URLの形式が不正です: ${baseUrl}`);
  }
  const origin = originMatch[1];
  const basePath = originMatch[2] || "/";

  if (cleanHref.indexOf("//") === 0) {
    const scheme = origin.split(":")[0];
    return `${scheme}:${cleanHref}`;
  }
  if (cleanHref.charAt(0) === "/") {
    return `${origin}${cleanHref}`;
  }

  // クエリ・フラグメントを分離してからパス部を正規化する
  const suffixIdx = cleanHref.search(/[?#]/);
  const hrefPath = suffixIdx === -1 ? cleanHref : cleanHref.substring(0, suffixIdx);
  const hrefSuffix = suffixIdx === -1 ? "" : cleanHref.substring(suffixIdx);

  const dirPath = basePath.replace(/[^/]*$/, "");
  const combinedSegments = (dirPath + hrefPath).split("/");
  const resolvedSegments = [];
  for (let i = 0; i < combinedSegments.length; i++) {
    const seg = combinedSegments[i];
    if (seg === "" || seg === ".") {
      continue;
    }
    if (seg === "..") {
      if (resolvedSegments.length > 0) {
        resolvedSegments.pop();
      }
      continue;
    }
    resolvedSegments.push(seg);
  }
  return `${origin}/${resolvedSegments.join("/")}${hrefSuffix}`;
}

/**
 * HTMLタグや実体参照を除去してリンクテキストをプレーン文字列化する（純粋関数）。
 *
 * @param {string} rawInnerHtml aタグ内HTML
 * @returns {string}
 */
function stripHtmlTags_(rawInnerHtml) {
  return String(rawInnerHtml || "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * PDFファイル名から単体ページ番号を抽出する。
 * 全ページ統合PDF（例: 1-16.pdf）や非数値ファイル名は null を返す（純粋関数）。
 *
 * @param {string} hrefOrUrl PDFのhrefまたはURL
 * @returns {number|null}
 */
function extractSinglePageNumber_(hrefOrUrl) {
  const withoutQuery = String(hrefOrUrl || "").split(/[?#]/)[0];
  const fileName = withoutQuery.substring(withoutQuery.lastIndexOf("/") + 1);
  const match = /^(\d+)\.pdf$/i.exec(fileName);
  if (!match) {
    return null;
  }
  return Number(match[1]);
}

/**
 * 月別HTML本文から最終頁（医療情報掲載頁）の単体PDFリンクを特定する（純粋関数）。
 *
 * @param {string} html HTML本文
 * @param {string} htmlUrl 取得元HTMLの絶対URL
 * @param {string[]} [priorityKeywords] 優先キーワード一覧
 * @returns {{
 *   pdfUrl: string,
 *   linkText: string,
 *   pageNumber: number|null,
 *   matchedBy: string
 * }}
 */
function extractTargetPdfFromHtml_(html, htmlUrl, priorityKeywords) {
  const keywords =
    Array.isArray(priorityKeywords) && priorityKeywords.length > 0
      ? priorityKeywords
      : APP_CONFIG.KOHO.PRIORITY_KEYWORDS;

  const anchorRegex = /<a\b[^>]*\bhref\s*=\s*(["'])([^"']+\.pdf(?:[?#][^"']*)?)\1[^>]*>([\s\S]*?)<\/a>/gi;
  const candidates = [];
  let match;

  while ((match = anchorRegex.exec(String(html || ""))) !== null) {
    const href = match[2].trim();
    const linkText = stripHtmlTags_(match[3]);

    // 全ページ統合PDF（テキストに「全ページ」を含む、またはファイル名が 1-16.pdf 等の範囲形式）を除外
    if (linkText.indexOf("全ページ") !== -1) {
      continue;
    }
    const withoutQuery = href.split(/[?#]/)[0];
    const fileName = withoutQuery.substring(withoutQuery.lastIndexOf("/") + 1);
    if (/\d+\s*[-〜～]\s*\d+\.pdf$/i.test(fileName)) {
      continue;
    }

    const pageNumber = extractSinglePageNumber_(href);
    candidates.push({
      pdfUrl: resolveRelativeUrl_(htmlUrl, href),
      linkText: linkText,
      pageNumber: pageNumber,
    });
  }

  if (candidates.length === 0) {
    throw new Error(
      `月別HTML（${htmlUrl}）から単体ページPDFへのリンクを検出できませんでした。`
    );
  }

  // 1. 優先キーワード一致（優先順位の高いキーワードから探索し、同一キーワード内は後方のページを優先）
  for (let k = 0; k < keywords.length; k++) {
    const kw = keywords[k];
    const matched = candidates.filter(function (item) {
      return item.linkText.indexOf(kw) !== -1;
    });
    if (matched.length > 0) {
      const selected = matched[matched.length - 1];
      return {
        pdfUrl: selected.pdfUrl,
        linkText: selected.linkText,
        pageNumber: selected.pageNumber,
        matchedBy: `keyword:${kw}`,
      };
    }
  }

  // 2. フォールバック：単体ページ番号が最大のPDF（最終頁）を採用
  let maxItem = null;
  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    if (item.pageNumber !== null) {
      if (!maxItem || item.pageNumber > maxItem.pageNumber) {
        maxItem = item;
      }
    }
  }

  if (maxItem) {
    return {
      pdfUrl: maxItem.pdfUrl,
      linkText: maxItem.linkText,
      pageNumber: maxItem.pageNumber,
      matchedBy: "maxPageNumber",
    };
  }

  // 3. 最終フォールバック：検出された最後のPDFリンクを採用
  const lastItem = candidates[candidates.length - 1];
  return {
    pdfUrl: lastItem.pdfUrl,
    linkText: lastItem.linkText,
    pageNumber: lastItem.pageNumber,
    matchedBy: "lastPdfLink",
  };
}

/**
 * 指定年月の「広報ところざわ」月別HTMLを探索し、最終頁PDFのURLを自動特定する。
 *
 * @param {number} year 西暦年
 * @param {number} month 月（1〜12）
 * @returns {{
 *   found: boolean,
 *   reason: string,
 *   htmlUrl: string,
 *   pdfUrl: string,
 *   linkText: string,
 *   pageNumber: number|null,
 *   matchedBy: string,
 *   triedUrls: string[]
 * }}
 */
function findLatestKohoPdf_(year, month) {
  const candidateUrls = buildKohoHtmlCandidateUrls_(year, month);
  const triedUrls = [];
  const errors = [];

  for (let i = 0; i < candidateUrls.length; i++) {
    const url = candidateUrls[i];
    triedUrls.push(url);

    let response;
    try {
      response = UrlFetchApp.fetch(url, {
        method: "get",
        followRedirects: true,
        muteHttpExceptions: true,
      });
    } catch (err) {
      errors.push(`${url}: 接続エラー(${err.message})`);
      continue;
    }

    const statusCode = response.getResponseCode();
    if (statusCode === 200) {
      const html = response.getContentText("UTF-8");
      try {
        const target = extractTargetPdfFromHtml_(html, url);
        return {
          found: true,
          reason: "OK",
          htmlUrl: url,
          pdfUrl: target.pdfUrl,
          linkText: target.linkText,
          pageNumber: target.pageNumber,
          matchedBy: target.matchedBy,
          triedUrls: triedUrls,
        };
      } catch (parseErr) {
        // ソフト404や準備中ページの可能性があるため、記録して後続候補を続行する
        errors.push(`${url}: ${parseErr.message}`);
        continue;
      }
    }

    if (statusCode !== 404) {
      errors.push(`${url}: HTTP ${statusCode}`);
    }
  }

  // すべて 404 の場合は未公開と判定、それ以外の接続・サーバーエラーがある場合はエラー扱い
  if (errors.length === 0) {
    return {
      found: false,
      reason: "NOT_PUBLISHED",
      htmlUrl: "",
      pdfUrl: "",
      linkText: "",
      pageNumber: null,
      matchedBy: "",
      triedUrls: triedUrls,
    };
  }

  throw new Error(
    `広報ところざわ月別HTMLの取得に失敗しました（${errors.join(" / ")}）。`
  );
}
