# Hosting the Breath in Flow download page

The [download page](https://breathinflow.doublesharp.com/) runs independently of the app installers. The GitHub release workflow publishes installers when a version tag is pushed. The site is a manual deployment from the same repository.

## Production

In DoublePaaS, select the **Breath in Flow** project, **production** environment, and **breath-in-flow-site** Application on **DoublePaaS Production**. It uses the existing `coolify` destination. Resolve the Application by its exact domain and confirm the project and environment before deploying.

The Dockerfile build pack uses the repository root and `/site/Dockerfile`. A Node 22 stage runs the static build. Only the generated files and nginx configuration go into the runtime image. Traefik terminates HTTPS and forwards requests to nginx on internal port 80. Each instance is limited to 0.25 CPU and 64 MiB. The health check expects HTTP 200 at `GET /` on port 80.

There are no runtime credentials, persistent volumes, database migrations, or background jobs. The Git repository is the source for recovery.

## Build and publish

1. Run `node scripts/build-site.mjs` from a clean checkout with Node.js 22 or newer. The site needs no package installation. Verify the output in `dist/site`.
2. Push the reviewed commit to `main` in `doublesharp/breath-in-flow`. Record the last healthy deployment and its full Git commit. Check that no deployment is in progress for this Application.
3. Set the Application's Git commit SHA to the reviewed revision and deploy once. Leave automatic and preview deployments disabled. Follow the deployment to completion and confirm that the running site serves the expected revision.

The page reads public release metadata only when the download section comes into view. Downloads go to the project's GitHub Releases page if lookup fails. The in-page breathing demo runs locally. It stores no session or user data.

## Verify and roll back

Check that `GET /`, `GET /privacy.html`, and `GET /assets/horizon.webp` return 200 over HTTPS with the expected content types. Test the demo, keyboard controls, narrow layout, and download links against the latest published assets. With the API blocked, confirm the platform links still open the latest release.

Compare the responses for `index.html`, `site.js`, and `site.css` with the local build. If content, health, or links fail verification, restore the last healthy image in the Application's rollback view or set the Git commit SHA to the previous working revision and redeploy. Repeat the HTTPS checks. On a first deployment with no earlier image, correct the failing build before announcing the site.
