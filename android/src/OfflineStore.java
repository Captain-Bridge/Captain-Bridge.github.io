package top.uesc.marathon;

import android.util.AtomicFile;
import android.util.JsonReader;
import java.io.*;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import javax.net.ssl.HttpsURLConnection;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

// Only data is replaceable. The local reader, scripts and origin remain inside the signed APK.
final class OfflineStore {
    private static final int MAX_BYTES = 16 * 1024 * 1024;
    private static final String ROOT = "https://marathon.uesc.top/offline/";
    private final AtomicFile file;
    private final Source bundled;

    interface Source { InputStream open() throws IOException; }
    interface Fetch { byte[] get(String path, int limit) throws IOException; }

    OfflineStore(File directory, Source fallback) {
        file = new AtomicFile(new File(directory, "archive-v1.json"));
        bundled = fallback;
    }

    synchronized InputStream open() throws IOException {
        try {
            return file.openRead();
        } catch (FileNotFoundException missing) {
            return bundled.open();
        }
    }

    // The exporter writes schema and revision before rows. Read only the small JSON header.
    private String revision() throws IOException {
        try (JsonReader input = new JsonReader(new InputStreamReader(open(), StandardCharsets.UTF_8))) {
            input.beginObject();
            while (input.hasNext()) {
                String key = input.nextName();
                if (key.equals("revision")) return input.nextString();
                if (key.equals("rows")) break;
                input.skipValue();
            }
        }
        return "";
    }

    private static byte[] download(String path, int limit) throws IOException {
        // A previously cached manifest could hide the new digest for up to ten minutes.
        if (path.equals("version.json")) path += "?check=" + System.currentTimeMillis();
        return fetch(ROOT + path, limit);
    }

    static byte[] fetch(String url, int limit) throws IOException {
        HttpsURLConnection conn = (HttpsURLConnection) new URL(url).openConnection();
        conn.setUseCaches(false);
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(10000);
        conn.setReadTimeout(30000);
        conn.setRequestProperty("Cache-Control", "no-cache");
        try {
            if (conn.getResponseCode() != 200) throw new IOException("Offline data unavailable");
            try (InputStream in = conn.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream(limit)) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) != -1) {
                    if (out.size() + n > limit) throw new IOException("Offline data too large");
                    out.write(buffer, 0, n);
                }
                return out.toByteArray();
            }
        } finally {
            conn.disconnect();
        }
    }

    boolean update() throws IOException, JSONException {
        return update(OfflineStore::download);
    }

    boolean update(Fetch fetch) throws IOException, JSONException {
        JSONObject version = new JSONObject(new String(fetch.get("version.json", 4096), StandardCharsets.UTF_8));
        String next = version.getString("revision");
        String digest = version.getString("sha256");
        int size = version.getInt("size");
        if (version.getInt("schema") != 1 || !next.matches("[0-9a-f]{64}") ||
                !digest.matches("[0-9a-f]{64}") || size < 1 || size > MAX_BYTES) {
            throw new IOException("Unsupported archive version");
        }
        if (next.equals(revision())) return false;
        byte[] bytes = fetch.get("index.json?v=" + digest, size);
        if (bytes.length != size || !sha256(bytes).equals(digest)) throw new IOException("Invalid archive download");
        JSONObject data = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        JSONArray rows = data.getJSONArray("rows");
        JSONObject previews = data.getJSONObject("previews");
        if (data.getInt("schema") != 1 || !next.equals(data.getString("revision")) || rows.length() == 0) {
            throw new IOException("Invalid archive header");
        }
        for (int i = 0; i < rows.length(); i++) {
            JSONObject row = rows.getJSONObject(i);
            JSONArray variants = row.getJSONArray("variants");
            if (row.getString("title").isEmpty() || variants.length() == 0) throw new IOException("Invalid entry");
            for (int j = 0; j < variants.length(); j++) {
                JSONObject item = variants.getJSONObject(j);
                String link = item.getString("link");
                if (!link.startsWith("/") || link.startsWith("//") || link.contains("\\") ||
                        item.getJSONArray("sections").length() == 0 ||
                        (item.has("image") && !previews.getString(item.getString("image")).startsWith("data:image/webp;base64,")))
                    throw new IOException("Invalid variant");
            }
        }
        commit(bytes);
        return true;
    }

    private synchronized void commit(byte[] bytes) throws IOException {
        FileOutputStream output = file.startWrite();
        try {
            output.write(bytes);
            file.finishWrite(output);
        } catch (IOException e) {
            file.failWrite(output);
            throw e;
        }
    }

    static String sha256(byte[] bytes) {
        try {
            StringBuilder hex = new StringBuilder(64);
            for (byte b : MessageDigest.getInstance("SHA-256").digest(bytes)) {
                hex.append(Character.forDigit((b & 255) >>> 4, 16));
                hex.append(Character.forDigit(b & 15, 16));
            }
            return hex.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new AssertionError(impossible);
        }
    }
}
