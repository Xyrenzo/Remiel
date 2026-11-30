package kz.remiel;

import android.content.res.AssetFileDescriptor;
import android.content.res.AssetManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Serves packaged map archives with HTTP Range support at https://localhost/_tiles/&lt;name&gt;.pmtiles.
 * Capacitor's local server streams whole assets and ignores Range, so PMTiles (which reads small byte
 * ranges from archives of tens to hundreds of megabytes) would otherwise need the whole file in memory.
 * Archives are stored uncompressed (build.gradle noCompress 'pmtiles'), so a range is a direct file read.
 */
public class TileRangeClient extends BridgeWebViewClient {
    private static final String PREFIX = "/_tiles/";
    private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9._-]+\\.pmtiles$");
    private static final Pattern RANGE = Pattern.compile("^bytes=(\\d+)-(\\d*)$");
    /** A request without a range gets the body only up to this size; PMTiles always asks for ranges. */
    private static final long MAX_WHOLE = 8L * 1024 * 1024;
    private final AssetManager assets;

    public TileRangeClient(Bridge bridge) {
        super(bridge);
        this.assets = bridge.getContext().getAssets();
    }

    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
        String path = request.getUrl().getPath();
        if (path == null || !path.startsWith(PREFIX)) return super.shouldInterceptRequest(view, request);
        String name = path.substring(PREFIX.length());
        Map<String, String> headers = new HashMap<>();
        headers.put("Accept-Ranges", "bytes");
        headers.put("Cache-Control", "no-cache");
        headers.put("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
        if (!NAME.matcher(name).matches()) return status(400, "Bad Request", headers);
        try (AssetFileDescriptor fd = assets.openFd("public/tiles/" + name)) {
            long size = fd.getLength();
            long start = 0;
            long end = size - 1;
            String range = null;
            for (Map.Entry<String, String> entry : request.getRequestHeaders().entrySet()) {
                if ("range".equalsIgnoreCase(entry.getKey())) range = entry.getValue();
            }
            boolean partial = range != null;
            if (partial) {
                Matcher match = RANGE.matcher(range.trim());
                if (!match.matches()) return status(416, "Range Not Satisfiable", headers);
                start = Long.parseLong(match.group(1));
                if (!match.group(2).isEmpty()) end = Math.min(Long.parseLong(match.group(2)), size - 1);
                if (start >= size || end < start) {
                    headers.put("Content-Range", "bytes */" + size);
                    return status(416, "Range Not Satisfiable", headers);
                }
            } else if (size > MAX_WHOLE) {
                // A whole multi-megabyte archive is never needed: answer with the size only.
                headers.put("Content-Length", "0");
                headers.put("X-Archive-Length", String.valueOf(size));
                WebResourceResponse empty = new WebResourceResponse("application/octet-stream", null,
                    new ByteArrayInputStream(new byte[0]));
                empty.setStatusCodeAndReasonPhrase(200, "OK");
                empty.setResponseHeaders(headers);
                return empty;
            }
            long length = end - start + 1;
            headers.put("Content-Length", String.valueOf(length));
            if (partial) headers.put("Content-Range", "bytes " + start + "-" + end + "/" + size);
            // WebView applies the request's Range header to this stream itself by skipping to the first byte,
            // so the stream must start at byte 0 of the archive (cutting here as well made every range but one
            // at offset 0 fail). It does not stop at the last byte, so the stream ends there. The asset is stored
            // uncompressed: the skip is a direct seek and only the requested bytes are read.
            InputStream body = new Bounded(assets.open("public/tiles/" + name, AssetManager.ACCESS_RANDOM), end + 1);
            WebResourceResponse response = new WebResourceResponse("application/octet-stream", null, body);
            response.setStatusCodeAndReasonPhrase(partial ? 206 : 200, partial ? "Partial Content" : "OK");
            response.setResponseHeaders(headers);
            return response;
        } catch (IOException missing) {
            return status(404, "Not Found", headers);
        }
    }

    /** The first {@code limit} bytes of a stream. */
    private static final class Bounded extends FilterInputStream {
        private long remaining;

        Bounded(InputStream source, long limit) {
            super(source);
            this.remaining = limit;
        }

        @Override
        public int read() throws IOException {
            if (remaining <= 0) return -1;
            int value = super.read();
            if (value >= 0) remaining--;
            return value;
        }

        @Override
        public int read(byte[] buffer, int offset, int length) throws IOException {
            if (remaining <= 0) return -1;
            int count = super.read(buffer, offset, (int) Math.min(length, remaining));
            if (count > 0) remaining -= count;
            return count;
        }

        @Override
        public long skip(long count) throws IOException {
            long skipped = super.skip(Math.max(0, Math.min(count, remaining)));
            remaining -= skipped;
            return skipped;
        }

        @Override
        public int available() throws IOException {
            return (int) Math.min(super.available(), remaining);
        }

        @Override
        public boolean markSupported() {
            return false;
        }
    }

    private static WebResourceResponse status(int code, String reason, Map<String, String> headers) {
        WebResourceResponse response = new WebResourceResponse("text/plain", "utf-8", new ByteArrayInputStream(new byte[0]));
        response.setStatusCodeAndReasonPhrase(code, reason);
        response.setResponseHeaders(headers);
        return response;
    }
}
