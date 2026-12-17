# Setting up google-contacts-mcp on Windows (personal build)

This sets up the `yannick/main` build so Claude Desktop starts the server itself over stdio, using a sign-in saved once on this PC. You don't need a background server or a bridge.

Commands below are for **PowerShell**. Replace `<you>` with your Windows user folder name (look at `echo $env:USERPROFILE`).

## 0. Prerequisites

Install Node.js LTS and Git if you don't have them:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Close and reopen PowerShell, then check: `node -v` (should be v22 or later) and `git --version`.

## 1. Google Cloud project (once, under your work Google Workspace account)

Sign in to <https://console.cloud.google.com/> with your work Google account.

1. **Create a project**, e.g. `contacts-mcp`, in your organization.
2. **Enable the People API**: *APIs & Services → Library →* search "Google People API" *→ Enable*.
3. **OAuth consent screen** (*Google Auth Platform*, formerly "OAuth consent screen"):
   - *Branding*: app name e.g. "Contacts MCP", your email as support and developer contact.
   - *Audience*: user type **Internal**. Internal apps need no Google verification, and their refresh tokens don't expire after 7 days the way "External / Testing" ones do.
   - *Data access → Add or remove scopes*: add these three:
     - `https://www.googleapis.com/auth/contacts`
     - `https://www.googleapis.com/auth/directory.readonly`
     - `https://www.googleapis.com/auth/contacts.other.readonly`
4. **OAuth client**: *Clients → Create client →* application type **Desktop app**, name e.g. "Claude Desktop". Copy the **Client ID** and **Client secret**.
5. **If sign-in is blocked** later with "access blocked / admin restricted": a Workspace admin in your organization may need to allow the app. In the Admin console go to *Security → Access and data control → API controls → Manage third-party app access*, add the OAuth client ID and mark it **Trusted**. This happens if access to Contacts is restricted for the domain.

## 2. Install

Use a stable folder, because Claude Desktop will point at it:

```powershell
mkdir "$env:USERPROFILE\mcp" -Force
git clone https://github.com/ytrottier/google-contacts-mcp "$env:USERPROFILE\mcp\google-contacts-mcp"
cd "$env:USERPROFILE\mcp\google-contacts-mcp"
git checkout yannick/main
npm.cmd ci
npm.cmd run build
```

This guide uses `npm.cmd` rather than `npm`: on Windows, PowerShell blocks the `npm` script by default, and `npm.cmd` does the same thing without that block.

Photos are read from subfolders of one top-level photo folder, here your `Pictures` folder. You name the subfolder each time you ask for a photo, for example "from jane.jpg in my contact-photos folder". Create a first subfolder:

```powershell
mkdir "$env:USERPROFILE\Pictures\contact-photos" -Force
```

The tool can never read anything outside the top-level folder. If you'd like your photos available from the cloud version too, you can choose a folder that Google Drive syncs instead, for example `G:\My Drive`. See `SHARING.md`.

## 3. Sign in once

```powershell
cd "$env:USERPROFILE\mcp\google-contacts-mcp"
$env:GOOGLE_CLIENT_ID = "<client id>.apps.googleusercontent.com"
$env:GOOGLE_CLIENT_SECRET = "<client secret>"
npm.cmd run auth
```

Your browser opens Google's consent screen. (If it doesn't, copy the URL printed in PowerShell.) Approve it, and you should see "Signed in to google-contacts-mcp". The refresh token is saved to `%APPDATA%\google-contacts-mcp\token.json`.

Run `npm.cmd run auth` again whenever Claude reports that the sign-in has expired or been revoked, for example after you remove the app's access in your Google account.

## 4. Claude Desktop configuration

Open the config file. The easiest way is from Claude Desktop: *Settings → Developer → Edit Config*. The file is `%APPDATA%\Claude\claude_desktop_config.json`. Add the server under `mcpServers`, keeping any other servers you already have:

```json
{
  "mcpServers": {
    "Contacts (laptop)": {
      "command": "node",
      "args": ["C:\\Users\\<you>\\mcp\\google-contacts-mcp\\dist\\main.js"],
      "env": {
        "GOOGLE_CLIENT_ID": "<client id>.apps.googleusercontent.com",
        "GOOGLE_CLIENT_SECRET": "<client secret>",
        "GOOGLE_CONTACTS_TOKEN_FILE": "C:\\Users\\<you>\\AppData\\Roaming\\google-contacts-mcp\\token.json",
        "PHOTO_ROOT": "C:\\Users\\<you>\\Pictures",
        "DISABLE_DELETE_TOOLS": "1"
      }
    }
  }
}
```

