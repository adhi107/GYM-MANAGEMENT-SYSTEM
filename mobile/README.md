# Formline mobile

Use Node 22.22 or newer in the Node 22 line, Expo SDK 54, and an Expo development build for hardware and push verification. The project includes a branded app icon, an Android adaptive icon, and a native sign-in screen with a matching tab bar.

1. Install dependencies with `npm ci` from the repository root.
2. Set `EXPO_PUBLIC_FORMLINE_API` to your HTTPS endpoint including `/api/v1`. The Android emulator fallback points to `http://10.0.2.2:8000/api/v1`. Use a reachable development service and compatible transport configuration for physical devices.
3. Start Metro with `npm run mobile`. Build or install a development client using your Expo project.
4. From `mobile/`, link the organization-owned EAS project and set its production API address, for example `https://gym.example.com/api/v1`. Set `EXPO_PUBLIC_EAS_PROJECT_ID` for push registration and configure FCM/APNs credentials in EAS. Run the EAS commands from `mobile/` and keep the root workspace lockfile and shared packages in the checkout.
5. Run `eas build --platform android --profile production` for a signed AAB. The `preview` profile builds an internal APK. Run `eas build --platform ios --profile production` for an iOS build.

Choose store-owned package and bundle identifiers and store signing credentials in the EAS credential manager or organization vault. Verify camera permissions, biometric keys, links, push delivery, recovery and revocation on physical devices before submission.

