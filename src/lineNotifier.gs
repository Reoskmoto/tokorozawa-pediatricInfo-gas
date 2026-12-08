/**
 * LINE Messaging API 通知・文面整形・Reply応答モジュール
 */

const LINE_API_ENDPOINTS_ = Object.freeze({
  PUSH: "https://api.line.me/v2/bot/message/push",
  BROADCAST: "https://api.line.me/v2/bot/message/broadcast",
  REPLY: "https://api.line.me/v2/bot/message/reply",
});

const LINE_GROUP_REPLY_KEYWORDS_ = Object.freeze(["小児科", "休日診療", "急患", "病院"]);

/**
 * 月次更新通知・即時照会用の LINE テキストメッセージを構築する（純粋関数）。
 *
 * @param {Object} data 医療情報オブジェクト
 * @returns {string}
 */
function formatMonthlyLineMessage_(data) {
  const headerLabel = data.issueLabel || data.issueYearMonth || "最新号";
  const lines = [`【所沢市 小児科休日診療】${headerLabel}`, "", "■ 小児科 日曜・祝休日診療"];

  const clinics = Array.isArray(data.sundayHolidayClinics) ? data.sundayHolidayClinics : [];
  for (let i = 0; i < clinics.length; i++) {
    const c = clinics[i];
    lines.push(`・${c.name}`);
    lines.push(`  日: 午前${c.sunAm || "−"} / 午後${c.sunPm || "−"}`);
    lines.push(`  祝: 午前${c.holidayAm || "−"} / 午後${c.holidayPm || "−"}`);
    if (c.phone && c.address) {
      lines.push(`  TEL: ${c.phone}（${c.address}）`);
    } else if (c.phone) {
      lines.push(`  TEL: ${c.phone}`);
    } else if (c.address) {
      lines.push(`  所在地: ${c.address}`);
    }
    lines.push("");
  }

  const sundayNotes = Array.isArray(data.sundayHolidayNotes) ? data.sundayHolidayNotes : [];
  if (sundayNotes.length > 0) {
    lines.push("【注記】");
    for (let i = 0; i < sundayNotes.length; i++) {
      lines.push(sundayNotes[i]);
    }
    lines.push("");
  }

  const ec = data.emergencyCenter || {};
  lines.push(`■ 小児急患診療（${ec.facilityName || "市民医療センター"}）`);
  const ecTelAndAddr = ec.address ? `${ec.phone}（${ec.address}）` : ec.phone || "";
  if (ecTelAndAddr) {
    lines.push(`TEL: ${ecTelAndAddr}`);
  }
  lines.push("");

  // 同一事業名が連続する場合は見出しを1つにまとめて表示する
  const services = Array.isArray(ec.services) ? ec.services : [];
  let prevServiceName = "";
  for (let j = 0; j < services.length; j++) {
    const s = services[j];
    const svcName = s.serviceName || "急患診療";
    if (svcName !== prevServiceName) {
      if (j > 0) {
        lines.push("");
      }
      lines.push(`・${svcName}`);
      prevServiceName = svcName;
    }
    if (s.receptionHours) {
      lines.push(`  ${s.receptionHours}`);
    }
    if (s.specificDates) {
      lines.push(`  実施日: ${s.specificDates}`);
    } else {
      const weekdayLine = [
        `月:${s.mon || "−"}`,
        `火:${s.tue || "−"}`,
        `水:${s.wed || "−"}`,
        `木:${s.thu || "−"}`,
        `金:${s.fri || "−"}`,
        `土:${s.sat || "−"}`,
        `日:${s.sun || "−"}`,
        `祝:${s.holiday || "−"}`,
      ].join(" ");
      lines.push(`  ${weekdayLine}`);
    }
  }

  const ecNotes = Array.isArray(ec.notes) ? ec.notes : [];
  if (ecNotes.length > 0) {
    lines.push("");
    lines.push("【注記】");
    for (let i = 0; i < ecNotes.length; i++) {
      lines.push(ecNotes[i]);
    }
  }

  if (data.pdfUrl) {
    lines.push("");
    lines.push("▼ 原本PDF（広報ところざわ）");
    lines.push(data.pdfUrl);
  }

  return lines.join("\n").trim();
}

/**
 * 管理者向けエラー通知メッセージを構築する（純粋関数）。
 *
 * @param {string} yearMonth 対象年月（例: 2026-12）
 * @param {string} errorMessage エラー原因
 * @returns {string}
 */
