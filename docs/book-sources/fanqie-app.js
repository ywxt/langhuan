// ==Feed==
// @id           org.eu.ywxt.langhuan.fanqie_app
// @name         番茄小說（APP 直連）
// @version      2.3.0
// @author       Langhuan
// @description  番茄小說 APP 網關書源：匿名設備註冊後直連閱讀 API，VIP 章節全文解密，無需帳號；支持正文段落評論，章節段落附帶評論數角標。需要宿主提供存儲後端（langhuan:storage）
// @base_url     https://reading.snssdk.com
// @access_domain reading.snssdk.com
// @access_domain log.snssdk.com
// @access_domain fanqienovel.com
// @access_domain api5-normal-sinfonlinea.fqnovel.com
// @access_domain api5-normal-sinfonlineb.fqnovel.com
// @access_domain *.fqnovelpic.com
// @schema_version 6
// ==/Feed==
//
// SPDX-License-Identifier: GPL-3.0-or-later
//
// 本書源的協議編排（簽名棧、設備註冊流、密鑰註冊與正文解密的字節級佈
// 局）衍生自 naiyQAQ/fanqie-assistant（GPL-3.0，https://github.com/naiyQAQ/
// fanqie-assistant）與其增強分支（x-medusa v5 簽名器，2026-12 真機驗證），
// 其協議知識又來自 fq-go-api 與 unidbg 社區的逆向工作。密碼學原語本身
// （SM3/MD5/SHA-512/Simon/Speck/AES/PKCS7/protobuf/gzip）由 langhuan 的
// Rust 宿主模塊提供（langhuan:crypto / langhuan:protobuf），本文件只保
// 留協議編排。與 MIT 授權的 fanqie.js（網頁路線）是並存的兩個書源：本
// 源不登錄、不解字體混淆，解密即乾淨文本。
//
// ── 路線說明 ─────────────────────────────────────────────────────────────
//
// 番茄網頁端（fanqie.js 所走）對 VIP 章節是 SSR 權益牆：未登入只渲染試
// 讀段落，登入而無 SVIP 權益仍是同一頁。APP 端不同：閱讀網關按「設備」
// 而非「帳號」放行——註冊一台匿名設備、激活設備級會員（privilege/add，
// 設備維度的權益），即可讀全文。此主張已實測：tests/fanqie_app.rs 的
// live_vip_chapter_decrypts_anonymously（#[ignore]）先以網頁目錄 API 的
// isChapterLock 標記選出網頁端被牆章節、確認其閱讀頁確為 SVIP 牆
// （muye-to-vip-login），再經本源匿名讀出全文。
//
// ── 協議棧（全部為請求側編排，記錄自 fanqie-assistant 系）──────────────
//
// 2026-12 起 /reader/full/v 對 7.0.x 棧持續回 200 空體（正文類接口對設
// 備風控升級），正文路線遷移到增強分支驗證的 7.4.5.32 新棧：
//
// 設備註冊  POST log.snssdk.com/service/2/device_register/?{registerDeviceQuery}
//           查詢串攜帶 cdid/openudid/7.4.5.32 版本組，把註冊與後續 V5
//           請求的設備畫像綁定。請求體是 ttencrypt 算法：gzip(JSON) 前
//           置 sha512 校驗，再以 sha512(sha512(random32) ‖ FIXED_STRING)
//           的前 32 字節做 AES-128-CBC，輸出 "tc\x05\x10\x00\x00" ‖
//           random ‖ 密文。該接口不簽名，UA 是 Cronet 形態的 app UA。
//           響應除 device_id/install_id 外還回 klink_egdi（後續 V5 請求
//           的查詢參數），一併持久化。
//
// 會員激活  POST /reading/user/privilege/add/v（reading 主機，x-argus 棧）
//           privilege_id 7210376203117531962 超出 Number.MAX_SAFE_
//           INTEGER，JSON 必須手工拼接。失敗可容忍（fanqie-assistant 同
//           樣吞掉此步失敗，正文仍可解，僅權益時長受影響）。
//
// 密鑰註冊  POST /reading/crypt/registerkey（reading 主機，V5 棧簽名）
//           請求體：device_id 十進制 → 16 字節小端 → shared_key AES-CBC
//           加密 → IV‖密文 base64 → {content:…, keyver: 0}，明文 JSON
//           （不 gzip），簽名即體字節。密鑰續期與初始註冊是同一請求。
//           響應 data.key 是 base64(IV‖AES-CBC(shared_key)(內容密鑰))，
//           解出 16 字節密鑰與 keyver 一併持久化。
//
// 正文      GET api5-normal-sinfonlinea.fqnovel.com/reading/reader/
//           batch_full/v?item_ids=&req_type=1&novel_text_type=0&
//           key_register_ts=0（批量接口，單章亦走它；內容主機與閱讀主機
//           分離，與 ohbit/fanqie-dl 實測一致）。data 是章節數組（或以
//           item_id 為鍵的 map），按 item_id 取本章；content 為
//           base64(IV‖AES-128-CBC(內容密鑰)(正文))，compress_status===1
//           時解密後還要 gunzip；content==='Invalid' 或 key_version 與本
//           地不符表示密鑰註冊失效，重註冊後重試。批量缺失章節時回落
//           /reading/reader/full/v（同一內容主機、單章參數）。
//
// 書目      GET /reading/bookapi/*（reading 主機，x-argus 棧，7.0.x 參數）
//           search/tab/v、detail/v、directory/all_items/v——2026-12 實測
//           仍按舊棧放行，故書目三件套與評論維持 x-argus 配方不動。
//
// 段評      POST api5-normal-sinfonlineb.fqnovel.com/novel/commentapi/
//           comment/list/{chapterId}/v1 與 reply/list/{commentId}/v1
//           （評論中台主機，x-argus 棧，7.2.4.32 參數袋）。
//           body 為 JSON 且參與簽名（X-SS-STUB），配方見下方「段評與回
//           覆」註釋塊；不需要內容密鑰，僅需已註冊的設備。
//
// 請求簽名（兩套並存，各守一段）：
//   x-argus/x-ladon（書目、激活、評論）  argus：protobuf 字段表（見
//           buildArgusProtobuf）→ Simon128/256-ECB（密鑰 = SM3(signKey‖
//           LOW_RAND‖HIGH_RAND‖signKey) 的 32 字節，低 64 位在前）→
//           前置 8 字節 XOR 前綴後 data[i] ^= data[i%8]（i≥8）→ 整體反
//           轉 → 9 字節頭‖data‖HIGH_RAND → AES-128-CBC（key=md5
//           (signKey[0..16]), iv=md5(signKey[16..32])）→ LOW_RAND‖密文
//           base64。ladon：Speck128/256-ECB，密鑰 = utf8(md5hex
//           (random4‖aid))，明文 "ts-licenseId-aid"，輸出 random‖密文
//           base64。簽名對 gzip 後的請求體字節計算（X-SS-STUB 為其 md5
//           hex）。
//   x-medusa v5（密鑰註冊、正文）  app 7.4.5.32 的離線簽名器（增強分支
//           2026-12-17 真機抓包 + 服務端 oracle 驗證）：f13 =
//           hash_f13_v5(sm3(query), md5(body), ts)（僅 gate==12 分支），
//           gate = branch_iv(sm3(query), md5(body), ts) & 15，客戶端重
//           試 _rticket 直到 gate==12；x-medusa 是自定義流密碼（xmxor +
//           比特重排 + 變體 AES），x-helios 是 64 位旋轉雜湊；消息體是
//           864 字節 protobuf 模板，僅 f5=device_id、f6=install_id、
//           f12/f17=zigzag(ts)、f13、f14 可變。x-medusa/x-helios/
//           x-khronos 三頭即可通過 GET batch_full 與 POST registerkey。
//
// ── 閘道語義 ─────────────────────────────────────────────────────────────
//
// /reading/* 對未認可的設備回 HTTP 200 + 空體（content-length: 0，一個
// 字節都沒有），無錯誤碼。這是設備被作廢的靜默拒絕，不是 IP 封鎖——重
// 新註冊設備即刻恢復。與 fanqie.js 檔頭早先「機房 IP 一律空體」的舊歸
// 因不同：空體按設備處理即可。本源的恢復策略照搬 fanqie-assistant：
// 業務響應為空 → 清除本地設備重走註冊流（每個操作至多換一次設備，且
// 兩次替換之間必須有過一次成功請求，避免惡性註冊循環）。
//
// 設備與密鑰經 langhuan:storage 持久化（鍵 "device" / "keyinfo"），跨操
// 作、跨重載複用；同一存儲後端下不同書源互不可見。device 記錄含 7.4.5.32
// 棧必需的 cdid/openudid/畫像/klink_egdi——6.x 舊記錄缺這些字段，載入時
// 直接作廢重註冊。

import { TextDecoder, TextEncoder, Bytes } from "langhuan:encoding";
import { Crypto, Compression } from "langhuan:crypto";
import { Protobuf } from "langhuan:protobuf";
import { storage } from "langhuan:storage";
import { HTML } from "langhuan:html";

const DECODER = new TextDecoder("utf-8");
const ENCODER = new TextEncoder();

// ── 協議常量（源自 fanqie-assistant 的 unidbgconfig/config）──────────────

const AID = "1967";
const LICENSE_ID = "1611921764";
const SDK_VERSION = "v04.04.05-ov-android";
const SDK_VERSION_INT = 134744640;
const CALL_TYPE = 738;
const SIGN_KEY = Bytes.fromHex(
  "ac1adaae95a7af94a5114ab3b3a97dd80050aa0a39314c40528caec95256c28c",
);
const SHARED_KEY = new Uint8Array([
  172, 37, 198, 125, 221, 143, 56, 193, 179, 122, 35, 72, 130, 142, 34, 46,
]);

const READING_BASE = "https://reading.snssdk.com/reading";
// 評論中台（commentapi）與閱讀網關是不同的 host： fqapp/mtongle 的驗證
// 配方都指向 api5-normal-sinfonlineb。
const COMMENT_BASE = "https://api5-normal-sinfonlineb.fqnovel.com";
// 7.4.5.32 內容主機：正文（reader/*）走 api5-normal-sinfonlinea，密鑰註冊
// （crypt/registerkey）仍走 reading 主機——主機路由記錄自 ohbit/fanqie-dl
// 的實測（增強分支 appV5Host 同口徑）。
const CONTENT_BASE = "https://api5-normal-sinfonlinea.fqnovel.com";
const REGISTER_URL = "https://log.snssdk.com/service/2/device_register/";
const APP_USER_AGENT = "com.dragon.read";
// 目錄回退走番茄網頁站的免簽名 API，用瀏覽器 UA（上游經頁面 fetch 訪問）。
const WEB_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

// ── V5（7.4.5.32）設備畫像 ────────────────────────────────────────────────
// 註冊體、註冊查詢串與後續 V5 請求的查詢串共用同一套畫像（channel/型號/
// 分辨率/版本），服務端把三者視為同一台設備——增強分支的實測口徑。

const APP_V5_VERSION_NAME = "7.4.5.32";

const APP_V5_PROFILES = [
  {
    channel: "xiaomi_1967_64",
    model: "23127PN0CC",
    brand: "Xiaomi",
    osVersion: "14",
    osApi: "34",
    resolution: "1200*2670",
    dpi: "460",
    versionCode: "74532",
  },
  {
    channel: "xiaomi_1967_64",
    model: "2211133C",
    brand: "Xiaomi",
    osVersion: "13",
    osApi: "33",
    resolution: "1080*2400",
    dpi: "440",
    versionCode: "74532",
  },
  {
    channel: "xiaomi_1967_64",
    model: "23113RKC6C",
    brand: "Redmi",
    osVersion: "14",
    osApi: "34",
    resolution: "1440*3200",
    dpi: "480",
    versionCode: "74532",
  },
  {
    channel: "xiaomi_1967_64",
    model: "23116PN5BC",
    brand: "Xiaomi",
    osVersion: "14",
    osApi: "34",
    resolution: "1440*3200",
    dpi: "480",
    versionCode: "74532",
  },
  {
    channel: "xiaomi_1967_64",
    model: "23013RK75C",
    brand: "Redmi",
    osVersion: "14",
    osApi: "34",
    resolution: "1440*3200",
    dpi: "480",
    versionCode: "74532",
  },
  {
    channel: "xiaomi_1967_64",
    model: "2201123C",
    brand: "Xiaomi",
    osVersion: "13",
    osApi: "33",
    resolution: "1080*2400",
    dpi: "440",
    versionCode: "74532",
  },
];

