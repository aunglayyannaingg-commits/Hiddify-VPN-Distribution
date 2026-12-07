/**
 * Self-service VPN links – one Hiddify Manager user per person.
 * People open the web app, sign in with their organization's Google account,
 * and see their own VPN link. Nothing is emailed.
 *
 * Script Properties needed (Project Settings → Script Properties):
 *   HIDDIFY_DOMAIN  e.g. vpn.example.com   (no https://, no slash)
 *   ADMIN_PATH      admin proxy path       (the part after the domain in your admin link)
 *   ADMIN_UUID      admin UUID             (the long ID in your admin link = API key)
 *   CLIENT_PATH     client proxy path      (the part after the domain in a user's link)
 */

const SHEET_STAFF = "Staff";
const SHEET_SETTINGS = "Settings";
const SHEET_LOG = "Log";
const STAFF_HEADERS = ["Email", "Status", "Hiddify UUID", "Subscription link", "Created on", "Last viewed"];

const DEFAULT_SETTINGS = [
  ["APP_TITLE", "VPN Access", "Title shown on the page"],
  ["ALLOWED_DOMAIN", "example.org", "Only emails from this domain can get a VPN user"],
  ["USAGE_LIMIT_GB", 10000, "Data limit per user (GB) for each reset period"],
  ["PACKAGE_DAYS", 3650, "Days before the user expires (3650 = about 10 years)"],
  ["MODE", "monthly", "When usage resets: no_reset, monthly, weekly, daily"],
  ["MAX_USERS", 250, "Safety cap: no new users are created above this number"],
  ["ADMIN_EMAIL", "admin@example.org", "Gets an email when something goes wrong or the cap is near"],
  ["LINK_TEMPLATE", "https://{domain}/{client_path}/{uuid}/#VPN", "How the staff link is built. Must match the link the panel shows for a user"]
];

/* ---------- Sheet menu ---------- */

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("VPN")
    .addItem("1. Set up sheet tabs", "setupSheet")
    .addItem("2. Test Hiddify connection", "testHiddify")
    .addSeparator()
    .addItem("Apply Active / Inactive to Hiddify", "syncStatus")
    .addToUi();
}

function setupSheet() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  let staff = ss.getSheetByName(SHEET_STAFF) || ss.insertSheet(SHEET_STAFF);
  if (!staff.getRange(1, 1).getValue()) {
    staff.getRange(1, 1, 1, STAFF_HEADERS.length).setValues([STAFF_HEADERS]).setFontWeight("bold");
    staff.setFrozenRows(1);
  }
  const rule = SpreadsheetApp.newDataValidation().requireValueInList(["Active", "Inactive"], true).build();
  staff.getRange("B2:B").setDataValidation(rule);

  let settings = ss.getSheetByName(SHEET_SETTINGS) || ss.insertSheet(SHEET_SETTINGS);
  if (!settings.getRange(1, 1).getValue()) {
    settings.getRange(1, 1, 1, 3).setValues([["Key", "Value", "Notes"]]).setFontWeight("bold");
    settings.getRange(2, 1, DEFAULT_SETTINGS.length, 3).setValues(DEFAULT_SETTINGS);
    settings.setFrozenRows(1);
    settings.autoResizeColumns(1, 3);
  }

  let log = ss.getSheetByName(SHEET_LOG) || ss.insertSheet(SHEET_LOG);
  if (!log.getRange(1, 1).getValue()) {
    log.getRange(1, 1, 1, 4).setValues([["Time", "Email", "Action", "Result"]]).setFontWeight("bold");
    log.setFrozenRows(1);
  }

  notify_("Tabs are ready: Staff, Settings, Log.");
}

/* ---------- Web app (what staff open) ---------- */