function formatErrorLineMessage_(yearMonth, errorMessage) {
  return [
    `【エラー】所沢市 小児科休日診療（${yearMonth || "対象月不明"}）`,
    "",
    "自動取得または解析に失敗しました。",
    `原因: ${errorMessage || "不明なエラー"}`,
    "",
    "▼ リカバリ手順",
    "1. 所沢市公式HPで最新号の最終頁PDF URLを確認",
    "2. スプレッドシート「設定」シートの MANUAL_PDF_URL に貼り付け",
    "3. メニュー「小児科休日診療 ＞ ③ 最新号を取得・解析してLINEへ通知」を実行",
  ].join("\n");
}

/**
 * LINE テキスト上限（4,500文字）を超える場合、改行単位で複数吹き出しへ分割する（純粋関数）。
 *
 * @param {string} text 送信テキスト
 * @param {number} [maxLength] 1吹き出しあたりの最大文字数
 * @param {number} [maxBubbles] 最大吹き出し数（LINE API上限は5）
 * @returns {string[]}
 */
function splitLineText_(text, maxLength, maxBubbles) {
  const limit = maxLength || APP_CONFIG.LIMITS.LINE_MAX_TEXT_LENGTH;
  const maxCount = maxBubbles || APP_CONFIG.LIMITS.LINE_MAX_BUBBLES;
  const normalized = String(text || "").trim();
  if (!normalized) {
    return [];
  }
  if (normalized.length <= limit) {
    return [normalized];
  }

  const lines = normalized.split("\n");
  const chunks = [];
  let current = "";

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    // 単一行自体が limit を超える極端なケースも安全にスライスする
    while (line.length > limit) {
      if (current) {
        chunks.push(current);
        current = "";
      }
      chunks.push(line.slice(0, limit));
      line = line.slice(limit);
    }

    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > limit) {
      if (current) {
        chunks.push(current);
      }
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) {
    chunks.push(current);
  }

  if (chunks.length > maxCount) {
    const truncated = chunks.slice(0, maxCount);
    const suffix = "\n…（文字数上限のため省略。原本PDFをご確認ください）";
    const lastIdx = maxCount - 1;
    truncated[lastIdx] =
      truncated[lastIdx].slice(0, Math.max(0, limit - suffix.length)) + suffix;
    return truncated;
  }

  return chunks;
}

/**
 * 電話番号文字列から LINE の tel: URI を生成する（純粋関数）。
 *
 * @param {string} phone 電話番号
 * @returns {string} 有効な tel: URI、または空文字
 */
function buildTelUri_(phone) {
  const digits = String(phone || "").replace(/[^0-9]/g, "");
  return digits.length >= 9 ? `tel:${digits}` : "";
}

/**
 * 住所・施設名から Google マップ検索 URI を生成する（純粋関数）。
 * 住所に「所沢市」が含まれない場合は「埼玉県所沢市」を補完して検索精度を高める。
 *
 * @param {string} address 住所
 * @param {string} [facilityName] 施設名・医療機関名
 * @returns {string} Google マップ検索 URI、または空文字
 */
