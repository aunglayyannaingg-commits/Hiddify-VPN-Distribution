# Self-service VPN links with Hiddify Manager + Google Apps Script

People open one web page, sign in with their organization's Google account, and get their own Hiddify VPN link. Their first visit creates a Hiddify user for them automatically; later visits show the same link. Nothing is emailed, so nothing lands in spam.

```
User's phone / laptop
      │  opens the web app link (script.google.com/macros/s/.../exec)
      ▼
Google Apps Script   ← Code.gs + Page.html, attached to a Google Sheet
      │  1. checks the Google sign-in and the email domain
      │  2. reads / writes the Staff tab in the sheet
      │  3. creates the user in Hiddify via its API (new people only)
      ▼
Hiddify Manager panel  ← the VPN itself
```

Hosting is free: Google runs the page. No server or domain is needed for it.

## What you need

- A Google Workspace domain (only accounts from that domain can use the page).
- A Hiddify Manager panel (tested with v14.2, API v2) and an admin account on it that can add users. It does not need to be a super admin.
- The two files in this repo: `Code.gs` and `Page.html`.

## Step 1. Collect four values from Hiddify

Your admin link looks like:

```
https://vpn.example.com/ADMINPATH/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx/
```

A user's link looks like:

```
https://vpn.example.com/CLIENTPATH/yyyyyyyy-yyyy-yyyy-yyyy-yyyyyyyyyyyy/#name
```

| Value | Where it comes from |
|---|---|
| `HIDDIFY_DOMAIN` | The domain, without `https://` |
| `ADMIN_PATH` | The part right after the domain in your **admin** link |
| `ADMIN_UUID` | The long ID in your admin link. This is the API key: keep it secret |
| `CLIENT_PATH` | The part right after the domain in any **user** link. It is the same for every user; only the long ID after it differs |

If every user link has a different first part and no long dashed ID, you are looking at short links. Open the user's main link instead, or ask a super admin for **Settings → Very Advanced Settings → Proxy Path for Clients**.

## Step 2. Create the Google Sheet

1. Sign in with an account from your domain that should own the system, ideally a shared IT/admin account. The script runs and sends alerts as this account.
2. Create a new blank Google Sheet.
3. Share it with as few people as possible. It will hold everyone's VPN links.

## Step 3. Paste the script

1. In the sheet, open **Extensions → Apps Script**.
2. Click `Code.gs`, delete its contents, and paste the contents of `Code.gs` from this repo.
3. Click **+** next to Files → **HTML** and type exactly `Page` (no `.html`, capital P). Paste the contents of `Page.html`.
4. Click **Save**.

The HTML file must be named exactly `Page`, or you will get `No HTML file named Page was found`.

## Step 4. Add the secrets as Script Properties

In Apps Script, click the gear icon (**Project Settings**) → **Script Properties** → **Add script property**, and add:

| Property | Example |
|---|---|
| `HIDDIFY_DOMAIN` | `vpn.example.com` |
| `ADMIN_PATH` | `ADMINPATH` |
| `ADMIN_UUID` | your admin UUID |
| `CLIENT_PATH` | `CLIENTPATH` |

Click **Save script properties**. Secrets live here, never in the code, the sheet or this repo.

## Step 5. Create the tabs

1. Reload the sheet. A **VPN** menu appears after a few seconds.
2. Click **VPN → 1. Set up sheet tabs** and approve the permissions. Google shows an "unsafe" warning for any script you wrote yourself: **Advanced → Go to … (unsafe) → Allow**.
3. You now have **Staff** (filled automatically), **Settings** and **Log** tabs.

## Step 6. Adjust the settings

| Key | Default | Meaning |
|---|---|---|
| `APP_TITLE` | VPN Access | Title shown on the page |
| `ALLOWED_DOMAIN` | example.org | **Change this** to your Google Workspace domain |
| `USAGE_LIMIT_GB` | 10000 | Data limit per user for each reset period |
| `PACKAGE_DAYS` | 3650 | Days until the user expires (about 10 years) |
| `MODE` | monthly | When usage resets: `no_reset`, `monthly`, `weekly`, `daily` |
| `MAX_USERS` | 250 | Safety cap; no new users above this. An alert is sent at 90% |
| `ADMIN_EMAIL` | admin@example.org | **Change this.** Gets alerts on errors or when the cap is near |
| `LINK_TEMPLATE` | `https://{domain}/{client_path}/{uuid}/#VPN` | How each user's link is built |

`LINK_TEMPLATE` must produce the same shape of link your panel shows for a user. The text after `#` is the profile name shown in the Hiddify app.

## Step 7. Test the connection

Click **VPN → 2. Test Hiddify connection**. It only reads data.

| Result | Meaning |
|---|---|
| 200 on all three | Working |
| 401 / 403 | Wrong `ADMIN_UUID`, or this admin can't use the API |
| 404 | Wrong `ADMIN_PATH` or domain |
| Could not connect / timeout | Google can't reach the panel (firewall or IP restrictions) |
| Script Property … is missing | Recheck Step 4 |

Also check that the **Example staff link** matches the shape of a real user link.

## Step 8. Publish the page

1. **Deploy → New deployment**.
2. Click the gear next to "Select type" → **Web app**. Not **Library**: a library deployment gives no page.
3. **Execute as: Me**, **Who has access: Anyone within *your domain***.
4. **Deploy**, approve permissions, and copy the **Web app URL** ending in `/exec`.

For testing while you edit, use **Deploy → Test deployments → Web app** (URL ending in `/dev`). It always runs the latest saved code but only works for you.

## Step 9. Test, then share

1. Open the `/exec` link. Your Hiddify user is created and the page shows your link, a QR code and instructions.
2. Check the user appears in the panel, named with your email.
3. Add the link in Hiddify (**+ → Add from clipboard**) and connect.
4. Reload the page: same link, no second user.
5. Send the `/exec` link to everyone. It contains no key, so it is unlikely to be flagged as spam.

## Day-to-day

- **Someone leaves:** set their Status to **Inactive** in the Staff tab, then **VPN → Apply Active / Inactive to Hiddify**. Their link stops working and the page tells them to contact the admin.
- **Turn someone back on:** set Status to **Active** and run the same menu item.
- **More users than the cap:** raise `MAX_USERS`.
- **Errors:** check the **Log** tab; the admin email also gets the details.

## Updating the code

After editing, go to **Deploy → Manage deployments → pencil → Version: New version → Deploy**. The `/exec` URL stays the same. Without this step, users keep getting the old version.

## Security notes

- `ADMIN_UUID` gives full access to that Hiddify admin account. Use a separate admin account just for this script, with permission to add users only.
- Anyone who can edit the Apps Script project can read the Script Properties. Keep editors to a minimum.
- The Staff tab holds everyone's VPN links. Don't share the sheet widely.
- Never commit real domains, paths, UUIDs or links to the repository.

## Notes

- The page loads a small QR-code library from cdnjs.cloudflare.com. If that is blocked, the QR code doesn't show, but the link and Copy button still work.
- The "Open in Hiddify" button uses the `hiddify://import/` link. Some phones won't open it from inside a Google page; Copy link and the QR code always work.
- `Page.html` includes a Burmese instruction line next to the English one. Edit or remove it to suit your users.
