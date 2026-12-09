# GitHub Pages Admin Panel package

This directory is a static copy of the current `admin-panel/` site. It preserves the HTML entry point, CSS, JavaScript ES modules and their relative imports, existing images/assets, and hash routes. The source references `assets/images/favicon.png`, but that file does not exist; the package removes only that broken favicon link. The Blogger payload is in `blogger-page-payload.html`.

## Repository and Pages URL status

The inspected workspace has no `.git` directory, Git remote, current branch metadata, `.github/` Pages workflow, or local Pages configuration. Repository visibility also cannot be determined from these files. Therefore the owner and repository name are unknown; no GitHub Pages hostname is guessed.

Expected project-site URL format:

```text
https://<OWNER>.github.io/<REPOSITORY>/
```

If the repository is named `<OWNER>.github.io`, GitHub Pages instead serves the site from `https://<OWNER>.github.io/`. Confirm this in GitHub after the repository is identified. GitHub Pages publication is not configured or performed by this package. An optional **manual-trigger-only** workflow template is at `blogger-admin-prototype/deploy-pages.workflow.yml`. After identifying the repository and approving publication setup, copy it to `.github/workflows/deploy-admin-pages.yml`, set the repository's Pages source to **GitHub Actions**, then run it manually from the Actions tab. It does not deploy on push. GitHub's workflow uses the Pages artifact upload/deploy actions and requires the `pages: write` and `id-token: write` permissions. [GitHub Pages publishing source](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) · [GitHub Pages custom workflows](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

The files at the root of this directory are the site document root. When uploaded as a project site at a repository subpath, `index.html` references `./assets/...`; every local ES module import is relative to its importing module. These references therefore stay under the repository prefix without a build step. Do not add a leading slash to local asset or module paths.

## Local preview

From the repository root:

```powershell
node blogger-admin-prototype/preview-pages-admin.mjs
```

Open `http://127.0.0.1:8000/`. The preview server serves only the static package from localhost and has no third-party dependencies. The source app enables Firebase emulators only when `APP_CONFIG.useEmulators` is true; it is currently false. Loading the app initializes Firebase App Check and Firebase client services with the existing project configuration, so this preview is **not a safe place to exercise real sign-in or data actions**. Use it for page loading/layout inspection only. No emulator or Firebase operation is part of the local checks reported here.

## Blogger Page

1. Replace `<OWNER>` and `<REPOSITORY>` in `blogger-page-payload.html` with the confirmed GitHub Pages URL.
2. In Blogger, create a Page, switch the editor to HTML view, paste the payload, and save it as `admin` so Blogger assigns `/p/admin.html`.
3. The iframe keeps Admin Panel CSS and JavaScript in its own document and avoids theme CSS selectors colliding with the app. The Blogger theme and storefront remain unchanged. Blogger's surrounding header/footer may still appear around the page content.
4. The sandbox allows scripts, same-origin storage, forms, downloads, and popups required by the app while preventing the embedded page from navigating the Blogger top-level window. Do not remove the sandbox as a troubleshooting shortcut.

This is a Blogger wrapper payload, not a direct-load app bundle. The iframe source remains a different origin (`github.io`) from the Blogger page.

## Firebase and browser constraints

The copied `assets/js/core/config.js` retains the existing Firebase Web App configuration. `assets/js/core/firebase.js` retains `ReCaptchaEnterpriseProvider`, the App Check once-per-app guard, Auth browser-local persistence, and service initialization order. `assets/js/services/auth.js` retains the active-admin/role validation. No Rules, Auth, App Check, data, or contact submission settings were changed. No private credential or service-account key is included.

The Blogger theme initializes Firebase in its own document. An iframe is a separate JavaScript realm, so the Admin Panel must initialize its Firebase services and App Check instance independently inside the frame; there is no safe shared JS singleton across these documents. This is required for isolation and is not a second initialization within the Admin Panel itself.

Because the frame is cross-site, browser third-party storage policies, reCAPTCHA challenges, and Firebase Auth persistence need live-browser verification. Browser-local persistence may be partitioned or restricted in an embedded context. If the login flow does not persist reliably, do not weaken auth or sandboxing; pause and reassess the hosting/entry architecture.

After the real Pages hostname is known, add that hostname (for example `<OWNER>.github.io`, without the repository path) to the registered reCAPTCHA Enterprise key's allowed domains. Add it to Firebase Authentication's authorized domains if required by the selected sign-in flow. Do not enable App Check enforcement as part of this setup.

## Checks and limits

Local validation should confirm all local HTML/CSS/module references resolve from this folder and that JavaScript modules parse. The following require the actual GitHub Pages and Blogger origins and cannot be proven from this local package: Blogger editor save/publish retention of iframe markup, live frame loading, App Check token acquisition, Firebase Auth authorized-domain behavior, cross-site persistence, login/logout with the administrator account, and production admin authorization. Do not test those by enabling the Emulator or changing production Firebase settings.