function appV5UserAgent(profile) {
  return (
    `com.dragon.read/${profile.versionCode} (Linux; U; ` +
    `Android ${profile.osVersion}; zh_CN; ${profile.model}; ` +
    `Build/UKQ1.230804.001; Cronet/TTNetVersion:8d40f833 2026-03-03 ` +
    `QuicVersion:21ac1950 2025-11-18)`
  );
}

const LOW_RAND = new Uint8Array([0xf2, 0x81]);
const HIGH_RAND = new Uint8Array([0x61, 0x6f]); // 'a', 'o'
const XOR_PREFIX = new Uint8Array([
  0xf2, 0xf7, 0xfc, 0xff, 0xf2, 0xf7, 0xfc, 0xff,
]);
const ARGUS_HEADER = new Uint8Array([
  0xa6, 0x6e, 0xad, 0x9f, 0x77, 0x01, 0xd0, 0x0c, 0x18,
]);

const TT_FIXED_STRING = Bytes.fromBase64(
  "TdTC5rgxYgkOUrPHpnM7pByyRiuCmrWKGWs521cXdST0m69/COjWjSanLjfBqVovHwWlGJKu8pSXMrYqOKrdWA==",
);

// 設備註冊體的隨機素材池已由 APP_V5_PROFILES 取代（見上）。
const HEX_LOW = "0123456789abcdef";

// ── 字節工具 ──────────────────────────────────────────────────────────────

function utf8(text) {
  return ENCODER.encode(text);
}

function concat(...parts) {
  let length = 0;
  for (const part of parts) length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function md5Hex(input) {
  return Bytes.toHex(
    Crypto.md5(typeof input === "string" ? utf8(input) : input),
  );
}

function randomUint32() {
  return new DataView(Crypto.randomBytes(4).buffer).getUint32(0);
}

function randomInt(max) {
  return randomUint32() % max;
}

function randomItem(list) {
  return list[randomInt(list.length)];
}

// 長度為 k 的隨機小寫十六進制字符串（每字符一個隨機字節取模）。
function randomHex(k) {
  const bytes = Crypto.randomBytes(k);
  let out = "";
  for (let i = 0; i < k; i++) out += HEX_LOW[bytes[i] % 16];
  return out;
}

function randomString(length) {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const bytes = Crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) out += chars.charAt(bytes[i] % chars.length);
  return out;
}

