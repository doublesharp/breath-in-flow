# Hosting the Breath in Flow download page

Publishing a regular version includes updating the [download page](https://breathinflow.doublesharp.com/). The tag starts the GitHub installer builds. Wait for the release to be publicly available with all installers before deploying the site. Skip this step for prereleases.

## Production

In DoublePaaS, select the **Breath in Flow** project, **production** environment, and **breath-in-flow-site** Application on **DoublePaaS Production**. It uses the existing `coolify` destination. Resolve the Application by its exact domain and confirm the project and environment before deploying.

The Dockerfile build pack uses the repository root and `/site/Dockerfile`. A Node 22 stage runs the static build. Only the generated files and nginx configuration go into the runtime image. Traefik terminates HTTPS and forwards requests to nginx on internal port 80. Each instance is limited to 0.25 CPU and 64 MiB. The health check expects HTTP 200 at `GET /` on port 80.

There are no runtime credentials, persistent volumes, database migrations, or background jobs. The Git repository is the source for recovery.

## Build and publish

1. Check that `gh release view --json tagName,assets` reports the intended stable version and all platform downloads. Run `node scripts/build-site.mjs` from a clean checkout with Node.js 22 or newer. The site needs no package installation. The builder reads `packages/web/package.json` and inserts the version into the main download button and the installer section.
2. Push the reviewed commit to `main` in `doublesharp/breath-in-flow`. Record the last healthy deployment and its full Git commit. Check that no deployment is in progress for this Application.
3. Set the Application's Git commit SHA to the reviewed revision and deploy once. Leave automatic and preview deployments disabled. Follow the deployment to completion and confirm that the running site serves the expected revision.

The page reads public release metadata only when the download section comes into view. The build embeds all seven direct installer links for the tagged version. A failed or incomplete lookup leaves those links and both labels intact. The release workflow checks the same file list before publishing. The in-page breathing demo runs locally. It stores no session or user data.

## Verify and roll back

Check that `GET /`, `GET /privacy.html`, and `GET /assets/horizon.webp` return 200 over HTTPS with the expected content types. Verify both version labels before scrolling and after the installer section loads. Match the seven platform links to the latest published GitHub assets and confirm that each download responds. Test the demo, keyboard controls, and narrow layout. With the API blocked, confirm the correct version remains visible and the platform links still open the latest release.

Compare the responses for `index.html`, `site.js`, and `site.css` with the local build. If content, health, or links fail verification, restore the last healthy image in the Application's rollback view or set the Git commit SHA to the previous working revision and redeploy. Repeat the HTTPS checks. On a first deployment with no earlier image, correct the failing build before announcing the site.