function doGet() {
  const email = String(Session.getActiveUser().getEmail() || "").trim().toLowerCase();
  let data;
  try {
    data = getOrCreateUser_(email);
  } catch (err) {
    log_(email, "error", String(err));
    alertAdmin_("VPN page error", "Email: " + email + "\nError: " + err);
    data = { error: "Something went wrong. Please try again later or contact " + getSettings_().ADMIN_EMAIL + "." };
  }

  const s = getSettings_();
  const t = HtmlService.createTemplateFromFile("Page");
  t.title = s.APP_TITLE;
  t.email = email;
  t.link = data.link || "";
  t.error = data.error || "";
  return t.evaluate()
    .setTitle(String(s.APP_TITLE))
    .addMetaTag("viewport", "width=device-width, initial-scale=1");
}

function getOrCreateUser_(email) {
  const s = getSettings_();

  if (!email) {
    return { error: "Please sign in with your @" + s.ALLOWED_DOMAIN + " Google account and open this page again." };
  }
  if (!email.endsWith("@" + String(s.ALLOWED_DOMAIN).toLowerCase())) {
    return { error: "This page is only for @" + s.ALLOWED_DOMAIN + " accounts." };
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = sheet_(SHEET_STAFF);
    const rows = sh.getDataRange().getValues();
    const now = new Date();

    let rowNum = -1, row = null, count = 0;
    for (let i = 1; i < rows.length; i++) {
      const rowEmail = String(rows[i][0]).trim().toLowerCase();
      if (!rowEmail) continue;
      count++;
      if (rowNum === -1 && rowEmail === email) { rowNum = i + 1; row = rows[i]; }
    }

    // Existing person
    if (row) {
      if (String(row[1]).trim() === "Inactive") {
        log_(email, "view", "blocked (Inactive)");
        return { error: "Your VPN access is turned off. Please contact " + s.ADMIN_EMAIL + "." };
      }
      if (row[2] && row[3]) {
        sh.getRange(rowNum, 6).setValue(now);
        return { link: row[3] };
      }
      // Row exists but creation failed last time: try again into the same row
      const uuid = createHiddifyUser_(email, s);
      const link = buildLink_(uuid, s);
      sh.getRange(rowNum, 2, 1, 5).setValues([["Active", uuid, link, now, now]]);
      log_(email, "create", "ok (retry) " + uuid);
      return { link: link };
    }

    // New person
    const max = Number(s.MAX_USERS) || 250;
    if (count >= max) {
      log_(email, "create", "refused: MAX_USERS reached");
      alertAdmin_("VPN user cap reached", email + " could not get a VPN user because MAX_USERS (" + max + ") is reached.");
      return { error: "No more VPN accounts can be created right now. Please contact " + s.ADMIN_EMAIL + "." };
    }

    const uuid = createHiddifyUser_(email, s);
    const link = buildLink_(uuid, s);
    sh.appendRow([email, "Active", uuid, link, now, now]);
    log_(email, "create", "ok " + uuid);

    if (count + 1 === Math.floor(max * 0.9)) {
      alertAdmin_("VPN users at 90% of cap", (count + 1) + " of " + max + " users created. Raise MAX_USERS in the Settings tab if needed.");
    }
    return { link: link };
  } finally {
    SpreadsheetApp.flush();
    lock.releaseLock();
  }
}

/* ---------- Hiddify API ---------- */

function createHiddifyUser_(email, s) {
  const uuid = Utilities.getUuid();
  const body = {
    uuid: uuid,
    name: email,
    usage_limit_GB: Number(s.USAGE_LIMIT_GB),
    package_days: Number(s.PACKAGE_DAYS),
    mode: String(s.MODE),
    comment: "Created by VPN sheet",
    enable: true
  };
  const r = hiddify_("post", "admin/user/", body);
  if (r.code < 200 || r.code >= 300) {
    throw new Error("Hiddify create user failed (" + r.code + "): " + r.text.slice(0, 300));
  }
  return (r.json && r.json.uuid) || uuid;
}

function hiddify_(method, path, body) {
  const p = config_();
  const url = "https://" + p.HIDDIFY_DOMAIN + "/" + p.ADMIN_PATH + "/api/v2/" + path;
  const opts = {
    method: method,
    headers: { "Hiddify-API-Key": p.ADMIN_UUID, "Accept": "application/json" },
    muteHttpExceptions: true,
    followRedirects: true
  };
  if (body) {
    opts.contentType = "application/json";
    opts.payload = JSON.stringify(body);
  }
  const res = UrlFetchApp.fetch(url, opts);
  const text = res.getContentText();
  let json = null;
  try { json = JSON.parse(text); } catch (e) {}
  return { code: res.getResponseCode(), text: text, json: json };
}

