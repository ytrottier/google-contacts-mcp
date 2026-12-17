# Updating the cloud contacts servers (December 2026)

Done one step at a time in chat. This file is the full list, for reference.

1. Open https://console.cloud.google.com and sign in with your work Google account.
2. At the top left, check the project name. If it isn't the one used for the contacts server, click it and pick that one.
3. At the top right, click the small **>_** icon ("Activate Cloud Shell"). A black panel opens at the bottom. If asked, click **Authorize**.
4. Get the new code: `cd ~/google-contacts-mcp && git pull`
   - If it says "No such file or directory": `git clone -b yannick/main https://github.com/ytrottier/google-contacts-mcp ~/google-contacts-mcp && cd ~/google-contacts-mcp`
5. Find the region: `gcloud run services list`, read the REGION column, then type `REGION=` followed by it (no spaces).
6. Update the plain cloud server:
   `gcloud run deploy contacts-mcp --source . --region "$REGION" --allow-unauthenticated --min-instances 0 --update-env-vars "DISABLE_DELETE_TOOLS=1,MCP_DISPLAY_NAME=Contacts (cloud)" --set-secrets GOOGLE_CLIENT_ID=contacts-mcp-client-id:latest,GOOGLE_CLIENT_SECRET=contacts-mcp-client-secret:latest`
   Wait for "Service URL". "Setting IAM policy failed" can be ignored.
7. Update the Drive photos server:
   `gcloud run deploy contacts-mcp-drive --source . --region "$REGION" --allow-unauthenticated --min-instances 0 --update-env-vars "DISABLE_DELETE_TOOLS=1,ENABLE_DRIVE_PHOTOS=1,MCP_DISPLAY_NAME=Contacts (cloud + Drive photos)" --set-secrets GOOGLE_CLIENT_ID=contacts-mcp-client-id:latest,GOOGLE_CLIENT_SECRET=contacts-mcp-client-secret:latest`
   Same as step 6.
8. Test, in a new Claude chat with "Contacts (cloud + Drive photos)" on:
   - "Create a contact named Test Person."
   - "Is Test Person's photo a placeholder?" (should say yes)
   - Right-click any photo on the web, choose "Copy image address", then: "Set Test Person's photo from" + paste.
   - Check the photo in Google Contacts, then delete Test Person there.
