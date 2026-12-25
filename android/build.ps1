#Requires -Version 7.4
param([switch]$InitializeKey, [switch]$Publish)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$root = Split-Path $PSScriptRoot
$tools = Join-Path $env:ANDROID_HOME 'build-tools/36.0.0'
$platform = Join-Path $env:ANDROID_HOME 'platforms/android-36/android.jar'
$jdk = Join-Path $env:JAVA_HOME 'bin'
$base = Join-Path $root 'artifacts/android'
$out = Join-Path $base ('build-' + [guid]::NewGuid().ToString('N'))
$dest = Join-Path $root 'source/downloads'
$keys = Join-Path $env:USERPROFILE '.android/uesc-archive'
$store = Join-Path $keys 'release.p12'
$pw = Join-Path $keys 'release.dpapi'
$signer = "$tools/lib/apksigner.jar"
foreach ($required in $signer, $platform, "$jdk/javac.exe") {
    if (!(Test-Path -LiteralPath $required)) { throw "Missing $required" }
}
if ($InitializeKey) {
    if ((Test-Path $keys) -or (Test-Path "$dest/marathon.apk")) { throw 'Use the original signing key.' }
} elseif (!(Test-Path $store) -or !(Test-Path $pw)) {
    throw "Restore the signing key in $keys or use -InitializeKey for the first build only."
}

New-Item -ItemType Directory -Path "$out/assets","$out/generated","$out/classes","$out/dex" | Out-Null
Copy-Item -Path "$PSScriptRoot/offline/*" -Destination "$out/assets"
& node "$PSScriptRoot/export.mjs" "$out/assets"
& node "$PSScriptRoot/bundle.mjs" "$out/assets"
& "$tools/aapt2.exe" compile --dir "$PSScriptRoot/res" -o "$out/resources.zip"
& "$tools/aapt2.exe" link -I $platform --manifest "$PSScriptRoot/AndroidManifest.xml" -A "$out/assets" --java "$out/generated" -o "$out/base.apk" "$out/resources.zip"
$sources = (Get-ChildItem -LiteralPath "$PSScriptRoot/src" -Filter '*.java' -File).FullName
& "$jdk/javac.exe" "-J-Duser.language=en" -encoding UTF-8 -source 8 -target 8 -Xlint:-options -bootclasspath "$platform;$tools/core-lambda-stubs.jar" -d "$out/classes" "$out/generated/top/uesc/marathon/R.java" @sources
& "$jdk/jar.exe" --create --file "$out/classes.jar" -C "$out/classes" .
& "$jdk/java.exe" -cp "$tools/lib/d8.jar" com.android.tools.r8.D8 --min-api 26 --lib $platform --output "$out/dex" "$out/classes.jar"
& "$jdk/jar.exe" --update --file "$out/base.apk" -C "$out/dex" classes.dex
& "$tools/zipalign.exe" -f 4 "$out/base.apk" "$out/aligned.apk"

# Password protection is scoped to the Windows account. Never put signing credentials in the project.
try {
    if ($InitializeKey) {
        New-Item -ItemType Directory -Path $keys | Out-Null
        $env:UESC_KEY_PASS = [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(36))
        ConvertTo-SecureString $env:UESC_KEY_PASS -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $pw
        & "$jdk/keytool.exe" -genkeypair -alias archive -keystore $store -storetype PKCS12 -storepass:env UESC_KEY_PASS -keypass:env UESC_KEY_PASS -keyalg RSA -keysize 3072 -sigalg SHA256withRSA -validity 12000 -dname 'CN=UESC Marathon Archive'
    } else {
        $secure = (Get-Content -LiteralPath $pw -Raw).Trim() | ConvertTo-SecureString
        $env:UESC_KEY_PASS = [Net.NetworkCredential]::new('', $secure).Password
    }
    & "$jdk/java.exe" -jar $signer sign --ks $store --ks-key-alias archive --ks-pass env:UESC_KEY_PASS --v4-signing-enabled false --out "$out/marathon.apk" "$out/aligned.apk"
} finally {
    Remove-Item Env:UESC_KEY_PASS -ErrorAction SilentlyContinue
}
& "$tools/zipalign.exe" -c 4 "$out/marathon.apk"
$package = [IO.Compression.ZipFile]::OpenRead("$out/marathon.apk")
try {
    foreach ($asset in Get-ChildItem "$out/assets" -File) {
        $entry = $package.GetEntry('assets/' + $asset.Name)
        if (!$entry -or $entry.Length -ne $asset.Length) { throw "Invalid bundled asset $asset" }
    }
} finally {
    $package.Dispose()
}
$verified = & "$jdk/java.exe" -jar $signer verify --verbose --print-certs "$out/marathon.apk"
$verified
if ($Publish -and (Test-Path "$dest/marathon.apk")) {
    $prior = & "$jdk/java.exe" -jar $signer verify --print-certs "$dest/marathon.apk"
    $cert = $verified -match 'certificate SHA-256 digest:'
    if (!$cert -or (Compare-Object $cert ($prior -match 'certificate SHA-256 digest:'))) {
        throw 'The signing certificate differs from the published APK.'
    }
}
Copy-Item -LiteralPath "$out/marathon.apk" -Destination "$base/marathon.apk"
if ($Publish) {
    New-Item -ItemType Directory -Force -Path $dest | Out-Null
    Copy-Item -LiteralPath "$out/marathon.apk" -Destination "$dest/marathon.apk"
}
Get-FileHash "$base/marathon.apk" | Format-List
