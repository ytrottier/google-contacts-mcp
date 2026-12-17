# Running google-contacts-mcp in the cloud (Google Cloud Run)

This puts the contacts server on Google Cloud Run, in your organization's Google Cloud project, so Claude can use it from the web, the mobile app, Cowork and cloud sessions, even with your laptop off. You then add it to Claude as a connector.

Only the person deploying the server needs this guide. People who just want to use it follow `SHARING.md`.

You can run two copies from the same code:

| Service | What it can do | Google permissions it asks for |
|---|---|---|
| `contacts-mcp` → **Contacts (cloud)** | everything except photos from files | contacts only |
| `contacts-mcp-drive` → **Contacts (cloud + Drive photos)** | the same, plus setting a photo from a Google Drive folder you name or from a web address, and showing which contact photos are placeholders | contacts + read-only Google Drive |

Each person who connects signs in with their own Google account, and the server only ever acts on that person's own contacts and Drive. The server stores no sign-ins: Claude holds each person's sign-in and sends it with each request.

All commands below go in **Google Cloud Shell**. Open <https://console.cloud.google.com>, select the project you used for the laptop setup, and click the **>_** icon at the top right. You need permission to deploy in that project. If a step is refused, ask whoever administers your organization's Google Cloud.

**Google Auth Platform** is the part of the console that manages sign-in (OAuth) settings. The quickest way in is the direct links below, which open it for whichever project is selected at the top of the page. You can also type "Google Auth Platform" in the console's search bar.

## 0. Link a billing account

Cloud Run, Cloud Build and Secret Manager only work in a project with a billing account linked, even when usage stays within Google's free tier. Without one, the commands below fail with "Billing account for project … is not found".

1. Open <https://console.cloud.google.com/billing/linkedaccount> with your project selected.
2. Click **Link a billing account** and choose your organization's billing account. If you can't see one, or aren't allowed to link it, ask whoever manages your organization's Google Cloud billing to link it, or to give you the *Billing Account User* role.
3. Optional but recommended: in **Billing → Budgets & alerts**, create a small monthly budget (for example $5) with email alerts, so any unexpected cost is flagged.

Light use with the settings below normally stays within the free tier.

## 1. Create a Web OAuth client

The laptop uses a *Desktop* client. The cloud needs a separate *Web application* client. Keep both.

1. Open <https://console.cloud.google.com/auth/clients> (**Google Auth Platform → Clients**) and click **Create client**.
2. Application type: **Web application**. Name: `Contacts MCP (cloud)`. If the form shows a checkbox about the client being used by an AI agent, tick it: Claude is the agent.
3. Leave *Authorized redirect URIs* empty for now. You'll add them in step 4.
4. Create, then copy the **Client ID** and **Client secret**.
5. Only if you'll run the Drive copy: first turn on the Google Drive API at <https://console.cloud.google.com/apis/library/drive.googleapis.com> (click **Enable**). Then open <https://console.cloud.google.com/auth/scopes> (**Google Auth Platform → Data access**), refresh the page, click **Add or remove scopes**, and add `https://www.googleapis.com/auth/drive.readonly`. The scope only appears in the list once the API is on.

## 2. Store the client in Secret Manager

In Cloud Shell, replacing the two placeholders:

```bash
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

printf '%s' 'PASTE-CLIENT-ID' | gcloud secrets create contacts-mcp-client-id --data-file=-
printf '%s' 'PASTE-CLIENT-SECRET' | gcloud secrets create contacts-mcp-client-secret --data-file=-

PROJECT_NUMBER=$(gcloud projects describe "$(gcloud config get-value project)" --format='value(projectNumber)')
for s in contacts-mcp-client-id contacts-mcp-client-secret; do
  gcloud secrets add-iam-policy-binding "$s" \
    --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
    --role=roles/secretmanager.secretAccessor
done

gcloud projects add-iam-policy-binding "$(gcloud config get-value project)" \
  --member="serviceAccount:${PROJECT_NUMBER}-compute@developer.gserviceaccount.com" \
  --role=roles/run.builder --condition=None
```

The last command lets Cloud Run build the code you upload. Without it, the deploy in step 3 fails with an error mentioning `storage.objects.get`.

## 3. Deploy

Get the code, and choose a Cloud Run region near you (the example is Montréal; see `gcloud run regions list`):

```bash
git clone -b yannick/main https://github.com/ytrottier/google-contacts-mcp
cd google-contacts-mcp
REGION=northamerica-northeast1
```

Deploy **Contacts (cloud)**:

```bash
gcloud run deploy contacts-mcp --source . \
  --region "$REGION" --allow-unauthenticated --min-instances 0 \
  --update-env-vars "DISABLE_DELETE_TOOLS=1,MCP_DISPLAY_NAME=Contacts (cloud)" \
  --set-secrets GOOGLE_CLIENT_ID=contacts-mcp-client-id:latest,GOOGLE_CLIENT_SECRET=contacts-mcp-client-secret:latest

URL=$(gcloud run services describe contacts-mcp --region "$REGION" --format='value(status.url)')
gcloud run services update contacts-mcp --region "$REGION" --update-env-vars MCP_BASE_URL=$URL
echo "$URL"
```

