#Requires -Version 7.4
param([Parameter(Mandatory)][ValidatePattern('^emulator-\d+$')][string]$Serial)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = Split-Path (Split-Path $PSScriptRoot)
$tools = "$env:ANDROID_HOME/build-tools/36.0.0"
$platform = "$env:ANDROID_HOME/platforms/android-36/android.jar"
$adb = "$env:ANDROID_HOME/platform-tools/adb.exe"
$jdk = "$env:JAVA_HOME/bin"
$out = "$root/artifacts/android/test-store"
$remote = '/data/local/tmp/uesc-store-' + [guid]::NewGuid().ToString('N')
New-Item -ItemType Directory -Force -Path "$out/classes","$out/dex" | Out-Null
& "$jdk/javac.exe" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$platform;$tools/core-lambda-stubs.jar" -d "$out/classes" "$root/android/src/OfflineStore.java" "$root/android/src/LibraryResponse.java" "$PSScriptRoot/OfflineStoreTest.java"
& "$jdk/jar.exe" --create --file "$out/test.jar" -C "$out/classes" .
& "$jdk/java.exe" -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --min-api 26 --lib $platform --output "$out/dex" "$out/test.jar"
& $adb -s $Serial shell mkdir $remote
& $adb -s $Serial push "$out/dex/classes.dex" "$root/public/offline/index.json" "$root/public/offline/version.json" "$remote/"
& $adb -s $Serial shell chmod 444 "$remote/classes.dex"
& $adb -s $Serial shell "CLASSPATH=$remote/classes.dex app_process /system/bin top.uesc.marathon.OfflineStoreTest $remote"