Notes:

- Backslashes in JSON paths must be doubled, as shown.
- `GOOGLE_CONTACTS_TOKEN_FILE` is the default location written out in full. Setting it explicitly means Claude Desktop reads the same file `npm.cmd run auth` wrote, even if the Store version of Claude Desktop redirects `%APPDATA%` for its child processes.
- `PHOTO_ROOT` is the top-level photo folder. Each request names a subfolder inside it. If you set this up earlier with `PHOTO_DIR`, that still works, but the subfolder is now named in each request.
- `DISABLE_DELETE_TOOLS=1` hides the tools that permanently delete contacts, photos and labels.
- **About the client secret:** under Google's model, a Desktop-app client secret is not truly secret; it ships inside installed apps. Your real credential is the refresh token in `token.json`. Still, don't share or commit this config file or `token.json`. Anyone who has both can read and edit your contacts.

**Fully quit and restart Claude Desktop**: right-click the tray icon and choose *Quit*. Closing the window isn't enough. Under *Settings → Developer*, the `Contacts (laptop)` server should show as running.

## 5. Smoke test

In a new Claude chat:

1. *"Search my Google contacts for <a colleague you know is saved>."* This should return their details.
2. Create a throwaway contact: *"Create a contact named Test Person at company Testco with job title Tester."*
3. *"Update only the job title of Test Person to Chief Tester."* Then check in [Google Contacts](https://contacts.google.com) that the company is still **Testco**. This is the bug fixed in `fix/partial-name-org-update`.
4. Photo from file: save any small JPEG or PNG into `Pictures\contact-photos` as `test.jpg`. Ask *"Set Test Person's photo from test.jpg in my contact-photos folder."*
5. Delete the throwaway contact in the Google Contacts web UI, since the delete tools are disabled.

Everyday uses:

- *"Add the person from this email signature as a contact."*
- *"Find <name> in my other contacts and save them to my contacts."* This uses the people you've emailed but never saved.
- Crop a portrait from a Zoom/Teams screenshot, save it into `contact-photos`, then *"Set <name>'s photo from <file> in my contact-photos folder."* To avoid naming the folder each time, add a line such as "My contact photos are in the contact-photos folder" to your Claude instructions.

## 6. Recovery

The People API has no trash. If something goes wrong, open [Google Contacts](https://contacts.google.com), click *Settings (gear) → Undo changes*, and pick a time. This restores your whole contact list to how it was at any point in the last 30 days.

## Updating later

Do this when the code has changed and you want the laptop version to run the new code. It takes about 5 minutes. Your Google sign-in, your photo folder and your Claude Desktop settings are kept, so you don't need to redo steps 1, 3 or 4.

Copy each command below, paste it into PowerShell (right-click, or Ctrl+V), and press Enter.

1. **Quit Claude Desktop completely**: right-click its icon in the tray at the bottom right of the screen, near the clock, and choose *Quit*. If you don't see the icon, click the small **^** arrow there first. Closing the window isn't enough.
2. Open PowerShell: click **Start**, type `PowerShell`, and press Enter. A window opens with a line ending in `>`.
3. Go to the folder where you installed the server:

   ```powershell
   cd "$env:USERPROFILE\mcp\google-contacts-mcp"
   ```

   The line now ends in `google-contacts-mcp>`.
4. Get the new code:

   ```powershell
   git pull
   ```

   You should see a list of changed files, or `Already up to date.` Either way, carry on: the next two steps make sure Claude Desktop uses the code that's in the folder.
5. Install what the new code needs:

   ```powershell
   npm.cmd ci
   ```

   This takes a minute or two. Near the end, you should see a line like `added 300 packages, and audited 301 packages`. Lines starting with `npm warn` are normal.
6. Build it:

   ```powershell
   npm.cmd run build
   ```

   You should see two lines starting with `>`, then nothing else. If any line mentions `error`, the build failed: copy the text and ask for help before you start Claude Desktop again.
7. Start Claude Desktop again. Under *Settings → Developer*, `Contacts (laptop)` should show as running.
8. In a new chat, ask: *"Search my Google contacts for <a colleague you know is saved>."* You should see their details.
