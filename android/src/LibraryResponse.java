package top.uesc.marathon;

import android.webkit.WebResourceResponse;
import java.io.*;
import java.util.*;
import java.util.regex.*;

// A WebView response must end at the file boundary even if WebView ignores
// Content-Length. A block can contain hundreds of adjacent files.
final class LibraryResponse extends FilterInputStream {
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d*)-(\\d*)");
    private int remaining;

    private LibraryResponse(InputStream input, int offset, int size) throws IOException {
        super(input);
        while (offset > 0) {
            long n = input.skip(offset);
            if (n <= 0) throw new EOFException();
            offset -= n;
        }
        remaining = size;
    }

    @Override public int available() throws IOException { return Math.min(remaining, in.available()); }
    @Override public int read() throws IOException {
        if (remaining == 0) return -1;
        int value = in.read();
        if (value >= 0) remaining--;
        return value;
    }
    @Override public int read(byte[] b, int off, int len) throws IOException {
        if (len == 0) return 0;
        if (remaining == 0) return -1;
        int n = in.read(b, off, Math.min(len, remaining));
        if (n > 0) remaining -= n;
        return n;
    }
    @Override public long skip(long n) throws IOException {
        long count = in.skip(Math.min(remaining, n));
        remaining -= count;
        return count;
    }
    @Override public boolean markSupported() { return false; }
    @Override public void reset() throws IOException { throw new IOException("Not seekable"); }

    private static String type(String path) {
        switch (path.endsWith("/") ? "html" : path.substring(path.lastIndexOf('.')+1)) {
            case "html": return "text/html";
            case "css": return "text/css";
            case "js": case "mjs": return "text/javascript";
            case "md": case "txt": return "text/plain";
            case "json": return "application/json";
            case "webmanifest": return "application/manifest+json";
            case "svg": return "image/svg+xml";
            case "ico": return "image/x-icon";
            case "webp": return "image/webp";
            case "png": return "image/png";
            case "woff": return "font/woff";
            case "woff2": return "font/woff2";
            case "otf": return "font/otf";
            case "mp4": return "video/mp4";
            case "m4a": return "audio/mp4";
            case "opus": return "audio/ogg";
            default: return "application/octet-stream";
        }
    }

    static WebResourceResponse open(String path, InputStream input, int offset, int size, String range) throws IOException {
        try {
            String mime = type(path);
            Map<String,String> headers = new HashMap<>();
            headers.put("Cache-Control", "no-store");
            headers.put("X-Content-Type-Options", "nosniff");
            headers.put("Accept-Ranges", "bytes");
            if (path.startsWith("/schemas/")) {
                headers.put("Referrer-Policy", "no-referrer");
                headers.put("X-Frame-Options", "DENY");
            }
            int start = 0, end = size-1;
            Matcher match = RANGE.matcher(range == null ? "" : range);
            boolean partial = match.matches() && !(match.group(1).isEmpty() && match.group(2).isEmpty());
            if (partial) {
                if (match.group(1).isEmpty()) start = (int)Math.max(0, size-Long.parseLong(match.group(2)));
                else {
                    start = (int)Math.min(size, Long.parseLong(match.group(1)));
                    if (!match.group(2).isEmpty()) end = (int)Math.min(end, Long.parseLong(match.group(2)));
                }
                if (start > end) {
                    input.close();
                    headers.put("Content-Range", "bytes */" + size);
                    return new WebResourceResponse(mime, null, 416, "Range Not Satisfiable", headers, null);
                }
                headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
            }
            int len = end - start + 1;
            headers.put("Content-Length", Integer.toString(len));
            return new WebResourceResponse(mime, mime.startsWith("text/") ? "UTF-8" : null,
                    partial ? 206 : 200, partial ? "Partial Content" : "OK", headers,
                    new LibraryResponse(input,offset + start,len));
        } catch (IOException | RuntimeException e) {
            input.close();
            throw e;
        }
    }
}
