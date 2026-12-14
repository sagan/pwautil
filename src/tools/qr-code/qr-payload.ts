export type QrContentType = "text" | "wifi" | "totp" | "phone" | "sms" | "email" | "bitcoin";

export type WifiSecurity = "WPA" | "WEP" | "nopass";

export interface QrFormState {
  qrType: QrContentType;
  text: string;
  wifiSec: WifiSecurity;
  wifiSsid: string;
  wifiPass: string;
  wifiHidden: boolean;
  totpIssuer: string;
  totpAccount: string;
  totpSecret: string;
  phone: string;
  smsPhone: string;
  smsBody: string;
  emailTo: string;
  emailSubject: string;
  emailBody: string;
  btcAddress: string;
  btcAmount: string;
  btcLabel: string;
  btcMessage: string;
}

/** Escape special characters in WiFi QR fields per ZXing specification. */
function escapeWifiValue(value: string): string {
  return value.replace(/([\\;,:"])/g, "\\$1");
}

/** Strip a leading URI scheme if the user pasted it into a scheme-specific field. */
function stripScheme(value: string, schemeRegex: RegExp): string {
  return value.replace(schemeRegex, "").trim();
}

export function buildWifiPayload(
  security: WifiSecurity,
  ssid: string,
  password: string,
  hidden: boolean,
): string {
  const cleanSsid = ssid.trim();
  if (!cleanSsid) return "";

  const sec = security === "WEP" || security === "nopass" ? security : "WPA";
  let result = `WIFI:T:${sec};S:${escapeWifiValue(cleanSsid)};`;
  if (sec !== "nopass" && password) {
    result += `P:${escapeWifiValue(password)};`;
  }
  if (hidden) {
    result += "H:true;";
  }
  return `${result};`;
}

export function buildTotpPayload(secret: string, issuer: string, account: string): string {
  const cleanSecret = secret.replace(/\s+/g, "").toUpperCase();
  if (!cleanSecret) return "";

  const cleanIssuer = issuer.trim();
  const cleanAccount = account.trim();

  let label = "";
  if (cleanIssuer && cleanAccount) {
    label = `${encodeURIComponent(cleanIssuer)}:${encodeURIComponent(cleanAccount)}`;
  } else if (cleanIssuer) {
    label = encodeURIComponent(cleanIssuer);
  } else if (cleanAccount) {
    label = encodeURIComponent(cleanAccount);
  } else {
    label = "Account";
  }

  const queryParts = [`secret=${encodeURIComponent(cleanSecret)}`];
  if (cleanIssuer) {
    queryParts.push(`issuer=${encodeURIComponent(cleanIssuer)}`);
  }

  return `otpauth://totp/${label}?${queryParts.join("&")}`;
}

export function buildPhonePayload(phone: string): string {
  const clean = stripScheme(phone.trim(), /^tel:/i);
  return clean ? `tel:${clean}` : "";
}

export function buildSmsPayload(phone: string, body: string): string {
  const cleanPhone = stripScheme(phone.trim(), /^smsto:/i);
  if (!cleanPhone) return "";
  return body ? `SMSTO:${cleanPhone}:${body}` : `SMSTO:${cleanPhone}`;
}

export function buildEmailPayload(to: string, subject: string, body: string): string {
  const cleanTo = stripScheme(to.trim(), /^mailto:/i);
  if (!cleanTo) return "";

  const params: string[] = [];
  if (subject.trim()) {
    params.push(`subject=${encodeURIComponent(subject.trim())}`);
  }
  if (body) {
    params.push(`body=${encodeURIComponent(body)}`);
  }
  return params.length > 0 ? `mailto:${cleanTo}?${params.join("&")}` : `mailto:${cleanTo}`;
}

export function buildBitcoinPayload(
  address: string,
  amount: string,
  label: string,
  message: string,
): string {
  const cleanAddress = stripScheme(address.trim(), /^bitcoin:/i);
  if (!cleanAddress) return "";

  const params: string[] = [];
  const cleanAmount = amount.trim();
  if (cleanAmount) {
    params.push(`amount=${encodeURIComponent(cleanAmount)}`);
  }
  if (label.trim()) {
    params.push(`label=${encodeURIComponent(label.trim())}`);
  }
  if (message.trim()) {
    params.push(`message=${encodeURIComponent(message.trim())}`);
  }
  return params.length > 0 ? `bitcoin:${cleanAddress}?${params.join("&")}` : `bitcoin:${cleanAddress}`;
}

export function buildQrText(state: QrFormState): string {
  switch (state.qrType) {
    case "wifi":
      return buildWifiPayload(state.wifiSec, state.wifiSsid, state.wifiPass, state.wifiHidden);
    case "totp":
      return buildTotpPayload(state.totpSecret, state.totpIssuer, state.totpAccount);
    case "phone":
      return buildPhonePayload(state.phone);
    case "sms":
      return buildSmsPayload(state.smsPhone, state.smsBody);
    case "email":
      return buildEmailPayload(state.emailTo, state.emailSubject, state.emailBody);
    case "bitcoin":
      return buildBitcoinPayload(state.btcAddress, state.btcAmount, state.btcLabel, state.btcMessage);
    case "text":
    default:
      return state.text;
  }
}

export interface ParsedQrField {
  labelKey: string;
  value: string;
  mono?: boolean;
}

export interface ParsedQrPayload {
  type: Exclude<QrContentType, "text">;
  typeLabelKey: string;
  fields: ParsedQrField[];
}

function unescapeWifiValue(value: string): string {
  return value.replace(/\\([\\;,:"])/g, "$1");
}

function parseWifiPayload(raw: string): ParsedQrPayload | null {
  if (!/^WIFI:/i.test(raw)) return null;
  const body = raw.slice(5);
  const tokens: string[] = [];
  let current = "";
  let escaped = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (escaped) {
      current += `\\${ch}`;
      escaped = false;
    } else if (ch === "\\") {
      escaped = true;
    } else if (ch === ";") {
      if (current) tokens.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);

  const map: Record<string, string> = {};
  for (const token of tokens) {
    const idx = token.indexOf(":");
    if (idx <= 0) continue;
    const key = token.slice(0, idx).toUpperCase();
    const val = unescapeWifiValue(token.slice(idx + 1));
    map[key] = val;
  }

  if (!map.S && !map.T) return null;

  const fields: ParsedQrField[] = [];
  if (map.T) fields.push({ labelKey: "qr.wifiSecurity", value: map.T });
  if (map.S) fields.push({ labelKey: "qr.wifiSsid", value: map.S });
  if (map.P !== undefined && map.P !== "") fields.push({ labelKey: "qr.wifiPassword", value: map.P, mono: true });
  if (map.H !== undefined && map.H !== "") fields.push({ labelKey: "qr.wifiHidden", value: map.H });

  return { type: "wifi", typeLabelKey: "qr.typeWifi", fields };
}

function parseTotpPayload(raw: string): ParsedQrPayload | null {
  if (!/^otpauth:\/\/totp\//i.test(raw)) return null;
  try {
    const url = new URL(raw);
    const rawLabel = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
    const colonIdx = rawLabel.indexOf(":");
    const labelIssuer = colonIdx >= 0 ? rawLabel.slice(0, colonIdx).trim() : "";
    const account = (colonIdx >= 0 ? rawLabel.slice(colonIdx + 1) : rawLabel).trim();

    const secret = url.searchParams.get("secret")?.trim() ?? "";
    const issuer = (url.searchParams.get("issuer")?.trim() || labelIssuer).trim();
    const algorithm = url.searchParams.get("algorithm")?.trim() ?? "";
    const digits = url.searchParams.get("digits")?.trim() ?? "";
    const period = url.searchParams.get("period")?.trim() ?? "";

    const fields: ParsedQrField[] = [];
    if (issuer) fields.push({ labelKey: "qr.totpIssuer", value: issuer });
    if (account) fields.push({ labelKey: "qr.totpAccount", value: account });
    if (secret) fields.push({ labelKey: "qr.totpSecret", value: secret, mono: true });
    if (algorithm) fields.push({ labelKey: "qr.totpAlgorithm", value: algorithm });
    if (digits) fields.push({ labelKey: "qr.totpDigits", value: digits });
    if (period) fields.push({ labelKey: "qr.totpPeriod", value: `${period}s` });

    if (fields.length === 0) return null;
    return { type: "totp", typeLabelKey: "qr.typeTotp", fields };
  } catch {
    return null;
  }
}

function parsePhonePayload(raw: string): ParsedQrPayload | null {
  if (!/^tel:/i.test(raw)) return null;
  const phone = raw.slice(4).trim();
  if (!phone) return null;
  return {
    type: "phone",
    typeLabelKey: "qr.typePhone",
    fields: [{ labelKey: "qr.phoneNumber", value: phone, mono: true }],
  };
}

function parseSmsPayload(raw: string): ParsedQrPayload | null {
  if (/^SMSTO:/i.test(raw)) {
    const rest = raw.slice(6);
    const colonIdx = rest.indexOf(":");
    const phone = (colonIdx >= 0 ? rest.slice(0, colonIdx) : rest).trim();
    const body = colonIdx >= 0 ? rest.slice(colonIdx + 1) : "";
    if (!phone) return null;
    const fields: ParsedQrField[] = [{ labelKey: "qr.smsPhone", value: phone, mono: true }];
    if (body) fields.push({ labelKey: "qr.smsBody", value: body });
    return { type: "sms", typeLabelKey: "qr.typeSms", fields };
  }
  if (/^sms:/i.test(raw)) {
    const qIdx = raw.indexOf("?");
    const phone = (qIdx >= 0 ? raw.slice(4, qIdx) : raw.slice(4)).trim();
    if (!phone) return null;
    const fields: ParsedQrField[] = [{ labelKey: "qr.smsPhone", value: phone, mono: true }];
    if (qIdx >= 0) {
      const sp = new URLSearchParams(raw.slice(qIdx + 1));
      const body = sp.get("body");
      if (body) fields.push({ labelKey: "qr.smsBody", value: body });
    }
    return { type: "sms", typeLabelKey: "qr.typeSms", fields };
  }
  return null;
}

function parseEmailPayload(raw: string): ParsedQrPayload | null {
  if (!/^mailto:/i.test(raw)) return null;
  const qIdx = raw.indexOf("?");
  const to = decodeURIComponent((qIdx >= 0 ? raw.slice(7, qIdx) : raw.slice(7)).trim());
  if (!to) return null;

  const fields: ParsedQrField[] = [{ labelKey: "qr.emailTo", value: to }];
  if (qIdx >= 0) {
    const sp = new URLSearchParams(raw.slice(qIdx + 1));
    const subject = sp.get("subject");
    const body = sp.get("body");
    if (subject) fields.push({ labelKey: "qr.emailSubject", value: subject });
    if (body) fields.push({ labelKey: "qr.emailBody", value: body });
  }
  return { type: "email", typeLabelKey: "qr.typeEmail", fields };
}

function parseBitcoinPayload(raw: string): ParsedQrPayload | null {
  if (!/^bitcoin:/i.test(raw)) return null;
  const qIdx = raw.indexOf("?");
  const address = (qIdx >= 0 ? raw.slice(8, qIdx) : raw.slice(8)).trim();
  if (!address) return null;

  const fields: ParsedQrField[] = [{ labelKey: "qr.btcAddress", value: address, mono: true }];
  if (qIdx >= 0) {
    const sp = new URLSearchParams(raw.slice(qIdx + 1));
    const amount = sp.get("amount");
    const label = sp.get("label");
    const message = sp.get("message");
    if (amount) fields.push({ labelKey: "qr.btcAmount", value: amount, mono: true });
    if (label) fields.push({ labelKey: "qr.btcLabel", value: label });
    if (message) fields.push({ labelKey: "qr.btcMessage", value: message });
  }
  return { type: "bitcoin", typeLabelKey: "qr.typeBitcoin", fields };
}

export function parseQrPayload(raw: string): ParsedQrPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return (
    parseWifiPayload(trimmed) ??
    parseTotpPayload(trimmed) ??
    parsePhonePayload(trimmed) ??
    parseSmsPayload(trimmed) ??
    parseEmailPayload(trimmed) ??
    parseBitcoinPayload(trimmed)
  );
}
