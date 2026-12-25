package top.uesc.marathon;

import android.content.*;
import android.net.*;
import android.util.AtomicFile;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import org.json.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicLong;
import java.util.zip.GZIPInputStream;

// The WebView keeps its HTTPS origin. Only public paths in the catalog can be
// answered locally. The directory is replaced after all new blocks verify.
final class Library {
    private static final String ORIGIN = "https://marathon.uesc.top";
    private static final int MB = 1024 * 1024;
    private static final Set<String> CORE = new HashSet<>(Arrays.asList("home","base"));
    private static final Set<String> PICTURES = new HashSet<>(Arrays.asList(
            "looks","models","covers","stories","guides","points"));
    private static Library instance;
    static synchronized Library get(Context context) {
        if (instance == null) instance = new Library(context.getApplicationContext());
        return instance;
    }

    private final Context context;
    private final File folder, recent;
    private final AtomicFile catalog, directory;
    private final SharedPreferences settings;
    private final ExecutorService updater = Executors.newSingleThreadExecutor();
    private final ExecutorService pool = Executors.newFixedThreadPool(3);
    private final Set<String> bundled = new HashSet<>();
    private volatile Map<String,JSONObject> groups, saved;
    private volatile Map<String,Entry> paths;
    private String release;
    private volatile boolean running, cancelled, automatic;
    private volatile String task = "", error = "";
    private final AtomicLong done = new AtomicLong();

    private Library(Context context) {
        this.context = context;
        folder = new File(context.getFilesDir(), "library-v1");
        recent = new File(context.getCacheDir(), "pictures-v1");
        catalog = new AtomicFile(new File(folder,"catalog.json"));
        directory = new AtomicFile(new File(folder,"saved.json"));
        settings = context.getSharedPreferences("library-v1",Context.MODE_PRIVATE);
    }

    private static final class Entry {
        final String hash;
        final int offset, length;
        final boolean picture;
        Entry(String key, int pos, int len, boolean lazy) {
            hash = key; offset = pos; length = len; picture = lazy;
        }
    }

    private static String utf8(byte[] bytes) { return new String(bytes,StandardCharsets.UTF_8); }
    private static void write(AtomicFile file, byte[] bytes) throws IOException {
        FileOutputStream out = file.startWrite();
        try {
            out.write(bytes);
            file.finishWrite(out);
        } catch (IOException e) {
            file.failWrite(out);
            throw e;
        }
    }

    private static Map<String,JSONObject> parse(byte[] bytes) throws JSONException, IOException {
        JSONObject data = new JSONObject(utf8(bytes));
        if (data.getInt("schema") != 1) throw new IOException("Unsupported library");
        JSONArray list = data.getJSONArray("groups");
        Map<String,JSONObject> result = new LinkedHashMap<>();
        for (int i = 0; i < list.length(); i++) {
            JSONObject g = list.getJSONObject(i);
            String id = g.getString("id");
            if (!id.matches("[a-z-]+") || !g.has("version") || g.getJSONArray("label").length() != 2)
                throw new IOException("Invalid group");
            JSONArray parts = g.getJSONArray("parts");
            long total = 0;
            for (int j = 0; j < parts.length(); j++) {
                JSONArray part = parts.getJSONArray(j);
                int size = part.getInt(1);
                if (size < 1 || size > 64*MB || !part.getString(0).matches("[0-9a-f]{64}"))
                    throw new IOException("Invalid block");
                total += size;
                if (part.get(2) instanceof String) validate(part.getString(2));
                else {
                    JSONArray files = part.getJSONArray(2);
                    long sum = 0;
                    for (int k = 0; k < files.length(); k++) {
                        JSONArray row = files.getJSONArray(k);
                        validate(row.getString(0));
                        if (row.getInt(1) < 1) throw new IOException("Invalid size");
                        sum += row.getInt(1);
                    }
                    if (sum != size) throw new IOException("Incorrect block length");
                }
            }
            if (total != g.getLong("size") || total == 0) throw new IOException("Invalid group size");
            result.put(id,g);
        }
        if (!result.keySet().containsAll(CORE)) throw new IOException("Missing core");
        return result;
    }

    private static void validate(String path) throws IOException {
        if (!path.startsWith("/") || path.startsWith("//") || path.contains("\\") || path.contains("/../")
                || path.startsWith("/schemas/api/") || path.startsWith("/downloads/") || path.equals("/app/local-cache"))
            throw new IOException("Invalid path");
    }