function uuid() {
  const bytes = Crypto.randomBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Bytes.toHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// URLSearchParams 風格的查詢編碼（空格 → +）。請求 URL 與簽名輸入必須
// 由同一字符串構造：兩者共用這一個編碼函數。
function encodeQuery(params) {
  return HTML.encodeURIComponents(
    params.map(([key, value]) => [key, String(value)]),
  ).replaceAll("%20", "+");
}

function parseQuery(query) {
  const map = new Map();
  for (const pair of query.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    if (eq < 0) continue;
    map.set(pair.slice(0, eq), pair.slice(eq + 1));
  }
  return map;
}

function bodyText(response) {
  return DECODER.decode(response?.body ?? new Uint8Array(0));
}

function bodyJson(response) {
  try {
    return JSON.parse(bodyText(response));
  } catch {
    return null;
  }
}

// ── 請求簽名（x-argus / x-ladon）─────────────────────────────────────────

function sm3Prefix6(data) {
  return Crypto.sm3(data).slice(0, 6);
}

// X-SS-STUB 是 32 字符 hex；空/缺體視為 16 字節全零。
function decodeStub(stub) {
  const bytes = new Uint8Array(16);
  if (stub.length >= 32) {
    for (let i = 0; i < 16; i++) {
      bytes[i] = parseInt(stub.slice(i * 2, i * 2 + 2), 16) & 0xff;
    }
  }
  return bytes;
}

function buildArgusProtobuf(query, xssStub, timestamp) {
  const params = parseQuery(query);
  const deviceId = params.get("device_id") ?? "";
  const versionName = params.get("version_name") ?? "";

  const bodyHash = sm3Prefix6(
    xssStub === "" ? new Uint8Array(16) : decodeStub(xssStub),
  );
  const queryHash = sm3Prefix6(query === "" ? new Uint8Array(16) : utf8(query));
  const rand = randomUint32() % 0x7fffffff;

  const writer = new Protobuf();
  writer.varint(1, 0x20200929 * 2); // magic
  writer.varint(2, 2); // version
  writer.varint(3, rand);
  writer.string(4, AID);
  writer.string(5, deviceId);
  writer.string(6, LICENSE_ID);
  writer.string(7, versionName);
  writer.string(8, SDK_VERSION);
  writer.varint(9, SDK_VERSION_INT);
  writer.bytes(10, new Uint8Array(8)); // envcode
  writer.varint(11, 0); // platform
  writer.varint(12, timestamp * 2); // createTime
  writer.bytes(13, bodyHash);
  writer.bytes(14, queryHash);

  const extra = new Protobuf();
  extra.varint(1, 1);
  extra.varint(2, 1);
  extra.varint(3, 1);
  extra.varint(7, 3348294860);
  writer.bytes(15, extra.finish());

  writer.string(16, ""); // sec_device_id
  writer.string(20, "none"); // pskVersion
  writer.varint(21, CALL_TYPE);

  const device = new Protobuf();
  device.string(1, "NX551J");
  device.varint(2, 8196);
  device.varint(4, 2162219008);
  writer.bytes(23, device.finish());

  writer.varint(25, 2);
  return writer.finish();
}

function argus(query, xssStub, timestamp) {
  const protobuf = buildArgusProtobuf(query, xssStub, timestamp);

  // Simon 密鑰 = SM3(signKey ‖ LOW ‖ HIGH ‖ signKey) 的 32 字節，小端
  // u64 序即其內存佈局，直接整體作為 key。
  const simonKey = Crypto.sm3(concat(SIGN_KEY, LOW_RAND, HIGH_RAND, SIGN_KEY));
  const encrypted = Crypto.simon(simonKey, protobuf);

  const data = concat(XOR_PREFIX, encrypted);
  for (let i = XOR_PREFIX.length; i < data.length; i++) {
    data[i] ^= data[i % 8];
  }
  data.reverse();

  const plaintext = concat(ARGUS_HEADER, data, HIGH_RAND);
  const ciphertext = Crypto.aes({
    op: "encrypt",
    mode: "cbc",
    key: Crypto.md5(SIGN_KEY.slice(0, 16)),
    iv: Crypto.md5(SIGN_KEY.slice(16)),
    data: plaintext,
  });
  return Bytes.toBase64(concat(LOW_RAND, ciphertext));
}

function ladon(timestamp) {
  const random = Crypto.randomBytes(4);
  const plaintext = utf8(`${timestamp}-${LICENSE_ID}-${AID}`);
  const key = utf8(md5Hex(concat(random, utf8(AID))));
  const encrypted = Crypto.speck(key, plaintext);
  return Bytes.toBase64(concat(random, encrypted));
}

// 簽名針對 URL 的查詢串與請求體字節（gzip 之後）。
function signHeaders(url, body) {
  const query = url.slice(url.indexOf("?") + 1);
  const hasBody = body != null && body.length > 0;
  const stub = hasBody ? md5Hex(body) : "";
  const now = Date.now();
  const timestamp = Math.floor(now / 1000);
  const headers = {
    "x-argus": argus(query, stub, timestamp),
    "x-ladon": ladon(timestamp),
    "x-khronos": String(timestamp),
    "x-ss-req-ticket": String(now),
  };
  if (hasBody) headers["X-SS-STUB"] = stub;
  return headers;
}

// ── V5 請求簽名（x-medusa / x-helios / x-khronos，app 7.4.5.32）─────────────
//
// 增強分支 2026-12-17 真機抓包 + 服務端 oracle 驗證的離線簽名器，密碼學
// 佈局保真移植（f13 常量表來自 libmetasec_ml.so @0xA6A60/@0xA6A80 的
// gate==12 分支；x-medusa 的流密碼、x-helios 的 64 位旋轉雜湊、864 字節
// protobuf 模板均按上游字節級複製）。x-medusa/x-helios/x-khronos 三頭即
// 可通過 GET reader/* 與 POST crypt/registerkey。

function createSignerV5() {
  const sb = utf8;
  const h2b = Bytes.fromHex;
  const b2h = Bytes.toHex;
  const cat = concat;
  const md5b = (d) => h2b(md5Hex(typeof d === "string" ? sb(d) : d));
  const sm3b = (d) => Crypto.sm3(typeof d === "string" ? sb(d) : d);
  const le32 = (v) =>
    new Uint8Array([v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255]);
  const rnd = Crypto.randomBytes;
  // 上游 ru32 為小端組裝（b[0] | b[1]<<8 | …）：nonce 的字節序直接決定
  // seedHash/seed 與幀尾 (nonce>>>16, nonce>>>24) 兩字節，不能用大端。
  const ru32 = () => {
    const b = Crypto.randomBytes(4);
    return (b[0] | (b[1] << 8) | (b[2] << 16) | (b[3] << 24)) >>> 0;
  };
  const b64 = Bytes.toBase64;
  // 簽名輸入與請求 URL 必須是同一字符串：V5 棧用自己的分量編碼——僅字母
  // 數字與 -_.!~*'() 直出，其餘轉大寫十六進制 %XX（空格 → %20，不轉 +，
  // 與 x-argus 棧的 URLSearchParams 風格不同；十六進制的字面大小寫也參
  // 與 sm3 輸入，必須照抄）。
  const encodeComponentV5 = (value) => {
    const raw = sb(value);
    const unreserved = "-_.!~*'()";
    let out = "";
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (
        (c >= 0x41 && c <= 0x5a) ||
        (c >= 0x61 && c <= 0x7a) ||
        (c >= 0x30 && c <= 0x39)
      ) {
        out += String.fromCharCode(c);
      } else if (unreserved.indexOf(String.fromCharCode(c)) >= 0) {
        out += String.fromCharCode(c);
      } else {
        out += "%" + c.toString(16).toUpperCase().padStart(2, "0");
      }
    }
    return out;
  };
  const encodeQueryV5 = (pairs) =>
    pairs
      .map((p) => encodeComponentV5(p[0]) + "=" + encodeComponentV5(p[1]))
      .join("&");

  // ---- f13 常量与算法（gate==12 分支）----
  const F13_SEED = 0x9d4a97c2;
  const F13_INITIAL = [
    0x7aba4fc8, 0x67166507, 0x6403fa00, 0x340f512f, 0x3aab4d10, 0xb31d643a,
    0xab4fabed, 0x804b3850,
  ];
  const F13_HT = [
    0xebb64faf, 0x7aadcc2, 0xcf3187bf, 0xe01138ff, 0x6d0bfcff, 0x5a30a3be,
    0xb41ad638, 0x34180eb8, 0xf233eb6f, 0xb1a584cc, 0xccc30dc7, 0x47d1db51,
    0xd55653de, 0x70a84fa1, 0x57473c12, 0xf76f0288, 0x2c077f0a, 0xda0dcad0,
    0xfbb86f6c, 0xfdc4cf00, 0x688a020d, 0xe676c6a6, 0x8cd6338b, 0x1a3c8d0e,
    0xcce8b06b, 0x6ad0ed0b, 0xa0522717, 0xdc71ac83, 0x2285db71, 0xd5b4dda6,
    0x736f8650, 0x6560306c, 0x617ce2a6, 0xe423417e, 0xa40e143, 0x544e4032,
    0x88dffb2a, 0x716c1ae0, 0x4c467a88, 0x5b23bb3, 0xe1d0b866, 0xbaa3dcb8,
    0xae3374d3, 0xc3381a50, 0x1702f75b, 0xfe6da368, 0xf0b4cf48, 0x4e0ffbb8,
    0x72aad10d, 0x26c53a3d, 0xf2bce0f6, 0xb4557581, 0x4a257fdd, 0x8c3182a2,
    0xab0b3b86, 0x3d5dfb14, 0x4f103634, 0xd37b52d7, 0x444eff16, 0xeb0a33d1,
    0x6ca86f6e, 0x284ba7, 0x8387cfa, 0x5fb37586,
  ];
  const rotr32 = (x, n) => {
    n &= 31;
    x >>>= 0;
    return n ? ((x >>> n) | (x << (32 - n))) >>> 0 : x;
  };
  const rotl32 = (x, n) => {
    n &= 31;
    x >>>= 0;
    return n ? ((x << n) | (x >>> (32 - n))) >>> 0 : x;
  };
  const rbe32 = (b, o) =>
    ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  const wbe32 = (b, o, v) => {
    b[o] = (v >>> 24) & 255;
    b[o + 1] = (v >>> 16) & 255;
    b[o + 2] = (v >>> 8) & 255;
    b[o + 3] = v & 255;
  };
  function sumMd5b(data) {
    let check = 0x20220420;
    for (let i = 0; i < 12 && i < data.length; i++) {
      const byte = data[i];
      const shift = (i & 1) === 0 ? 3 : 5;
      const temp = ((check >>> shift) ^ check) >>> 0;
      if ((i & 1) === 0) check = (byte ^ ((check << 7) >>> 0)) >>> 0;
      else check = ~(byte | ((check << 11) >>> 0)) >>> 0;
      check = (check ^ temp) >>> 0;
    }
    return (check | 4) ^ 0x01000000;
  }
  function hashF13V5(qh, bm, ts) {
    ts = ts >>> 0;
    const count = (F13_SEED + ts) >>> 0;
    const table = new Array(64);
    for (let i = 0; i < 64; i++) table[i] = rotr32(F13_HT[i], (count + 1) & 255);
    const shift = (count + 2) & 7;
    const pads = [0xfa, 0x45, 0x61, 0xd7];
    const pad = new Uint8Array(4);
    for (let i = 0; i < 4; i++) pad[i] = ((pads[i] | (pads[i] << 8)) >>> shift) & 0xff;
    const data = cat(
      qh,
      bm,
      le32(ts),
      pad,
      new Uint8Array([0, 0, 0, 0, 0, 0, 1, 0xa0]),
    );
    const words = new Array(128);
    for (let i = 0; i < 16; i++) words[i] = rbe32(data, i * 4);
    for (let i = 0; i < 112; i++) {
      const x = words[i + 1];
      const y = words[i + 14];
      words[i + 16] =
        (words[i] +
          words[i + 9] +
          (rotl32(x, 14) ^ rotl32(x, 25) ^ (x >>> 3)) +
          (rotl32(y, 13) ^ rotl32(y, 15) ^ (y >>> 10))) >>>
        0;
    }
    const ini = new Array(8);
    for (let i = 0; i < 8; i++) ini[i] = rotr32(F13_INITIAL[i], count & 31);
    let state = ini.slice();
    for (let i = 0; i < 96; i++) {
      const base = (F13_SEED + i) >>> 0;
      const n1 = (((state[4] ^ state[0]) & state[1]) ^ state[4]) >>> 0;
      const x = state[1];
      const n2 = (rotl32(x, 26) ^ rotl32(x, 21) ^ rotl32(x, 7)) >>> 0;
      const n4 =
        (words[base & 127] + n1 + n2 + table[base & 63] + state[6]) >>> 0;
      const y = state[3];
      const n5 = (rotl32(y, 30) ^ rotl32(y, 19) ^ rotl32(y, 10)) >>> 0;
      const n6 = (y & state[5]) | ((y | state[5]) & state[2]);
      const old = state[7];
      state = [
        state[7],
        state[0],
        state[1],
        state[2],
        state[3],
        state[4],
        state[5],
        state[6],
      ];
      state[7] = (n5 + n6 + n4) >>> 0;
      state[0] = (old + n4) >>> 0;
    }
    const expanded = new Uint8Array(32);
    for (let i = 0; i < 8; i++)
      wbe32(expanded, i * 4, (state[i] + ini[i]) >>> 0);
    const folded = new Uint8Array(16);
    for (let i = 0; i < 16; i++) folded[i] = expanded[i] ^ expanded[i + 16];
    const tail = sumMd5b(folded) | 0x20;
    return cat(folded, le32(tail));
  }
  function getIV(initial, data) {
    let v = initial >>> 0;
    for (let i = 0; i < data.length; i++) {
      const by = data[i];
      if ((i & 1) === 0)
        v = ((v >>> 4) ^ v ^ ((v << 6) >>> 0) ^ by) >>> 0;
      else v = ~(((v >>> 7) ^ v ^ ((by | ((v << 12) >>> 0)) >>> 0)) >>> 0) >>> 0;
    }
    return v >>> 0;
  }
  function branchIV(qh, bm, ts) {
    let s = getIV(0x20230928, qh);
    s = getIV(s, bm);
    return getIV(s, le32(ts >>> 0));
  }

  // ---- x-medusa 加密（m[24] = bits[31] 完整字节口径）----
  const MEDUSA_SIGN_KEY = h2b(
    "abd3c178a46d39ad4fb312d3d23941c3447c28b7a74153a038708f7aa92f9575",
  );
  const MAGIC16 = h2b("2d4b4fca49750d433fb5ae2c226dcc56");
  const PREFIX5 = new Uint8Array([5, 0, 0, 0]);
  const WIRE = [6, 5, 3, 4, 2, 7, 1, 0];
  const COMPACT = [1, 7, 3, 6, 2, 0, 4, 5];
  const AES_INITIAL = [0xbbb5de72, 0xd4638d5b, 0x92a5f73b, 0x89f8a1c9];
  const AES_CON = [
    [2, 0, 3, 1],
    [1, 3, 2, 0],
    [3, 2, 1, 0],
    [2, 3, 1, 0],
  ];
  const AES_ORDER = [
    [0, 9, 14, 15, 4, 13, 2, 7, 8, 1, 6, 3, 12, 5, 10, 11],
    [0, 9, 14, 11, 4, 13, 2, 3, 8, 1, 6, 15, 12, 5, 10, 7],
    [0, 9, 14, 3, 4, 13, 2, 15, 8, 1, 6, 11, 12, 5, 10, 7],
    [0, 9, 14, 15, 4, 13, 2, 3, 8, 1, 6, 11, 12, 5, 10, 7],
  ];
  const SBOX = h2b(
    "53290fe9e51f316f90f74a7e034d367784ab49237cd0135cdc632c322fd3be0e2624a417ecd9151a7ff64f60730a87f9445ec6ada2f865d22b696c4188f24c0df37b75510b939f6bc2fe6883e68bc8c722181ba0bdb08c9871b50c9a16b46eea8eed20ba4b8a14e0fcf1468dbbef05a93e5a9d7dcf06898635c1fd99f5de287a80c594daaab19b6279fbd75070cb52eb2555c456e39e7839853874e2f0013ac0b64742d8ca10e4b79c955de8b843ce4ed464a6a72ed508091c92e7b3eedd1e1dd12afac321618fa3d65f9167c982f43d66a53c6a1997585b346dbf9672ff37cdbc073b2dae11453304df00815476b2a13fccdb30b957a8acafe127400248591238922563e36406d37a24100b7902a028044e218453c2a399199c9d13dc40c55ba67e502273850ebdc1a2e2188b8f2d9e3cb909b8c46a2a9f4a6dd93007eafa65b7b3a881aa908cc74f0ad76bbbb58617c37012ca05a469fd44e62eecf1e4272ce860c0ae5eadf99b20d8f0234174006f3f110d7657d01645d4eff8f71471cbfe1cb2f52648727bf3c9de55153e031b4d61757db63dbf7782eeafe9018a8891362fb14759ac32bab03b349aeb5a377c5156be4c8dfbe13a684bda39cf836697c894545fe0f2491acea9fc6252f4ff1e0fe72bd2df6e67a7f635e5bcc6d1a5dd951d89960887a18eb40c785cdb1f80ed42299333ab98cdd67f316cd54346585dccd759fb722789b08807cc0fda293f7e5e1819bb0353517020b31d3d00374952bea2c421e862040a9ec892a05b266b7a0d0cc316f483b81af39715657ffe32ad8de0c13077646035236ee5363e5f900e9a7cf850a81cd9960b6df73317226f99eaa6fff15cec34acb98246639b918ab2851466a7cdfc4ad1b52c2ae95a58d3734e47ddd5b7560193f644ef9c408b7dee39b4d6aabf4de761e3252d4c7ba3843187745d55e6a5db05d42b45caed43c0c5d0b64bfa9d94a4a9d8f2f0e1a108dcfd288fd2bc1fc7bd675412138169cb09249875ba3b68cfb11180afae104fc9789571c6dfce02413886796ae21e3c488cc21b9f423a066c2eabf98e2fdeeb5776e4f5d09a515ba58cbbab3e37b09fd4f6d9244df80512e84cd7956be301cf64f1429d58577cc241f3a2c655144f81aaf95a4e108da894b38970561ae9002619fbbac91fa922ed202bfc62cb08e0de2a7f3631435f8b47c8a3c563b4db4071ce74c46da6fa696a9e282d1e825d663b93bfd56c48dce1884bb10fccea063929f746443fd830a4232e53da21a1f2d1bdfebc3a02c10a1b8ad31d04fd616590d272ac737e98eb33af60528716bee78ec0ee8699031177277d9cff32542c67caf5f44591681335ae0e178f3409a7803db83892dde5b9b7f0c750e24aef077badd678a09b850b84ec1597e4963cb5e675df1c0d6fb618496ecd76c35c798325590c2fb27a5e",
  );
  const SIGK = MEDUSA_SIGN_KEY;
  const KEY_AES = md5b(SIGK.subarray(0, 16));
  const IV_AES = md5b(SIGK.subarray(16));
  const dbl8 = (v) => (((v << 1) & 0xff) ^ (v & 0x80 ? 0x1b : 0)) & 0xff;
  const rol8 = (v, n) => {
    n &= 7;
    return n ? ((v << n) | (v >> (8 - n))) & 0xff : v & 0xff;
  };
  class Aes74532 {
    constructor(key, ts) {
      const w = ts & 3;
      this.sbox = SBOX.subarray(w * 256, w * 256 + 256);
      this.con = AES_CON[w];
      this.order = AES_ORDER[w];
      const ini = AES_INITIAL[w];
      const exp = new Uint8Array(48);
      const ib = le32(ini);
      for (let o = 0; o < 4; o++) exp.set(ib, o * 4);
      for (let i = 0; i < 16; i++) exp[i] ^= key[i];
      let rot = 8;
      for (let i = 4; i < 12; i++) {
        const at = 4 * (i - 1);
        let a = exp[at],
          b = exp[at + 1],
          c = exp[at + 2],
          d = exp[at + 3];
        if ((i & 3) === 0) {
          const mixed = ((ini >>> (rot & 24)) ^ this.sbox[b]) & 0xff;
          b = this.sbox[c];
          c = this.sbox[d];
          d = this.sbox[a];
          a = mixed;
        }
        rot = (rot + 2) >>> 0;
        exp[at + 4] = a ^ exp[at - 12];
        exp[at + 5] = b ^ exp[at - 11];
        exp[at + 6] = c ^ exp[at - 10];
        exp[at + 7] = d ^ exp[at - 9];
      }
      this.keys = [];
      for (let i = 0; i < 12; i++) this.keys.push(exp.subarray(i * 4, i * 4 + 4));
    }
    addcon(rows, start) {
      for (let r = 0; r < 4; r++)
        for (let c = 0; c < 4; c++) rows[r][c] ^= this.keys[start + r][this.con[c]];
    }
    block(value) {
      const rows = [];
      for (let r = 0; r < 4; r++)
        rows.push([value[r * 4], value[r * 4 + 1], value[r * 4 + 2], value[r * 4 + 3]]);
      this.addcon(rows, 0);
      for (const rndNum of [1, 2]) {
        for (let r = 0; r < 4; r++)
          for (let c = 0; c < 4; c++) rows[r][c] = this.sbox[rows[r][c]];
        const prev = rows.map((r) => r.slice());
        for (let r = 0; r < 4; r++) rows[r] = prev[this.con[r]].slice();
        const flat = [];
        for (let i = 0; i < 16; i++) flat.push(rows[(i / 4) | 0][i % 4]);
        for (let i = 0; i < 16; i++) rows[(i / 4) | 0][i % 4] = flat[this.order[i]];
        if (rndNum === 1) {
          for (let r = 0; r < 4; r++) {
            const p = rows[r].slice();
            rows[r] = [0, 1, 2, 3].map((c) => p[this.con[c]]);
          }
          for (let c = 0; c < 4; c++) {
            const s = rows[0][c] ^ rows[1][c] ^ rows[2][c] ^ rows[3][c];
            const f0 = rows[0][c];
            rows[0][c] ^= s ^ dbl8(rows[0][c] ^ rows[1][c]);
            rows[1][c] ^= s ^ dbl8(rows[1][c] ^ rows[2][c]);
            rows[2][c] ^= s ^ dbl8(rows[2][c] ^ rows[3][c]);
            rows[3][c] ^= s ^ dbl8(rows[3][c] ^ f0);
          }
        }
        this.addcon(rows, rndNum * 4);
      }
      const out = new Uint8Array(16);
      for (let r = 0; r < 4; r++)
        for (let c = 0; c < 4; c++) out[r * 4 + c] = rows[r][c] ^ this.keys[4 + r][c];
      return out;
    }
  }
  function fwdByte(value, d0, d1) {
    let m = (rol8(value, 4) + d0) & 0xff;
    m = ((~m & 0xff) ^ d1) & 0xff;
    m = (rol8(m, 3) + d1) & 0xff;
    m = (m ^ d0) & 0xff;
    return ~m & 0xff;
  }
  function xmxor(data, key) {
    const n = data.length;
    const e = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const at = (i * 4) & 28;
      e[n - 1 - i] = fwdByte(data[i], key[at], key[at + 1]);
    }
    const last = e[n - 1] ^ e[n - 2];
    const first = e[0];
    e[0] = (~last & 0xff) + first & 0xff;
    e[1] = (e[0] ^ e[n - 1] ^ 0xfe) + e[1] & 0xff;
    e[2] = (e[2] + (((last - first) & 0xff) ^ rol8(e[1], 3) ^ 2)) & 0xff;
    for (let i = 0; i < n - 4; i++) {
      const t = (rol8(e[i + 2], 3) ^ e[i + 1] ^ ((i + 3) & 0xff)) & 0xff;
      e[i + 3] = (~t & 0xff) + e[i + 3] & 0xff;
    }
    e[n - 1] ^= e[n - 2];
    let total = 0;
    for (let i = 1; i < n; i++) total = (total + e[i]) & 0xff;
    e[0] = ((e[0] ^ e[1]) + total) & 0xff;
    return e;
  }
  function seedBytes(nonce) {
    const high = (nonce >>> 16) & 0xff;
    const sw =
      (((high << 11) | ((nonce >>> 24) & 0xff)) ^ (high >>> 5) ^ high) >>> 0;
    return le32(~sw >>> 0);
  }
  function encrypt(message, opts) {
    const ts = opts.ts >>> 0;
    const nonce = opts.nonce >>> 0;
    const flags = opts.flags || new Uint8Array(8);
    const seedHash = sm3b(cat(SIGK, le32(nonce), SIGK));
    const seed = seedBytes(nonce);
    const xm = xmxor(message, seedHash);
    const tr = cat(flags, xm);
    tr.reverse();
    for (let i = 0; i < tr.length; i++) tr[i] ^= seed[3 - (i & 3)];
    const src = cat(
      opts.head9,
      tr,
      new Uint8Array([(nonce >>> 16) & 0xff, (nonce >>> 24) & 0xff]),
    );
    const plain = new Uint8Array(31);
    for (let idx = 0; idx < 31; idx++) {
      let v = 0;
      for (let p = 0; p < 8; p++) v |= ((src[idx * 8 + p] >> WIRE[p]) & 1) << COMPACT[p];
      plain[idx] = v;
    }
    const pl32 = cat(plain, new Uint8Array([1]));
    const v = new Aes74532(KEY_AES, ts);
    const head = new Uint8Array(16);
    for (let j = 0; j < 16; j++) head[j] = pl32[j] ^ IV_AES[j];
    const first = v.block(head);
    const tail = new Uint8Array(16);
    for (let j = 0; j < 16; j++) tail[j] = pl32[16 + j] ^ first[j];
    const second = v.block(tail);
    const bits = cat(first, second);
    const out = src.slice();
    for (let idx = 0; idx < 31; idx++) {
      for (let p = 0; p < 8; p++) {
        const at = idx * 8 + p;
        const bit = (bits[idx] >>> COMPACT[p]) & 1;
        out[at] = (out[at] & ~(1 << WIRE[p])) | (bit << WIRE[p]) & 0xff;
      }
    }
    const base = cat(PREFIX5, MAGIC16);
    const tsb = le32(ts);
    const prefix = new Uint8Array(20);
    for (let i = 0; i < 20; i++) prefix[i] = base[i] ^ tsb[i & 3];
    return cat(
      prefix,
      new Uint8Array([nonce & 0xff, (nonce >>> 8) & 0xff, 0, 1]),
      new Uint8Array([bits[31] & 0xff]),
      out,
    );
  }

  // ---- x-helios（64 位旋轉雜湊）----
  const M64 = (1n << 64n) - 1n;
  const rotr64 = (v, n) => {
    n %= 64n;
    return ((v >> n) | (v << (64n - n))) & M64;
  };
  const rdc64 = (b, o) => {
    let v = 0n;
    for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[o + i]);
    return v;
  };
  const wrc64 = (v, b, o) => {
    for (let i = 0; i < 8; i++) b[o + i] = Number((v >> BigInt(8 * i)) & 0xffn);
  };
  function expandHT(h) {
    const ht = new Uint8Array(288);
    for (let i = 0; i < 32; i++) ht[i] = h.charCodeAt(i) & 0xff;
    let b0 = rdc64(ht, 0),
      b8 = rdc64(ht, 8);
    const t = [rdc64(ht, 0), rdc64(ht, 8), rdc64(ht, 16), rdc64(ht, 24)];
    t.shift();
    t.shift();
    for (let i = 0; i < 0x22; i++) {
      let x8 = rotr64(b8, 8n);
      x8 = (x8 + b0) & M64;
      x8 ^= BigInt(i);
      t.push(x8);
      x8 = (x8 ^ rotr64(b0, 61n)) & M64;
      wrc64(x8, ht, (i + 1) * 8);
      b0 = x8;
      b8 = t[0];
      t.shift();
    }
    return ht;
  }
  function encB(ht, blk, off) {
    let d0 = rdc64(blk, off),
      d1 = rdc64(blk, off + 8);
    for (let i = 0; i < 0x22; i++) {
      const h = rdc64(ht, i * 8);
      d1 = (h ^ ((d0 + rotr64(d1, 8n)) & M64)) & M64;
      d0 = (d1 ^ rotr64(d0, 61n)) & M64;
    }
    const out = new Uint8Array(16);
    wrc64(d0, out, 0);
    wrc64(d1, out, 8);
    return out;
  }
  function rawH(h, data) {
    const size = data.length;
    const padTo = size + (16 - (size % 16 || 16));
    const ns = padTo <= size ? size + 16 : padTo;
    const pad = ns - size;
    const buf = new Uint8Array(ns);
    buf.fill(pad);
    buf.set(data, 0);
    const ht = expandHT(h);
    const out = new Uint8Array(ns);
    for (let i = 0; i < ns / 16; i++) out.set(encB(ht, buf, i * 16), i * 16);
    return out;
  }
  function helios(kh) {
    const r = rnd(4);
    const mh = md5Hex(cat(r, sb("1967")));
    const d = sb(String(kh) + "-1394812046-1967");
    return b64(cat(r, rawH(mh, d)));
  }

  // ---- 7.4.5.32 模板消息（864B，真機 gate==12 幀）----
  // 可變字段：f5=device_id、f6=install_id、f12=zigzag(ts)、f17=zigzag(ts)、
  // f13、f14；其餘按模板字節複製。
  const TPL = h2b(
    "0a102d4b4fca49750d433fb5ae2c226dcc56100a1892c2b2a9052204313936372a1032323435363730323032383031333533320a313339343831323034363a08372e342e352e333242147630342e31302e30332d6d6c2d616e64726f696448808cd04052080000000000000000608a9799b20d6a1413453ebdb6561396782a10ecd77ec583e6b30e6f72068647b784339d7a0f088e03100218bee15428f8f1c5aa0d8201194175593357655467786a334a7868584f567966436b5871315988018a9799b20da201046e6f6e65a801e205ba01f50208c602108a80b4fb0a188c80b4fb0a32137630342e31302e30332e30342d627567666978389e284209343937383631383761629002080210041a04313936372210323234353637303230323830313335332a194175593357655467786a334a7868584f567966436b587131593208216e6f7065726d2138efc06c40efc06c480450efc06c5a08216e6f7473657421620f417369612f5368616e676861692c386a057a685f434e70108501bf3260438d012ff2c64295018ca02e419d0100e4733da501bf32e043ad012ff24643b201023133b80116c00118c801e0e7828cd068d001aca9c894d068d801fa87a1deca68e001f6a0dc94d068e80102f2010a32333034395241443843fa01055265646d698202066d6172626c658a02066d6172626c659202066d6172626c659a02065869616f6d69a2020471636f6db0023ec002eea6c894d0686a007208372e342e352e333278fe128801cc259001a291fcad0c98018a8c99b20da001a29183aec41bb001dc8aad9103c20193027b22636d72223a31363737373231362c22636d7232223a31363737373231362c22756e5f68223a313930383632353331322c2276706e223a302c22737473223a363336332c226b64223a302c22666b64223a343038313534363234332c227064223a323132333136393435332c226c70223a22327c3532303833303931333139317c3532303935333132393130367c323034333337363330343837397c343738313133323936363038222c22666c223a22307c307c323136393034373036317c3335323836343634317c333234343430343334367c3330323635393336337c333936303535393537327c307c307c313437333833323432222c2264796e223a22222c22646f223a302c22746b223a747275657d",
  );
  function parsePb(m) {
    const out = [];
    let o = 0;
    const rv = () => {
      let v = 0,
        s = 0,
        b;
      do {
        b = m[o++];
        v += (b & 0x7f) * Math.pow(2, s);
        s += 7;
      } while (b & 0x80);
      return v;
    };
    while (o < m.length) {
      const st = o;
      const k = rv();
      const f = Math.floor(k / 8);
      const w = k & 7;
      if (w === 0) {
        const vs = o;
        const v = rv();
        out.push({ f, w, st, vs, ve: o, v });
      } else if (w === 2) {
        const ln = rv();
        const vs = o;
        out.push({ f, w, st, vs, ve: o + ln, len: ln });
        o += ln;
      } else if (w === 5) {
        out.push({ f, w, st, vs: o, ve: o + 4 });
        o += 4;
      } else if (w === 1) {
        out.push({ f, w, st, vs: o, ve: o + 8 });
        o += 8;
      } else break;
    }
    return out;
  }
  const pvar = (v) => {
    const a = [];
    do {
      let b = v % 128;
      v = Math.floor(v / 128);
      if (v) b |= 0x80;
      a.push(b);
    } while (v);
    return new Uint8Array(a);
  };
  const pvarField = (f, v) => cat(pvar((f << 3) | 0), pvar(v));
  const pbytesField = (f, b) => cat(pvar((f << 3) | 2), pvar(b.length), b);
  const pstrField = (f, s) => pbytesField(f, sb(s));
  const PB_FIELDS = parsePb(TPL);
  function buildMessage(deviceId, ts, f13, f14) {
    const parts = [];
    for (let i = 0; i < PB_FIELDS.length; i++) {
      const x = PB_FIELDS[i];
      if (x.f === 5) parts.push(pstrField(5, deviceId));
      else if (x.f === 12 || x.f === 17) parts.push(pvarField(x.f, ts * 2));
      else if (x.f === 13) parts.push(pbytesField(13, f13));
      else if (x.f === 14) parts.push(pbytesField(14, f14));
      else parts.push(TPL.subarray(x.st, x.ve));
    }
    return cat.apply(null, parts);
  }

  // ---- 對外：signRequest（GET/POST 通用）----
  // 重試 _rticket 直到 gate==12（分支值是 ts 的函數，秒內重試即命中），
  // 上限 12000 次防死循環。簽名輸出的 query 即請求 URL 的查詢串。
  function signRequest(path, pairs, nowMillis, deviceId, installId, body) {
    const bodyBytes =
      body == null
        ? null
        : typeof body === "string"
          ? sb(body)
          : body instanceof Uint8Array
            ? body
            : new Uint8Array(body);
    const bm = bodyBytes ? md5b(bodyBytes) : new Uint8Array(16);
    const nowMs = Math.floor(Number(nowMillis));
    let ts = 0,
      ticket = 0,
      query = "",
      qh = null;
    for (let k = 0; k < 12000; k++) {
      ticket = nowMs + k;
      ts = Math.floor(ticket / 1000) >>> 0;
      const ps = [];
      for (let i = 0; i < pairs.length; i++) {
        const p = pairs[i];
        if (p[0] === "ts" || p[0] === "_rticket") continue;
        ps.push([p[0], p[1]]);
      }
      ps.push(["_rticket", String(ticket)]);
      query = encodeQueryV5(ps);
      qh = sm3b(query);
      if ((branchIV(qh, bm, ts) & 15) === 12) break;
      if (k === 11999) {
        throw new Error("x-medusa v5: 未找到 gate==12 的 _rticket");
      }
    }
    const f14 = qh.subarray(0, 6);
    const f13 = hashF13V5(qh, bm, ts);
    const msg = buildMessage(String(deviceId), ts, f13, f14);
    const entropy = rnd(4);
    const check =
      (0x18000001 | ((f14[0] & 63) << 14) | ((f13[0] & 63) << 8)) >>> 0;
    const head9 = cat(new Uint8Array([0x99]), entropy, le32(check));
    const frame = encrypt(msg, {
      ts,
      nonce: ru32(),
      head9,
      flags: new Uint8Array(8),
    });
    const headers = {
      Accept: "application/json; charset=utf-8,application/x-protobuf",
      "x-xs-from-web": "0",
      "x-ss-req-ticket": String(ticket),
      "x-tt-request-tag": "t=0;n=0",
      "sdk-version": "2",
      "passport-sdk-version": "50561",
      "x-vc-bdturing-sdk-version": "3.7.2.cn",
      "x-khronos": String(ts),
      "x-helios": helios(ts),
      "x-medusa": b64(frame),
      "x-tt-dt": "",
    };
    if (bodyBytes) {
      headers["Content-Type"] = "application/json; charset=UTF-8";
      headers["x-ss-stub"] = b2h(bm).toUpperCase();
    }
    return { query, headers, khronos: ts, ticket, path };
  }

  return { signRequest };
}