function buildGoogleMapsUri_(address, facilityName) {
  const cleanAddress = String(address || "").trim();
  if (!cleanAddress) {
    return "";
  }
  const fullAddress =
    cleanAddress.indexOf("所沢市") !== -1 ? cleanAddress : `埼玉県所沢市${cleanAddress}`;
  const cleanName = String(facilityName || "").trim();
  const query = cleanName ? `${fullAddress} ${cleanName}` : fullAddress;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

/**
 * HTTP(S) URL として有効かを判定する（純粋関数）。
 *
 * @param {string} url URL文字列
 * @returns {boolean}
 */
function isValidHttpUrl_(url) {
  return /^https?:\/\/\S+$/i.test(String(url || "").trim());
}

/**
 * 午前・午後のいずれかに診療あり記号（○）が含まれるかを判定する（純粋関数）。
 *
 * @param {string} am 午前記号
 * @param {string} pm 午後記号
 * @returns {boolean}
 */
function hasOpenMark_(am, pm) {
  return String(am || "").indexOf("○") !== -1 || String(pm || "").indexOf("○") !== -1;
}

/**
 * Flex Message カード1枚目（小児科 日曜・祝休日診療）のバブルを構築する（純粋関数）。
 * 電話番号と住所はコピペ・タップしやすいよう別行で配置する。
 *
 * @param {Object} data 医療情報オブジェクト
 * @returns {Object} LINE Flex Bubble オブジェクト
 */
function buildSundayHolidayBubble_(data) {
  const headerLabel = data.issueLabel || data.issueYearMonth || "最新号";
  const bodyContents = [];
  const clinics = Array.isArray(data.sundayHolidayClinics) ? data.sundayHolidayClinics : [];

  for (let i = 0; i < clinics.length; i++) {
    if (i > 0) {
      bodyContents.push({ type: "separator" });
    }
    const c = clinics[i];
    const clinicItems = [
      {
        type: "text",
        text: c.name || "医療機関",
        weight: "bold",
        size: "sm",
        color: "#222222",
        wrap: true,
      },
      {
        type: "text",
        text: `日：午前${c.sunAm || "−"} / 午後${c.sunPm || "−"}`,
        size: "xs",
        color: hasOpenMark_(c.sunAm, c.sunPm) ? "#2E7D32" : "#757575",
        wrap: true,
      },
      {
        type: "text",
        text: `祝：午前${c.holidayAm || "−"} / 午後${c.holidayPm || "−"}`,
        size: "xs",
        color: hasOpenMark_(c.holidayAm, c.holidayPm) ? "#2E7D32" : "#757575",
        wrap: true,
      },
    ];

    if (c.phone) {
      const phoneNode = {
        type: "text",
        text: `📞 ${c.phone}`,
        size: "xs",
        color: "#1565C0",
        weight: "bold",
        wrap: true,
      };
      const telUri = buildTelUri_(c.phone);
      if (telUri) {
        phoneNode.action = {
          type: "uri",
          label: "電話",
          uri: telUri,
        };
      }
      clinicItems.push(phoneNode);
    }

    if (c.address) {
      const addressNode = {
        type: "text",
        text: `📍 ${c.address}`,
        size: "xs",
        color: "#1565C0",
        decoration: "underline",
        wrap: true,
      };
      const mapUri = buildGoogleMapsUri_(c.address, c.name);
      if (mapUri) {
        addressNode.action = {
          type: "uri",
          label: "地図",
          uri: mapUri,
        };
      }
      clinicItems.push(addressNode);
    }

    bodyContents.push({
      type: "box",
      layout: "vertical",
      spacing: "xs",
      contents: clinicItems,
    });
  }

  const sundayNotes = Array.isArray(data.sundayHolidayNotes) ? data.sundayHolidayNotes : [];
  if (sundayNotes.length > 0) {
    const noteItems = [
      { type: "text", text: "【注記】", size: "xs", weight: "bold", color: "#E65100" },
    ];
    for (let i = 0; i < sundayNotes.length; i++) {
      noteItems.push({
        type: "text",
        text: sundayNotes[i],
        size: "xs",
        color: "#4E342E",
        wrap: true,
      });
    }
    bodyContents.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FFF8E1",
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      margin: "md",
      contents: noteItems,
    });
  }

  return {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#1E88E5",
      paddingAll: "16px",
      contents: [
        {
          type: "text",
          text: `${headerLabel}｜所沢市`,
          color: "#BBDEFB",
          size: "xs",
          weight: "bold",
          wrap: true,
        },
        {
          type: "text",
          text: "🏥 小児科 日曜・祝休日診療",
          color: "#FFFFFF",
          size: "md",
          weight: "bold",
          margin: "xs",
          wrap: true,
        },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      spacing: "md",
      paddingAll: "14px",
      contents: bodyContents,
    },
  };
}

/**
 * Flex Message カード2枚目（小児急患診療：市民医療センター）のバブルを構築する（純粋関数）。
 *
 * @param {Object} data 医療情報オブジェクト
 * @returns {Object} LINE Flex Bubble オブジェクト
 */