    private synchronized void load() throws IOException, JSONException {
        if (paths != null) return;
        folder.mkdirs();
        recent.mkdirs();
        byte[] manifest;
        try (InputStream in = context.getAssets().open("library.json");
             ByteArrayOutputStream buffer = new ByteArrayOutputStream()) {
            byte[] bytes = new byte[16384];
            int n;
            while ((n = in.read(bytes)) != -1) buffer.write(bytes,0,n);
            manifest = buffer.toByteArray();
        }
        groups = parse(manifest);
        release = OfflineStore.sha256(manifest);
        Map<String,JSONObject> initial = new LinkedHashMap<>();
        for (String id : CORE) {
            initial.put(id,groups.get(id));
            JSONArray parts = groups.get(id).getJSONArray("parts");
            for (int i = 0; i < parts.length(); i++) bundled.add(parts.getJSONArray(i).getString(0));
        }
        saved = initial;
        try {
            byte[] cached = catalog.readFully();
            groups = parse(cached);
            release = OfflineStore.sha256(cached);
        } catch (IOException | JSONException ignored) { /* Use the signed catalog. */ }
        try {
            Map<String,JSONObject> previous = parse(directory.readFully());
            for (Map.Entry<String,JSONObject> entry : previous.entrySet()) {
                if (complete(entry.getValue())) initial.put(entry.getKey(),entry.getValue());
                else settings.edit().remove("checked").apply();
            }
        } catch (IOException | JSONException ignored) { /* First run or incomplete directory. */ }
        rebuild();
    }

    private boolean complete(JSONObject group) throws JSONException {
        JSONArray parts = group.getJSONArray("parts");
        for (int j=0; j<parts.length(); j++) {
            JSONArray p = parts.getJSONArray(j);
            String key = p.getString(0);
            if (!bundled.contains(key) && new File(folder,key).length() != p.getInt(1)) return false;
        }
        return true;
    }

    private void rebuild() throws JSONException {
        Map<String,Entry> routes = new HashMap<>();
        for (String id : PICTURES) {
            if (saved.containsKey(id) || !groups.containsKey(id)) continue;
            JSONArray parts = groups.get(id).getJSONArray("parts");
            for (int j=0; j<parts.length(); j++) {
                JSONArray p = parts.getJSONArray(j);
                if (p.get(2) instanceof String)
                    routes.put(p.getString(2),new Entry(p.getString(0),0,p.getInt(1),true));
            }
        }
        for (JSONObject group : saved.values()) {
            JSONArray parts = group.getJSONArray("parts");
            for (int j=0; j<parts.length(); j++) {
                JSONArray p = parts.getJSONArray(j);
                String hash = p.getString(0);
                if (p.get(2) instanceof String) routes.put(p.getString(2),new Entry(hash,0,p.getInt(1),false));
                else {
                    JSONArray entries = p.getJSONArray(2);
                    int offset = 0;
                    for (int k=0; k<entries.length(); k++) {
                        JSONArray row = entries.getJSONArray(k);
                        routes.put(row.getString(0),new Entry(hash,offset,row.getInt(1),false));
                        offset += row.getInt(1);
                    }
                }
            }
        }
        paths = routes;
    }

    private void commit(Map<String,JSONObject> next) throws IOException, JSONException {
        JSONObject data = new JSONObject().put("schema",1).put("groups",new JSONArray(next.values()));
        write(directory,data.toString().getBytes(StandardCharsets.UTF_8));
        saved = next;
        rebuild();
    }

    private String network() {
        ConnectivityManager cm = context.getSystemService(ConnectivityManager.class);
        NetworkCapabilities caps = cm.getNetworkCapabilities(cm.getActiveNetwork());
        if (caps == null) return "offline";
        return caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "wifi" : "other";
    }

    boolean wifiOnly() { return settings.getBoolean("wifi",false); }
    boolean allowed() { return !wifiOnly() || network().equals("wifi"); }

    private static byte[] verified(String path, String hash, int size, boolean gzip) throws IOException {
        if (size < 1 || size > 64*MB || !hash.matches("[a-f0-9]{64}")) throw new IOException("Invalid size");
        String url = ORIGIN + Uri.encode(path,"/") + "?v=" + hash.substring(0,12);
        byte[] bytes = OfflineStore.fetch(url,size);
        if (gzip && bytes.length != size) {
            try (DataInputStream input = new DataInputStream(new GZIPInputStream(new ByteArrayInputStream(bytes)))) {
                bytes = new byte[size];
                input.readFully(bytes);
                if (input.read() != -1) throw new IOException("Invalid compressed block");
            }
        }
        if (bytes.length != size || !OfflineStore.sha256(bytes).equals(hash)) throw new IOException("Integrity");
        return bytes;
    }