const signerV5 = createSignerV5();

// ── 設備註冊體（7.4.5.32 註冊流）─────────────────────────────────────────

// 註冊身份：畫像 + cdid/openudid。註冊體、註冊查詢串與後續 V5 請求共用，
// 服務端據此把三者視為同一台設備。
function generateRegisterIdentity() {
  return {
    profile: { ...randomItem(APP_V5_PROFILES) },
    cdid: uuid(),
    openudid: randomHex(16),
    clientudid: uuid(),
    rom: `MIUI-${randomString(13)}`,
    romVersion: randomString(2),
  };
}

function registerBody(identity) {
  const profile = identity.profile;
  const mac = Array.from(
    Crypto.randomBytes(6),
    (b) => b.toString(16).toUpperCase().padStart(2, "0"),
  ).join(":");
  return {
    magic_tag: "ss_app_log",
    header: {
      display_name: "番茄小说",
      update_version_code: profile.versionCode,
      manifest_version_code: profile.versionCode,
      aid: 1967,
      channel: profile.channel,
      package: "com.dragon.read",
      app_version: APP_V5_VERSION_NAME,
      version_code: profile.versionCode,
      sdk_version: "v04.04.05-ov-android",
      sdk_target_version: Number(profile.osApi),
      os: "Android",
      os_version: profile.osVersion,
      os_api: profile.osApi,
      device_model: profile.model,
      device_brand: profile.brand,
      device_manufacturer: "Xiaomi",
      device_category: "phone",
      cpu_abi: "arm64-v8a",
      release_build: uuid(),
      density_dpi: profile.dpi,
      display_density: "mdpi",
      resolution: profile.resolution.replace("*", "x"),
      language: "zh",
      mac,
      timezone: 8,
      access: "wifi",
      not_request_sender: 0,
      carrier: "CHINA MOBILE",
      mcc_mnc: "46007",
      rom: identity.rom,
      rom_version: identity.romVersion,
      sig_hash: md5Hex(uuid()),
      openudid: identity.openudid,
      clientudid: identity.clientudid,
      sim_serial_number: [],
      region: "CN",
      tz_name: "Asia/Shanghai",
      tz_offset: 28800,
      sim_region: "cn",
    },
    _gen_time: Date.now(),
  };
}

