# iOS notes

The full Xcode project (`Runner.xcodeproj/project.pbxproj`, build phases,
signing, asset catalog, etc.) has to be materialized with the Flutter
tooling rather than hand-written here. After cloning, run:

```
cd apps/mobile
flutter create . --project-name secondbrain --org com.secondbrain --platforms=ios,android
```

This will scaffold `ios/Runner.xcodeproj`, `ios/Runner/AppDelegate.swift`,
`ios/Podfile`, and friends **without overwriting** the files we've
committed (`ios/Runner/Info.plist`, `android/app/src/main/AndroidManifest.xml`,
`pubspec.yaml`, etc., because `flutter create` preserves existing files).

Then:

```
flutter pub get
cd ios && pod install && cd ..
flutter run
```

## Share extension (v0.2)

The `receive_sharing_intent` package on iOS requires a **native Swift share
extension** target that writes the shared payload into a shared App Group
and then deep-links back into the Flutter app. That involves:

1. Creating a new `Share Extension` target in Xcode (e.g. `ShareExtension`).
2. Enabling the `App Groups` capability on both `Runner` and `ShareExtension`
   with the same group id (e.g. `group.com.secondbrain.app`).
3. Writing a small `ShareViewController.swift` that extracts URLs / text /
   images from `NSItemProvider`s, writes them to the App Group
   `UserDefaults`, and opens the host app via a custom URL scheme.
4. Registering that URL scheme (`CFBundleURLTypes`) in the host `Info.plist`.

This is intentionally out of scope for v0.1 — on Android the share sheet
works via the manifest `<intent-filter>` entries without any native code.
For v0.1 iOS, use URL-scheme shortcuts or paste text directly into the app.

See https://pub.dev/packages/receive_sharing_intent for the canonical
recipe once you're ready to tackle it.