    private void refresh() throws IOException, JSONException {
        String url = ORIGIN + "/app/release.json?check=" + System.currentTimeMillis();
        JSONObject version = new JSONObject(utf8(OfflineStore.fetch(url,1024)));
        String hash = version.getString("hash");
        if (version.getInt("schema") != 1 || version.getInt("size") > 8*MB) throw new IOException("Catalog");
        if (hash.equals(release)) return;
        byte[] data = verified("/app/library.json",hash,version.getInt("size"),false);
        Map<String,JSONObject> latest = parse(data);
        write(catalog,data);
        release = hash;
        groups = latest;
        rebuild();
    }

    private void check() throws IOException {
        if (cancelled || (automatic && !allowed())) throw new InterruptedIOException("Stopped");
    }

    private void install(String id) throws Exception {
        JSONObject group = groups.get(id);
        if (group == null || current(id) && (automatic || complete(group))) return;
        JSONArray parts = group.getJSONArray("parts");
        done.set(0);
        task = id;
        if (folder.getUsableSpace() < 4*MB) throw new IOException("Space");
        Set<String> unique = new HashSet<>();
        List<Callable<Void>> work = new ArrayList<>();
        for (int j=0; j<parts.length(); j++) {
            JSONArray p = parts.getJSONArray(j);
            String hash = p.getString(0);
            int size = p.getInt(1);
            File target = new File(folder,hash);
            if (!unique.add(hash) || bundled.contains(hash) || target.length() == size) {
                done.addAndGet(size);
                continue;
            }
            String path = p.get(2) instanceof String ? p.getString(2) : "/app/packs/" + hash + ".bin";
            work.add(() -> {
                try {
                    check();
                    File picture = new File(recent,hash);
                    if (picture.length() != size || !picture.renameTo(target)) {
                        byte[] bytes = verified(path,hash,size,"gzip".equals(p.optString(3)));
                        check();
                        write(new AtomicFile(target),bytes);
                    }
                    if (target.length() != size) throw new IOException("Write failed");
                    done.addAndGet(size);
                    return null;
                } catch (Exception e) {
                    cancelled = true;
                    throw e;
                }
            });
        }
        for (Future<Void> future : pool.invokeAll(work)) future.get();
        check();
        Map<String,JSONObject> next = new LinkedHashMap<>(saved);
        next.put(id,group);
        commit(next);
    }

    private boolean current(String id) throws JSONException {
        return saved.containsKey(id) && groups.get(id).getString("version").equals(saved.get(id).getString("version"));
    }

    private void collect() throws JSONException {
        Set<String> keep = new HashSet<>();
        for (JSONObject group : saved.values()) {
            JSONArray parts = group.getJSONArray("parts");
            for (int j=0; j<parts.length(); j++) keep.add(parts.getJSONArray(j).getString(0));
        }
        File[] files = folder.listFiles();
        if (files != null) for (File file : files) {
            String name = file.getName();
            if (name.matches("[a-f0-9]{64}(\\.new)?") && !keep.contains(name)) file.delete();
        }
    }

    private synchronized long pictures(long max) {
        File[] files = recent.listFiles();
        if (files == null) return 0;
        long size = 0;
        for (File f : files) size += f.length();
        if (size > max) {
            Arrays.sort(files,Comparator.comparingLong(File::lastModified));
            for (File f : files) {
                if (size <= max) break;
                long n = f.length();
                if (f.delete()) size -= n;
            }
        }
        return size;
    }

    private InputStream picture(String path, Entry entry) throws IOException {
        File file = new File(recent,entry.hash);
        if (file.length() == entry.length) {
            file.setLastModified(System.currentTimeMillis());
            return new FileInputStream(file);
        }
        if (entry.length > 4*MB || network().equals("offline")) return null;
        byte[] bytes = verified(path,entry.hash,entry.length,false);
        synchronized (this) {
            try {
                write(new AtomicFile(file),bytes);
                pictures(48*MB);
            } catch (IOException ignored) { /* The online image can still be displayed. */ }
        }
        return new ByteArrayInputStream(bytes);
    }