// 註冊查詢串：cdid/openudid/版本組與註冊體一致，按上游口徑字典序。
function registerDeviceQuery(identity) {
  const profile = identity.profile;
  return [
    ["tt_data", "a"],
    ["os_api", profile.osApi],
    ["device_type", profile.model],
    ["ssmix", "a"],
    ["manifest_version_code", profile.versionCode],
    ["dpi", profile.dpi],
    ["version_name", APP_V5_VERSION_NAME],
    ["ts", String(Math.floor(Date.now() / 1000))],
    ["cpu_support64", "true"],
    ["app_type", "normal"],
    ["appTheme", "light"],
    ["ac", "wifi"],
    ["host_abi", "arm64-v8a"],
    ["update_version_code", profile.versionCode],
    ["channel", profile.channel],
    ["_rticket", String(Date.now())],
    ["device_platform", "android"],
    ["version_code", profile.versionCode],
    ["cdid", identity.cdid],
    ["os", "android"],
    ["is_android_pad", "0"],
    ["openudid", identity.openudid],
    ["package", "com.dragon.read"],
    ["resolution", profile.resolution],
    ["os_version", profile.osVersion],
    ["language", "zh"],
    ["device_brand", profile.brand],
    ["need_personal_recommend", "1"],
    ["aid", "1967"],
    ["minor_status", "0"],
    ["app_name", "novel"],
    ["mcc_mnc", "46007"],
  ]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(
      ([k, v]) =>
        `${encodeURIComponent(k)}=${encodeURIComponent(v).replace(/%20/g, "+")}`,
    )
    .join("&");
}

// ttencrypt：設備註冊體的加密層。
function ttEncrypt(data) {
  const random = Crypto.randomBytes(32);
  const digest = Crypto.sha512(concat(Crypto.sha512(random), TT_FIXED_STRING));
  const compressed = Compression.gzip(data);
  const hashed = concat(Crypto.sha512(compressed), compressed);
  const encrypted = Crypto.aes({
    op: "encrypt",
    mode: "cbc",
    key: digest.slice(0, 16),
    iv: digest.slice(16, 32),
    data: hashed,
  });
  return concat(new Uint8Array([116, 99, 5, 16, 0, 0]), random, encrypted);
}

// device_id 十進制 → 16 字節大端 → 整體反轉（小端）。V5 棧的密鑰註冊
// 用完整 16 字節佈局（初始註冊與續期同形態）。
function deviceIdBytesLE(deviceId, take) {
  const bytes = new Uint8Array(16);
  let id = BigInt(deviceId);
  for (let i = 15; i >= 0; i--) {
    bytes[i] = Number(id & 0xffn);
    id >>= 8n;
  }
  bytes.reverse();
  return bytes.slice(0, take);
}

// ── 設備會話（storage 持久化 + 空體恢復）────────────────────────────────

// 唯一的模塊級可變狀態：剛換過設備且此後還沒有任何業務響應非空過。
// 空體是「設備被服端作廢」的唯一信號（無錯誤碼可判），但「閘道整體
// 拒絕」（出口 IP 被限、接口故障、代理攔截）症狀相同、正確動作相反：
// 前者換設備立刻恢復，後者換了也白換。區分兩者的唯一證據是「新設備
// 是否也被空體」——這個實驗跨操作，載體就得跨操作存活。所以是會話
// 級運行時守衛而非持久數據（feed 重載即重置，新會話允許再試一次），
// 不進 storage；同一 feed 的操作在 realm 鎖下串行執行，無並發問題。
// 上游實測作廢不按閒置時間發生，故不設時間窗，只認「兩次替換之間有
// 一次非空響應」。與 fanqie.js 的風控攔截會話鎖同一模式。
let deviceUnverified = false;

// 持久狀態的事實來源就是 storage：每次按需讀取，不做模塊內緩存——一次
// 橋接調用比維護緩存一致性的代價低。
function currentDevice() {
  const stored = storage.get("device");
  if (!stored?.device_id || !stored.install_id) return null;
  // 7.4.5.32 棧的 V5 請求需要 cdid/openudid/畫像/klink_egdi（註冊流的
  // 一部分）。6.x 舊記錄缺這些字段，直接作廢重註冊（與增強分支 load()
  // 清理舊設備的口徑一致）。
  if (
    !stored.cdid ||
    !stored.openudid ||
    !stored.profile?.channel ||
    !stored.klink_egdi
  ) {
    dropDevice();
    return null;
  }
  return stored;
}

function saveDevice(device) {
  storage.set("device", device);
}

function dropDevice() {
  storage.delete("device");
  storage.delete("keyinfo");
}

function currentKeyinfo() {
  const stored = storage.get("keyinfo");
  if (!stored || !stored.key) return null;
  return { key: Bytes.fromBase64(stored.key), keyver: stored.keyver };
}

function saveKeyinfo(keyinfo) {
  storage.set("keyinfo", {
    key: Bytes.toBase64(keyinfo.key),
    keyver: keyinfo.keyver,
  });
}

function dropKeyinfo() {
  storage.delete("keyinfo");
}

function emptyResponse(response) {
  return response.status === 200 && response.body.length === 0;
}

// ── 註冊流：多步狀態機，結束後調用 launch() 回到業務首步 ──────────────────


function registerStep(launch) {
  const identity = generateRegisterIdentity();
  const request = {
    url: `${REGISTER_URL}?${registerDeviceQuery(identity)}`,
    method: "POST",
    headers: {
      "User-Agent": appV5UserAgent(identity.profile),
      "Content-Type": "application/octet-stream;tt-data=a",
      "Accept-Encoding": "gzip",
    },
    body: ttEncrypt(utf8(JSON.stringify(registerBody(identity)))),
  };
  return {
    type: "request",
    request,
    next_state: {
      pipeline: "register",
      identity,
      launch,
    },
  };
}

function activateStep(device, launch) {
  // 激活走 x-argus 棧（與書目三件套同簽名），查詢串帶設備真實畫像——
  // privilege 掛在 device_id/iid 上，版本組與註冊保持一致。
  const query = encodeQuery([
    ["device_id", device.device_id],
    ["iid", device.install_id],
    ["device_type", device.device_type],
    ["aid", AID],
    ["app_name", "novelapp"],
    ["channel", device.profile.channel],
    ["device_platform", "android"],
    ["os_version", device.profile.osVersion],
    ["version_code", device.profile.versionCode],
    ["manifest_version_code", device.profile.versionCode],
    ["update_version_code", device.profile.versionCode],
  ]);
  const url = `${READING_BASE}/user/privilege/add/v?${query}`;
  // privilege_id 超出安全整數範圍，必須手工拼接 JSON。
  const body =
    '{"add_count_daily":0,"amount":2592000,' +
    '"privilege_id":7210376203117531962,"from":8,' +
    `"unique_key":"${Date.now()}"`;
  const headers = signHeaders(url, body);
  headers["User-Agent"] = APP_USER_AGENT;
  headers["Content-Type"] = "application/json; charset=utf-8";
  return {
    type: "request",
    request: { url, method: "POST", headers, body: utf8(body) },
    next_state: { pipeline: "activate", device, launch },
  };
}

