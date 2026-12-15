package io.github.mirandamejia02.ztwom;

import org.json.JSONArray;
import org.json.JSONException;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Locale;
import java.util.regex.Pattern;
import javax.net.ssl.HttpsURLConnection;

final class GithubReleases {
    private static final String REPO = "MirandaMejia02/ztwom-stickers";
    static final String PAGE = "https://github.com/" + REPO + "/releases";
    private static final String API = "https://api.github.com/repos/" + REPO + "/releases?per_page=30";
    private static final Pattern VERSION = Pattern.compile("(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})\\.(0|[1-9][0-9]{0,5})(-alpha)?");
    static final long MAX_APK = 180L * 1024 * 1024;
    record Release(String version, long size, String digest) {
        String name() { return "ZtwoM-Android-" + version + "-arm64.apk"; }
        String url() { return PAGE + "/download/v" + version + "/" + name(); }
    }

    // Las alfas se publican como prerelease. /latest las omitiría.
    static Release latest() throws IOException, JSONException {
        var connection = connect(new URL(API));
        try {
            int status = connection.getResponseCode();
            if (status == 403 || status == 429) throw new RateLimit();
            if (status != 200) throw new IOException();
            try (var in = connection.getInputStream(); var out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                for (int n; (n = in.read(buffer)) != -1;) {
                    if (out.size() + n > 2 * 1024 * 1024) throw new IOException();
                    out.write(buffer, 0, n);
                }
                return select(new JSONArray(out.toString("UTF-8")));
            }
        } finally {
            connection.disconnect();
        }
    }

    static final class RateLimit extends IOException {}

    static int compare(String left, String right) {
        var a = VERSION.matcher(left);
        var b = VERSION.matcher(right);
        if (!a.matches() || !b.matches()) throw new IllegalArgumentException();
        for (int i = 1; i <= 3; i++) {
            int delta = Integer.compare(Integer.parseInt(a.group(i)), Integer.parseInt(b.group(i)));
            if (delta != 0) return delta;
        }
        return Boolean.compare(a.group(4) == null, b.group(4) == null);
    }

    static Release select(JSONArray data) throws IOException, JSONException {
        Release best = null;
        for (int i = 0; i < data.length(); i++) {
            var item = data.getJSONObject(i);
            String tag = item.getString("tag_name");
            if (item.getBoolean("draft") || !tag.startsWith("v")) continue;
            String version = tag.substring(1);
            if (!VERSION.matcher(version).matches()) continue;
            var assets = item.getJSONArray("assets");
            for (int j = 0; j < assets.length(); j++) {
                var asset = assets.getJSONObject(j);
                Release r = new Release(version, asset.optLong("size", 0), asset.optString("digest", ""));
                if (!r.name().equals(asset.optString("name")) || !"uploaded".equals(asset.optString("state"))) continue;
                if (best == null || compare(version, best.version) > 0) best = r;
            }
        }
        if (best == null || best.size <= 0 || best.size > MAX_APK || !best.digest.matches("sha256:[a-f0-9]{64}")) {
            throw new IOException("No hay un APK verificable");
        }
        return best;
    }

    private static HttpsURLConnection connect(URL url) throws IOException {
        var c = (HttpsURLConnection) url.openConnection();
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        c.setConnectTimeout(15000);
        c.setReadTimeout(30000);
        c.setRequestProperty("User-Agent", "ZtwoM-Android");
        c.setRequestProperty("Accept-Encoding", "identity");
        return c;
    }

    static boolean trusted(URL url) {
        return "https".equals(url.getProtocol()) && url.getUserInfo() == null && url.getPort() == -1
            && ("github.com".equals(url.getHost()) || "release-assets.githubusercontent.com".equals(url.getHost())
                || "objects.githubusercontent.com".equals(url.getHost()));
    }

    interface Progress { void update(int percent) throws IOException; }

    static void download(Release release, OutputStream out, Progress progress) throws IOException {
        URL url = new URL(release.url());
        for (int step = 0; step < 4; step++) {
            if (!trusted(url)) throw new IOException();
            var c = connect(url);
            try {
                int status = c.getResponseCode();
                if (status == 301 || status == 302 || status == 307 || status == 308) {
                    String location = c.getHeaderField("Location");
                    if (location == null) throw new IOException();
                    url = new URL(url, location);
                    continue;
                }
                if (status != 200) throw new IOException();
                try (var in = c.getInputStream()) {
                    copyVerified(release, in, out, progress);
                    return;
                }
            } finally {
                c.disconnect();
            }
        }
        throw new IOException();
    }

    static void copyVerified(Release release, InputStream in, OutputStream out, Progress progress) throws IOException {
        var digest = sha256();
        byte[] buffer = new byte[65536];
        long count = 0;
        for (int n; (n = in.read(buffer)) != -1;) {
            count += n;
            if (count > release.size || count > MAX_APK) throw new SecurityException();
            progress.update((int) (count * 100 / release.size));
            digest.update(buffer, 0, n);
            out.write(buffer, 0, n);
        }
        if (count != release.size || !release.digest.equals("sha256:" + hex(digest.digest()))) {
            throw new SecurityException();
        }
    }

    private static MessageDigest sha256() {
        try { return MessageDigest.getInstance("SHA-256"); }
        catch (NoSuchAlgorithmException e) { throw new AssertionError(e); }
    }

    private static String hex(byte[] bytes) {
        StringBuilder result = new StringBuilder();
        for (byte b : bytes) result.append(String.format(Locale.ROOT, "%02x", b & 255));
        return result.toString();
    }
}
