package top.uesc.marathon;

import java.io.*;
import java.nio.file.Files;
import java.util.Arrays;
import android.webkit.WebResourceResponse;
import org.json.JSONException;
import org.json.JSONObject;

// Run on a disposable Android emulator with the built site's index.json and version.json.
public final class OfflineStoreTest {
    private static void check(boolean condition) {
        if (!condition) throw new AssertionError("Unexpected offline store state");
    }

    private static void mustReject(OfflineStore store, OfflineStore.Fetch fetch) throws Exception {
        try {
            store.update(fetch);
            throw new AssertionError("Accepted an invalid update");
        } catch (IOException | JSONException expected) { }
    }

    private static byte[] read(OfflineStore store) throws IOException {
        try (InputStream in = store.open(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16384];
            for (int n; (n = in.read(buffer)) != -1;) out.write(buffer, 0, n);
            return out.toByteArray();
        }
    }

    public static void main(String[] args) throws Exception {
        byte[] pack = "beforeVOICEafter".getBytes("UTF-8");
        WebResourceResponse clip = LibraryResponse.open("audio.m4a", new ByteArrayInputStream(pack),6,5,"bytes=1-3");
        check(clip.getStatusCode() == 206 && clip.getMimeType().equals("audio/mp4"));
        check(clip.getResponseHeaders().get("Content-Range").equals("bytes 1-3/5"));
        byte[] block = new byte[20];
        check(clip.getData().read(block) == 3 && new String(block,0,3,"UTF-8").equals("OIC"));
        check(clip.getData().read() == -1);
        WebResourceResponse suffix = LibraryResponse.open("video.mp4",new ByteArrayInputStream(pack),6,5,"bytes=-2");
        check(suffix.getData().skip(1) == 1 && suffix.getData().read() == 'E' && suffix.getData().read() == -1);
        check(LibraryResponse.open("x.opus",new ByteArrayInputStream(pack),6,5,"bytes=5-").getStatusCode() == 416);
        WebResourceResponse full = LibraryResponse.open("/",new ByteArrayInputStream(pack),6,5,null);
        check(full.getStatusCode() == 200 && full.getMimeType().equals("text/html"));
        check(full.getData().read(block) == 5 && new String(block,0,5,"UTF-8").equals("VOICE"));
        System.out.println("PASS: packed pages, byte boundaries, partial, suffix and unsatisfied ranges");
        File dir = new File(args[0]);
        byte[] version = Files.readAllBytes(new File(dir, "version.json").toPath());
        byte[] index = Files.readAllBytes(new File(dir, "index.json").toPath());
        byte[] bundled = "{\"schema\":1,\"revision\":\"bundled\"}".getBytes("UTF-8");
        OfflineStore.Source source = () -> new ByteArrayInputStream(bundled);
        OfflineStore store = new OfflineStore(dir, source);
        check(Arrays.equals(read(store), bundled));
        mustReject(store, (path, max) -> path.equals("version.json") ? version : Arrays.copyOf(index, 100));
        check(Arrays.equals(read(store), bundled));
        check(store.update((path, max) -> {
            if (path.equals("version.json")) return version;
            check(path.startsWith("index.json?v=") && max == index.length);
            return index;
        }));
        OfflineStore reopened = new OfflineStore(dir, source);
        check(Arrays.equals(read(reopened), index));
        check(!reopened.update((path, max) -> {
            check(path.equals("version.json"));
            return version;
        }));

        JSONObject nextVersion = new JSONObject(new String(version, "UTF-8"));
        nextVersion.put("revision", String.format("%064d", 0));
        byte[] next = nextVersion.toString().getBytes("UTF-8");
        mustReject(reopened, (path, max) -> {
            if (path.equals("version.json")) return next;
            throw new IOException("Interrupted");
        });
        mustReject(reopened, (path, max) -> path.equals("version.json") ? next : new byte[max]);
        check(Arrays.equals(read(reopened), index));
        System.out.println("PASS: bundled fallback, full update, restart, unchanged, interrupted, bad digest");
    }
}