// V5 請求籤名：appV5Pairs 的查詢串 + x-medusa 三頭 + 讀寫路由頭。簽名只
// 覆蓋查詢串與體字節（不含 path），但按上游口徑仍以 /reading 前綴的完整
// path 調用簽名器；返回的 query 即請求 URL 的查詢串。
function appV5Pairs(extra, device) {
  const profile = device.profile;
  return [
    ["iid", device.install_id],
    ["device_id", device.device_id],
    ["ac", "wifi"],
    ["channel", profile.channel],
    ["aid", "1967"],
    ["app_name", "novelapp"],
    ["cdid", device.cdid],
    ["version_code", profile.versionCode],
    ["version_name", APP_V5_VERSION_NAME],
    ["device_platform", "android"],
    ["os", "android"],
    ["ssmix", "a"],
    ["device_type", profile.model],
    ["device_brand", profile.brand],
    ["language", "zh"],
    ["os_api", profile.osApi],
    ["os_version", profile.osVersion],
    ["manifest_version_code", profile.versionCode],
    ["resolution", profile.resolution],
    ["dpi", profile.dpi],
    ["update_version_code", profile.versionCode],
    ["host_abi", "arm64-v8a"],
    ["dragon_device_type", "phone"],
    ["pv_player", profile.versionCode],
    ["compliance_status", "0"],
    ["need_personal_recommend", "1"],
    ["player_so_load", "1"],
    ["is_android_pad_screen", "0"],
    ["openudid", device.openudid],
    ["rom_version", "miui_V140_V14.0.27.0.TMRCNXM"],
    ["klink_egdi", device.klink_egdi || ""],
    ["is_64_runtime", "false"],
    ["is_64_device", "true"],
    ["is_x86_device", "false"],
    ...(extra ?? []),
  ];
}

function signV5Request(apiPath, extra, body, device) {
  const bodyBytes =
    body == null ? null : typeof body === "string" ? utf8(body) : body;
  const now = Date.now();
  const signed = signerV5.signRequest(
    `/reading${apiPath}`,
    appV5Pairs(extra, device),
    now,
    String(device.device_id),
    String(device.install_id ?? ""),
    bodyBytes,
  );
  const headers = { ...signed.headers };
  headers["x-ss-dp"] = "1967";
  headers["lc"] = "101";
  headers["Cookie"] =
    `store-region=; store-region-src=; install_id=${device.install_id}; ttreq=`;
  headers["x-reading-request"] =
    `${now}-${Math.floor((now / 1000) * 997) % 2147483647}`;
  return { query: signed.query, headers, body: bodyBytes };
}

// 密鑰註冊（V5 棧，reading 主機）：body 是明文 JSON（不 gzip），簽名即
// 體字節。初始註冊與密鑰續期是同一請求（增強分支 refreshKeyinfo 同口徑）。
function registerKeyStep(device, launch) {
  const iv = utf8(randomHex(16));
  const encrypted = Crypto.aes({
    op: "encrypt",
    mode: "cbc",
    key: SHARED_KEY,
    iv,
    data: deviceIdBytesLE(device.device_id, 16),
  });
  const body = JSON.stringify({
    content: Bytes.toBase64(concat(iv, encrypted)),
    keyver: 0,
  });
  const signed = signV5Request("/crypt/registerkey", null, body, device);
  const headers = signed.headers;
  headers["User-Agent"] = appV5UserAgent(device.profile);
  return {
    type: "request",
    request: {
      url: `${READING_BASE}/crypt/registerkey?${signed.query}`,
      method: "POST",
      headers,
      body: signed.body,
    },
    next_state: { pipeline: "registerkey", device, launch },
  };
}

function readKeyinfoResponse(json) {
  const encryptedKey = json?.data?.key;
  if (!encryptedKey) {
    return FeedError.sourceUnavailable(
      `密鑰註冊失敗：響應缺少 key（code=${json?.code ?? "無"}, message=${json?.message ?? "無"}）`,
    );
  }
  const buf = Bytes.fromBase64(encryptedKey);
  const key = Crypto.aes({
    op: "decrypt",
    mode: "cbc",
    key: SHARED_KEY,
    iv: buf.slice(0, 16),
    data: buf.slice(16),
  });
  return { key, keyver: json?.data?.keyver };
}

// 註冊流的響應分派。返回 null 表示不屬於註冊流，交回業務 reducer。
function pipelineResponse(event) {
  const state = event.state;
  if (state.pipeline == null) return null;
  switch (state.pipeline) {
    case "registerkey": {
      const json = bodyJson(event.response);
      if (!json?.data?.key) {
        return FeedError.sourceUnavailable(
          `密鑰註冊失敗：響應缺少 key（HTTP ${event.response.status}, code=${json?.code ?? "無"}, ` +
            `message=${json?.message ?? "無"}）`,
        );
      }
      const keyinfo = readKeyinfoResponse(json);
      if (keyinfo.type === "fail") return keyinfo;
      saveDevice(state.device);
      saveKeyinfo(keyinfo);
      return state.launch();
    }
    case "register": {
      const json = bodyJson(event.response);
      if (!json?.device_id_str || !json?.install_id_str) {
        return FeedError.sourceUnavailable(
          `設備註冊失敗：響應缺少 device_id（HTTP ${event.response.status}）`,
        );
      }
      const identity = state.identity;
      const device = {
        device_id: String(json.device_id_str),
        install_id: String(json.install_id_str),
        device_type: identity.profile.model,
        device_brand: identity.profile.brand,
        klink_egdi: String(json.klink_egdi || ""),
        cdid: identity.cdid,
        openudid: identity.openudid,
        profile: identity.profile,
      };
      return activateStep(device, state.launch);
    }
    case "activate": {
      // 激活失敗可容忍（與 fanqie-assistant 一致）：權益時長受影響，
      // 但正文解密不依賴它。
      return registerKeyStep(state.device, state.launch);
    }
    case "registerkey": {
      const keyinfo = readKeyinfoResponse(bodyJson(event.response));
      if (keyinfo.type === "fail") return keyinfo;
      saveDevice(state.device);
      saveKeyinfo(keyinfo);
      return state.launch();
    }
    default:
      return null;
  }
}

// 設備未就緒時的公共入口：先走註冊流，完成後調 launch()。
function ensureDeviceStep(launch) {
  if (currentDevice()) return launch();
  return registerStep(launch);
}

// 業務響應為空體（設備被作廢）：清設備重註冊，註冊完成後調 retryStep
// 重發本次操作的首步。
function recoverDeviceStep(retryStep) {
  if (deviceUnverified) {
    return FeedError.sourceUnavailable(
      "番茄閘道持續返回空回應（剛更換的設備也不被認可），請稍後再試",
    );
  }
  dropDevice();
  deviceUnverified = true;
  return registerStep(retryStep);
}

// 業務響應正常到達即視為設備健康（哪怕業務碼出錯）。
function markDeviceHealthy() {
  deviceUnverified = false;
}

// ── 閱讀流請求步 ──────────────────────────────────────────────────────────

function buildAppQuery(extra) {
  const device = currentDevice();
  return encodeQuery([
    ["iid", device.install_id],
    ["device_id", device.device_id],
    ["ac", "wifi"],
    ["channel", "43536163a"],
    ["aid", AID],
    ["app_name", "novelapp"],
    ["version_code", "70132"],
    ["version_name", "7.0.1.32"],
    ["device_platform", "android"],
    ["os", "android"],
    ["ssmix", "a"],
    ["os_version", "10"],
    ["device_type", device.device_type || "P30"],
    ["device_brand", device.device_brand || "realme"],
    ["update_version_code", "70132"],
    ["manifest_version_code", "70132"],
    ["pv_player", "70132"],
    ...(extra ?? []),
  ]);
}

function appGetStep(path, extra, businessState) {
  const url = `${READING_BASE}${path}?${buildAppQuery(extra)}`;
  const headers = signHeaders(url);
  headers["User-Agent"] = APP_USER_AGENT;
  return {
    type: "request",
    request: { url, method: "GET", headers },
    next_state: businessState,
  };
}

// 正文請求步（V5 棧，內容主機）：批量接口是主路線，單章 full/v 作回落。
function readerGetStep(path, extra, businessState) {
  const device = currentDevice();
  const signed = signV5Request(path, extra, null, device);
  const headers = signed.headers;
  headers["User-Agent"] = appV5UserAgent(device.profile);
  return {
    type: "request",
    request: {
      url: `${CONTENT_BASE}/reading${path}?${signed.query}`,
      method: "GET",
      headers,
    },
    next_state: businessState,
  };
}

// 批量正文：單章亦走 item_ids（單元），req_type/novel_text_type/
// key_register_ts 缺一會被拒為 USER_NO_PERMISSION 或只回部分章節。
function readerBatchStep(state) {
  return readerGetStep(
    "/reader/batch_full/v",
    [
      ["book_id", state.bookId],
      ["item_ids", state.chapterId],
      ["req_type", "1"],
      ["novel_text_type", "0"],
      ["key_register_ts", "0"],
    ],
    { paragraphs: { ...state, single: false } },
  );
}

// 單章回落：批量響應缺本章（解密失敗/服務端只回部分章節）時走 full/v。
function readerSingleStep(state) {
  return readerGetStep(
    "/reader/full/v",
    [
      ["item_id", state.chapterId],
      ["key_register_ts", "0"],
      ["book_id", state.bookId],
    ],
    { paragraphs: { ...state, single: true } },
  );
}

// 從批量響應的 data 取本章：批量是章節數組（或以 item_id 為鍵的 map）；
// 單章響應的 data 就是章節本身。
function extractReaderItem(data, chapterId, single) {
  if (data == null) return null;
  if (single) return typeof data === "object" ? data : null;
  if (Array.isArray(data)) {
    return (
      data.find(
        (it) =>
          String(it?.item_id ?? it?.novel_data?.item_id ?? "") ===
          String(chapterId),
      ) ?? null
    );
  }
  if (typeof data === "object") {
    const direct = data[String(chapterId)];
    if (direct && typeof direct === "object") return direct;
    const entries = Object.entries(data);
    if (
      entries.length === 1 &&
      entries[0][1] &&
      typeof entries[0][1] === "object"
    ) {
      return entries[0][1];
    }
  }
  return null;
}

// ── 響應解析 ──────────────────────────────────────────────────────────────

function bookIdFromKeyword(keyword) {
  const text = keyword.trim();
  if (/^\d{6,}$/.test(text)) return text;
  const match = text.match(/(?:page|book)\/(\d{6,})/);
  return match ? match[1] : null;
}

function searchBooks(json) {
  const tabs = Array.isArray(json?.search_tabs) ? json.search_tabs : [];
  const tab = tabs.find((entry) => Number(entry?.tab_type) === 1);
  const cells = Array.isArray(tab?.data) ? tab.data : [];
  // show_type=110 是真正的搜索結果；未命中時退化為「帶 book_data 的都要」
  // （聽書/漫畫 tab 的 cell 編號不同）。
  const resultCells = cells.filter((cell) => Number(cell?.show_type) === 110);
  const pool = resultCells.length
    ? resultCells
    : cells.filter(
        (cell) => Array.isArray(cell?.book_data) && cell.book_data.length,
      );

  const items = [];
  const seen = new Set();
  for (const cell of pool) {
    for (const raw of cell?.book_data ?? []) {
      const id = String(raw?.book_id ?? "");
      if (!id || id === "0" || seen.has(id)) continue;
      seen.add(id);
      items.push({
        id,
        title: raw.book_name || raw.original_book_name || "",
        author: raw.author || "",
        cover_url: raw.thumb_url || raw.audio_thumb_url_hd || "",
        description: raw.abstract || "",
      });
    }
  }
  return { tab, items };
}

function bookInfoFromDetail(data, bookId) {
  if (!data) return FeedError.contentNotFound("書籍不存在");
  return {
    id: String(data.book_id ?? bookId),
    title: data.book_name || data.original_book_name || "",
    author: data.author || "",
    cover_url: data.thumb_url || "",
    description: data.abstract || "",
  };
}

