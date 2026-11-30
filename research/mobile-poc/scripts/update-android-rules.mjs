import { readFile, writeFile } from 'node:fs/promises'

// These two Capacitor plugins still reference a ProGuard preset removed in AGP 9.
for (const name of ['@capacitor-community/background-geolocation', '@e-is/capacitor-bluetooth-serial']) {
  const file = new URL(`../node_modules/${name}/android/build.gradle`, import.meta.url)
  const source = await readFile(file, 'utf8')
  const updated = source.replace("getDefaultProguardFile('proguard-android.txt')", "getDefaultProguardFile('proguard-android-optimize.txt')")
  if (updated !== source) await writeFile(file, updated)
}