function buildEmergencyCenterBubble_(data) {
  const ec = data.emergencyCenter || {};
  const facilityName = ec.facilityName || "市民医療センター";
  const subHeader = ec.address ? `${facilityName}（${ec.address}）` : facilityName;

  // 同一事業名が連続する場合は1セクションにまとめる
  const services = Array.isArray(ec.services) ? ec.services : [];
  const grouped = [];
  for (let i = 0; i < services.length; i++) {
    const s = services[i];
    const name = s.serviceName || "急患診療";
    if (grouped.length > 0 && grouped[grouped.length - 1].name === name) {
      grouped[grouped.length - 1].rows.push(s);
    } else {
      grouped.push({ name: name, rows: [s] });
    }
  }

  const bodyContents = [];
  for (let g = 0; g < grouped.length; g++) {
    if (g > 0) {
      bodyContents.push({ type: "separator" });
    }
    const group = grouped[g];
    const items = [
      {
        type: "text",
        text: `■ ${group.name}`,
        weight: "bold",
        size: "sm",
        color: "#222222",
        wrap: true,
      },
    ];

    for (let r = 0; r < group.rows.length; r++) {
      const s = group.rows[r];
      if (s.receptionHours) {
        const hoursNode = {
          type: "text",
          text: s.receptionHours,
          size: "xs",
          weight: "bold",
          color: "#1565C0",
          wrap: true,
        };
        if (r > 0) {
          hoursNode.margin = "sm";
        }
        items.push(hoursNode);
      }
      if (s.specificDates) {
        items.push({
          type: "text",
          text: `実施日: ${s.specificDates}`,
          size: "xs",
          color: "#444444",
          wrap: true,
        });
      } else {
        const line1 = `月:${s.mon || "−"} 火:${s.tue || "−"} 水:${s.wed || "−"} 木:${s.thu || "−"}`;
        const line2 = `金:${s.fri || "−"} 土:${s.sat || "−"} 日:${s.sun || "−"} 祝:${s.holiday || "−"}`;
        items.push({
          type: "text",
          text: `${line1}\n${line2}`,
          size: "xs",
          color: "#444444",
          wrap: true,
        });
      }
    }

    bodyContents.push({
      type: "box",
      layout: "vertical",
      spacing: "xs",
      contents: items,
    });
  }

  const ecNotes = Array.isArray(ec.notes) ? ec.notes : [];
  if (ecNotes.length > 0) {
    const noteItems = [
      { type: "text", text: "【注記】", size: "xs", weight: "bold", color: "#C62828" },
    ];
    for (let i = 0; i < ecNotes.length; i++) {
      noteItems.push({
        type: "text",
        text: ecNotes[i],
        size: "xs",
        color: "#4E342E",
        wrap: true,
      });
    }
    bodyContents.push({
      type: "box",
      layout: "vertical",
      backgroundColor: "#FFEBEE",
      cornerRadius: "8px",
      paddingAll: "10px",
      spacing: "xs",
      margin: "md",
      contents: noteItems,
    });
  }

  const footerContents = [];
  const ecTelUri = buildTelUri_(ec.phone);
  if (ecTelUri) {
    footerContents.push({
      type: "button",
      style: "primary",
      color: "#D32F2F",
      height: "sm",
      action: {
        type: "uri",
        label: `📞 ${facilityName}へ電話`.slice(0, 20),
        uri: ecTelUri,
      },
    });
  }
  const ecMapUri = buildGoogleMapsUri_(ec.address, facilityName);
  if (ecMapUri) {
    footerContents.push({
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "uri",
        label: "📍 地図を開く（Googleマップ）",
        uri: ecMapUri,
      },
    });
  }
  if (isValidHttpUrl_(data.pdfUrl)) {
    footerContents.push({
      type: "button",
      style: "secondary",
      height: "sm",
      action: {
        type: "uri",
        label: "📄 原本PDF（広報ところざわ）",
        uri: data.pdfUrl,
      },
    });
  }

  const bubble = {
    type: "bubble",
    size: "mega",
    header: {
      type: "box",
      layout: "vertical",
      backgroundColor: "#D32F2F",
      paddingAll: "16px",
      contents: [
        {
          type: "text",
          text: subHeader,
          color: "#FFCDD2",
          size: "xs",
          weight: "bold",
          wrap: true,
        },
        {
          type: "text",
          text: "🚑 小児急患診療",
          color: "#FFFFFF",
          size: "md",
          weight: "bold",
          margin: "xs",
        },
      ],
    },
    body: {
      type: "box",
      layout: "vertical",
      spacing: "md",
      paddingAll: "14px",
      contents: bodyContents,
    },
  };

  if (footerContents.length > 0) {
    bubble.footer = {
      type: "box",
      layout: "vertical",
      spacing: "sm",
      paddingAll: "12px",
      contents: footerContents,
    };
  }

  return bubble;
}

/**
 * 月次通知・テスト通知・即時照会用の Flex Message（2枚カルーセル）を構築する（純粋関数）。
 *
 * @param {Object} data 医療情報オブジェクト
 * @returns {Object} LINE Flex Message オブジェクト
 */