function chapterItems(json) {
  const items = json?.data?.item_data_list;
  if (json?.code !== 0 || !Array.isArray(items) || items.length === 0)
    return null;
  const chapters = [];
  for (const item of items) {
    const id = String(item.item_id ?? "");
    if (!id) continue;
    chapters.push({ id, title: String(item.title ?? "") });
  }
  return chapters.length ? chapters : null;
}

function contentParagraphs(plain) {
  const text = plain.trim();
  if (!text) return [];
  if (!text.startsWith("<")) {
    // 少數章節解密後是 JSON；正文在 content 字段（仍可能是 HTML 片段）。
    try {
      const json = JSON.parse(text);
      const inner = typeof json?.content === "string" ? json.content : null;
      if (inner != null && inner.trim().startsWith("<")) {
        return paragraphsFromHtml(inner);
      }
    } catch {
      // 非 JSON：按純文本整體返回。
    }
    return [{ type: "text", content: text }];
  }
  return paragraphsFromHtml(text);
}

function paragraphsFromHtml(htmlText) {
  const document = HTML.parse(htmlText);
  const items = [];
  const title = document.find("h1, h2").first()?.text().trim();
  if (title) items.push({ type: "title", text: title });
  // 服務端段評的 para_index 從正文第一個 <p> 起算（0-based，標題不佔
  // 索引，空段照常遞增——與 commentapi 實況對齊），因此計數跟隨 <p> 的
  // 遍歷而非實際輸出。
  let paraIndex = 0;
  for (const paragraph of document.find("p")) {
    const content = paragraph.text().trim();
    if (content) {
      items.push({ type: "text", content, id: String(paraIndex) });
    }
    paraIndex += 1;
  }
  return items;
}

function decryptChapter(encrypted, compressStatus) {
  const keyinfo = currentKeyinfo();
  if (!keyinfo) throw new Error("正文解密前未取得內容密鑰");
  const buf = Bytes.fromBase64(encrypted);
  let plain = Crypto.aes({
    op: "decrypt",
    mode: "cbc",
    key: keyinfo.key,
    iv: buf.slice(0, 16),
    data: buf.slice(16),
  });
  if (compressStatus === 1) plain = Compression.gunzip(plain);
  return DECODER.decode(plain);
}

// ── Reducers ──────────────────────────────────────────────────────────────

function searchStart(event) {
  const keyword = String(event.input.keyword ?? "").trim();
  if (!keyword) return { type: "complete", result: [] };
  const passback = event.cursor == null ? 0 : Number(event.cursor);
  const direct = bookIdFromKeyword(keyword);
  return ensureDeviceStep(() =>
    direct
      ? appGetStep("/bookapi/detail/v", [["book_id", direct]], {
          search: { direct },
        })
      : appGetStep(
          "/bookapi/search/tab/v",
          [
            ["query", keyword],
            ["passback", String(passback)],
            ["selected_items", ""],
            ["tab_type", "1"],
          ],
          { search: { keyword, passback } },
        ),
  );
}

function bookInfoStart(event) {
  const bookId = bookIdFromKeyword(String(event.input.bookId ?? ""));
  if (!bookId) return FeedError.contentNotFound("無效的書籍 ID");
  return ensureDeviceStep(() =>
    appGetStep("/bookapi/detail/v", [["book_id", bookId]], {
      bookInfo: { bookId },
    }),
  );
}

function chaptersStart(event) {
  const bookId = bookIdFromKeyword(String(event.input.bookId ?? ""));
  if (!bookId) return FeedError.contentNotFound("無效的書籍 ID");
  return ensureDeviceStep(() =>
    appGetStep("/bookapi/directory/all_items/v", [["book_id", bookId]], {
      chapters: { bookId, webFallback: false },
    }),
  );
}

function paragraphsStart(event) {
  const bookId = bookIdFromKeyword(String(event.input.bookId ?? ""));
  const chapterId = bookIdFromKeyword(String(event.input.chapterId ?? ""));
  if (!chapterId) return FeedError.contentNotFound("無效的章節 ID");
  return ensureDeviceStep(() =>
    ensureKeyinfoStep(() =>
      readerBatchStep({
        bookId,
        chapterId,
        single: false,
        rekeyed: false,
        attempt: 0,
      }),
    ),
  );
}

function search(event) {
  if (event.state == null) return searchStart(event);

  const pipelined = pipelineResponse(event);
  if (pipelined) return pipelined;

  const state = event.state.search;
  const response = event.response;
  if (emptyResponse(response)) {
    return recoverDeviceStep(() => searchStart(event));
  }
  markDeviceHealthy();
  const json = bodyJson(response);
  if (json == null) {
    return FeedError.raise("search_failed", "番茄搜索回應不是有效的 JSON");
  }
  if (json.code !== undefined && json.code !== 0) {
    return FeedError.raise(
      "search_failed",
      json.message || `搜索失敗（code=${json.code}）`,
    );
  }

  if (state.direct) {
    const book = bookInfoFromDetail(json.data, state.direct);
    if (book.type === "fail") return book;
    return { type: "complete", result: [book] };
  }

  const { tab, items } = searchBooks(json);
  const passback = state.passback ?? 0;
  const hasMore = Boolean(tab?.has_more) && items.length > 0;
  // 回填服務端游標；未給時按已取回數量前推，至少不會原地打轉。
  const next = Number(tab?.passback) || passback + Math.max(items.length, 1);
  return hasMore
    ? { type: "complete", result: items, next_cursor: next }
    : { type: "complete", result: items };
}

function bookInfo(event) {
  if (event.state == null) return bookInfoStart(event);

  const pipelined = pipelineResponse(event);
  if (pipelined) return pipelined;

  const response = event.response;
  if (emptyResponse(response)) {
    return recoverDeviceStep(() => bookInfoStart(event));
  }
  markDeviceHealthy();
  const json = bodyJson(response);
  const book = bookInfoFromDetail(json?.data, event.state.bookInfo.bookId);
  if (book.type === "fail") return book;
  return { type: "complete", result: book };
}

function chapters(event) {
  if (event.state == null) return chaptersStart(event);

  const pipelined = pipelineResponse(event);
  if (pipelined) return pipelined;

  const state = event.state.chapters;
  const response = event.response;
  if (emptyResponse(response)) {
    return recoverDeviceStep(() => chaptersStart(event));
  }
  markDeviceHealthy();
  const json = bodyJson(response);
  const items = chapterItems(json);
  if (items) return { type: "complete", result: items };

  // APP 目錄端點數據不全時回落到番茄網頁站的免簽名目錄 API。
  if (!state.webFallback) {
    return {
      type: "request",
      request: {
        url: `https://fanqienovel.com/api/reader/directory/detail?bookId=${state.bookId}`,
        method: "GET",
        headers: { "User-Agent": WEB_USER_AGENT },
      },
      next_state: { chapters: { bookId: state.bookId, webFallback: true } },
    };
  }

  const allItems = json?.data?.allItemIds;
  const chaptersByVolume = json?.data?.chapterListWithVolume;
  if (!Array.isArray(allItems) || !Array.isArray(chaptersByVolume)) {
    return FeedError.contentNotFound("無法取得書籍目錄");
  }
  const items2 = [];
  const titleById = new Map();
  for (const volume of chaptersByVolume) {
    if (!Array.isArray(volume)) continue;
    for (const chapter of volume) {
      if (chapter?.itemId)
        titleById.set(String(chapter.itemId), String(chapter.title ?? ""));
    }
  }
  for (const itemId of allItems) {
    const id = String(itemId);
    items2.push({ id, title: titleById.get(id) ?? "" });
  }
  return items2.length
    ? { type: "complete", result: items2 }
    : FeedError.contentNotFound("無法取得書籍目錄");
}

function paragraphs(event) {
  if (event.state == null) return paragraphsStart(event);

  const pipelined = pipelineResponse(event);
  if (pipelined) return pipelined;

  // 段評計數（idea/list）響應：任何失敗均非致命——無計數照常完成
  // （角標是裝飾層，正文已到手，不值得爲計數報錯）。
  if (event.state.ideaCounts) {
    const items = event.state.ideaCounts.items;
    applyIdeaCounts(items, parseIdeaCounts(event.response));
    return { type: "complete", result: items };
  }

  const state = event.state.paragraphs;
  const response = event.response;
  if (emptyResponse(response)) {
    return recoverDeviceStep(() => paragraphsStart(event));
  }
  markDeviceHealthy();
  const json = bodyJson(response);
  const data = json?.data;
  const item = extractReaderItem(data, state.chapterId, state.single);

  // 批量路線的結構性失敗（缺本章/無權限/只回部分章節）：回落單章接口
  // （上游 getChapter 的 preferBatch 語義）。attempt 是整個讀取的重試預算
  // （≤2 次），單章也失敗才報錯。
  const fallbackStep = () =>
    !state.single && state.attempt < 2
      ? readerSingleStep({ ...state, attempt: state.attempt + 1 })
      : null;
  if (!item) {
    return (
      fallbackStep() ??
      FeedError.contentNotFound(
        `無法取得章節正文（HTTP ${response.status}，code=${json?.code ?? "無"}，` +
          `${json?.message || json?.msg || "回應缺少章節數據"}）`,
      )
    );
  }

  const keyinfo = currentKeyinfo();
  const expired =
    item.content === "Invalid" ||
    (item.key_version !== undefined &&
      Number(item.key_version) !== keyinfo?.keyver);
  if (expired) {
    // 密鑰註冊失效：'Invalid' 時 keyver 可能仍與本地一致，必須強制重註冊
    // 而不是走緩存。重註冊後重試當前接口；若重試仍報失效，說明問題在
    // 批量路線本身（剛註冊的密鑰不可能過期），換走單章接口。
    if (!state.rekeyed) {
      dropKeyinfo();
      const retry = state.single ? readerSingleStep : readerBatchStep;
      return registerKeyStep(currentDevice(), () =>
        retry({ ...state, rekeyed: true, attempt: state.attempt + 1 }),
      );
    }
    return (
      fallbackStep() ??
      FeedError.contentNotFound("章節正文不可用（密鑰重註冊後仍為 Invalid）")
    );
  }
  if (!item.content) {
    return (
      fallbackStep() ??
      FeedError.contentNotFound("章節正文為空（可能無閱讀權限）")
    );
  }

  let plain;
  try {
    plain = decryptChapter(item.content, item.compress_status);
  } catch (_) {
    // 批量解密失敗（上游同因：key_version 對不上或服務端部分回包）——
    // 回落單章接口再試一次。
    return (
      fallbackStep() ??
      FeedError.contentNotFound("章節正文解密失敗（密鑰不匹配）")
    );
  }
  const items = contentParagraphs(plain);
  if (!items.length) {
    return FeedError.contentNotFound("章節正文解密後為空");
  }
  // 段評計數（角標）：idea/list 給出全章有評論段落的評論數 map（鍵爲
  // 0-based para_index，與 paragraphsFromHtml 賦的段落 id 對齊），配方
  // 移植自 mtongle 生產實現並經實測交叉驗證（idea/list count 與
  // comment/list total 一致）。設備已在流內注冊，直接設備籤名即可。
  return commentPostStep(
    `/novel/commentapi/idea/list/${state.chapterId}/v1`,
    {
      chapter_id: state.chapterId,
      item_version: "1",
      comment_source: 2,
      group_type: 15,
      business_param: { book_id: state.bookId },
    },
    { ideaCounts: { items } },
  );
}

// idea/list 響應：data.data 是「para_index 字符串 → {count,...}」的 map，
// 只有有評論的段落出現；code 非 0、結構缺失、JSON 壞損一律視爲無計數。
function parseIdeaCounts(response) {
  try {
    const payload = bodyJson(response);
    if (payload?.code !== 0) return null;
    const data = payload?.data?.data;
    if (data == null || typeof data !== "object") return null;
    return data;
  } catch (_) {
    return null;
  }
}

function applyIdeaCounts(items, data) {
  if (!data) return;
  for (const item of items) {
    if (item.type === "title" || item.id == null) continue;
    // 成功的 idea/list 覆蓋全章：不在 map 中的段落即零評論（已知），
    // 與「未知/不支持」區分開——契約語義與起點 summary 的補 0 一致。
    item.comment_count = toCount(data[item.id]?.count) ?? 0;
  }
}

