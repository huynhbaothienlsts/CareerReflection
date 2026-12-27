# Google Apps Script deployment

1. Replace the current Apps Script source with `Code.gs`.
2. Run `setupResponses()` once and grant the requested spreadsheet permission.
3. Open **Deploy > Manage deployments**, edit the current web app deployment, choose **New version**, and deploy.
4. Keep **Execute as: Me** and allow access for the website's users.
5. If Google issues a new `/exec` URL, update `RESPONSES_API` in `app/components/SaveResponses.tsx`.

The five participant fields are appended after the existing response and completion columns, so previously stored rows are not shifted.