function buildMonthlyFlexMessage_(data) {
  const headerLabel = data.issueLabel || data.issueYearMonth || "最新号";
  return {
    type: "flex",
    altText: `【所沢市 小児科休日診療】${headerLabel}`.slice(0, 400),
    contents: {
      type: "carousel",
      contents: [buildSundayHolidayBubble_(data), buildEmergencyCenterBubble_(data)],
    },
  };
}

/**
 * LINE Messaging API（Push）で単一送信先へメッセージ配列を送信する。
 *
 * @param {string} targetId 送信先ID（userId または groupId）
 * @param {Object[]} messages LINE メッセージオブジェクト配列
 */
function sendLinePushMessages_(targetId, messages) {
  const token = getLineChannelAccessToken_();
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error("LINE送信メッセージが空です。");
  }

  const payload = {
    to: String(targetId).trim(),
    messages: messages,
  };

  const response = UrlFetchApp.fetch(LINE_API_ENDPOINTS_.PUSH, {
    method: "post",
    contentType: "application/json; charset=UTF-8",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const statusCode = response.getResponseCode();
  if (statusCode !== 200) {
    const body = response.getContentText();
    throw new Error(`LINE Push送信失敗（HTTP ${statusCode}）: ${body}`);
  }
}

/**
 * LINE Messaging API（Push）で単一送信先へテキストを送信する。
 *
 * @param {string} targetId 送信先ID（userId または groupId）
 * @param {string} text 送信テキスト
 */
function sendLinePushMessage_(targetId, text) {
  const chunks = splitLineText_(text);
  if (chunks.length === 0) {
    throw new Error("LINE送信テキストが空です。");
  }
  const messages = chunks.map(function (msg) {
    return { type: "text", text: msg };
  });
  sendLinePushMessages_(targetId, messages);
}

/**
 * ログ・履歴出力用に LINE 送信先IDをマスクする（純粋関数）。
 *
 * @param {string} targetId 送信先ID
 * @returns {string}
 */
function maskTargetId_(targetId) {
  const id = String(targetId || "").trim();
  if (id.length <= 8) {
    return "****";
  }
  return `${id.slice(0, 4)}...${id.slice(-4)}`;
}

/**
 * LINE Messaging API（Broadcast）で公式アカウントの友だち全員へメッセージ配列を一斉配信する。
 *
 * @param {Object[]} messages LINE メッセージオブジェクト配列
 */
function sendLineBroadcastMessages_(messages) {
  const token = getLineChannelAccessToken_();
  if (!Array.isArray(messages) || messages.length === 0) {
    throw new Error("LINE送信メッセージが空です。");
  }

  const payload = {
    messages: messages,
  };

  const response = UrlFetchApp.fetch(LINE_API_ENDPOINTS_.BROADCAST, {
    method: "post",
    contentType: "application/json; charset=UTF-8",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const statusCode = response.getResponseCode();
  if (statusCode !== 200) {
    const body = response.getContentText();
    throw new Error(`LINE Broadcast送信失敗（HTTP ${statusCode}）: ${body}`);
  }
}

/**
 * 月次更新通知を公式アカウントの友だち全員へ Flex Message（2枚カルーセル）で Broadcast 一斉配信する。
 *
 * @param {Object} data 医療情報オブジェクト
 * @returns {{ mode: string }}
 */
function sendMonthlyNotificationToAll_(data) {
  const flexMessage = buildMonthlyFlexMessage_(data);
  sendLineBroadcastMessages_([flexMessage]);
  return { mode: "broadcast" };
}

/**
 * 管理者（LINE_TARGET_ID の先頭1件目のみ）へ最新データのテスト通知（Flex Message）を Push 送信する。
 * 動作確認時に他ユーザー（家族等）のトークを汚さないための用途。
 *
 * @param {Object} data 医療情報オブジェクト
 */
function sendTestNotificationToAdmin_(data) {
  const adminId = getLineAdminTargetId_();
  const flexMessage = buildMonthlyFlexMessage_(data);
  sendLinePushMessages_(adminId, [flexMessage]);
}

/**
 * 管理者（LINE_TARGET_ID の先頭1件目のみ）へエラー通知を送信する。
 *
 * @param {string} yearMonth 対象年月
 * @param {string} errorMessage エラー内容
 */
function sendErrorNotificationToAdmin_(yearMonth, errorMessage) {
  const adminId = getLineAdminTargetId_();
  const text = formatErrorLineMessage_(yearMonth, errorMessage);
  sendLinePushMessage_(adminId, text);
}

/**
 * LINE Messaging API（Reply）で応答トークンへメッセージ配列を返信する（Want機能・無料）。
 *
 * @param {string} replyToken 応答トークン
 * @param {Object[]} messages LINE メッセージオブジェクト配列
 */
function sendLineReplyMessages_(replyToken, messages) {
  const token = getLineChannelAccessToken_();
  if (!Array.isArray(messages) || messages.length === 0) {
    return;
  }

  const payload = {
    replyToken: String(replyToken).trim(),
    messages: messages,
  };

  const response = UrlFetchApp.fetch(LINE_API_ENDPOINTS_.REPLY, {
    method: "post",
    contentType: "application/json; charset=UTF-8",
    headers: {
      Authorization: `Bearer ${token}`,
    },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true,
  });

  const statusCode = response.getResponseCode();
  if (statusCode !== 200) {
    console.error(
      `[lineNotifier] LINE Reply送信失敗（HTTP ${statusCode}）: ${response.getContentText()}`
    );
  }
}

/**
 * LINE Webhook ペイロードを解析し、返信すべきアクション一覧を返す（純粋関数）。
 * 友だち追加（follow）時は案内テキスト＋最新号 Flex Message、
 * メッセージ受信（message）時は最新号 Flex Message（または ID確認）を返す。
 *
 * @param {Object} webhookJson LINE Webhook の JSON オブジェクト
 * @param {Object|null} latestData スプレッドシート保存済みの最新医療情報データ
 * @returns {Array<{ replyToken: string, messages: Object[] }>}
 */
function buildLineWebhookReplies_(webhookJson, latestData) {
  const events = webhookJson && Array.isArray(webhookJson.events) ? webhookJson.events : [];
  const replies = [];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || !ev.replyToken) {
      continue;
    }
    // LINE Developers コンソール「検証」ボタン送信時のダミートークンはスキップ
    if (/^(0{32}|f{32})$/i.test(String(ev.replyToken).trim())) {
      continue;
    }

    // 友だち追加・ブロック解除イベント：案内メッセージ＋最新号を即時返信
    if (ev.type === "follow") {
      if (latestData) {
        replies.push({
          replyToken: ev.replyToken,
          messages: [
            {
              type: "text",
              text:
                "友だち追加ありがとうございます！\n毎月1〜5日に「広報ところざわ」最新の小児科休日・急患診療をお届けします。\nいつでもこのトークへメッセージを送ると最新号を確認できます。",
            },
            buildMonthlyFlexMessage_(latestData),
          ],
        });
      } else {
        replies.push({
          replyToken: ev.replyToken,
          messages: [
            {
              type: "text",
              text:
                "友だち追加ありがとうございます！\n毎月1〜5日に「広報ところざわ」最新の小児科休日・急患診療をお届けします。\n（※現在、最新号データは準備中です。登録後にメッセージを送ると確認できます）",
            },
          ],
        });
      }
      continue;
    }

    if (ev.type !== "message" || !ev.message || ev.message.type !== "text") {
      continue;
    }

    const userText = String(ev.message.text || "").trim();
    const source = ev.source || {};
    const sourceType = source.type || "";

    // セットアップ補助コマンド：ID確認
    if (userText === "ID確認") {
      const idLines = ["【LINE ID確認】"];
      if (source.groupId) {
        idLines.push(`groupId: ${source.groupId}`);
      }
      if (source.roomId) {
        idLines.push(`roomId: ${source.roomId}`);
      }
      if (source.userId) {
        idLines.push(`userId: ${source.userId}`);
      }
      replies.push({
        replyToken: ev.replyToken,
        messages: [{ type: "text", text: idLines.join("\n") }],
      });
      continue;
    }

    // グループ・複数人トークはキーワード一致時のみ反応（誤反応防止）
    if (sourceType === "group" || sourceType === "room") {
      const matched = LINE_GROUP_REPLY_KEYWORDS_.some(function (kw) {
        return userText.indexOf(kw) !== -1;
      });
      if (!matched) {
        continue;
      }
    }

    // 1対1トークは任意メッセージ、グループはキーワード一致で最新データを Flex Message 返信
    const replyMessages = latestData
      ? [buildMonthlyFlexMessage_(latestData)]
      : [
          {
            type: "text",
            text: "まだ最新号データが登録されていません。スプレッドシートから取得を実行してください。",
          },
        ];
    replies.push({
      replyToken: ev.replyToken,
      messages: replyMessages,
    });
  }

  return replies;
}