    private void run(String action) throws Exception {
        load();
        String id = action.substring(action.indexOf(':') + 1);
        if (action.startsWith("remove:") || action.equals("clear")) {
            boolean all = action.equals("clear");
            Map<String,JSONObject> next = new LinkedHashMap<>(saved);
            next.keySet().removeIf(k -> !CORE.contains(k) && (all || k.equals(id)));
            commit(next);
            if (all || id.equals("art")) settings.edit().putBoolean("noArt",true).apply();
            if (all) pictures(0);
            collect();
            return;
        }
        if (network().equals("offline")) { error = "offline"; return; }
        check();
        refresh();
        if (action.startsWith("get:")) {
            install(id);
            if (id.equals("art")) settings.edit().putBoolean("noArt",false).apply();
        } else {
            for (String key : groups.keySet()) {
                if (saved.containsKey(key) || key.equals("art") && !settings.getBoolean("noArt",false)) install(key);
            }
            settings.edit().putLong("checked",System.currentTimeMillis()).apply();
        }
        collect();
    }

    synchronized boolean start(String action, Runnable finished) {
        if (running) return false;
        automatic = action.equals("auto");
        if (automatic && (!allowed() || System.currentTimeMillis() - settings.getLong("checked",0) < 1800000L))
            return false;
        task = "check";
        error = "";
        cancelled = false;
        running = true;
        updater.execute(() -> {
            try {
                run(action);
            } catch (Exception e) {
                if (!error.equals("cancel")) error = folder.getUsableSpace() < 8*MB ? "space" : "failed";
            } finally {
                running = false;
                if (finished != null) finished.run();
            }
        });
        return true;
    }

    synchronized void stop() {
        if (running) { error = "cancel"; cancelled = true; }
    }

    private JSONObject command(String action) throws JSONException {
        if (action.equals("cancel")) stop();
        else if (action.matches("wifi:[01]")) {
            settings.edit().putBoolean("wifi",action.endsWith("1")).apply();
            if (automatic && !allowed()) stop();
            LibraryJob.schedule(context);
        } else if (action.matches("sync|auto|clear|(?:get|remove):[a-z-]+")) start(action,null);
        Map<String,JSONObject> list = groups, installed = saved;
        JSONArray rows = new JSONArray();
        for (Map.Entry<String,JSONObject> pair : list.entrySet()) {
            String id = pair.getKey();
            JSONObject group = pair.getValue(), local = installed.get(id);
            rows.put(new JSONObject().put("id",id).put("label",group.getJSONArray("label"))
                    .put("size",group.getLong("size")).put("saved",local == null ? 0 : local.getLong("size"))
                    .put("current",local != null && local.getString("version").equals(group.getString("version"))));
        }
        String key = task;
        return new JSONObject().put("groups",rows).put("network",network()).put("error",error)
                .put("wifi",wifiOnly()).put("checked",settings.getLong("checked",0)).put("recent",pictures(48*MB))
                .put("busy",running ? new JSONObject().put("id",key).put("done",done.get()).put("automatic",automatic)
                    .put("size",list.containsKey(key) ? list.get(key).getLong("size") : 0) : JSONObject.NULL);
    }

    private static String header(WebResourceRequest r, String name) {
        for (Map.Entry<String,String> h : r.getRequestHeaders().entrySet())
            if (name.equalsIgnoreCase(h.getKey())) return h.getValue();
        return null;
    }

    WebResourceResponse handle(WebResourceRequest request, boolean refresh) {
        Uri uri = request.getUrl();
        String path = uri.getPath();
        if (path == null || path.startsWith("/schemas/api/") || path.startsWith("/downloads/")) return null;
        try {
            if (path.equals("/app/local-cache")) {
                String action = header(request,"X-UESC-Library");
                String origin = header(request,"Origin");
                if (!"POST".equals(request.getMethod()) || action == null || action.length() > 60 ||
                        (origin != null && !ORIGIN.equals(origin))) return null;
                load();
                byte[] data = command(action).toString().getBytes(StandardCharsets.UTF_8);
                return LibraryResponse.open("status.json",new ByteArrayInputStream(data),0,data.length,null);
            }
            if (refresh || !"GET".equals(request.getMethod())) return null;
            load();
            if (path.endsWith("/index.html")) path = path.substring(0,path.length()-10);
            Entry entry = paths.get(path);
            if (entry == null) return null;
            InputStream in = entry.picture ? picture(path,entry) : bundled.contains(entry.hash)
                    ? context.getAssets().open(entry.hash + ".bin")
                    : new FileInputStream(new File(folder,entry.hash));
            if (in != null) return LibraryResponse.open(path,in,entry.offset,entry.length,header(request,"Range"));
        } catch (IOException | JSONException | RuntimeException ignored) {
            // Fall through to normal WebView loading. No errors or local paths go to the page.
        }
        return null;
    }
}