// ── 段評與回覆（commentapi 中台，配方移植自 fqapp / mtongle 驗證實現）──
//
// POST {COMMENT_BASE}/novel/commentapi/comment/list/{chapterId}/v1
//      段評列表：comment_source=2、comment_type=1、group_type=15、
//      server_channel=38（38 是實測可用值，官方 presenter 的 43 恒返回
//      空，39 只對部分書有效）、group_id=章節 ID、business_param 內
//      book_id/item_version/para_index 缺一報 103001（item_version 可
//      硬編碼 "1"）。para_index 從正文第一個 <p> 起算（0-based，標題
//      不佔索引，空段照常遞增），與 paragraphsFromHtml 賦的段落 id 對
//      齊。
// POST {COMMENT_BASE}/novel/commentapi/reply/list/{commentId}/v1
//      回覆列表：comment_source=502，group_id 仍是章節 ID。
// 兩者 body 均爲 JSON，簽名復用 signHeaders(url, body)（X-SS-STUB 爲
// body 的 md5）。段評響應的條目在 data.data_list[i].comment（內容在
// .common、計數在 .stat 內部），回覆響應在 data.reply_list[i]（外層
// 鍵爲大寫 Common，reply_id 爲主鍵）；分頁統一在 data.common_list_info
// （cursor 是純數字字符串 offset，has_more 決定是否有下一頁）。

const COMMENT_COUNT = 20;
const REPLY_COUNT = 10;

// 評論請求的設備參數袋（fqapp 的 reading724Params，7.2.4.32 版本）。
// 型號字段是官方客戶端的硬編碼值，與註冊設備不同型號亦可用：簽名輸入
// 只有查詢串與請求體字節，不含這些字段。
function commentQuery() {
  const device = currentDevice();
  return encodeQuery([
    ["iid", device.install_id],
    ["device_id", device.device_id],
    ["ac", "wifi"],
    ["channel", "xiaomi_1967_64"],
    ["aid", AID],
    ["app_name", "novelapp"],
    ["version_code", "72432"],
    ["version_name", "7.2.4.32"],
    ["device_platform", "android"],
    ["os", "android"],
    ["ssmix", "a"],
    ["device_type", "25053RT47C"],
    ["device_brand", "Redmi"],
    ["language", "zh"],
    ["os_api", "36"],
    ["os_version", "16"],
    ["manifest_version_code", "72432"],
    ["resolution", "1280*2620"],
    ["dpi", "520"],
    ["update_version_code", "72432"],
    ["host_abi", "arm64-v8a"],
    ["dragon_device_type", "phone"],
    ["pv_player", "72432"],
    ["compliance_status", "0"],
    ["need_personal_recommend", "1"],
    ["player_so_load", "1"],
    ["is_android_pad_screen", "0"],
    ["rom_version", "miui_V816_OS3.0.9.0.WOLCNXM"],
  ]);
}

function commentPostStep(path, body, businessState) {
  const url = `${COMMENT_BASE}${path}?${commentQuery()}`;
  const bodyBytes = utf8(JSON.stringify(body));
  const headers = signHeaders(url, bodyBytes);
  headers["User-Agent"] = APP_USER_AGENT;
  headers["Content-Type"] = "application/json; charset=utf-8";
  return {
    type: "request",
    request: { url, method: "POST", headers, body: bodyBytes },
    next_state: businessState,
  };
}

function commentListStart(state) {
  const body = {
    business_param: {
      book_id: state.bookId,
      comment_sort_debug: false,
      end_offset_time: 0,
      fold_type: 1,
      item_count: 0,
      item_version: "1",
      max_item_count: 0,
      need_danmaku_occlusion_face_data: false,
      para_index: state.paraIndex,
      playlet_item_duration: 0,
      read_item_count: 0,
      req_type: 0,
      start_offset_time: 0,
      // need_count 只在首页（cursor 为空）为 true，与官方一致。
      need_count: !state.cursor,
    },
    comment_source: 2,
    comment_type: 1,
    count: COMMENT_COUNT,
    group_id: state.chapterId,
    group_type: 15,
    server_channel: 38,
    sort: 1,
  };
  if (state.cursor) body.cursor = state.cursor;
  return commentPostStep(
    `/novel/commentapi/comment/list/${state.chapterId}/v1`,
    body,
    { comments: state },
  );
}

function replyListStart(state) {
  const body = {
    aid: Number(AID),
    business_param: {
      book_id: state.bookId,
      client_ab_params: '{"comment_dislike_filter":"0"}',
      need_count: false,
    },
    comment_id: state.parentId,
    comment_source: 502,
    comment_type: 1,
    compliance_status: 0,
    count: REPLY_COUNT,
    cursor: state.cursor || "",
    group_id: state.chapterId,
    group_type: 15,
  };
  return commentPostStep(
    `/novel/commentapi/reply/list/${state.parentId}/v1`,
    body,
    { comments: state },
  );
}

function commentsStart(event) {
  const bookId = bookIdFromKeyword(String(event.input.bookId ?? ""));
  const chapterId = bookIdFromKeyword(String(event.input.chapterId ?? ""));
  if (!bookId || !chapterId) {
    return FeedError.contentNotFound("無效的書籍或章節 ID");
  }
  const paragraphId = String(event.input.paragraphId ?? "");
  const paraIndex = Number(paragraphId);
  if (!/^\d+$/.test(paragraphId) || !Number.isInteger(paraIndex)) {
    return FeedError.contentNotFound("無效的段落 ID");
  }
  const parentId = String(event.input.parentId ?? "");
  const state = {
    bookId,
    chapterId,
    paraIndex,
    parentId,
    cursor: event.cursor == null ? "" : String(event.cursor),
  };
  return ensureDeviceStep(() =>
    parentId ? replyListStart(state) : commentListStart(state),
  );
}

// 評論項的公共解析：common 承載內容與作者，stat 承載計數。
function toCount(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : null;
}

function timestampMs(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const milliseconds = seconds > 100_000_000_000 ? seconds : seconds * 1000;
  return milliseconds <= 8_640_000_000_000_000 ? milliseconds : null;
}

function commentText(content) {
  const text = String(content?.text ?? "").trim();
  if (text) return text;
  // 純圖片評論：content.image_data_list.image_data 存在即代表有圖。
  const images = content?.image_data_list?.image_data;
  return Array.isArray(images) && images.length ? "[圖片]" : "";
}

// ── 頭像 URL 改寫 ────────────────────────────────────────────────────────────
// commentapi 下發的頭像字節是 HEIC——官方 App 用系統解碼器渲染，本應用的
// UI 在 Android/Linux 上不解碼 HEIC；其主要形態還是 http 時效籤名 URL
// （明文流量被 Android 拒絕，x-expires 過期後整體失效）。同一對象在
// byteimg 公共 CDN 上以 ~tplv-{service}-expand:200:0:0.webp 形態無籤名
// 供應（https、全平臺可解碼、不過期），統一改寫成該形態。對象不支持該
// 模板時 CDN 返回 404，UI 落回默認頭像。
const AVATAR_SIGNED_RE =
  /^https?:\/\/p\d+-reading-sign\.fqnovelpic\.com\/(tos-cn-i-[a-z0-9-]+)\/([a-z0-9]+)~tplv-/i;
const AVATAR_CDN_RE = /^https?:\/\/p\d+-novel\.byteimg\.com\//i;

function avatarUrl(raw) {
  const url = String(raw ?? "").trim();
  if (!url) return null;
  const signed = AVATAR_SIGNED_RE.exec(url);
  if (signed) {
    // tos-cn-i-{service}/{object} 的籤名形態 → {service} 的 expand 模板。
    const [, bucket, objectId] = signed;
    const service = bucket.replace(/^tos-cn-i-/, "");
    return `https://p3-novel.byteimg.com/${bucket}/${objectId}~tplv-${service}-expand:200:0:0.webp`;
  }
  if (AVATAR_CDN_RE.test(url)) {
    // 無籤名形態：同一對象、同一模板，僅把擴展名換成 WebP 並升級 https。
    return url.replace(/^http:\/\//i, "https://").replace(/\.heic(\?|$)/i, ".webp$1");
  }
  return url;
}

function commentAuthor(common) {
  const base = common?.user_info?.base_info ?? {};
  return {
    name: String(base.user_name ?? "").trim() || "番茄書友",
    avatar_url: avatarUrl(base.user_avatar),
  };
}

function commentIdText(value) {
  if (value == null) return "";
  return typeof value === "number" ? value.toFixed(0) : String(value).trim();
}

function parseCommentItems(json) {
  const data = json?.data;
  if (data == null) return null;
  const items = [];
  // 段評條目在 data_list[i].comment（內容再嵌一層 common，計數在
  // comment.stat 內部）；回覆條目在 reply_list[i]，common 直接在外層
  // （官方序列化的鍵是大寫 Common，兩種都收）。歸一成 {common, stat, id}
  // 再解析。
  const entries = Array.isArray(data?.data_list)
    ? data.data_list.map((entry) => {
        const comment = entry?.comment;
        return {
          common: comment?.common,
          stat: comment?.stat ?? entry?.stat,
          id: comment?.comment_id,
        };
      })
    : Array.isArray(data?.reply_list)
      ? data.reply_list.map((entry) => ({
          common: entry?.Common ?? entry?.common,
          stat: entry?.stat,
          id: entry?.reply_id,
        }))
      : [];
  for (const entry of entries) {
    const id = commentIdText(entry.id);
    if (!id) continue;
    const text = commentText(entry.common?.content);
    if (!text) continue;
    const replyCount = toCount(entry.stat?.reply_count);
    items.push({
      id,
      author: commentAuthor(entry.common),
      text,
      created_at_ms: timestampMs(entry.common?.create_timestamp),
      like_count: toCount(entry.stat?.digg_count),
      // 回覆的回覆不再展開：段評條目帶回覆計數，回覆條目不帶。
      replies: replyCount == null ? null : { total_count: replyCount },
    });
  }
  const info = data.common_list_info ?? data.comment_list_info ?? {};
  const cursor = String(info?.cursor ?? "");
  const hasMore = info?.has_more === true && cursor !== "";
  return {
    items,
    next_cursor: hasMore ? cursor : null,
  };
}

function comments(event) {
  if (event.state == null) return commentsStart(event);

  const pipelined = pipelineResponse(event);
  if (pipelined) return pipelined;

  const response = event.response;
  if (emptyResponse(response)) {
    return recoverDeviceStep(() => commentsStart(event));
  }
  markDeviceHealthy();
  const json = bodyJson(response);
  if (json == null) {
    return FeedError.sourceUnavailable("番茄評論回應不是有效的 JSON");
  }
  if (json.code !== undefined && json.code !== 0 && json.code !== 200) {
    return FeedError.sourceUnavailable(
      `番茄評論 API 返回錯誤（code=${json.code}，${json.message || "無錯誤消息"}）`,
    );
  }
  const page = parseCommentItems(json);
  if (page == null) {
    // TEMP-DIAG: live 排障用。
    const text = bodyText(response);
    return FeedError.sourceUnavailable(
      `番茄評論回應缺少數據（HTTP ${response.status}，body=${text.slice(0, 400)}）`,
    );
  }
  return {
    type: "complete",
    result: page.items,
    next_cursor: page.next_cursor,
  };
}

// 密鑰未就緒（或緩存不可用）時的公共入口：先重註冊密鑰再發正文請求。
// 設備此時必然已就緒（ensureDeviceStep 先行），registerkey 管線完成後存
// 設備（同值重寫）與密鑰，再回到正文首步。
function ensureKeyinfoStep(launch) {
  if (currentKeyinfo()) return launch();
  return registerKeyStep(currentDevice(), launch);
}

// 章評（group_id 對應的章評單元配方）官方客戶端未在 m 站/網頁暴露，
// 社區逆向也未驗證可用組合，故不導出 comments.chapter；宿主對缺失的
// 導出自動隱藏章評入口。段評與其回覆已完整支持。
export default {
  search,
  bookInfo,
  chapters,
  paragraphs,
  comments: { paragraph: comments },
};