function buildLink_(uuid, s) {
  const p = config_();
  return String(s.LINK_TEMPLATE)
    .replace("{domain}", p.HIDDIFY_DOMAIN)
    .replace("{client_path}", p.CLIENT_PATH)
    .replace("{uuid}", uuid);
}

/* ---------- Admin tools ---------- */

// Turns Hiddify users on/off to match the Status column (Active / Inactive).
function syncStatus() {
  const sh = sheet_(SHEET_STAFF);
  const rows = sh.getDataRange().getValues();
  let on = 0, off = 0, failed = [];
  for (let i = 1; i < rows.length; i++) {
    const email = rows[i][0], status = String(rows[i][1]).trim(), uuid = rows[i][2];
    if (!email || !uuid) continue;
    const enable = status !== "Inactive";
    const r = hiddify_("patch", "admin/user/" + uuid + "/", { enable: enable });
    if (r.code >= 200 && r.code < 300) { enable ? on++ : off++; }
    else { failed.push(email + " (" + r.code + ")"); }
  }
  log_("(admin)", "sync status", "on " + on + ", off " + off + ", failed " + failed.length);
  notify_("Done. Active: " + on + ", turned off: " + off +
          (failed.length ? "\nFailed: " + failed.join(", ") : ""));
}

// Read-only check that the sheet can talk to Hiddify. Changes nothing.
function testHiddify() {
  const out = [];
  try {
    const p = config_();
    out.push("Domain: " + p.HIDDIFY_DOMAIN + " | admin path set | client path set");
    [["panel/info/", "Panel info"], ["admin/me/", "Your admin account"], ["admin/user/", "User list"]].forEach(([path, label]) => {
      try {
        const r = hiddify_("get", path);
        let detail = r.text.slice(0, 300);
        if (path === "admin/user/" && Array.isArray(r.json)) detail = r.json.length + " users visible to this admin";
        out.push(label + " → " + r.code + "\n" + detail);
      } catch (e) {
        out.push(label + " → could not connect: " + e);
      }
    });
    out.push("Example staff link:\n" + buildLink_("00000000-0000-0000-0000-000000000000", getSettings_()));
  } catch (e) {
    out.push("Setup problem: " + e);
  }
  const msg = out.join("\n\n");
  Logger.log(msg);
  notify_(msg);
}

/* ---------- Helpers ---------- */

function config_() {
  const props = PropertiesService.getScriptProperties();
  const p = {};
  ["HIDDIFY_DOMAIN", "ADMIN_PATH", "ADMIN_UUID", "CLIENT_PATH"].forEach(k => {
    const v = props.getProperty(k);
    if (!v) throw new Error("Script Property " + k + " is missing.");
    p[k] = String(v).trim().replace(/^https?:\/\//, "").replace(/^\/+|\/+$/g, "");
  });
  return p;
}

function getSettings_() {
  const s = {};
  DEFAULT_SETTINGS.forEach(([k, v]) => s[k] = v);
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_SETTINGS);
  if (sh) {
    sh.getDataRange().getValues().slice(1).forEach(r => {
      if (r[0] !== "" && r[1] !== "") s[String(r[0]).trim()] = r[1];
    });
  }
  return s;
}

function sheet_(name) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error("Tab '" + name + "' not found. Run VPN → 1. Set up sheet tabs.");
  return sh;
}

function log_(email, action, result) {
  try { sheet_(SHEET_LOG).appendRow([new Date(), email, action, result]); } catch (e) {}
}

function alertAdmin_(subject, body) {
  try { MailApp.sendEmail(getSettings_().ADMIN_EMAIL, "[VPN] " + subject, body); } catch (e) {}
}

function notify_(msg) {
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { Logger.log(msg); }
}
