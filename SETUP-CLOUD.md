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

```bash
cd ~/google-contacts-mcp && git pull
```

Then set `REGION` again and re-run the `gcloud run deploy …` command for each service from step 3. The `MCP_BASE_URL` and the secrets are kept.