Optionally, deploy **Contacts (cloud + Drive photos)**. It uses the same commands, with a different service name and one extra setting:

```bash
gcloud run deploy contacts-mcp-drive --source . \
  --region "$REGION" --allow-unauthenticated --min-instances 0 \
  --update-env-vars "DISABLE_DELETE_TOOLS=1,ENABLE_DRIVE_PHOTOS=1,MCP_DISPLAY_NAME=Contacts (cloud + Drive photos)" \
  --set-secrets GOOGLE_CLIENT_ID=contacts-mcp-client-id:latest,GOOGLE_CLIENT_SECRET=contacts-mcp-client-secret:latest

DRIVE_URL=$(gcloud run services describe contacts-mcp-drive --region "$REGION" --format='value(status.url)')
gcloud run services update contacts-mcp-drive --region "$REGION" --update-env-vars MCP_BASE_URL=$DRIVE_URL
echo "$DRIVE_URL"
```

Notes:
- The first deploy asks to create an Artifact Registry repository. Answer **Y**.
- Builds take a few minutes.
- `--allow-unauthenticated` is needed because Claude connects from the internet. Access is controlled by the Google sign-in instead: your OAuth app is **Internal**, so only Google accounts in your organization can sign in. The server also only sends sign-in codes back to Claude and other known apps, and requires PKCE (Adam's 1.3.1 fix).
- If the deploy ends with "Setting IAM policy failed" and "do not belong to a permitted customer", your organization's policy (domain restricted sharing) blocks public ("allUsers") access. The service is deployed but not reachable yet. Instead of changing that policy, turn off Cloud Run's own invoker check on just this service, then let your Google Cloud administrator know you did:

  ```bash
  gcloud run services update contacts-mcp --region "$REGION" --no-invoker-iam-check
  ```

  Do the same for `contacts-mcp-drive` if you deploy it. Sign-in is still required: the server accepts only Google sign-ins issued to your OAuth client.
- `--min-instances 0` means the service sleeps when unused. The first request after a pause takes a few seconds, and the cost stays at or near zero for light use.
- `MCP_DISPLAY_NAME` is the name Claude suggests when someone adds the connector. Without it, it suggests "Google Contacts MCP Server".
- Each service has two addresses that both work: the deploy output's *Service URL* line prints one (with the project number), and the `echo` above prints the other (with a short code, ending in `.a.run.app`). Use the `echo` one everywhere: in `MCP_BASE_URL`, in step 4 and in step 5. If they differ, Claude won't show the service's name, and sign-in can fail.
- `DISABLE_DELETE_TOOLS=1` leaves out the tools that permanently delete contacts, photos and labels. To turn them on later for a service: `gcloud run services update contacts-mcp --region "$REGION" --remove-env-vars DISABLE_DELETE_TOOLS`.

## 4. Add the redirect addresses to the Web client

Back in <https://console.cloud.google.com/auth/clients>, open **Contacts MCP (cloud)** and add one *Authorized redirect URI* for each service you deployed:

- the printed `$URL` followed by `/callback`, for example `https://contacts-mcp-abc123-nn.a.run.app/callback`
- for the Drive copy, the printed `$DRIVE_URL` followed by `/callback`

Then click **Save**. It can take a few minutes to take effect.

## 5. Add it to Claude

In Claude (claude.ai or the desktop app), open the connectors directory (*Browse connectors*, or *Browse plugins* in some versions), click **Add**, then **Add custom connector**:

- Name: Claude fills it in from `MCP_DISPLAY_NAME`: `Contacts (cloud)`, or `Contacts (cloud + Drive photos)` for the Drive copy
- URL: the service address followed by `/mcp`, for example `https://contacts-mcp-abc123-nn.a.run.app/mcp`
- Sign-in method: leave it on **OAuth** (Claude detects it). OAuth client: **Automatic registration (DCR)**. You don't need to paste a client ID or secret.

Click **Add**. Claude opens Google's sign-in: sign in with your work Google account and allow the permissions.

If you don't see *Add custom connector*, the owner of your Claude organization may need to add it for the organization.

On your laptop, Claude Desktop will then show both "Contacts (laptop)" and "Contacts (cloud)". That works, but you can turn one off in Claude's connector settings to avoid having the same tools twice.

## 6. Smoke test, with your laptop off

From Claude on the web or your phone:

1. *"Search my Google contacts for <someone you know is saved>."*
2. *"Create a contact named Test Person at company Testco with job title Tester"*, then *"Update only the job title of Test Person to Chief Tester."* Check in Google Contacts that the company is still Testco.
3. Drive copy only: put a small JPEG in a Drive folder, for example `Headshots`. Ask *"Set Test Person's photo from test.jpg in my Headshots folder."* Then ask *"Set Test Person's photo from <the address of any JPEG or PNG on the web>"*, and *"Is Test Person's photo a placeholder?"*
4. Delete Test Person in the Google Contacts web page.

## Updating later

Do this when the code has changed and you want the cloud connectors to run the new version. It takes about 15 minutes, most of it waiting. The people using the connectors don't need to do anything: the addresses stay the same and nobody has to sign in again.

You need the same permission to deploy in the project as for the first setup.

**How to copy and paste the commands:** each command is in a grey box. Copy the whole box: on GitHub, click the copy icon at the box's top right; otherwise select all of its text and press Ctrl+C. Then click inside the Cloud Shell panel, press Ctrl+V, and press Enter.

### Open Cloud Shell

1. Go to <https://console.cloud.google.com> and sign in with your work Google account.
2. Look at the project name at the top left of the page. If it isn't the project the contacts servers run in, click it and choose that project.
3. At the top right, click the small **>_** icon (*Activate Cloud Shell*). A dark panel opens at the bottom of the page. It can take a minute to start.

   You should see a line ending in `$`, with your project's ID in brackets just before it. That's where you paste the commands.
4. If a box asks you to authorize Cloud Shell, click **Authorize**. It may only appear after you paste the first command.

### Get the new code

5. Paste this:

   ```bash
   cd ~/google-contacts-mcp && git pull
   ```

   You should see a list of changed files, or `Already up to date.` Either way, carry on.

   If you see `No such file or directory` instead, your Cloud Shell has no copy of the code yet (for example, someone else did the first setup). Paste this instead, which downloads a fresh copy:

   ```bash
   git clone -b yannick/main https://github.com/ytrottier/google-contacts-mcp ~/google-contacts-mcp && cd ~/google-contacts-mcp
   ```

### Find the region

The region is the place where your servers run. The update commands need it.

6. Paste this:

   ```bash
   gcloud run services list
   ```

   You should see a small table with a line for `contacts-mcp`, and one for `contacts-mcp-drive` if you set up the Drive copy. The **REGION** column shows the region, for example `northamerica-northeast1`.

   If it says `Listed 0 items`, the wrong project is selected: go back to step 2.
7. Type `REGION=` followed by the region from the table, with no spaces, and press Enter. For example:

   ```bash
   REGION=northamerica-northeast1
   ```

   This prints nothing. That's normal. If you close Cloud Shell or it restarts, do this step again before the next ones.

### Update the servers

8. Update **Contacts (cloud)** by pasting this:

   ```bash
   gcloud run deploy contacts-mcp --source . \
     --region "$REGION" --allow-unauthenticated --min-instances 0 \
     --update-env-vars "DISABLE_DELETE_TOOLS=1,MCP_DISPLAY_NAME=Contacts (cloud)" \
     --set-secrets GOOGLE_CLIENT_ID=contacts-mcp-client-id:latest,GOOGLE_CLIENT_SECRET=contacts-mcp-client-secret:latest
   ```

   It takes a few minutes. It's finished when you see a line starting with `Service URL:`.

   **If it also says "Setting IAM policy failed"**, that's harmless on an update. It appears when your organization blocks public access to Cloud Run services, and the first setup already worked around it (the `--no-invoker-iam-check` note in step 3). The new version is running. The message suggests another command to run, which mentions `allUsers`. **Don't run it.** It would try to open the service to everyone, which your organization's policy blocks on purpose, and the service doesn't need it.

   If it stops with a line starting with `ERROR:` and no `Service URL:`, the update didn't go through and the previous version keeps running. Copy the error and ask whoever administers your organization's Google Cloud for help.
9. If you set up **Contacts (cloud + Drive photos)**, update it too by pasting this:

   ```bash
   gcloud run deploy contacts-mcp-drive --source . \
     --region "$REGION" --allow-unauthenticated --min-instances 0 \
     --update-env-vars "DISABLE_DELETE_TOOLS=1,ENABLE_DRIVE_PHOTOS=1,MCP_DISPLAY_NAME=Contacts (cloud + Drive photos)" \
     --set-secrets GOOGLE_CLIENT_ID=contacts-mcp-client-id:latest,GOOGLE_CLIENT_SECRET=contacts-mcp-client-secret:latest
   ```

   Again, wait for `Service URL:`. "Setting IAM policy failed" is harmless here too. Don't run the command it suggests.

The settings from the first setup are kept, including `MCP_BASE_URL` and the client ID and secret, so there is nothing to change in the Google Cloud console or in Claude. You can close the Cloud Shell panel.

### Check that it works

10. In Claude, start a new chat with **Contacts (cloud)** turned on. Ask: *"Search my Google contacts for <someone you know is saved>."* You should see their details.
11. If you updated the Drive copy, start a new chat with **Contacts (cloud + Drive photos)** turned on, then:
    1. Ask: *"Create a contact named Test Person."*
    2. Ask: *"Is Test Person's photo a placeholder?"* Claude should say yes: a new contact only has the letter that Google puts in place of a photo.
    3. On any web page, right-click a photo and choose **Copy image address** (in some browsers, *Copy image link*). In Claude, type *"Set Test Person's photo from "*, paste the address, and send. Claude should say the photo was set. If it says the address gave a web page or a WebP image, try another photo: only JPEG and PNG images work.
    4. Open [Google Contacts](https://contacts.google.com) and check that Test Person has the photo. Then delete Test Person there.
