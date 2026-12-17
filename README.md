# google-contacts-mcp

MCP server for Google Contacts - list, search, and manage contacts.

## Use Cases

**Email lookup**: "See the latest JIRA ticket that's come in. Can we email Sarah from the security team to get their input?" → finds Sarah's email and drafts the message.

**Business card capture**: After a networking event, snap photos of business cards → your assistant extracts the details and adds them as contacts with a note about where you met.

**Find connections**: "Who do I know at Google?" or "I'm visiting London next week - who should I catch up with?" → search your personal network.

**Call reminder**: "Remind me to call Mike at 3pm" → creates a calendar event with Mike's phone number attached so you can dial straight from the reminder.

**Contact updates**: You receive an out-of-office saying someone left their company with a new personal email → your assistant updates their contact automatically.

(These are just examples - any workflow that needs contact lookup or management can use this.)

## Setup

### 1. Create Google OAuth credentials

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (or use existing)
3. Enable the People API
4. Go to **APIs & Services** → **OAuth consent screen**, set up consent screen
5. Go to **APIs & Services** → **Credentials** → **Create Credentials** → **OAuth client ID**
6. Choose **Web application**
7. Add `http://localhost:3000/callback` to **Authorized redirect URIs**
8. Note your Client ID and Client Secret

### 2. Run the server

```bash
GOOGLE_CLIENT_ID='your-client-id' \
GOOGLE_CLIENT_SECRET='your-client-secret' \
MCP_TRANSPORT=http \
npm start
```

The server runs on `http://localhost:3000` by default. Change with `PORT=3001`.

By default the server only listens on `127.0.0.1`. To accept connections from other machines (e.g. when running in a container), set `HOST=0.0.0.0`.

### 3. Add to your MCP client

With the server running, follow the instructions on [install-mcp](https://adamjones.me/install-mcp/?url=http://localhost:3000/mcp), which generates the right config for your MCP client (Claude Code, Claude Desktop, Cursor, Cline, VS Code, and more).

### Alternative: stdio with a saved sign-in

To let an MCP client launch the server directly over stdio, create an OAuth client of type **Desktop app** and sign in once:

```bash
npm run build
GOOGLE_CLIENT_ID='your-client-id' GOOGLE_CLIENT_SECRET='your-client-secret' npm run auth
```

This opens your browser and saves a refresh token to `%APPDATA%\google-contacts-mcp\token.json` (Windows) or `~/.config/google-contacts-mcp/token.json` (elsewhere); override with `GOOGLE_CONTACTS_TOKEN_FILE`. Then configure your MCP client to run `node /path/to/dist/main.js` with the same `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` env vars. Access tokens are refreshed automatically. If the sign-in is revoked, run `npm run auth` again.

## Architecture

This server acts as an **OAuth proxy** to Google:

```mermaid
graph LR
    A[MCP client] <--> B[google-contacts-mcp] <--> C[Google OAuth/API]
```

1. Server advertises itself as an OAuth authorization server via `/.well-known/oauth-authorization-server`
2. `/register` returns the Google OAuth client credentials
3. `/authorize` redirects to Google, encoding the client's callback URL in state
4. `/callback` receives the code from Google and forwards to the client's callback
5. `/token` proxies token requests to Google, injecting client credentials
6. `/mcp` handles MCP requests, using the bearer token to call People API

The server holds no tokens or state - it just proxies OAuth to Google.

## Tools

| Tool | Description |
|------|-------------|
| `contacts_list` | List contacts with names, emails, phones, organizations, birthdays, events, URLs, addresses, nicknames, relations, IM usernames, genders, external IDs, client data, and custom fields |
| `contacts_search` | Search contacts by name, email, or phone |
| `directory_search` | Search organization directory for coworkers |
| `contact_get` | Get detailed info for a single contact |
| `contact_create` | Create a new contact |
| `contact_update` | Update an existing contact |
| `contact_delete` | Permanently delete a contact |
| `contact_photo_update` | Set or replace a contact's photo from base64 data; refuses data that isn't a complete, undamaged JPEG or PNG |
| `contact_photo_delete` | Remove a contact's photo |
| `contact_photo_update_from_file` | Set a contact's photo from a JPEG/PNG file in `PHOTO_DIR` (only available when `PHOTO_DIR` is set) |
| `contact_photo_update_from_drive` | Set a contact's photo from a JPEG/PNG file in a named Google Drive folder (only available when `ENABLE_DRIVE_PHOTOS=1`) |
| `contact_photo_update_from_url` | Set a contact's photo from a JPEG/PNG at a public https address, downloaded by the server (only available when `ENABLE_DRIVE_PHOTOS=1`) |
| `contact_groups_list` | List contact groups (labels) |
| `contact_group_get` | Get a contact group, including its members |
| `contact_group_create` | Create a new contact group |
| `contact_group_update` | Rename a contact group |
| `contact_group_delete` | Permanently delete a contact group |
| `contact_group_members_modify` | Add or remove contacts from a contact group |
| `other_contacts_list` | List "other contacts" (people you've interacted with but not saved) |
| `other_contacts_search` | Search "other contacts" by name, email, or phone |
| `other_contact_copy_to_contacts` | Save an "other contact" as a regular contact |

In HTTP mode, set `MCP_DISPLAY_NAME` to change the name the server suggests to MCP clients when they add it (default: "Google Contacts MCP Server").

`ENABLE_DRIVE_PHOTOS=1` sets the server up for photo work: it adds the Drive and web-address photo tools, asks for read-only Drive access, and makes `contact_get` show which photos are Google's generated placeholders and whether each was set on the contact or comes from the person's Google profile. The web-address tool only connects to public addresses over https on the standard port, checks every redirect, and accepts at most 5 MB.

The People API has no trash. Set `DISABLE_DELETE_TOOLS=1` to leave out `contact_delete`, `contact_photo_delete`, and `contact_group_delete`.

## Contributing

Pull requests are welcomed on GitHub! To get started:

1. Install Git and Node.js
2. Clone the repository
3. Install dependencies with `npm install`
4. Run `npm run test` to run tests
5. Build with `npm run build`

## Releases

Versions follow the [semantic versioning spec](https://semver.org/).

To release:

1. Use `npm version <major | minor | patch>` to bump the version
2. Run `git push --follow-tags` to push with tags
3. Wait for GitHub Actions to publish to the NPM registry.
