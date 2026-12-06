# Smart Traders Premium Android package

The separate package is `site.dsmarttraders.premium`. It launches the existing Premium website through the user’s browser; it does not inject scripts, request app permissions, collect credentials, or change the main app.

For a public release, retain a separate release key owned by the Smart Traders repository owner. Android requires the same signing key for in-place updates. Keep an offline backup in the owner’s secure vault. Never place key material or passwords in Git or chat.

The signing workflow runs only from `codex/premium-android-signing`. Configure the private GitHub Actions environment `premium-android-signing` with an owner-approved deployment rule limited to this branch. It requires environment secrets `PREMIUM_KEYSTORE_BASE64` (an encrypted PKCS12 file encoded as single-line Base64) and `PREMIUM_KEYSTORE_PASSWORD`, with alias `premium-release`. For a new distinct key, create locally with `keytool -genkeypair -storetype PKCS12 -keystore premium-release.p12 -alias premium-release -keyalg RSA -keysize 3072 -validity 12000` and use the interactive password prompt. Enter the secrets directly in GitHub, not in an issue, message, workflow, or repository file.

A separate manual sign-off is recommended before making the verified app publicly downloadable. Keep the recorded signer SHA-256 certificate fingerprint and APK checksum. Test side-by-side installation and sign-in on Android before calling verification complete. The inspection workflow's unsigned output is never for installation or distribution.
